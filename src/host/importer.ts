import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { Session, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session';
import { ShareArchiveError, unpackShareArchive, type UnpackedSubagentLog } from '../core/archive.js';
import {
  collectEventsAttachmentRefs,
  eventsMentionSessionId,
  remapSessionIdsInValue,
  rewriteEventsAttachmentRefs,
} from '../core/attachments.js';
import { extractLatestTitle, SESSION_FORMAT_VERSION } from '../core/jsonl.js';
import { sliceSessionLog } from '../core/slicer.js';
import { parseTurnRangeSpec, segmentSessionEvents } from '../core/turns.js';
import {
  DEFAULT_MAX_ENTRY_BYTES,
  DEFAULT_MAX_TITLE_BYTES,
  DEFAULT_MAX_UPLOAD_BYTES,
  type FileAttachmentRefLike,
  type ImageAttachmentRefLike,
  type ParsedSessionLog,
  type SessionEventRecord,
  type SessionHeaderData,
  type ShareImportFailureReason,
  type ShareImportLine,
  type ShareImportResponse,
  type ShareImportResult,
  type ShareLimits,
} from '../core/types.js';
import type {
  HostAttachmentStore,
  HostSessionPersistence,
  HostSessionProjectionCache,
  HostWorkspace,
} from './dsh.d.ts';

export interface ShareImportDeps {
  readonly persistence: HostSessionPersistence;
  readonly projectionCache?: HostSessionProjectionCache;
  readonly attachments?: HostAttachmentStore;
  readonly messageProjections?: readonly unknown[];
  readonly workspaceRegistered: (id: string) => boolean;
  readonly createSessionId?: () => string;
  readonly warn?: (message: string) => void;
}

export interface ShareImportRequest {
  readonly bytes: Uint8Array;
  readonly workspace: HostWorkspace;
  readonly customTitle?: string | null;
  readonly turnsSpec?: string | null;
  readonly limits?: Partial<ShareLimits>;
  readonly onProgress?: (stage: 'reading' | 'attachments' | 'writing' | 'attaching', done: number, total: number) => void;
}

export class ShareImportError extends Error {
  constructor(
    readonly reason: ShareImportFailureReason,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ShareImportError';
  }
}

async function isExistingDirectory(dirPath: string): Promise<boolean> {
  try {
    return (await stat(dirPath)).isDirectory();
  } catch {
    return false;
  }
}

function defaultCreateSessionId(): string {
  return `session-${randomUUID()}`;
}

function orderSubagentsTopologically(
  rootOldId: string,
  subagents: readonly UnpackedSubagentLog[],
): UnpackedSubagentLog[] {
  const byId = new Map<string, UnpackedSubagentLog>();
  for (const sub of subagents) {
    byId.set(sub.log.header.id, sub);
  }
  const ordered: UnpackedSubagentLog[] = [];
  const visited = new Set<string>([rootOldId]);

  const visit = (sub: UnpackedSubagentLog, stack: Set<string>) => {
    const id = sub.log.header.id;
    if (visited.has(id) || stack.has(id)) return;
    stack.add(id);
    const parentId = sub.log.header.parentSession;
    if (parentId && parentId !== rootOldId && byId.has(parentId) && !visited.has(parentId)) {
      visit(byId.get(parentId)!, stack);
    }
    stack.delete(id);
    visited.add(id);
    ordered.push(sub);
  };

  for (const sub of subagents) {
    visit(sub, new Set());
  }
  return ordered;
}

function filterReferencedSubagents(
  rootEvents: readonly SessionEventRecord[],
  subagents: readonly UnpackedSubagentLog[],
): UnpackedSubagentLog[] {
  if (subagents.length === 0) return [];
  const keptIds = new Set<string>();
  const byId = new Map(subagents.map((s) => [s.log.header.id, s]));

  // Direct references from sliced root events.
  for (const sub of subagents) {
    const id = sub.log.header.id;
    if (eventsMentionSessionId(rootEvents, id)) {
      keptIds.add(id);
    }
  }

  // Transitive descendants whose parent is kept or whose ID appears in a kept subagent.
  let grew = true;
  while (grew) {
    grew = false;
    for (const sub of subagents) {
      const id = sub.log.header.id;
      if (keptIds.has(id)) continue;
      if (sub.log.header.parentSession && keptIds.has(sub.log.header.parentSession)) {
        keptIds.add(id);
        grew = true;
        continue;
      }
      for (const keptId of keptIds) {
        const parent = byId.get(keptId);
        if (parent && eventsMentionSessionId(parent.log.events, id)) {
          keptIds.add(id);
          grew = true;
          break;
        }
      }
    }
  }

  return subagents.filter((s) => keptIds.has(s.log.header.id));
}

function validateWithDshSession(
  id: string,
  events: readonly SessionEventRecord[],
  header: SessionHeaderData,
  messageProjections?: readonly unknown[],
): void {
  const brandedId = SessionId(id);
  const dshHeader = {
    version: SESSION_FORMAT_VERSION,
    id: brandedId,
    createdAt: header.createdAt,
    ...(header.cwd !== undefined ? { cwd: header.cwd } : {}),
    ...(header.parentSession !== undefined ? { parentSession: SessionId(header.parentSession) } : {}),
    isSeeded: false,
    ...(header.origin !== undefined ? { origin: header.origin } : {}),
    delegationDepth: header.delegationDepth ?? 0,
    ...(header.agentPreset !== undefined ? { agentPreset: header.agentPreset } : {}),
  };
  Session.create(
    brandedId,
    events as any,
    dshHeader as any,
    undefined,
    messageProjections as any,
  );
}

/**
 * Import one DSH session log archive (`.zip` exported by native `dsh-session-log-export` or `dsh-share`,
 * or a standalone `session.v4.jsonl`) into a chosen DSH Workspace so it appears and behaves 100% natively.
 */
export async function importSessionArchive(
  deps: ShareImportDeps,
  request: ShareImportRequest,
  signal: AbortSignal,
): Promise<ShareImportResult> {
  const maxEntryBytes = request.limits?.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
  const maxTitleBytes = request.limits?.maxTitleBytes ?? DEFAULT_MAX_TITLE_BYTES;
  const createId = deps.createSessionId ?? defaultCreateSessionId;
  const warnings: string[] = [];
  const warn = (msg: string) => {
    warnings.push(msg);
    deps.warn?.(`dsh-share: ${msg}`);
  };

  const assertWorkspace = async () => {
    if (!deps.workspaceRegistered(request.workspace.id) || !(await isExistingDirectory(request.workspace.path))) {
      throw new ShareImportError(
        'workspace-not-found',
        `Workspace "${request.workspace.id}" is unavailable or its directory no longer exists.`,
      );
    }
  };

  request.onProgress?.('reading', 0, 1);
  await assertWorkspace();
  signal.throwIfAborted();

  let unpacked;
  try {
    unpacked = unpackShareArchive(request.bytes, { maxEntryBytes });
  } catch (error) {
    if (error instanceof ShareArchiveError) {
      throw new ShareImportError(error.reason, error.message, { cause: error });
    }
    throw new ShareImportError('invalid-archive', error instanceof Error ? error.message : String(error), { cause: error });
  }

  for (const miss of unpacked.missingAttachments) {
    warn(`Archive noted missing attachment: ${miss}`);
  }

  // Optional turn filtering & title customization on import.
  const segmentedRoot = segmentSessionEvents(unpacked.root.events);
  let selectedTurns: number[] | undefined;
  if (request.turnsSpec && request.turnsSpec.trim().toLowerCase() !== 'all') {
    const parsed = parseTurnRangeSpec(request.turnsSpec, segmentedRoot.turns.length);
    if (parsed === null || (segmentedRoot.turns.length > 0 && parsed.length === 0)) {
      throw new ShareImportError('invalid-session', `Invalid turn selection "${request.turnsSpec}".`);
    }
    selectedTurns = parsed;
  }

  const rootSliced = sliceSessionLog(unpacked.root, {
    selectedTurns,
    customTitle: request.customTitle,
    maxTitleBytes,
    renumberTurns: true,
    stripSeedMarkers: true,
    overrideCwd: request.workspace.path,
    overrideIsSeeded: false,
    overrideParentSession: null,
    overrideDelegationDepth: 0,
  });

  // Choose subagents to import (all if unsliced, or referenced subset if sliced).
  const candidateSubagents = rootSliced.sliced
    ? filterReferencedSubagents(rootSliced.events, unpacked.subagents)
    : [...unpacked.subagents];
  const orderedSubagents = orderSubagentsTopologically(unpacked.root.header.id, candidateSubagents);

  // Collect all attachment refs actually needed by the kept logs so unreferenced attachments aren't stored.
  const neededImages = new Set<string>();
  const neededFiles = new Set<string>();
  const recordRefs = (events: readonly SessionEventRecord[]) => {
    const refs = collectEventsAttachmentRefs(events);
    for (const id of refs.images.keys()) neededImages.add(id);
    for (const ref of refs.files.values()) {
      neededFiles.add(ref.attachmentId);
      neededFiles.add(`${ref.attachmentId}\u0000${ref.name}`);
    }
  };
  recordRefs(rootSliced.events);
  for (const sub of orderedSubagents) recordRefs(sub.log.events);

  // Stage 1: Store media & generic files through DSH's native `ctx.attachments` service.
  const mediaToStore = unpacked.media.filter((m) => neededImages.has(m.parsed.attachmentId));
  const filesToStore = unpacked.files.filter(
    (f) => neededFiles.has(`${f.parsed.attachmentId}\u0000${f.parsed.name}`) || neededFiles.has(f.parsed.attachmentId),
  );
  const totalAttachments = mediaToStore.length + filesToStore.length;
  let storedAttachmentProgress = 0;
  let importedImages = 0;
  let importedFiles = 0;

  const imageRefMap = new Map<string, ImageAttachmentRefLike>();
  const fileRefMap = new Map<string, FileAttachmentRefLike>();

  if (totalAttachments > 0) {
    request.onProgress?.('attachments', 0, totalAttachments);
    if (!deps.attachments) {
      warn('Attachment service is unavailable; imported messages will keep original attachment references.');
    } else {
      for (const entry of mediaToStore) {
        signal.throwIfAborted();
        try {
          const saved = await deps.attachments.saveImage({
            data: entry.data,
            mediaType: entry.parsed.mediaType,
          });
          imageRefMap.set(entry.parsed.attachmentId, saved);
          importedImages += 1;
        } catch (error) {
          signal.throwIfAborted();
          warn(`Image ${entry.path} could not be stored: ${error instanceof Error ? error.message : String(error)}`);
        }
        storedAttachmentProgress += 1;
        request.onProgress?.('attachments', storedAttachmentProgress, totalAttachments);
      }

      for (const entry of filesToStore) {
        signal.throwIfAborted();
        if (typeof deps.attachments.saveFile !== 'function') {
          warn(`File ${entry.parsed.name} skipped: mounted attachment store does not support saveFile.`);
          storedAttachmentProgress += 1;
          request.onProgress?.('attachments', storedAttachmentProgress, totalAttachments);
          continue;
        }
        try {
          const saved = await deps.attachments.saveFile({
            data: entry.data,
            name: entry.parsed.name,
          });
          fileRefMap.set(`${entry.parsed.attachmentId}\u0000${entry.parsed.name}`, saved);
          fileRefMap.set(entry.parsed.attachmentId, saved);
          importedFiles += 1;
        } catch (error) {
          signal.throwIfAborted();
          warn(`File ${entry.path} could not be stored: ${error instanceof Error ? error.message : String(error)}`);
        }
        storedAttachmentProgress += 1;
        request.onProgress?.('attachments', storedAttachmentProgress, totalAttachments);
      }
    }
  }

  // Stage 2: Mint fresh session IDs for root + every subagent, remap refs & validate before writing.
  const newRootId = createId();
  const sessionIdMap = new Map<string, string>([[unpacked.root.header.id, newRootId]]);
  for (const sub of orderedSubagents) {
    sessionIdMap.set(sub.log.header.id, createId());
  }

  // Only remap subagent IDs inside event payloads (leave root ID untouched in arbitrary prose unless needed,
  // while rewriting every subagent ID so native subagent drawers resolve the newly persisted child logs).
  const subagentIdMap = new Map<string, string>();
  for (const sub of orderedSubagents) {
    const mapped = sessionIdMap.get(sub.log.header.id);
    if (mapped) subagentIdMap.set(sub.log.header.id, mapped);
  }

  const prepareForPersistence = (
    rawHeader: SessionHeaderData,
    rawEvents: readonly SessionEventRecord[],
    targetId: string,
    parentId: string | undefined,
    delegationDepth: number,
  ): { readonly header: SessionHeaderData; readonly events: readonly SessionEventRecord[] } => {
    const withAttachments = rewriteEventsAttachmentRefs(rawEvents, imageRefMap, fileRefMap);
    const withSubagentIds = subagentIdMap.size > 0
      ? withAttachments.map((ev) => ({ ...ev, data: remapSessionIdsInValue(ev.data, subagentIdMap) }))
      : withAttachments;

    const header: SessionHeaderData = {
      version: SESSION_FORMAT_VERSION,
      id: SessionId(targetId),
      createdAt: rawHeader.createdAt,
      cwd: request.workspace.path,
      ...(parentId !== undefined ? { parentSession: SessionId(parentId) } : {}),
      isSeeded: false,
      ...(rawHeader.origin !== undefined ? { origin: rawHeader.origin } : {}),
      delegationDepth,
      ...(rawHeader.agentPreset !== undefined ? { agentPreset: rawHeader.agentPreset } : {}),
    };

    return { header, events: withSubagentIds };
  };

  const preparedRoot = prepareForPersistence(
    rootSliced.header,
    rootSliced.events,
    newRootId,
    undefined,
    0,
  );

  const preparedSubagents: Array<{ readonly header: SessionHeaderData; readonly events: readonly SessionEventRecord[] }> = [];
  for (const sub of orderedSubagents) {
    const subNewId = sessionIdMap.get(sub.log.header.id)!;
    const rawParent = sub.log.header.parentSession;
    const mappedParent = rawParent ? (sessionIdMap.get(rawParent) ?? newRootId) : newRootId;
    const cleanedSub = sliceSessionLog(sub.log, {
      stripSeedMarkers: true,
      overrideIsSeeded: false,
      overrideCwd: request.workspace.path,
      overrideId: subNewId,
      overrideParentSession: mappedParent,
      overrideDelegationDepth: Math.max(1, sub.log.header.delegationDepth ?? 1),
    });
    preparedSubagents.push(
      prepareForPersistence(
        cleanedSub.header,
        cleanedSub.events,
        subNewId,
        mappedParent,
        Math.max(1, sub.log.header.delegationDepth ?? 1),
      ),
    );
  }

  // Validate root (and each subagent) through DSH's real `Session.create()` BEFORE writing anything to disk.
  try {
    validateWithDshSession(preparedRoot.header.id, preparedRoot.events, preparedRoot.header, deps.messageProjections);
  } catch (error) {
    throw new ShareImportError(
      'invalid-session',
      `Session log failed DSH validation: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const validSubagents: typeof preparedSubagents = [];
  for (const sub of preparedSubagents) {
    try {
      validateWithDshSession(sub.header.id, sub.events, sub.header, deps.messageProjections);
      validSubagents.push(sub);
    } catch (error) {
      warn(`Skipped invalid subagent "${sub.header.id}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Stage 3: Persist root + subagents via DSH's native `SessionPersistence` & warm projection cache.
  const totalWrites = 1 + validSubagents.length;
  let written = 0;
  request.onProgress?.('writing', 0, totalWrites);

  const writeOne = async (log: { readonly header: SessionHeaderData; readonly events: readonly SessionEventRecord[] }) => {
    await assertWorkspace();
    signal.throwIfAborted();
    const handle = await deps.persistence.create(log.header, { signal });
    try {
      if (log.events.length > 0) {
        await handle.append(log.events);
      }
      await handle.flush();
    } finally {
      await handle.close();
    }
    try {
      deps.projectionCache?.coldSnapshot(log.header, SessionLogOffset(0), log.events);
    } catch (error) {
      warn(`Projection cache warmup skipped for ${log.header.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
    written += 1;
    request.onProgress?.('writing', written, totalWrites);
  };

  await writeOne(preparedRoot);
  for (const sub of validSubagents) {
    await writeOne(sub);
  }

  // Stage 4: Attach the root session to the chosen Workspace so it renders natively in the sidebar.
  request.onProgress?.('attaching', 0, 1);
  try {
    await request.workspace.attachSession(newRootId);
  } catch (error) {
    throw new ShareImportError(
      'unknown',
      `Stored session ${newRootId} but failed to attach it to workspace: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  request.onProgress?.('attaching', 1, 1);

  return {
    sessionId: newRootId,
    title: extractLatestTitle(preparedRoot.events),
    workspaceId: request.workspace.id,
    workspacePath: request.workspace.path,
    turnCount: rootSliced.selectedTurnCount,
    eventCount: preparedRoot.events.length,
    subagentCount: validSubagents.length,
    importedImages,
    importedFiles,
    warnings,
  };
}

export interface ImportClaim {
  readonly signal: AbortSignal;
  release(): void;
}

export interface ImportRouteOptions {
  readonly maxUploadBytes?: number;
  readonly maxEntryBytes?: number;
  readonly maxTitleBytes?: number;
  readonly claim: () => ImportClaim | undefined;
  readonly resolveWorkspace: (workspaceId: string) => HostWorkspace | undefined;
  readonly createDeps: () => ShareImportDeps | undefined;
  readonly onError?: (error: unknown) => void;
}

const NDJSON_HEADERS = {
  'content-type': 'application/x-ndjson; charset=utf-8',
  'cache-control': 'no-store, no-transform',
  'x-content-type-options': 'nosniff',
};

const lineEncoder = new TextEncoder();

function encodeNdjsonLine(line: ShareImportLine): Uint8Array {
  return lineEncoder.encode(`${JSON.stringify(line)}\n`);
}

function outcomeResponse(outcome: ShareImportResponse): Response {
  return new Response(`${JSON.stringify({ type: 'outcome', outcome } satisfies ShareImportLine)}\n`, {
    status: 200,
    headers: NDJSON_HEADERS,
  });
}

async function readBoundedBody(
  request: Request,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array | undefined> {
  const lengthHeader = request.headers.get('content-length');
  if (lengthHeader !== null) {
    const declared = Number(lengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await request.body?.cancel();
      return undefined;
    }
  }
  const body = request.body;
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Create the streaming NDJSON HTTP POST handler for `/api/dsh-share/import`.
 * Mirrors official `dsh-deepseek-chat-import`'s upload protocol so both Desktop Electron
 * (`__DSH_TRANSPORT__.fetch`) and Web (`XMLHttpRequest`) work identically.
 */
export function createImportUploadRoute(options: ImportRouteOptions): (request: Request) => Promise<Response> {
  const maxUploadBytes = options.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
  const maxTitleBytes = options.maxTitleBytes ?? DEFAULT_MAX_TITLE_BYTES;

  return async (request: Request): Promise<Response> => {
    const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (mediaType !== 'application/octet-stream') {
      return new Response('content type must be application/octet-stream', { status: 415 });
    }
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get('workspaceId')?.trim() ?? '';
    if (!workspaceId) {
      return new Response('workspaceId query parameter is required', { status: 400 });
    }
    const customTitle = url.searchParams.get('title');
    const turnsSpec = url.searchParams.get('turns');

    const claim = options.claim();
    if (!claim) {
      await request.body?.cancel();
      return outcomeResponse({
        ok: false,
        error: { reason: 'busy', message: 'Another session import is currently running.' },
      });
    }

    let streaming = false;
    try {
      const workspace = options.resolveWorkspace(workspaceId);
      if (!workspace) {
        await request.body?.cancel();
        return outcomeResponse({
          ok: false,
          error: { reason: 'workspace-not-found', message: `Workspace "${workspaceId}" was not found.` },
        });
      }
      const deps = options.createDeps();
      if (!deps) {
        await request.body?.cancel();
        return outcomeResponse({
          ok: false,
          error: { reason: 'service-unavailable', message: 'Required DSH persistence services are unavailable.' },
        });
      }

      const cancel = new AbortController();
      const signal = AbortSignal.any([claim.signal, request.signal, cancel.signal]);
      const archiveBytes = await readBoundedBody(request, maxUploadBytes, signal);
      if (archiveBytes === undefined) {
        return outcomeResponse({
          ok: false,
          error: { reason: 'too-large', message: `The uploaded archive exceeds the ${maxUploadBytes}-byte limit.` },
        });
      }

      streaming = true;
      let open = true;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (line: ShareImportLine) => {
            if (open) controller.enqueue(encodeNdjsonLine(line));
          };
          const close = () => {
            if (!open) return;
            open = false;
            controller.close();
          };
          void importSessionArchive(
            deps,
            {
              bytes: archiveBytes,
              workspace,
              customTitle,
              turnsSpec,
              limits: { maxUploadBytes, maxEntryBytes, maxTitleBytes },
              onProgress: (stage, done, total) => send({ type: 'progress', stage, done, total }),
            },
            signal,
          ).then(
            (value) => {
              send({ type: 'outcome', outcome: { ok: true, value } });
              close();
            },
            (error: unknown) => {
              if (!signal.aborted) {
                if (error instanceof ShareImportError) {
                  send({
                    type: 'outcome',
                    outcome: { ok: false, error: { reason: error.reason, message: error.message } },
                  });
                } else {
                  options.onError?.(error);
                  send({
                    type: 'outcome',
                    outcome: {
                      ok: false,
                      error: {
                        reason: 'unknown',
                        message: error instanceof Error ? error.message : String(error),
                      },
                    },
                  });
                }
              }
              close();
            },
          ).finally(() => {
            claim.release();
          });
        },
        cancel() {
          open = false;
          cancel.abort();
        },
      });

      return new Response(stream, { status: 200, headers: NDJSON_HEADERS });
    } finally {
      if (!streaming) claim.release();
    }
  };
}
