import { Zip, ZipDeflate } from 'fflate';
import {
  collectEventsAttachmentRefs,
  eventsMentionSessionId,
  fileEntryPath,
  mediaEntryPath,
} from '../core/attachments.js';
import {
  buildExportZipFilename,
  extractLatestTitle,
  safeSessionIdSegment,
  serializeSessionJsonl,
  SESSION_LOG_FILENAME,
} from '../core/jsonl.js';
import { sliceSessionLog } from '../core/slicer.js';
import { parseTurnRangeSpec, segmentSessionEvents } from '../core/turns.js';
import {
  DEFAULT_COMPRESSION_LEVEL,
  DEFAULT_MAX_TITLE_BYTES,
  type FileAttachmentRefLike,
  type ImageAttachmentRefLike,
  type ParsedSessionLog,
  type SessionInspectResult,
  type ShareCompressionLevel,
  type ShareSettings,
} from '../core/types.js';
import type {
  HostAttachmentStore,
  HostSessionLineageNode,
  HostSessionPersistence,
  HostSessionQueryEngine,
  HostSessionStore,
} from './dsh.d.ts';

export interface ShareExportDeps {
  readonly sessionPersistence: HostSessionPersistence | undefined;
  readonly sessionQuery: HostSessionQueryEngine | undefined;
  readonly attachments: HostAttachmentStore | undefined;
  readonly sessions: HostSessionStore | undefined;
}

const MISSING_ATTACHMENTS_FILENAME = 'attachments-missing.txt';
const UNREADABLE_ATTACHMENT_CODES = new Set(['ATTACHMENT_NOT_FOUND', 'INVALID_ATTACHMENT_REF']);
const PUSH_CHUNK_CODE_UNITS = 1 << 16;
const PUSH_CHUNK_BYTES = 1 << 16;
const RESPONSE_HIGH_WATER_MARK_BYTES = 1 << 16;

function isNotFoundError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'SessionPersistenceNotFoundError') return true;
  const code = (error as { code?: unknown }).code;
  return code === 'SESSION_PERSISTENCE_NOT_FOUND' || code === 'SESSION_QUERY_SESSION_NOT_FOUND' || code === 'ENOENT';
}

function isUnreadableAttachmentError(error: unknown): error is Error {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && UNREADABLE_ATTACHMENT_CODES.has(code);
}

/** Flush a live session's buffered events before reading from persistence. */
export async function flushLiveSession(
  sessions: HostSessionStore | undefined,
  sessionId: string,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const live = sessions?.get?.(sessionId);
  if (!live || typeof live.flush !== 'function') return;
  await live.flush(signal);
}

/** Read one session's complete logical header + events through persistence. */
export async function readStoredSessionLog(
  persistence: HostSessionPersistence,
  sessionId: string,
  signal?: AbortSignal,
): Promise<ParsedSessionLog | undefined> {
  const options = signal ? { signal } : undefined;
  let handle;
  try {
    handle = await persistence.open(sessionId, 'read', options);
  } catch (error) {
    if (isNotFoundError(error)) return undefined;
    throw error;
  }
  try {
    const { events } = await handle.read(0, undefined, options);
    return { header: handle.header, events };
  } finally {
    await handle.close();
  }
}

function flattenLineageIds(nodes: readonly HostSessionLineageNode[], seen = new Set<string>(), out: string[] = []): string[] {
  for (const node of nodes) {
    const id = node.session?.header?.id;
    if (typeof id === 'string' && id.length > 0 && !seen.has(id)) {
      seen.add(id);
      out.push(id);
      flattenLineageIds(node.descendants ?? [], seen, out);
    }
  }
  return out;
}

/**
 * Inspect a stored/live session and return its turns, title, attachment counts, and subagents
 * so the selective export dialog can render turn previews and title editing.
 */
