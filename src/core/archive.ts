import { unzipSync, zipSync, type Unzipped } from 'fflate';
import {
  collectEventsAttachmentRefs,
  parseFileEntryPath,
  parseMediaEntryPath,
  type ParsedFileEntry,
  type ParsedMediaEntry,
} from './attachments.js';
import { extractLatestTitle, parseSessionJsonl, SessionLogParseError } from './jsonl.js';
import { segmentSessionEvents } from './turns.js';
import {
  DEFAULT_COMPRESSION_LEVEL,
  DEFAULT_MAX_ENTRY_BYTES,
  type ArchivePreviewResult,
  type ParsedSessionLog,
  type ShareCompressionLevel,
} from './types.js';

export class ShareArchiveError extends Error {
  constructor(
    readonly reason: 'invalid-archive' | 'unsupported-version' | 'too-large' | 'invalid-session',
    message: string,
  ) {
    super(message);
    this.name = 'ShareArchiveError';
  }
}

export interface UnpackedMediaEntry {
  readonly path: string;
  readonly parsed: ParsedMediaEntry;
  readonly data: Uint8Array;
}

export interface UnpackedFileEntry {
  readonly path: string;
  readonly parsed: ParsedFileEntry;
  readonly data: Uint8Array;
}

export interface UnpackedSubagentLog {
  readonly path: string;
  readonly segment: string;
  readonly log: ParsedSessionLog;
}

export interface UnpackedShareArchive {
  readonly format: 'zip' | 'jsonl';
  readonly root: ParsedSessionLog;
  readonly subagents: readonly UnpackedSubagentLog[];
  readonly media: readonly UnpackedMediaEntry[];
  readonly files: readonly UnpackedFileEntry[];
  readonly missingAttachments: readonly string[];
}

const decoder = new TextDecoder('utf-8', { fatal: false });
const encoder = new TextEncoder();

/** Detect whether bytes begin with a ZIP local-file-header signature (`PK\x03\x04` or `PK\x05\x06`). */
export function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4
    && bytes[0] === 0x50
    && bytes[1] === 0x4b
    && ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));
}

