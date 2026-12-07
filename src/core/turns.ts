import { collectEventsAttachmentRefs } from './attachments.js';
import type { SessionEventRecord, TurnEndKind, TurnSummary } from './types.js';

const PROMPT_PREVIEW_LIMIT = 140;
const RESPONSE_PREVIEW_LIMIT = 180;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a `user/message` event is an actual human prompt (not a system-reminder or notice). */
export function isHumanUserMessage(event: SessionEventRecord): boolean {
  if (event.type !== 'user/message') return false;
  if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') return false;
  const data = event.data;
  if (!isRecord(data)) return false;
  const source = data['source'];
  if (!isRecord(source)) return true;
  const kind = source['kind'];
  return kind === 'user' || kind === 'user-question-reply';
}

function extractTextPreview(content: unknown, limit: number): string {
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  let charBudget = limit * 2;
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block['type'] !== 'text' || typeof block['text'] !== 'string') continue;
    const chunk = block['text'].slice(0, charBudget);
    parts.push(chunk);
    charBudget -= chunk.length;
    if (charBudget <= 0) break;
  }
  const normalized = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (normalized.length <= limit) return normalized;
  return `${normalized.slice(0, limit - 1).trimEnd()}…`;
}

function extractTurnEndKind(event: SessionEventRecord): TurnEndKind {
  if (!isRecord(event.data)) return 'unknown';
  const reason = event.data['reason'];
  if (!isRecord(reason)) return 'unknown';
  const kind = reason['kind'];
  if (kind === 'completed') return 'completed';
  if (kind === 'aborted') return 'aborted';
  if (kind === 'error' || kind === 'failed') return 'error';
  return 'unknown';
}

export interface TurnSegment {
  /** 1-based ordinal index. */
  readonly index: number;
  /** Turn number recorded on `turn/start`, or ordinal when synthesized. */
  readonly turnNumber: number;
  /** Inclusive index into `events`. */
  readonly startEventIndex: number;
  /** Exclusive index into `events`. */
  readonly endEventIndex: number;
  /** Computed summary for UI display. */
  readonly summary: TurnSummary;
}

export interface SegmentedSession {
  /** Events before the first turn. */
  readonly preambleEndIndex: number;
  /** Ordered turns. */
  readonly turns: readonly TurnSegment[];
  /** Events strictly after the last turn (if any). */
  readonly trailingStartIndex: number;
}

function buildTurnSummary(
  events: readonly SessionEventRecord[],
  index: number,
  turnNumber: number,
  startEventIndex: number,
  endEventIndex: number,
): TurnSummary {
  const slice = events.slice(startEventIndex, endEventIndex);
  let promptPreview = '';
  let fallbackPrompt = '';
  let responsePreview = '';
  let toolCallCount = 0;
  let stepCount = 0;
  let status: TurnEndKind = 'unknown';
  let hasCompaction = false;
  let timestamp = slice[0]?.time ?? 0;

  for (const ev of slice) {
    if (ev.type === 'turn/start') {
      timestamp = ev.time;
    } else if (ev.type === 'step/start') {
      stepCount += 1;
    } else if (ev.type === 'tool/call') {
      toolCallCount += 1;
    } else if (ev.type === 'compaction/summary' || ev.type === 'compaction/end') {
      hasCompaction = true;
    } else if (ev.type === 'turn/end') {
      status = extractTurnEndKind(ev);
    } else if (ev.type === 'user/message' && isRecord(ev.data)) {
      const text = extractTextPreview(ev.data['content'], PROMPT_PREVIEW_LIMIT);
      if (isHumanUserMessage(ev)) {
        if (!promptPreview) {
          promptPreview = text;
          timestamp = ev.time;
        }
      } else if (!fallbackPrompt && text && !text.startsWith('<system-reminder>') && !text.startsWith('Time sampled while')) {
        fallbackPrompt = text;
      }
    } else if (ev.type === 'agent/inbox/spliced' && !promptPreview && isRecord(ev.data)) {
      const inserted = ev.data['inserted'];
      if (Array.isArray(inserted)) {
        for (const msg of inserted) {
          if (!isRecord(msg)) continue;
          const src = msg['source'];
          if (isRecord(src) && src['kind'] === 'user') {
            const text = extractTextPreview(msg['content'], PROMPT_PREVIEW_LIMIT);
            if (text) {
              fallbackPrompt = text;
              break;
            }
          }
        }
      }
    } else if (ev.type === 'assistant/message' && isRecord(ev.data) && isRecord(ev.data['message'])) {
      const text = extractTextPreview(ev.data['message']['content'], RESPONSE_PREVIEW_LIMIT);
      if (text) responsePreview = text;
    }
  }

  const refs = collectEventsAttachmentRefs(slice);
  if (status === 'unknown' && responsePreview) {
    status = 'completed';
  }

  return {
    index,
    turnNumber,
    startEventIndex,
    endEventIndex,
    timestamp,
    promptPreview: promptPreview || fallbackPrompt,
    responsePreview,
    eventCount: slice.length,
    toolCallCount,
    stepCount,
    imageCount: refs.images.size,
    fileCount: refs.files.size,
    status,
    hasCompaction,
  };
}

/**
 * Segment a session's event log into preamble + ordered turns + trailing events.
 *
 * Primary strategy: use DSH's canonical `turn/start` boundaries, pulling any immediately
 * preceding `agent/inbox/spliced` (with `target: 'next-turn'`) into the turn that consumes it.
 *
 * Fallback strategy: if a log contains no `turn/start` events (e.g. a simplified synthetic log),
 * segment on human `user/message` events.
 */
