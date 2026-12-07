import type { FileAttachmentRefLike, ImageAttachmentRefLike, SessionEventRecord } from './types.js';

export const MEDIA_TYPE_EXTENSIONS: Record<ImageAttachmentRefLike['mediaType'], string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export const EXTENSION_MEDIA_TYPES: Record<string, ImageAttachmentRefLike['mediaType']> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Zip entry path for an image attachment — exact parity with `dsh-session-log-export`. */
export function mediaEntryPath(ref: ImageAttachmentRefLike): string {
  const ext = MEDIA_TYPE_EXTENSIONS[ref.mediaType] ?? 'png';
  return `media/${String(ref.attachmentId)}.${ext}`;
}

/** Zip entry path for a generic file attachment — exact parity with `dsh-session-log-export`. */
export function fileEntryPath(ref: FileAttachmentRefLike): string {
  const digest = String(ref.attachmentId).replace(/^sha256:/u, '');
  const safe = ref.name.replace(/[\\/\u0000-\u001f\u007f]/gu, '_');
  const safeName = safe === '.' || safe === '..' || safe === '' ? 'file' : safe;
  return `files/${digest.slice(0, 2)}/${digest}/${safeName}`;
}

export interface ParsedMediaEntry {
  readonly attachmentId: string;
  readonly mediaType: ImageAttachmentRefLike['mediaType'];
  readonly ext: string;
}

/**
 * Parse a `media/<attachmentId>.<ext>` ZIP entry path in memory.
 * Handles colons in `sha256:...` cleanly (never touches host filesystem paths).
 */
export function parseMediaEntryPath(entryPath: string): ParsedMediaEntry | null {
  const normalized = entryPath.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!normalized.startsWith('media/')) return null;
  const filename = normalized.slice('media/'.length);
  if (!filename || filename.includes('/')) return null;
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot >= filename.length - 1) return null;
  const attachmentId = filename.slice(0, dot);
  const ext = filename.slice(dot + 1).toLowerCase();
  const mediaType = EXTENSION_MEDIA_TYPES[ext];
  if (!mediaType) return null;
  return { attachmentId, mediaType, ext };
}

export interface ParsedFileEntry {
  readonly digest: string;
  readonly attachmentId: string;
  readonly name: string;
}

/** Parse a `files/<prefix>/<digest>/<name>` ZIP entry path in memory. */
export function parseFileEntryPath(entryPath: string): ParsedFileEntry | null {
  const normalized = entryPath.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!normalized.startsWith('files/')) return null;
  const parts = normalized.split('/');
  if (parts.length < 4) return null;
  const digest = parts[2] ?? '';
  const name = parts.slice(3).join('/');
  if (!digest || !name) return null;
  const attachmentId = digest.startsWith('sha256:') ? digest : `sha256:${digest}`;
  return { digest, attachmentId, name };
}

function collectFromContentArray(
  content: unknown,
  images: Map<string, ImageAttachmentRefLike>,
  files: Map<string, FileAttachmentRefLike>,
): void {
  if (!Array.isArray(content)) return;
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block['type'] === 'image' && isRecord(block['attachment'])) {
      const ref = block['attachment'] as unknown as ImageAttachmentRefLike;
      if (typeof ref.attachmentId === 'string' && ref.attachmentId.length > 0) {
        images.set(ref.attachmentId, ref);
      }
    } else if (block['type'] === 'file' && isRecord(block['attachment'])) {
      const ref = block['attachment'] as unknown as FileAttachmentRefLike;
      if (typeof ref.attachmentId === 'string' && ref.attachmentId.length > 0 && typeof ref.name === 'string') {
        files.set(`${ref.attachmentId}\u0000${ref.name}`, ref);
      }
    }
  }
}

/** Collect all image and file attachment refs referenced by a single V4 session event. */
export function collectEventAttachmentRefs(
  event: SessionEventRecord,
  images: Map<string, ImageAttachmentRefLike>,
  files: Map<string, FileAttachmentRefLike>,
): void {
  const data = event.data;
  if (!isRecord(data)) return;
  switch (event.type) {
    case 'user/message':
    case 'tool/ptc-dispatch':
      collectFromContentArray(data['content'], images, files);
      return;
    case 'system/message':
    case 'developer/message':
    case 'tool/result':
    case 'team/message/queued':
      if (isRecord(data['message'])) collectFromContentArray(data['message']['content'], images, files);
      return;
    case 'agent/inbox/spliced': {
      const inserted = data['inserted'];
      if (Array.isArray(inserted)) {
        for (const msg of inserted) {
          if (isRecord(msg)) collectFromContentArray(msg['content'], images, files);
        }
      }
      return;
    }
    case 'compaction/summary':
      collectFromContentArray(data['summary'], images, files);
      collectFromContentArray(data['rawOutput'], images, files);
      return;
    case 'assistant/message':
      if (isRecord(data['message'])) collectFromContentArray(data['message']['content'], images, files);
      break;
    case 'assistant/attempt':
      break;
    default:
      return;
  }
  const stream = data['stream'];
  if (Array.isArray(stream)) {
    for (const record of stream) {
      if (isRecord(record) && record['type'] === 'chunk' && isRecord(record['chunk']) && record['chunk']['type'] === 'block-end') {
        collectFromContentArray([record['chunk']['block']], images, files);
      }
    }
  }
}