export async function inspectStoredSession(
  deps: ShareExportDeps,
  sessionId: string,
  signal?: AbortSignal,
): Promise<SessionInspectResult | undefined> {
  if (!deps.sessionPersistence) {
    throw new Error('sessionPersistence service is unavailable');
  }
  await flushLiveSession(deps.sessions, sessionId, signal);
  const parsed = await readStoredSessionLog(deps.sessionPersistence, sessionId, signal);
  signal?.throwIfAborted();
  if (!parsed) return undefined;

  const segmented = segmentSessionEvents(parsed.events);
  const refs = collectEventsAttachmentRefs(parsed.events);
  const originalTitle = extractLatestTitle(parsed.events);
  const fallbackTitle = segmented.turns[0]?.summary.promptPreview || sessionId;

  let subagentIds: string[] = [];
  if (deps.sessionQuery) {
    try {
      const lineage = await deps.sessionQuery.traceSession(sessionId, signal);
      signal?.throwIfAborted();
      subagentIds = flattenLineageIds(lineage.descendants ?? [], new Set([sessionId]));
    } catch {
      subagentIds = [];
    }
  }

  return {
    sessionId,
    title: originalTitle ?? fallbackTitle,
    originalTitle,
    createdAt: parsed.header.createdAt,
    cwd: parsed.header.cwd ?? null,
    totalEvents: parsed.events.length,
    turns: segmented.turns.map((t) => t.summary),
    imageCount: refs.images.size,
    fileCount: refs.files.size,
    subagentCount: subagentIds.length,
    subagentIds,
  };
}

interface ExportZipEntry {
  readonly path: string;
  readonly content?: string;
  readonly data?: Uint8Array;
  readonly chunks?: AsyncIterable<Uint8Array>;
}

async function headOf(
  stream: AsyncIterable<Uint8Array>,
  open: Set<() => Promise<void>>,
): Promise<AsyncIterable<Uint8Array>> {
  const iterator = stream[Symbol.asyncIterator]();
  const close = async () => {
    open.delete(close);
    await iterator.return?.();
  };
  open.add(close);
  let head: IteratorResult<Uint8Array>;
  try {
    head = await iterator.next();
  } catch (error) {
    await close();
    throw error;
  }
  return (async function* () {
    try {
      if (!head.done) yield head.value;
      for (;;) {
        const next = await iterator.next();
        if (next.done) return;
        yield next.value;
      }
    } finally {
      await close();
    }
  })();
}

class ResponseCapacityGate {
  private releasePending: (() => void) | undefined;

  async wait(controller: ReadableStreamDefaultController<Uint8Array>, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (controller.desiredSize === null || controller.desiredSize > 0) return;
    await new Promise<void>((resolve) => {
      const release = () => {
        this.releasePending = undefined;
        signal.removeEventListener('abort', release);
        resolve();
      };
      this.releasePending = release;
      signal.addEventListener('abort', release, { once: true });
    });
    signal.throwIfAborted();
  }

  pulled(): void {
    this.releasePending?.();
  }
}

const textEncoder = new TextEncoder();

async function pushTextChunks(
  deflate: ZipDeflate,
  content: string,
  controller: ReadableStreamDefaultController<Uint8Array>,
  capacity: ResponseCapacityGate,
  signal: AbortSignal,
): Promise<void> {
  let offset = 0;
  let finalChunk = false;
  do {
    signal.throwIfAborted();
    let end = Math.min(offset + PUSH_CHUNK_CODE_UNITS, content.length);
    if (end < content.length && end - offset > 1) {
      const last = content.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    }
    finalChunk = end >= content.length;
    deflate.push(textEncoder.encode(content.slice(offset, end)), finalChunk);
    offset = end;
    await capacity.wait(controller, signal);
  } while (!finalChunk);
}

