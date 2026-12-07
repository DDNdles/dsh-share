import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { packShareArchiveSync, unpackShareArchive } from '../src/core/archive.js';
import { extractLatestTitle, serializeSessionJsonl, SESSION_LOG_FILENAME } from '../src/core/jsonl.js';
import { DEFAULT_SHARE_SETTINGS, type ImageAttachmentRefLike, type SessionEventRecord, type SessionHeaderData } from '../src/core/types.js';
import type {
  HostAttachmentStore,
  HostSessionHandle,
  HostSessionPersistence,
  HostSessionQueryEngine,
  HostWorkspace,
} from '../src/host/dsh.d.ts';
import { handleExportRoute, inspectStoredSession } from '../src/host/exporter.js';
import { createImportUploadRoute, importSessionArchive } from '../src/host/importer.js';

const PNG_A = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const PNG_B = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 5, 6, 7, 8]);

function shaId(data: Uint8Array): string {
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

function createMemoryHost() {
  const storedSessions = new Map<string, { header: SessionHeaderData; events: SessionEventRecord[] }>();
  const storedImages = new Map<string, { ref: ImageAttachmentRefLike; data: Uint8Array }>();
  const storedFiles = new Map<string, { name: string; data: Uint8Array }>();
  const projectionSnapshots: Array<{ id: string; count: number }> = [];

  const persistence: HostSessionPersistence = {
    async open(id) {
      const rec = storedSessions.get(id);
      if (!rec) {
        const err = new Error(`not found: ${id}`);
        err.name = 'SessionPersistenceNotFoundError';
        throw err;
      }
      return {
        header: rec.header,
        async read() {
          return { events: rec.events };
        },
        async append(evs) {
          rec.events.push(...evs);
        },
        async flush() {},
        async close() {},
      } satisfies HostSessionHandle;
    },
    async create(header) {
      const rec = { header, events: [] as SessionEventRecord[] };
      storedSessions.set(header.id, rec);
      return {
        header,
        async read() {
          return { events: rec.events };
        },
        async append(evs) {
          rec.events.push(...evs);
        },
        async flush() {},
        async close() {},
      } satisfies HostSessionHandle;
    },
  };

  const attachments: HostAttachmentStore = {
    async readImage(ref) {
      const found = storedImages.get(ref.attachmentId);
      if (!found) {
        const err: any = new Error(`missing image ${ref.attachmentId}`);
        err.code = 'ATTACHMENT_NOT_FOUND';
        throw err;
      }
      return found;
    },
    async saveImage(input) {
      const id = shaId(input.data);
      const ref: ImageAttachmentRefLike = {
        attachmentId: id,
        mediaType: input.mediaType,
        bytes: input.data.byteLength,
        width: 16,
        height: 16,
        ...(input.name ? { name: input.name } : {}),
      };
      storedImages.set(id, { ref, data: new Uint8Array(input.data) });
      return ref;
    },
    async saveFile(input) {
      const id = shaId(input.data);
      const name = input.name ?? 'file';
      storedFiles.set(id, { name, data: new Uint8Array(input.data) });
      return { attachmentId: id, bytes: input.data.byteLength, name };
    },
  };

  const sessionQuery: HostSessionQueryEngine = {
    async traceSession(id) {
      const build = (parentId: string): any[] => {
        const children: any[] = [];
        for (const rec of storedSessions.values()) {
          if (rec.header.parentSession === parentId) {
            children.push({
              session: { header: rec.header },
              descendants: build(rec.header.id),
            });
          }
        }
        return children;
      };
      return { descendants: build(id) };
    },
  };

  return {
    storedSessions,
    storedImages,
    storedFiles,
    projectionSnapshots,
    persistence,
    attachments,
    sessionQuery,
    projectionCache: {
      coldSnapshot(header: SessionHeaderData, _offset: number, events: readonly SessionEventRecord[]) {
        projectionSnapshots.push({ id: header.id, count: events.length });
      },
    },
  };
}

const tempDirs: string[] = [];
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('end-to-end selective export -> native import roundtrip', () => {
  it('exports selected turns with custom title, filters unreferenced media & subagents, and natively imports into target workspace', async () => {
    const sourceHost = createMemoryHost();
    const imgA = await sourceHost.attachments.saveImage({ data: PNG_A, mediaType: 'image/png', name: 'turn1.png' });
    const imgB = await sourceHost.attachments.saveImage({ data: PNG_B, mediaType: 'image/png', name: 'turn2.png' });

    const rootId = 'session-source-root';
    const sub1Id = 'session-sub-turn1-aaaa';
    const sub2Id = 'session-sub-turn2-bbbb';
    const t0 = 1796476954000;

    // Seed source root session with 3 turns (Turn 1 uses imgA & sub1; Turn 2 uses imgB & sub2; Turn 3 text-only).
    const rootEvents: SessionEventRecord[] = [
      { type: 'permission/preset', seq: 0, time: t0, data: { preset: 'workspace-write' } },
      // Turn 1
      { type: 'turn/start', seq: 1, time: t0 + 10, data: { turn: 1 } },
      { type: 'step/start', seq: 2, time: t0 + 11, data: { turn: 1, step: 1 } },
      {
        type: 'system/message',
        seq: 3,
        time: t0 + 12,
        surfaceOp: 'append',
        data: { turn: 1, step: 1, message: { id: 'sys1', role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: 'System prompt' }] } },
      },
      {
        type: 'user/message',
        seq: 4,
        time: t0 + 13,
        surfaceOp: 'append',
        data: {
          id: 'u1',
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: 'Turn one task' }, { type: 'image', attachment: imgA }],
        },
      },
      { type: 'session/title', seq: 5, time: t0 + 14, data: { title: 'Original Root Title', messageSeqs: [4], source: { kind: 'fallback' } } },
      {
        type: 'assistant/message',
        seq: 6,
        time: t0 + 15,
        surfaceOp: 'append',
        data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' }, content: [{ type: 'text', text: `Delegated to ${sub1Id}` }] }, usage: { inputTokens: 10, outputTokens: 5 }, stream: [] },
      },
      { type: 'step/end', seq: 7, time: t0 + 16, data: { turn: 1, step: 1 } },
      { type: 'turn/end', seq: 8, time: t0 + 17, data: { turn: 1, reason: { kind: 'completed' } } },
      // Turn 2
      { type: 'turn/start', seq: 9, time: t0 + 20, data: { turn: 2 } },
      { type: 'step/start', seq: 10, time: t0 + 21, data: { turn: 2, step: 1 } },
      {
        type: 'user/message',
        seq: 11,
        time: t0 + 22,
        surfaceOp: 'append',
        data: {
          id: 'u2',
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: 'Turn two screenshot review' }, { type: 'image', attachment: imgB }],
        },
      },
      {
        type: 'assistant/message',
        seq: 12,
        time: t0 + 23,
        surfaceOp: 'append',
        data: { turn: 2, step: 1, message: { id: 'a2', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' }, content: [{ type: 'text', text: `Checked with ${sub2Id}` }] }, usage: { inputTokens: 15, outputTokens: 8 }, stream: [] },
      },
      { type: 'step/end', seq: 13, time: t0 + 24, data: { turn: 2, step: 1 } },
      { type: 'turn/end', seq: 14, time: t0 + 25, data: { turn: 2, reason: { kind: 'completed' } } },
      // Turn 3
      { type: 'turn/start', seq: 15, time: t0 + 30, data: { turn: 3 } },
      { type: 'step/start', seq: 16, time: t0 + 31, data: { turn: 3, step: 1 } },
      {
        type: 'user/message',
        seq: 17,
        time: t0 + 32,
        surfaceOp: 'append',
        data: { id: 'u3', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Turn three wrap-up' }] },
      },
      {
        type: 'assistant/message',
        seq: 18,
        time: t0 + 33,
        surfaceOp: 'append',
        data: { turn: 3, step: 1, message: { id: 'a3', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' }, content: [{ type: 'text', text: 'Done!' }] }, usage: { inputTokens: 10, outputTokens: 2 }, stream: [] },
      },
      { type: 'step/end', seq: 19, time: t0 + 34, data: { turn: 3, step: 1 } },
      { type: 'turn/end', seq: 20, time: t0 + 35, data: { turn: 3, reason: { kind: 'completed' } } },
    ];

    sourceHost.storedSessions.set(rootId, {
      header: { version: 4, id: rootId, createdAt: t0, cwd: '/machine-a/project', isSeeded: false, delegationDepth: 0 },
      events: rootEvents,
    });
    for (const sid of [sub1Id, sub2Id]) {
      sourceHost.storedSessions.set(sid, {
        header: { version: 4, id: sid, createdAt: t0 + 15, cwd: '/machine-a/project', parentSession: rootId, isSeeded: false, delegationDepth: 1 },
        events: [
          { type: 'turn/start', seq: 0, time: t0 + 16, data: { turn: 1 } },
          { type: 'user/message', seq: 1, time: t0 + 17, surfaceOp: 'append', data: { id: 'su1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: `Subtask for ${sid}` }] } },
          { type: 'turn/end', seq: 2, time: t0 + 18, data: { turn: 1, reason: { kind: 'completed' } } },
        ],
      });
    }

    // 1) Inspect stored session
    const inspected = await inspectStoredSession(
      {
        sessionPersistence: sourceHost.persistence,
        sessionQuery: sourceHost.sessionQuery,
        attachments: sourceHost.attachments,
        sessions: undefined,
      },
      rootId,
    );
    expect(inspected).toBeDefined();
    expect(inspected!.turns).toHaveLength(3);
    expect(inspected!.imageCount).toBe(2);
    expect(inspected!.subagentCount).toBe(2);

    // 2) Export ONLY turns 2-3 with a custom title via HTTP route
    const exportUrl = `http://localhost/api/dsh-share/export?sessionId=${encodeURIComponent(rootId)}&turns=2-3&title=${encodeURIComponent('精选两轮对话')}&includeDescendants=true`;
    const headRes = await handleExportRoute(
      {
        sessionPersistence: sourceHost.persistence,
        sessionQuery: sourceHost.sessionQuery,
        attachments: sourceHost.attachments,
        sessions: undefined,
      },
      new Request(exportUrl, { method: 'HEAD' }),
      DEFAULT_SHARE_SETTINGS,
    );
    expect(headRes.status).toBe(200);

    const getRes = await handleExportRoute(
      {
        sessionPersistence: sourceHost.persistence,
        sessionQuery: sourceHost.sessionQuery,
        attachments: sourceHost.attachments,
        sessions: undefined,
      },
      new Request(exportUrl, { method: 'GET' }),
      DEFAULT_SHARE_SETTINGS,
    );
    expect(getRes.status).toBe(200);
    const zipBytes = new Uint8Array(await getRes.arrayBuffer());

    // Verify exported ZIP contains ONLY imgB & sub2Id (not imgA or sub1Id!)
    const unpackedExport = unpackShareArchive(zipBytes);
    expect(unpackedExport.media).toHaveLength(1);
    expect(unpackedExport.media[0]!.parsed.attachmentId).toBe(imgB.attachmentId);
    expect(unpackedExport.subagents).toHaveLength(1);
    expect(unpackedExport.subagents[0]!.log.header.id).toBe(sub2Id);
    expect(extractLatestTitle(unpackedExport.root.events)).toBe('精选两轮对话');

    // 3) Import the exported ZIP into a BRAND-NEW target host & workspace
    const targetHost = createMemoryHost();
    const targetDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-share-ws-'));
    tempDirs.push(targetDir);
    const attachedIds: string[] = [];
    const targetWorkspace: HostWorkspace = {
      id: 'ws-target-1',
      path: targetDir,
      title: 'Target Project',
      async attachSession(id) {
        attachedIds.push(id);
      },
    };

    const route = createImportUploadRoute({
      claim: () => ({ signal: new AbortController().signal, release() {} }),
      resolveWorkspace: (id) => (id === targetWorkspace.id ? targetWorkspace : undefined),
      createDeps: () => ({
        persistence: targetHost.persistence,
        projectionCache: targetHost.projectionCache,
        attachments: targetHost.attachments,
        workspaceRegistered: (id) => id === targetWorkspace.id,
      }),
    });

    const uploadRes = await route(
      new Request(`http://localhost/api/dsh-share/import?workspaceId=${targetWorkspace.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: zipBytes,
      }),
    );
    expect(uploadRes.status).toBe(200);
    const ndjsonLines = (await uploadRes.text())
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    const outcomeLine = ndjsonLines.find((l) => l.type === 'outcome');
    expect(outcomeLine?.outcome?.ok, JSON.stringify(outcomeLine)).toBe(true);

    const imported = outcomeLine.outcome.value;
    expect(imported.title).toBe('精选两轮对话');
    expect(imported.turnCount).toBe(2);
    expect(imported.subagentCount).toBe(1);
    expect(imported.importedImages).toBe(1);

    // Only root session is attached to the sidebar workspace; subagent is linked via parentSession!
    expect(attachedIds).toEqual([imported.sessionId]);
    expect(targetHost.storedSessions.size).toBe(2);
    expect(targetHost.projectionSnapshots).toHaveLength(2);

    const storedRoot = targetHost.storedSessions.get(imported.sessionId)!;
    expect(storedRoot.header.cwd).toBe(targetDir);
    expect(storedRoot.header.id).not.toBe(rootId);

    const storedSub = [...targetHost.storedSessions.values()].find((s) => s.header.parentSession === imported.sessionId);
    expect(storedSub).toBeDefined();
    expect(storedSub!.header.id).not.toBe(sub2Id);
    // Parent assistant message was remapped to reference the newly minted subagent ID!
    const assistantText = JSON.stringify(storedRoot.events);
    expect(assistantText).toContain(storedSub!.header.id);
    expect(assistantText).not.toContain(sub2Id);
  });

  it('imports a ZIP directly via importSessionArchive with an import-time title override', async () => {
    const targetHost = createMemoryHost();
    const targetDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-share-ws2-'));
    tempDirs.push(targetDir);
    const attached: string[] = [];
    const ws: HostWorkspace = {
      id: 'ws-2',
      path: targetDir,
      async attachSession(id) {
        attached.push(id);
      },
    };

    const zipBytes = packShareArchiveSync([
      {
        path: SESSION_LOG_FILENAME,
        content: serializeSessionJsonl(
          { type: 'session', version: 4, id: 'old-id', createdAt: 1700000000000, cwd: '/old', isSeeded: false, delegationDepth: 0 },
          [
            { type: 'turn/start', seq: 0, time: 1700000000100, data: { turn: 1 } },
            { type: 'user/message', seq: 1, time: 1700000000200, surfaceOp: 'append', data: { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Hi' }] } },
            { type: 'turn/end', seq: 2, time: 1700000000300, data: { turn: 1, reason: { kind: 'completed' } } },
          ],
        ),
      },
    ]);

    const res = await importSessionArchive(
      {
        persistence: targetHost.persistence,
        projectionCache: targetHost.projectionCache,
        attachments: targetHost.attachments,
        workspaceRegistered: () => true,
      },
      { bytes: zipBytes, workspace: ws, customTitle: '导入时改的新标题' },
      new AbortController().signal,
    );
    expect(res.title).toBe('导入时改的新标题');
    expect(attached).toEqual([res.sessionId]);
  });
});