/** Collect all distinct image and file attachment refs across a list of events. */
export function collectEventsAttachmentRefs(events: readonly SessionEventRecord[]): {
  readonly images: Map<string, ImageAttachmentRefLike>;
  readonly files: Map<string, FileAttachmentRefLike>;
} {
  const images = new Map<string, ImageAttachmentRefLike>();
  const files = new Map<string, FileAttachmentRefLike>();
  for (const event of events) {
    collectEventAttachmentRefs(event, images, files);
  }
  return { images, files };
}

function rewriteContentArray(
  content: unknown,
  imageMap: ReadonlyMap<string, ImageAttachmentRefLike>,
  fileMap: ReadonlyMap<string, FileAttachmentRefLike>,
): unknown {
  if (!Array.isArray(content)) return content;
  let changed = false;
  const next = content.map((block) => {
    if (!isRecord(block)) return block;
    if (block['type'] === 'image' && isRecord(block['attachment'])) {
      const oldRef = block['attachment'] as unknown as ImageAttachmentRefLike;
      const mapped = typeof oldRef.attachmentId === 'string' ? imageMap.get(oldRef.attachmentId) : undefined;
      if (!mapped) return block;
      changed = true;
      const merged: Record<string, unknown> = { ...mapped };
      if (oldRef.name !== undefined && merged['name'] === undefined) merged['name'] = oldRef.name;
      if (oldRef.originalDimensions !== undefined && merged['originalDimensions'] === undefined) {
        merged['originalDimensions'] = oldRef.originalDimensions;
      }
      return { ...block, attachment: merged };
    }
    if (block['type'] === 'file' && isRecord(block['attachment'])) {
      const oldRef = block['attachment'] as unknown as FileAttachmentRefLike;
      const keyExact = `${String(oldRef.attachmentId)}\u0000${String(oldRef.name ?? '')}`;
      const mapped = fileMap.get(keyExact) ?? fileMap.get(String(oldRef.attachmentId));
      if (!mapped) return block;
      changed = true;
      return { ...block, attachment: { ...mapped, name: oldRef.name ?? mapped.name } };
    }
    return block;
  });
  return changed ? next : content;
}

/**
 * Rewrite all attachment references in cloned events using stored attachment ref maps
 * (keyed by original `attachmentId` for images, and `attachmentId\0name` or `attachmentId` for files).
 */
export function rewriteEventsAttachmentRefs(
  events: readonly SessionEventRecord[],
  imageMap: ReadonlyMap<string, ImageAttachmentRefLike>,
  fileMap: ReadonlyMap<string, FileAttachmentRefLike>,
): SessionEventRecord[] {
  if (imageMap.size === 0 && fileMap.size === 0) {
    return events.map((e) => structuredClone(e));
  }
  return events.map((event) => {
    const clone = structuredClone(event) as { -readonly [K in keyof SessionEventRecord]: SessionEventRecord[K] };
    const data = clone.data;
    if (!isRecord(data)) return clone;
    switch (clone.type) {
      case 'user/message':
      case 'tool/ptc-dispatch':
        data['content'] = rewriteContentArray(data['content'], imageMap, fileMap);
        return clone;
      case 'system/message':
      case 'developer/message':
      case 'tool/result':
      case 'team/message/queued':
        if (isRecord(data['message'])) {
          data['message']['content'] = rewriteContentArray(data['message']['content'], imageMap, fileMap);
        }
        return clone;
      case 'agent/inbox/spliced':
        if (Array.isArray(data['inserted'])) {
          for (const msg of data['inserted']) {
            if (isRecord(msg)) msg['content'] = rewriteContentArray(msg['content'], imageMap, fileMap);
          }
        }
        return clone;
      case 'compaction/summary':
        data['summary'] = rewriteContentArray(data['summary'], imageMap, fileMap);
        data['rawOutput'] = rewriteContentArray(data['rawOutput'], imageMap, fileMap);
        return clone;
      case 'assistant/message':
        if (isRecord(data['message'])) {
          data['message']['content'] = rewriteContentArray(data['message']['content'], imageMap, fileMap);
        }
        break;
      case 'assistant/attempt':
        break;
      default:
        return clone;
    }
    if (Array.isArray(data['stream'])) {
      for (const record of data['stream']) {
        if (isRecord(record) && record['type'] === 'chunk' && isRecord(record['chunk']) && record['chunk']['type'] === 'block-end') {
          const rewritten = rewriteContentArray([record['chunk']['block']], imageMap, fileMap);
          if (Array.isArray(rewritten) && rewritten.length > 0) {
            record['chunk']['block'] = rewritten[0];
          }
        }
      }
    }
    return clone;
  });
}

/**
 * Recursively remap exact session IDs (used when importing a session tree with subagents so
 * tool results, subagent descriptors, and team/workflow records point to the newly minted IDs).
 */
export function remapSessionIdsInValue<T>(value: T, sessionIdMap: ReadonlyMap<string, string>): T {
  if (sessionIdMap.size === 0 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    const exact = sessionIdMap.get(value);
    if (exact !== undefined) return exact as unknown as T;
    let updated: string = value;
    for (const [oldId, newId] of sessionIdMap) {
      if (oldId.length >= 8 && updated.includes(oldId)) {
        updated = updated.replaceAll(oldId, newId);
      }
    }
    return updated as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapSessionIdsInValue(item, sessionIdMap)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = remapSessionIdsInValue(v, sessionIdMap);
    }
    return out as T;
  }
  return value;
}

/** Check whether any event in `events` mentions `candidateId` anywhere in its serialized JSON. */
export function eventsMentionSessionId(events: readonly SessionEventRecord[], candidateId: string): boolean {
  if (!candidateId) return false;
  for (const event of events) {
    if (JSON.stringify(event.data).includes(candidateId)) return true;
  }
  return false;
}