async function pushBinaryChunks(
  deflate: ZipDeflate,
  data: Uint8Array,
  controller: ReadableStreamDefaultController<Uint8Array>,
  capacity: ResponseCapacityGate,
  signal: AbortSignal,
): Promise<void> {
  if (data.byteLength === 0) {
    deflate.push(data, true);
    return;
  }
  for (let offset = 0; offset < data.byteLength; offset += PUSH_CHUNK_BYTES) {
    signal.throwIfAborted();
    const end = Math.min(offset + PUSH_CHUNK_BYTES, data.byteLength);
    deflate.push(data.subarray(offset, end), end >= data.byteLength);
    await capacity.wait(controller, signal);
  }
}

async function pushStreamChunks(
  deflate: ZipDeflate,
  chunks: AsyncIterable<Uint8Array>,
  controller: ReadableStreamDefaultController<Uint8Array>,
  capacity: ResponseCapacityGate,
  signal: AbortSignal,
): Promise<void> {
  let pending: Uint8Array | undefined;
  for await (const chunk of chunks) {
    signal.throwIfAborted();
    if (chunk.byteLength === 0) continue;
    if (pending !== undefined) {
      deflate.push(pending, false);
      await capacity.wait(controller, signal);
    }
    pending = chunk;
  }
  deflate.push(pending ?? new Uint8Array(0), true);
  await capacity.wait(controller, signal);
}

export interface SelectiveExportPlan {
  readonly sessionId: string;
  readonly rootLog: ParsedSessionLog;
  readonly rootText: string;
  readonly effectiveTitle: string | null;
  readonly sliced: boolean;
  readonly includeDescendants: boolean;
}

/**
 * Prepare the root log (slicing turns and applying custom title if requested).
 */
export async function prepareSelectiveExport(
  deps: ShareExportDeps,
  options: {
    readonly sessionId: string;
    readonly turnsSpec?: string | null;
    readonly customTitle?: string | null;
    readonly includeDescendants: boolean;
    readonly maxTitleBytes?: number;
  },
  signal?: AbortSignal,
): Promise<SelectiveExportPlan | undefined> {
  if (!deps.sessionPersistence) {
    throw new Error('sessionPersistence service is unavailable');
  }
  await flushLiveSession(deps.sessions, options.sessionId, signal);
  const stored = await readStoredSessionLog(deps.sessionPersistence, options.sessionId, signal);
  signal?.throwIfAborted();
  if (!stored) return undefined;

  const segmented = segmentSessionEvents(stored.events);
  let selectedTurns: number[] | undefined;
  if (options.turnsSpec && options.turnsSpec.trim().toLowerCase() !== 'all') {
    const parsed = parseTurnRangeSpec(options.turnsSpec, segmented.turns.length);
    if (parsed === null || (segmented.turns.length > 0 && parsed.length === 0)) {
      throw new Error(`Invalid turns selection "${options.turnsSpec}"`);
    }
    selectedTurns = parsed;
  }

  const sliced = sliceSessionLog(stored, {
    selectedTurns,
    customTitle: options.customTitle,
    maxTitleBytes: options.maxTitleBytes ?? DEFAULT_MAX_TITLE_BYTES,
    renumberTurns: true,
  });

  const rootLog: ParsedSessionLog = { header: sliced.header, events: sliced.events };
  const rootText = serializeSessionJsonl(sliced.header, sliced.events);

  return {
    sessionId: options.sessionId,
    rootLog,
    rootText,
    effectiveTitle: sliced.effectiveTitle,
    sliced: sliced.sliced,
    includeDescendants: options.includeDescendants,
  };
}

