import { DEFAULT_MAX_TITLE_BYTES, type ParsedSessionLog, type SessionEventRecord, type SessionHeaderData } from './types.js';

export const SESSION_FORMAT_VERSION = 4;
export const SESSION_LOG_FILENAME = `session.v${SESSION_FORMAT_VERSION}.jsonl`;

export class SessionLogParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionLogParseError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalize a session title identically to DSH's `session-title` service:
 * collapse whitespace, trim, and bound UTF-8 byte length cleanly at code-point boundaries.
 */
export function normalizeTitle(raw: string, maxBytes: number = DEFAULT_MAX_TITLE_BYTES): string | null {
  const collapsed = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;
  const encoder = new TextEncoder();
  if (encoder.encode(collapsed).byteLength <= maxBytes) return collapsed;
  let out = '';
  let used = 0;
  for (const ch of collapsed) {
    const size = encoder.encode(ch).byteLength;
    if (used + size > maxBytes) break;
    out += ch;
    used += size;
  }
  const trimmed = out.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Parse a canonical DSH `session.v4.jsonl` text into header + event array.
 */
export function parseSessionJsonl(text: string): ParsedSessionLog {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rawLines = clean.split(/\r?\n/);
  let header: SessionHeaderData | undefined;
  const events: SessionEventRecord[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]?.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      throw new SessionLogParseError(
        `Invalid JSON at line ${i + 1}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!isRecord(parsed)) {
      throw new SessionLogParseError(`Expected JSON object at line ${i + 1}`);
    }

    if (header === undefined) {
      if (parsed['type'] !== 'session') {
        throw new SessionLogParseError(`First non-empty line must be a session header (type: "session"), got "${String(parsed['type'])}"`);
      }
      const version = parsed['version'];
      const id = parsed['id'];
      const createdAt = parsed['createdAt'];
      if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
        throw new SessionLogParseError(`Invalid session header version: ${String(version)}`);
      }
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new SessionLogParseError('Session header is missing a valid id');
      }
      if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
        throw new SessionLogParseError('Session header is missing a valid createdAt timestamp');
      }
      header = {
        type: 'session',
        version,
        id,
        createdAt: Math.trunc(createdAt),
        ...(typeof parsed['cwd'] === 'string' ? { cwd: parsed['cwd'] } : {}),
        ...(typeof parsed['parentSession'] === 'string' ? { parentSession: parsed['parentSession'] } : {}),
        isSeeded: parsed['isSeeded'] === true,
        ...(typeof parsed['origin'] === 'string' ? { origin: parsed['origin'] } : {}),
        delegationDepth: typeof parsed['delegationDepth'] === 'number' && Number.isInteger(parsed['delegationDepth'])
          ? parsed['delegationDepth']
          : 0,
        ...(typeof parsed['agentPreset'] === 'string' ? { agentPreset: parsed['agentPreset'] } : {}),
      };
      continue;
    }

    const type = parsed['type'];
    const seq = parsed['seq'];
    const time = parsed['time'];
    if (typeof type !== 'string' || type.length === 0) {
      throw new SessionLogParseError(`Event at line ${i + 1} is missing a valid type`);
    }
    if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
      throw new SessionLogParseError(`Event "${type}" at line ${i + 1} has an invalid seq: ${String(seq)}`);
    }
    if (typeof time !== 'number' || !Number.isSafeInteger(time)) {
      throw new SessionLogParseError(`Event "${type}" at line ${i + 1} has an invalid time: ${String(time)}`);
    }
    if (!('data' in parsed)) {
      throw new SessionLogParseError(`Event "${type}" at line ${i + 1} is missing data`);
    }

    const record: SessionEventRecord = {
      type,
      seq,
      time,
      data: parsed['data'],
      ...(parsed['surfaceOp'] !== undefined ? { surfaceOp: parsed['surfaceOp'] as SessionEventRecord['surfaceOp'] } : {}),
      ...(Array.isArray(parsed['sourceEventSeqs']) ? { sourceEventSeqs: parsed['sourceEventSeqs'] as number[] } : {}),
      ...(parsed['ignorable'] === true ? { ignorable: true } : {}),
    };
    events.push(record);
  }

  if (header === undefined) {
    throw new SessionLogParseError('Session log is empty (no session header found)');
  }
  return { header, events };
}

/**
 * Serialize a header + events back into canonical DSH `session.v4.jsonl` text
 * matching `@deepseek-ai/dsh-session-log-export`'s `serializeSessionLog`.
 */
export function serializeSessionJsonl(
  header: SessionHeaderData,
  events: readonly SessionEventRecord[],
): string {
  const headerLine = JSON.stringify({
    type: 'session',
    version: header.version,
    id: header.id,
    createdAt: header.createdAt,
    ...(header.cwd !== undefined ? { cwd: header.cwd } : {}),
    ...(header.parentSession !== undefined ? { parentSession: header.parentSession } : {}),
    isSeeded: header.isSeeded,
    ...(header.origin !== undefined ? { origin: header.origin } : {}),
    delegationDepth: header.delegationDepth ?? 0,
    ...(header.agentPreset !== undefined ? { agentPreset: header.agentPreset } : {}),
  });
  const lines = [headerLine];
  for (const event of events) {
    const envelope: Record<string, unknown> = {
      type: event.type,
      seq: event.seq,
      time: event.time,
      data: event.data,
    };
    if (event.surfaceOp !== undefined) envelope['surfaceOp'] = event.surfaceOp;
    if (event.sourceEventSeqs !== undefined) envelope['sourceEventSeqs'] = event.sourceEventSeqs;
    if (event.ignorable === true) envelope['ignorable'] = true;
    lines.push(JSON.stringify(envelope));
  }
  return `${lines.join('\n')}\n`;
}

/** Extract the latest non-empty `session/title` value from a session's events. */
export function extractLatestTitle(events: readonly SessionEventRecord[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event?.type !== 'session/title') continue;
    const data = event.data;
    if (isRecord(data) && typeof data['title'] === 'string' && data['title'].trim().length > 0) {
      return data['title'].trim();
    }
  }
  return null;
}

/** Safe single path segment from a session ID (matches native `dsh-session-log-export`). */
export function safeSessionIdSegment(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_');
}

/** Build a safe download filename for an exported session archive. */
export function buildExportZipFilename(
  sessionId: string,
  options?: { title?: string | null; titleInFilename?: boolean },
): string {
  if (options?.titleInFilename && options.title) {
    const slug = options.title
      .trim()
      .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
    if (slug.length > 0) {
      return `dsh-session-${slug}.zip`;
    }
  }
  return `dsh-session-${safeSessionIdSegment(sessionId)}.zip`;
}
