import { describe, expect, it } from 'vitest';
import { packShareArchiveSync, previewShareArchive, ShareArchiveError, unpackShareArchive } from '../src/core/archive.js';
import {
  collectEventsAttachmentRefs,
  fileEntryPath,
  mediaEntryPath,
  parseFileEntryPath,
  parseMediaEntryPath,
  remapSessionIdsInValue,
  rewriteEventsAttachmentRefs,
} from '../src/core/attachments.js';
import { serializeSessionJsonl, SESSION_LOG_FILENAME } from '../src/core/jsonl.js';
import type { FileAttachmentRefLike, ImageAttachmentRefLike, SessionEventRecord, SessionHeaderData } from '../src/core/types.js';

const PNG_1X1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

describe('attachments & entry paths', () => {
  it('parses Windows-unsafe colon media entry names and nested file entry paths in memory', () => {
    const imgRef: ImageAttachmentRefLike = {
      attachmentId: 'sha256:3eebaed811578ca7b7d2ee890b8ee50c3d85b0c13c6f216ac371a089165287b6',
      mediaType: 'image/png',
      bytes: 16,
      width: 1,
      height: 1,
      name: 'clip.png',
    };
    const mPath = mediaEntryPath(imgRef);
    expect(mPath).toBe('media/sha256:3eebaed811578ca7b7d2ee890b8ee50c3d85b0c13c6f216ac371a089165287b6.png');
    expect(parseMediaEntryPath(mPath)).toEqual({
      attachmentId: imgRef.attachmentId,
      mediaType: 'image/png',
      ext: 'png',
    });

    const fRef: FileAttachmentRefLike = {
      attachmentId: 'sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      bytes: 42,
      name: 'report.pdf',
    };
    const fPath = fileEntryPath(fRef);
    expect(fPath).toBe('files/ab/abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789/report.pdf');
    expect(parseFileEntryPath(fPath)).toEqual({
      digest: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
      attachmentId: fRef.attachmentId,
      name: 'report.pdf',
    });
  });

  it('collects and rewrites attachment refs and remaps subagent IDs cleanly', () => {
    const events: SessionEventRecord[] = [
      {
        type: 'user/message',
        seq: 0,
        time: 1000,
        surfaceOp: 'append',
        data: {
          id: 'u1',
          role: 'user',
          source: { kind: 'user' },
          content: [
            { type: 'text', text: 'check image' },
            {
              type: 'image',
              attachment: {
                attachmentId: 'sha256:old_img',
                mediaType: 'image/png',
                name: 'pic.png',
              },
            },
            {
              type: 'file',
              attachment: {
                attachmentId: 'sha256:old_file',
                name: 'notes.txt',
              },
            },
          ],
        },
      },
    ];

    const refs = collectEventsAttachmentRefs(events);
    expect(refs.images.has('sha256:old_img')).toBe(true);
    expect(refs.files.has('sha256:old_file\u0000notes.txt')).toBe(true);

    const rewritten = rewriteEventsAttachmentRefs(
      events,
      new Map([['sha256:old_img', { attachmentId: 'sha256:new_img', mediaType: 'image/png', bytes: 16, width: 1, height: 1 }]]),
      new Map([['sha256:old_file\u0000notes.txt', { attachmentId: 'sha256:new_file', bytes: 10, name: 'notes.txt' }]]),
    );
    const content = (rewritten[0]!.data as any).content;
    expect(content[1].attachment.attachmentId).toBe('sha256:new_img');
    expect(content[1].attachment.name).toBe('pic.png');
    expect(content[2].attachment.attachmentId).toBe('sha256:new_file');

    const remapped = remapSessionIdsInValue(
      { childSessionId: 'session-sub-old-1234', note: 'spawned session-sub-old-1234' },
      new Map([['session-sub-old-1234', 'session-sub-new-9999']]),
    );
    expect(remapped).toEqual({
      childSessionId: 'session-sub-new-9999',
      note: 'spawned session-sub-new-9999',
    });
  });
});

describe('archive pack, preview, and unpack', () => {
  const rootHeader: SessionHeaderData = {
    type: 'session',
    version: 4,
    id: 'session-root-1',
    createdAt: 1796476954000,
    cwd: '/tmp/a',
    isSeeded: false,
    delegationDepth: 0,
  };
  const rootEvents: SessionEventRecord[] = [
    { type: 'turn/start', seq: 0, time: 1796476954100, data: { turn: 1 } },
    {
      type: 'user/message',
      seq: 1,
      time: 1796476954200,
      surfaceOp: 'append',
      data: {
        id: 'u1',
        role: 'user',
        source: { kind: 'user' },
        content: [
          { type: 'text', text: 'hello' },
          {
            type: 'image',
            attachment: {
              attachmentId: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
              mediaType: 'image/png',
            },
          },
        ],
      },
    },
    { type: 'session/title', seq: 2, time: 1796476954300, data: { title: 'Hello Archive', messageSeqs: [1], source: { kind: 'fallback' } } },
    { type: 'turn/end', seq: 3, time: 1796476954400, data: { turn: 1, reason: { kind: 'completed' } } },
  ];

  const subHeader: SessionHeaderData = {
    type: 'session',
    version: 4,
    id: 'session-sub-1',
    createdAt: 1796476954250,
    cwd: '/tmp/a',
    parentSession: 'session-root-1',
    isSeeded: false,
    delegationDepth: 1,
  };
  const subEvents: SessionEventRecord[] = [
    { type: 'turn/start', seq: 0, time: 1796476954260, data: { turn: 1 } },
    { type: 'turn/end', seq: 1, time: 1796476954270, data: { turn: 1, reason: { kind: 'completed' } } },
  ];

  it('packs, previews, and unpacks ZIP archives with media, subagents, and missing-attachments report', () => {
    const zipBytes = packShareArchiveSync([
      { path: SESSION_LOG_FILENAME, content: serializeSessionJsonl(rootHeader, rootEvents) },
      { path: `subagents/session-sub-1/${SESSION_LOG_FILENAME}`, content: serializeSessionJsonl(subHeader, subEvents) },
      { path: 'media/sha256:1111111111111111111111111111111111111111111111111111111111111111.png', content: PNG_1X1 },
      { path: 'attachments-missing.txt', content: 'media/sha256:missing.png\tnot found\n' },
    ]);

    const preview = previewShareArchive(zipBytes, 'dsh-session-root-1.zip');
    expect(preview.format).toBe('zip');
    expect(preview.title).toBe('Hello Archive');
    expect(preview.turns).toHaveLength(1);
    expect(preview.imageCount).toBe(1);
    expect(preview.subagentCount).toBe(1);
    expect(preview.missingAttachments).toHaveLength(1);

    const unpacked = unpackShareArchive(zipBytes);
    expect(unpacked.root.header.id).toBe('session-root-1');
    expect(unpacked.subagents).toHaveLength(1);
    expect(unpacked.media).toHaveLength(1);
    expect(unpacked.media[0]!.data).toEqual(PNG_1X1);
  });

  it('supports standalone session.v4.jsonl import and rejects invalid archives', () => {
    const jsonlBytes = new TextEncoder().encode(serializeSessionJsonl(rootHeader, rootEvents));
    const unpacked = unpackShareArchive(jsonlBytes);
    expect(unpacked.format).toBe('jsonl');
    expect(unpacked.root.header.id).toBe('session-root-1');

    expect(() => unpackShareArchive(new Uint8Array(0))).toThrow(ShareArchiveError);
    expect(() => unpackShareArchive(new TextEncoder().encode('not-json'))).toThrow(ShareArchiveError);
  });
});