async function* selectiveZipEntries(
  deps: ShareExportDeps,
  plan: SelectiveExportPlan,
  signal?: AbortSignal,
): AsyncGenerator<ExportZipEntry> {
  const media = new Map<string, ImageAttachmentRefLike>();
  const files = new Map<string, FileAttachmentRefLike>();
  const rememberAttachments = (log: ParsedSessionLog) => {
    const refs = collectEventsAttachmentRefs(log.events);
    for (const [id, ref] of refs.images) media.set(id, ref);
    for (const [key, ref] of refs.files) files.set(key, ref);
  };

  rememberAttachments(plan.rootLog);
  yield { path: SESSION_LOG_FILENAME, content: plan.rootText };

  if (plan.includeDescendants && deps.sessionQuery && deps.sessionPersistence) {
    const lineage = await deps.sessionQuery.traceSession(plan.sessionId, signal);
    signal?.throwIfAborted();
    const seen = new Set<string>([plan.sessionId]);

    const collectSubtree = async function* (
      nodes: readonly HostSessionLineageNode[],
      filterByRootReference: boolean,
    ): AsyncGenerator<ExportZipEntry> {
      for (const node of nodes) {
        signal?.throwIfAborted();
        const id = node.session?.header?.id;
        if (!id || seen.has(id)) continue;
        // When the root session was sliced to a subset of turns, only include direct subagents
        // whose IDs appear in the surviving root events (plus all their transitive descendants).
        if (filterByRootReference && !eventsMentionSessionId(plan.rootLog.events, id)) {
          continue;
        }
        seen.add(id);
        await flushLiveSession(deps.sessions, id, signal);
        const childLog = await readStoredSessionLog(deps.sessionPersistence!, id, signal);
        signal?.throwIfAborted();
        if (!childLog) continue;
        rememberAttachments(childLog);
        yield {
          path: `subagents/${safeSessionIdSegment(id)}/${SESSION_LOG_FILENAME}`,
          content: serializeSessionJsonl(childLog.header, childLog.events),
        };
        yield* collectSubtree(node.descendants ?? [], false);
      }
    };

    yield* collectSubtree(lineage.descendants ?? [], plan.sliced);
  }

  const missing: string[] = [];
  const openStreams = new Set<() => Promise<void>>();
  try {
    if (deps.attachments) {
      for (const ref of media.values()) {
        signal?.throwIfAborted();
        try {
          const stored = await deps.attachments.readImage(ref, signal);
          signal?.throwIfAborted();
          yield { path: mediaEntryPath(ref), data: stored.data };
        } catch (error) {
          if (!isUnreadableAttachmentError(error)) throw error;
          missing.push(`${mediaEntryPath(ref)}\t${error.message}`);
        }
      }
      if (typeof deps.attachments.readFileStream === 'function') {
        for (const ref of files.values()) {
          signal?.throwIfAborted();
          try {
            const chunks = await headOf(deps.attachments.readFileStream(ref, signal), openStreams);
            yield { path: fileEntryPath(ref), chunks };
          } catch (error) {
            if (!isUnreadableAttachmentError(error)) throw error;
            missing.push(`${fileEntryPath(ref)}\t${error.message}`);
          }
        }
      }
    }
  } finally {
    await Promise.allSettled([...openStreams].map((close) => close()));
  }

  if (missing.length > 0) {
    yield { path: MISSING_ATTACHMENTS_FILENAME, content: `${missing.join('\n')}\n` };
  }
}