function normalizeEntryPath(rawPath: string): string {
  return rawPath.replaceAll('\\', '/').replace(/^\.\//, '');
}

const ROOT_LOG_RE = /^session(?:\.v(\d+))?\.jsonl$/i;
const SUBAGENT_LOG_RE = /^subagents\/([^/]+)\/session(?:\.v(\d+))?\.jsonl$/i;

function findRootLogKey(entries: Unzipped): string | undefined {
  // Prefer canonical root `session.v4.jsonl`, then any `session*.jsonl` at root,
  // then single nested directory wrapper `<dir>/session*.jsonl` (in case a user re-zipped a folder).
  const keys = Object.keys(entries);
  const direct = keys.filter((k) => ROOT_LOG_RE.test(normalizeEntryPath(k)));
  if (direct.length > 0) {
    return direct.find((k) => normalizeEntryPath(k).toLowerCase() === 'session.v4.jsonl') ?? direct[0];
  }
  // Fallback: single top-level folder wrapping `session.v4.jsonl`
  const wrapped = keys.filter((k) => {
    const parts = normalizeEntryPath(k).split('/');
    return parts.length === 2 && ROOT_LOG_RE.test(parts[1] ?? '');
  });
  if (wrapped.length === 1) return wrapped[0];
  return undefined;
}

function stripWrapperPrefix(entryPath: string, wrapperPrefix: string): string {
  const norm = normalizeEntryPath(entryPath);
  if (wrapperPrefix && norm.startsWith(wrapperPrefix)) {
    return norm.slice(wrapperPrefix.length);
  }
  return norm;
}

function parseJsonlBytes(bytes: Uint8Array, label: string): ParsedSessionLog {
  try {
    const log = parseSessionJsonl(decoder.decode(bytes));
    if (log.header.version !== 4) {
      throw new ShareArchiveError(
        'unsupported-version',
        `${label} uses session format v${log.header.version}; only DSH v4 session logs are supported.`,
      );
    }
    return log;
  } catch (error) {
    if (error instanceof ShareArchiveError) throw error;
    if (error instanceof SessionLogParseError) {
      throw new ShareArchiveError('invalid-session', `${label}: ${error.message}`);
    }
    throw new ShareArchiveError('invalid-session', `${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Unpack a DSH session log ZIP archive (or standalone `.jsonl` file) completely in memory.
 * Never writes raw ZIP entry names to disk, avoiding Windows NTFS colon restrictions on `media/sha256:....png`.
 */
export function unpackShareArchive(
  bytes: Uint8Array,
  options?: { maxEntryBytes?: number },
): UnpackedShareArchive {
  const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
  if (bytes.byteLength === 0) {
    throw new ShareArchiveError('invalid-archive', 'The uploaded file is empty.');
  }

  if (!isZipBytes(bytes)) {
    // Allow standalone `session.v4.jsonl` files as a convenience.
    if (bytes.byteLength > maxEntryBytes) {
      throw new ShareArchiveError('too-large', `The session log exceeds the ${maxEntryBytes}-byte entry limit.`);
    }
    const root = parseJsonlBytes(bytes, 'session.v4.jsonl');
    return {
      format: 'jsonl',
      root,
      subagents: [],
      media: [],
      files: [],
      missingAttachments: [],
    };
  }

  let unzipped: Unzipped;
  try {
    unzipped = unzipSync(bytes, {
      filter(file) {
        if (file.originalSize > maxEntryBytes) {
          throw new ShareArchiveError(
            'too-large',
            `Archive entry "${file.name}" (${file.originalSize} bytes) exceeds the ${maxEntryBytes}-byte limit.`,
          );
        }
        return !file.name.endsWith('/');
      },
    });
  } catch (error) {
    if (error instanceof ShareArchiveError) throw error;
    throw new ShareArchiveError(
      'invalid-archive',
      `Unable to read ZIP archive: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const rootKey = findRootLogKey(unzipped);
  if (!rootKey) {
    throw new ShareArchiveError(
      'invalid-archive',
      'No DSH session log (session.v4.jsonl) was found inside the ZIP archive.',
    );
  }

  const normalizedRoot = normalizeEntryPath(rootKey);
  const slashIdx = normalizedRoot.lastIndexOf('/');
  const wrapperPrefix = slashIdx >= 0 ? normalizedRoot.slice(0, slashIdx + 1) : '';

  const root = parseJsonlBytes(unzipped[rootKey]!, normalizedRoot);
  const subagents: UnpackedSubagentLog[] = [];
  const media: UnpackedMediaEntry[] = [];
  const files: UnpackedFileEntry[] = [];
  const missingAttachments: string[] = [];

  for (const [rawKey, entryData] of Object.entries(unzipped)) {
    if (rawKey === rootKey) continue;
    const rel = stripWrapperPrefix(rawKey, wrapperPrefix);
    if (!rel || rel.startsWith('__MACOSX/')) continue;

    if (rel === 'attachments-missing.txt') {
      const text = decoder.decode(entryData);
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) missingAttachments.push(trimmed);
      }
      continue;
    }

    const subMatch = SUBAGENT_LOG_RE.exec(rel);
    if (subMatch) {
      const segment = subMatch[1]!;
      const log = parseJsonlBytes(entryData, rel);
      subagents.push({ path: rel, segment, log });
      continue;
    }

    const parsedMedia = parseMediaEntryPath(rel);
    if (parsedMedia) {
      media.push({ path: rel, parsed: parsedMedia, data: entryData });
      continue;
    }

    const parsedFile = parseFileEntryPath(rel);
    if (parsedFile) {
      files.push({ path: rel, parsed: parsedFile, data: entryData });
    }
  }

  return {
    format: 'zip',
    root,
    subagents,
    media,
    files,
    missingAttachments,
  };
}

/**
 * Fast client- or host-side archive preview: only inflates JSONL + `attachments-missing.txt`
 * entries so even large multi-hundred-MB archives preview almost instantaneously without
 * decompressing binary media/file blobs.
 */
export function previewShareArchive(
  bytes: Uint8Array,
  filename: string,
  options?: { maxEntryBytes?: number },
): ArchivePreviewResult {
  const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
  if (bytes.byteLength === 0) {
    throw new ShareArchiveError('invalid-archive', 'The selected file is empty.');
  }

  if (!isZipBytes(bytes)) {
    const root = parseJsonlBytes(bytes, filename);
    const segmented = segmentSessionEvents(root.events);
    const refs = collectEventsAttachmentRefs(root.events);
    const originalTitle = extractLatestTitle(root.events);
    const fallback = segmented.turns[0]?.summary.promptPreview ?? root.header.id;
    return {
      format: 'jsonl',
      filename,
      bytes: bytes.byteLength,
      originalSessionId: root.header.id,
      title: originalTitle ?? fallback,
      originalTitle,
      createdAt: root.header.createdAt,
      cwd: root.header.cwd ?? null,
      totalEvents: root.events.length,
      turns: segmented.turns.map((t) => t.summary),
      imageCount: refs.images.size,
      fileCount: refs.files.size,
      subagentCount: 0,
      missingAttachments: [],
    };
  }

  let subagentEntryCount = 0;
  let mediaEntryCount = 0;
  let fileEntryCount = 0;
  let unzipped: Unzipped;
  try {
    unzipped = unzipSync(bytes, {
      filter(file) {
        if (file.name.endsWith('/')) return false;
        const norm = normalizeEntryPath(file.name);
        if (norm.startsWith('__MACOSX/')) return false;
        if (norm.toLowerCase().endsWith('.jsonl') || norm.endsWith('attachments-missing.txt')) {
          if (file.originalSize > maxEntryBytes) {
            throw new ShareArchiveError('too-large', `Entry "${file.name}" exceeds size limit.`);
          }
          if (SUBAGENT_LOG_RE.test(norm) || /\/subagents\/[^/]+\/session(?:\.v\d+)?\.jsonl$/i.test(norm)) {
            subagentEntryCount += 1;
          }
          return true;
        }
        if (/(?:^|\/)media\/[^/]+\.[a-z0-9]+$/i.test(norm)) mediaEntryCount += 1;
        else if (/(?:^|\/)files\/[^/]+\/[^/]+\/.+$/i.test(norm)) fileEntryCount += 1;
        return false;
      },
    });
  } catch (error) {
    if (error instanceof ShareArchiveError) throw error;
    throw new ShareArchiveError(
      'invalid-archive',
      `Unable to read ZIP archive: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const rootKey = findRootLogKey(unzipped);
  if (!rootKey) {
    throw new ShareArchiveError('invalid-archive', 'No DSH session log (session.v4.jsonl) was found inside the ZIP archive.');
  }

  const root = parseJsonlBytes(unzipped[rootKey]!, normalizeEntryPath(rootKey));
  const segmented = segmentSessionEvents(root.events);
  const refs = collectEventsAttachmentRefs(root.events);
  const originalTitle = extractLatestTitle(root.events);
  const fallback = segmented.turns[0]?.summary.promptPreview ?? root.header.id;

  const missingAttachments: string[] = [];
  for (const [k, data] of Object.entries(unzipped)) {
    if (normalizeEntryPath(k).endsWith('attachments-missing.txt')) {
      for (const line of decoder.decode(data).split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) missingAttachments.push(trimmed);
      }
    }
  }

  return {
    format: 'zip',
    filename,
    bytes: bytes.byteLength,
    originalSessionId: root.header.id,
    title: originalTitle ?? fallback,
    originalTitle,
    createdAt: root.header.createdAt,
    cwd: root.header.cwd ?? null,
    totalEvents: root.events.length,
    turns: segmented.turns.map((t) => t.summary),
    imageCount: Math.max(mediaEntryCount, refs.images.size),
    fileCount: Math.max(fileEntryCount, refs.files.size),
    subagentCount: subagentEntryCount,
    missingAttachments,
  };
}

/** Build a ZIP archive synchronously from a map of path -> string | Uint8Array (handy for tests & small packs). */
export function packShareArchiveSync(
  entries: ReadonlyArray<{ readonly path: string; readonly content: string | Uint8Array }>,
  compressionLevel: ShareCompressionLevel = DEFAULT_COMPRESSION_LEVEL,
): Uint8Array {
  const input: Record<string, Uint8Array> = {};
  for (const entry of entries) {
    input[entry.path] = typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
  }
  return zipSync(input, { level: compressionLevel });
}