export function segmentSessionEvents(events: readonly SessionEventRecord[]): SegmentedSession {
  const turnStartPositions: Array<{ pos: number; turnNumber: number }> = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev?.type !== 'turn/start') continue;
    const rawTurn = isRecord(ev.data) && typeof ev.data['turn'] === 'number'
      ? Math.trunc(ev.data['turn'])
      : turnStartPositions.length + 1;
    // Match DSH turnOutline order guard: a repeated/retried turn/start with the same turn
    // number attaches to the standing turn rather than opening a duplicate entry.
    const prev = turnStartPositions.at(-1);
    if (prev !== undefined && rawTurn <= prev.turnNumber) continue;
    turnStartPositions.push({ pos: i, turnNumber: rawTurn });
  }

  if (turnStartPositions.length > 0) {
    // Pull immediately preceding `agent/inbox/spliced` (or model/selection directly triggered for that turn)
    // into the turn that consumes it, without crossing the previous turn's `turn/end`.
    const starts: number[] = [];
    for (let t = 0; t < turnStartPositions.length; t++) {
      let start = turnStartPositions[t]!.pos;
      const floor = t === 0 ? 0 : turnStartPositions[t - 1]!.pos + 1;
      while (start > floor) {
        const prevEv = events[start - 1];
        if (!prevEv) break;
        if (prevEv.type === 'agent/inbox/spliced') {
          start -= 1;
          continue;
        }
        break;
      }
      starts.push(start);
    }

    const turns: TurnSegment[] = [];
    for (let t = 0; t < starts.length; t++) {
      const startIdx = starts[t]!;
      const endIdx = t + 1 < starts.length ? starts[t + 1]! : events.length;
      const turnNumber = turnStartPositions[t]!.turnNumber;
      const ordinal = t + 1;
      turns.push({
        index: ordinal,
        turnNumber,
        startEventIndex: startIdx,
        endEventIndex: endIdx,
        summary: buildTurnSummary(events, ordinal, turnNumber, startIdx, endIdx),
      });
    }

    return {
      preambleEndIndex: starts[0] ?? events.length,
      turns,
      trailingStartIndex: events.length,
    };
  }

  // Fallback for logs without `turn/start`: group by human `user/message`.
  const humanPositions: number[] = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev && isHumanUserMessage(ev)) {
      humanPositions.push(i);
    }
  }

  if (humanPositions.length === 0) {
    return {
      preambleEndIndex: events.length,
      turns: [],
      trailingStartIndex: events.length,
    };
  }

  const turns: TurnSegment[] = [];
  for (let t = 0; t < humanPositions.length; t++) {
    const startIdx = humanPositions[t]!;
    const endIdx = t + 1 < humanPositions.length ? humanPositions[t + 1]! : events.length;
    const ordinal = t + 1;
    turns.push({
      index: ordinal,
      turnNumber: ordinal,
      startEventIndex: startIdx,
      endEventIndex: endIdx,
      summary: buildTurnSummary(events, ordinal, ordinal, startIdx, endIdx),
    });
  }

  return {
    preambleEndIndex: humanPositions[0] ?? events.length,
    turns,
    trailingStartIndex: events.length,
  };
}

/**
 * Parse a turn selection spec string like `"1,2,4-6"` into sorted, unique 1-based turn indices
 * bounded by `[1, totalTurns]`. Returns `null` when the spec is invalid.
 */
export function parseTurnRangeSpec(spec: string, totalTurns: number): number[] | null {
  const trimmed = spec.trim();
  if (!trimmed) return [];
  if (totalTurns <= 0) return [];
  const chosen = new Set<number>();
  const parts = trimmed.split(/[,，\s]+/).filter(Boolean);
  for (const part of parts) {
    const rangeMatch = /^(\d+)\s*[-–~]\s*(\d+)$/.exec(part);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) return null;
      const lo = Math.min(a, b);
      const hi = Math.min(Math.max(a, b), totalTurns);
      for (let i = lo; i <= hi; i++) chosen.add(i);
      continue;
    }
    if (/^\d+$/.test(part)) {
      const n = Number(part);
      if (!Number.isInteger(n) || n < 1 || n > totalTurns) return null;
      chosen.add(n);
      continue;
    }
    return null;
  }
  return [...chosen].sort((a, b) => a - b);
}

/** Format sorted 1-based turn indices into a compact query/display string like `"1-3,5"`. */
export function formatTurnRangeSpec(indices: readonly number[]): string {
  const sorted = [...new Set(indices)].filter((n) => Number.isInteger(n) && n >= 1).sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  const ranges: string[] = [];
  let start = sorted[0]!;
  let prev = sorted[0]!;
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    if (cur === prev + 1) {
      prev = cur;
      continue;
    }
    ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = cur;
    prev = cur;
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return ranges.join(',');
}

/** Select the first `count` turns (1-based). */
export function selectFirstNTurns(totalTurns: number, count: number): number[] {
  const n = Math.max(0, Math.min(Math.trunc(count), totalTurns));
  return Array.from({ length: n }, (_, i) => i + 1);
}

/** Select the last `count` turns (1-based). */
export function selectLastNTurns(totalTurns: number, count: number): number[] {
  const n = Math.max(0, Math.min(Math.trunc(count), totalTurns));
  const start = totalTurns - n + 1;
  return Array.from({ length: n }, (_, i) => start + i);
}