export function streamSelectiveZip(
  deps: ShareExportDeps,
  plan: SelectiveExportPlan,
  compressionLevel: ShareCompressionLevel,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  const consumerAbort = new AbortController();
  const producerSignal = AbortSignal.any([signal, consumerAbort.signal]);
  let zip: Zip | undefined;
  let zipTerminated = false;
  const capacity = new ResponseCapacityGate();
  const terminateZip = () => {
    if (zip === undefined || zipTerminated) return;
    zipTerminated = true;
    zip.terminate();
  };

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const archive = new Zip((error, data, final) => {
          if (error) {
            controller.error(error);
            return;
          }
          if (data.byteLength > 0) controller.enqueue(data);
          if (final) controller.close();
        });
        zip = archive;
        void (async () => {
          try {
            for await (const entry of selectiveZipEntries(deps, plan, producerSignal)) {
              const deflate = new ZipDeflate(entry.path, { level: compressionLevel });
              archive.add(deflate);
              if (entry.content !== undefined) {
                await pushTextChunks(deflate, entry.content, controller, capacity, producerSignal);
              } else if (entry.data !== undefined) {
                await pushBinaryChunks(deflate, entry.data, controller, capacity, producerSignal);
              } else if (entry.chunks !== undefined) {
                await pushStreamChunks(deflate, entry.chunks, controller, capacity, producerSignal);
              }
            }
            archive.end();
          } catch (error) {
            terminateZip();
            controller.error(error instanceof Error ? error : new Error(String(error)));
          }
        })();
      },
      pull() {
        capacity.pulled();
      },
      cancel(reason) {
        consumerAbort.abort(reason instanceof Error ? reason : new Error('session export stream cancelled'));
        terminateZip();
      },
    },
    {
      highWaterMark: RESPONSE_HIGH_WATER_MARK_BYTES,
      size: (chunk) => chunk.byteLength,
    },
  );
}

function buildContentDisposition(filename: string): string {
  const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'dsh-session.zip';
  const encoded = encodeURIComponent(filename);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export async function handleInspectRoute(
  deps: ShareExportDeps,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get('sessionId')?.trim() ?? '';
  if (!sessionId) {
    return new Response(JSON.stringify({ error: 'missing sessionId query parameter' }), {
      status: 400,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
  try {
    const info = await inspectStoredSession(deps, sessionId, request.signal);
    if (!info) {
      return new Response(JSON.stringify({ error: 'session not found' }), {
        status: 404,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }
    return new Response(JSON.stringify(info), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    if (request.signal.aborted) throw error;
    return new Response(JSON.stringify({ error: 'failed to inspect session log' }), {
      status: 500,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
}

export async function handleExportRoute(
  deps: ShareExportDeps,
  request: Request,
  settings: ShareSettings,
  compressionLevel: ShareCompressionLevel = DEFAULT_COMPRESSION_LEVEL,
): Promise<Response> {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get('sessionId')?.trim() ?? '';
  const turnsSpec = url.searchParams.get('turns');
  const customTitle = url.searchParams.get('title');
  const descendantsParam = url.searchParams.get('includeDescendants');
  const titleInFilenameParam = url.searchParams.get('titleInFilename');

  if (!sessionId) {
    return new Response('missing sessionId query parameter', { status: 400 });
  }
  if (descendantsParam !== null && descendantsParam !== 'true' && descendantsParam !== 'false') {
    return new Response('invalid includeDescendants query parameter', { status: 400 });
  }
  if (!deps.sessionPersistence) {
    return new Response('session export unavailable: missing sessionPersistence service', { status: 500 });
  }

  const includeDescendants = descendantsParam !== null
    ? descendantsParam === 'true'
    : settings.defaultIncludeDescendants;
  const titleInFilename = titleInFilenameParam !== null
    ? titleInFilenameParam === 'true'
    : settings.titleInFilename;

  let plan: SelectiveExportPlan | undefined;
  try {
    plan = await prepareSelectiveExport(
      deps,
      { sessionId, turnsSpec, customTitle, includeDescendants },
      request.signal,
    );
  } catch (error) {
    if (request.signal.aborted) throw error;
    const message = error instanceof Error ? error.message : 'export preparation failed';
    const status = message.startsWith('Invalid turns selection') ? 400 : 500;
    return new Response(message, { status });
  }

  if (!plan) {
    return new Response('session not found', { status: 404 });
  }

  const filename = buildExportZipFilename(sessionId, {
    title: plan.effectiveTitle,
    titleInFilename,
  });
  const headers = {
    'content-type': 'application/zip',
    'content-disposition': buildContentDisposition(filename),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }

  const stream = streamSelectiveZip(deps, plan, compressionLevel, request.signal);
  return new Response(stream, { status: 200, headers });
}
