import { extractLatestTitle, normalizeTitle } from './jsonl.js';
import { segmentSessionEvents } from './turns.js';
import {
  DEFAULT_MAX_TITLE_BYTES,
  type ParsedSessionLog,
  type SessionEventRecord,
  type SessionHeaderData,
} from './types.js';

const SURFACE_EVENT_TYPES = new Set<string>([
  'system/message',
  'developer/message',
  'user/message',
  'assistant/message',
  'tool/result',
]);

/** State-setting preamble event types carried forward (latest before first selected turn) when Turn 1 is omitted. */
const PREAMBLE_STATE_TYPES = new Set<string>([
  'permission/preset',
  'sandbox/mode',
  'approval/policy',
  'plan/mode',
  'agent-preset/selected',
  'working-directory/change',
  'model/selection',
  'subagent/catalog',
  'subagent/descriptor',
  'subagent/model-selection-policy',
  'team/mode',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface SliceSessionOptions {
  /**
   * Sorted or unsorted 1-based turn ordinals to keep.
   * When omitted or undefined, all turns are kept.
   */
  readonly selectedTurns?: readonly number[];
  /**
   * Optional replacement session title. When non-empty (after normalization),
   * a user-pinned `session/title` event is appended so DSH displays this title
   * natively and automatic title generation does not overwrite it.
   */
  readonly customTitle?: string | null;
  /** UTF-8 byte cap for custom titles (matches DSH session-title limit). */
  readonly maxTitleBytes?: number;
  /** Whether to renumber `data.turn` sequentially `1..K` when a subset is selected. @default true */
  readonly renumberTurns?: boolean;
  /** Whether to strip `session/end-seed` markers (recommended for newly created unseeded sessions). @default false */
  readonly stripSeedMarkers?: boolean;
  /** Override `header.cwd` (used on import into a target workspace). */
  readonly overrideCwd?: string;
  /** Override `header.id`. */
  readonly overrideId?: string;
  /** Override `header.parentSession` (`null` removes it). */
  readonly overrideParentSession?: string | null;
  /** Override `header.isSeeded`. */
  readonly overrideIsSeeded?: boolean;
  /** Override `header.delegationDepth`. */
  readonly overrideDelegationDepth?: number;
}

export interface SliceSessionResult {
  readonly header: SessionHeaderData;
  readonly events: readonly SessionEventRecord[];
  readonly effectiveTitle: string | null;
  readonly selectedTurnCount: number;
  readonly totalTurnCount: number;
  readonly sliced: boolean;
  readonly titleModified: boolean;
}

interface ActiveSurfaceNode {
  readonly newSeq: number;
  readonly oldSeq: number;
  readonly type: string;
}

function applyHeaderOverrides(header: SessionHeaderData, options: SliceSessionOptions): SessionHeaderData {
  const next: Record<string, unknown> = {
    type: 'session',
    version: header.version,
    id: options.overrideId ?? header.id,
    createdAt: header.createdAt,
    isSeeded: options.overrideIsSeeded ?? header.isSeeded,
    delegationDepth: options.overrideDelegationDepth ?? header.delegationDepth ?? 0,
  };
  const cwd = options.overrideCwd !== undefined ? options.overrideCwd : header.cwd;
  if (cwd !== undefined) next['cwd'] = cwd;
  const parent = options.overrideParentSession === null
    ? undefined
    : (options.overrideParentSession !== undefined ? options.overrideParentSession : header.parentSession);
  if (parent !== undefined) next['parentSession'] = parent;
  if (header.origin !== undefined) next['origin'] = header.origin;
  if (header.agentPreset !== undefined) next['agentPreset'] = header.agentPreset;
  return next as SessionHeaderData;
}

function rewriteTurnNumberInData(event: SessionEventRecord, newTurn: number): unknown {
  if (!isRecord(event.data)) return event.data;
  if (typeof event.data['turn'] !== 'number') return event.data;
  return { ...event.data, turn: newTurn };
}

/**
 * Slice a DSH session log by 1-based turn selection and/or apply a custom title,
 * preserving every DSH `Session.create()` invariant:
 * - Contiguous `seq` starting from `0`
 * - Valid `surfaceOp` (`append` and `replace` ranges) and `sourceEventSeqs`
 * - Protected system prompt at surface node 0
 * - Valid `developer/message` `headerSeq` pointing to an earlier `request/header`
 * - Valid `image/offload` targets referencing active `user/message` or `tool/result` nodes
 * - Strictly increasing `turn` numbers on `turn/start` / `turn/end`
 * - Preserved or user-pinned `session/title`
 */
export function sliceSessionLog(
  parsed: ParsedSessionLog,
  options: SliceSessionOptions = {},
): SliceSessionResult {
  const segmented = segmentSessionEvents(parsed.events);
  const totalTurnCount = segmented.turns.length;
  const originalTitle = extractLatestTitle(parsed.events);
  const normalizedCustomTitle = options.customTitle !== undefined && options.customTitle !== null
    ? normalizeTitle(options.customTitle, options.maxTitleBytes ?? DEFAULT_MAX_TITLE_BYTES)
    : null;
  const titleModified = normalizedCustomTitle !== null && normalizedCustomTitle !== originalTitle;

  const selectedSet = options.selectedTurns !== undefined
    ? new Set(
      options.selectedTurns
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= totalTurnCount),
    )
    : null;

  const isFullTurnSet = selectedSet === null
    || (totalTurnCount > 0 && selectedSet.size === totalTurnCount)
    || totalTurnCount === 0;

  const needsRewrite = !isFullTurnSet
    || options.stripSeedMarkers === true
    || options.overrideIsSeeded === false;

  // Fast path: full session, no structural rewrite required (only header overrides and/or title append).
  if (!needsRewrite) {
    const header = applyHeaderOverrides(parsed.header, options);
    const outEvents = parsed.events.map((e) => structuredClone(e));
    if (titleModified && normalizedCustomTitle !== null) {
      const lastTime = outEvents.at(-1)?.time ?? header.createdAt;
      outEvents.push({
        type: 'session/title',
        seq: outEvents.length,
        time: Math.max(Date.now(), lastTime),
        data: {
          title: normalizedCustomTitle,
          messageSeqs: [],
          source: { kind: 'user' },
        },
      });
    }
    return {
      header,
      events: outEvents,
      effectiveTitle: normalizedCustomTitle ?? originalTitle,
      selectedTurnCount: totalTurnCount,
      totalTurnCount,
      sliced: false,
      titleModified,
    };
  }

  // Determine selected turns in chronological order.
  const selectedTurns = selectedSet === null
    ? [...segmented.turns]
    : segmented.turns.filter((t) => selectedSet.has(t.index));

  const header = applyHeaderOverrides(parsed.header, {
    ...options,
    // Sliced logs never inherit a parent fork cut; make them clean unseeded logs.
    overrideIsSeeded: options.overrideIsSeeded ?? (!isFullTurnSet ? false : parsed.header.isSeeded),
  });

  const renumberTurns = options.renumberTurns !== false && !isFullTurnSet;

  // Collect raw events belonging to the selected turns, tagged with their target turn number.
  interface CandidateItem {
    readonly event: SessionEventRecord;
    readonly newTurn?: number;
    readonly fromHoistedPreamble?: boolean;
  }

  const firstSelectedStartIdx = selectedTurns.length > 0
    ? selectedTurns[0]!.startEventIndex
    : segmented.preambleEndIndex;

  // Scan all events strictly before `firstSelectedStartIdx` to preserve effective state if Turn 1 was skipped.
  const latestPreambleState = new Map<string, SessionEventRecord>();
  let latestSystemBefore: SessionEventRecord | undefined;
  let latestRequestHeaderBefore: SessionEventRecord | undefined;
  let latestRequestContextBefore: SessionEventRecord | undefined;
  const allRequestHeadersByOldSeq = new Map<number, SessionEventRecord>();
  for (const ev of parsed.events) {
    if (ev.type === 'request/header') {
      allRequestHeadersByOldSeq.set(ev.seq, ev);
    }
  }

  // Find which `request/header` seqs are explicitly referenced by surviving `developer/message` events.
  const selectedOldSeqs = new Set<number>();
  for (const turn of selectedTurns) {
    for (let i = turn.startEventIndex; i < turn.endEventIndex; i++) {
      const ev = parsed.events[i];
      if (ev) selectedOldSeqs.add(ev.seq);
    }
  }
  const requiredHoistedHeaderSeqs = new Set<number>();
  for (const turn of selectedTurns) {
    for (let i = turn.startEventIndex; i < turn.endEventIndex; i++) {
      const ev = parsed.events[i];
      if (ev?.type === 'developer/message' && isRecord(ev.data) && typeof ev.data['headerSeq'] === 'number') {
        const refSeq = ev.data['headerSeq'];
        if (!selectedOldSeqs.has(refSeq) && allRequestHeadersByOldSeq.has(refSeq)) {
          requiredHoistedHeaderSeqs.add(refSeq);
        }
      }
    }
  }

  const preambleCandidates: CandidateItem[] = [];

  if (selectedTurns.length > 0 && selectedTurns[0]!.index === 1) {
    // Turn 1 is included: keep original preamble verbatim (minus seed markers if requested).
    for (let i = 0; i < segmented.preambleEndIndex; i++) {
      const ev = parsed.events[i];
      if (!ev) continue;
      if (ev.type === 'session/end-seed' && (options.stripSeedMarkers || header.isSeeded === false)) continue;
      preambleCandidates.push({ event: ev, fromHoistedPreamble: true });
    }
  } else {
    // Turn 1 was omitted (or 0 turns): synthesize minimal valid preamble carrying forward state before first selected turn.
    for (let i = 0; i < firstSelectedStartIdx; i++) {
      const ev = parsed.events[i];
      if (!ev) continue;
      if (PREAMBLE_STATE_TYPES.has(ev.type)) {
        latestPreambleState.set(ev.type, ev);
      } else if (ev.type === 'system/message') {
        latestSystemBefore = ev;
      } else if (ev.type === 'request/header') {
        latestRequestHeaderBefore = ev;
      } else if (ev.type === 'request/context') {
        latestRequestContextBefore = ev;
      }
    }

    const carried: SessionEventRecord[] = [...latestPreambleState.values()];
    if (latestSystemBefore) carried.push(latestSystemBefore);
    for (const reqSeq of requiredHoistedHeaderSeqs) {
      const hdrEv = allRequestHeadersByOldSeq.get(reqSeq);
      if (hdrEv) carried.push(hdrEv);
    }
    if (latestRequestHeaderBefore && !requiredHoistedHeaderSeqs.has(latestRequestHeaderBefore.seq)) {
      // Carry latest request/header only if the first selected turn doesn't emit one before its first assistant step.
      const firstTurnSlice = selectedTurns.length > 0
        ? parsed.events.slice(selectedTurns[0]!.startEventIndex, selectedTurns[0]!.endEventIndex)
        : [];
      const hasHeaderInFirst = firstTurnSlice.some((e) => e.type === 'request/header');
      if (!hasHeaderInFirst) carried.push(latestRequestHeaderBefore);
    }
    if (latestRequestContextBefore) {
      const firstTurnSlice = selectedTurns.length > 0
        ? parsed.events.slice(selectedTurns[0]!.startEventIndex, selectedTurns[0]!.endEventIndex)
        : [];
      const hasContextInFirst = firstTurnSlice.some((e) => e.type === 'request/context');
      if (!hasContextInFirst) carried.push(latestRequestContextBefore);
    }
    carried.sort((a, b) => a.seq - b.seq);
    for (const ev of carried) {
      preambleCandidates.push({ event: ev, fromHoistedPreamble: true });
    }
  }

  // Also hoist any `request/header` referenced by a `developer/message` in a later selected turn
  // when that `request/header` occurred inside a skipped intermediate turn (e.g. Turn 2 skipped, Turn 3 kept).
  const alreadyIncludedHeaderSeqs = new Set<number>(
    preambleCandidates.filter((c) => c.event.type === 'request/header').map((c) => c.event.seq),
  );
  for (const reqSeq of [...requiredHoistedHeaderSeqs].sort((a, b) => a - b)) {
    if (alreadyIncludedHeaderSeqs.has(reqSeq)) continue;
    const hdrEv = allRequestHeadersByOldSeq.get(reqSeq);
    if (hdrEv) {
      preambleCandidates.push({ event: hdrEv, fromHoistedPreamble: true });
      alreadyIncludedHeaderSeqs.add(reqSeq);
    }
  }

  // Build full candidate list: preamble + selected turns (in chronological order).
  const candidates: CandidateItem[] = [...preambleCandidates];
  for (let idx = 0; idx < selectedTurns.length; idx++) {
    const turn = selectedTurns[idx]!;
    const assignedTurn = renumberTurns ? idx + 1 : turn.turnNumber;
    for (let i = turn.startEventIndex; i < turn.endEventIndex; i++) {
      const ev = parsed.events[i];
      if (!ev) continue;
      if (ev.type === 'session/end-seed' && (options.stripSeedMarkers || header.isSeeded === false || !isFullTurnSet)) {
        continue;
      }
      candidates.push({ event: ev, newTurn: assignedTurn });
    }
  }

  // Replay candidates while maintaining contiguous `seq`, valid `surfaceOp`, `sourceEventSeqs`,
  // `developer/message.headerSeq`, `image/offload.targets`, and `session/title.messageSeqs`.
  const output: SessionEventRecord[] = [];
  const oldSeqToNewSeq = new Map<number, number>();
  const activeSurface: ActiveSurfaceNode[] = [];
  let emittedTitle = false;

  for (const item of candidates) {
    const src = item.event;
    const nextSeq = output.length;
    const clonedData = structuredClone(
      item.newTurn !== undefined ? rewriteTurnNumberInData(src, item.newTurn) : src.data,
    );

    // Handle `developer/message` headerSeq remapping.
    if (src.type === 'developer/message' && isRecord(clonedData) && typeof clonedData['headerSeq'] === 'number') {
      const mappedHeaderSeq = oldSeqToNewSeq.get(clonedData['headerSeq']);
      if (mappedHeaderSeq !== undefined) {
        clonedData['headerSeq'] = mappedHeaderSeq;
      } else {
        // Cannot satisfy `assertDeveloperHeader` without its referenced `request/header`.
        const msg = clonedData['message'];
        const hasToolAddition = isRecord(msg) && Array.isArray(msg['content'])
          && msg['content'].some((b) => isRecord(b) && b['type'] === 'tool-addition');
        if (hasToolAddition) continue;
        delete clonedData['headerSeq'];
      }
    }

    // Handle `image/offload` target seq remapping against active surface nodes.
    if (src.type === 'image/offload') {
      if (!isRecord(clonedData) || !Array.isArray(clonedData['targets'])) continue;
      const activeByNewSeq = new Map(activeSurface.map((n) => [n.newSeq, n]));
      const remappedTargets: Array<{ seq: number; imageIndexes: number[] }> = [];
      const seenSeq = new Set<number>();
      for (const rawTarget of clonedData['targets']) {
        if (!isRecord(rawTarget) || typeof rawTarget['seq'] !== 'number' || !Array.isArray(rawTarget['imageIndexes'])) continue;
        const mappedSeq = oldSeqToNewSeq.get(rawTarget['seq']);
        if (mappedSeq === undefined || seenSeq.has(mappedSeq)) continue;
        const node = activeByNewSeq.get(mappedSeq);
        if (!node || (node.type !== 'user/message' && node.type !== 'tool/result')) continue;
        if (rawTarget['imageIndexes'].length === 0) continue;
        seenSeq.add(mappedSeq);
        remappedTargets.push({ seq: mappedSeq, imageIndexes: rawTarget['imageIndexes'] as number[] });
      }
      if (remappedTargets.length === 0) continue;
      clonedData['targets'] = remappedTargets;
    }

    // Handle `session/title` and `session/title-llm-request` `messageSeqs` remapping.
    if ((src.type === 'session/title' || src.type === 'session/title-llm-request') && isRecord(clonedData)) {
      if (Array.isArray(clonedData['messageSeqs'])) {
        clonedData['messageSeqs'] = clonedData['messageSeqs']
          .map((s) => (typeof s === 'number' ? oldSeqToNewSeq.get(s) : undefined))
          .filter((s): s is number => s !== undefined);
      }
      if (src.type === 'session/title') {
        // When user explicitly supplied a custom title, omit older title events so the
        // appended user-pinned title is cleanly authoritative.
        if (normalizedCustomTitle !== null) continue;
        emittedTitle = true;
      }
    }

    // Hoisted `system/message` from skipped turns always starts cleanly as `surfaceOp: 'append'`.
    if (item.fromHoistedPreamble && src.type === 'system/message') {
      if (isRecord(clonedData) && typeof clonedData['turn'] === 'number') {
        clonedData['turn'] = 1;
        if (typeof clonedData['step'] === 'number') clonedData['step'] = 1;
      }
      const emitted: SessionEventRecord = {
        type: 'system/message',
        seq: nextSeq,
        time: src.time,
        data: clonedData,
        surfaceOp: 'append',
      };
      output.push(emitted);
      oldSeqToNewSeq.set(src.seq, nextSeq);
      activeSurface.push({ newSeq: nextSeq, oldSeq: src.seq, type: 'system/message' });
      continue;
    }

    // Handle surface-eligible events (`surfaceOp` & `sourceEventSeqs`).
    if (SURFACE_EVENT_TYPES.has(src.type)) {
      const op = src.surfaceOp ?? 'append';
      if (op === 'append') {
        const emitted: SessionEventRecord = {
          type: src.type,
          seq: nextSeq,
          time: src.time,
          data: clonedData,
          surfaceOp: 'append',
          ...(src.ignorable === true ? { ignorable: true } : {}),
        };
        output.push(emitted);
        oldSeqToNewSeq.set(src.seq, nextSeq);
        activeSurface.push({ newSeq: nextSeq, oldSeq: src.seq, type: src.type });
        continue;
      }

      // Surface replace: find surviving active nodes whose `oldSeq` falls within `[op.startSeq, op.endSeq]`.
      const oldSources = new Set<number>(src.sourceEventSeqs ?? []);
      const matchingIndices: number[] = [];
      for (let idx = 0; idx < activeSurface.length; idx++) {
        const node = activeSurface[idx]!;
        if (
          (node.oldSeq >= op.startSeq && node.oldSeq <= op.endSeq)
          || oldSources.has(node.oldSeq)
        ) {
          matchingIndices.push(idx);
        }
      }

      // Rule 1: `tool/result` surface replacement must rewrite exactly one active `tool/result` node.
      if (src.type === 'tool/result') {
        if (matchingIndices.length !== 1) continue;
        const targetIdx = matchingIndices[0]!;
        const targetNode = activeSurface[targetIdx]!;
        if (targetNode.type !== 'tool/result') continue;
        const emitted: SessionEventRecord = {
          type: 'tool/result',
          seq: nextSeq,
          time: src.time,
          data: clonedData,
          surfaceOp: { op: 'replace', startSeq: targetNode.newSeq, endSeq: targetNode.newSeq },
          sourceEventSeqs: [targetNode.newSeq],
        };
        output.push(emitted);
        oldSeqToNewSeq.set(src.seq, nextSeq);
        activeSurface.splice(targetIdx, 1, { newSeq: nextSeq, oldSeq: src.seq, type: 'tool/result' });
        continue;
      }

      // Rule 2: `system/message` replacement targeting node 0 (system prompt refresh).
      if (src.type === 'system/message') {
        const head = activeSurface[0];
        if (head && head.type === 'system/message') {
          const emitted: SessionEventRecord = {
            type: 'system/message',
            seq: nextSeq,
            time: src.time,
            data: clonedData,
            surfaceOp: { op: 'replace', startSeq: head.newSeq, endSeq: head.newSeq },
            sourceEventSeqs: [head.newSeq],
          };
          output.push(emitted);
          oldSeqToNewSeq.set(src.seq, nextSeq);
          activeSurface.splice(0, 1, { newSeq: nextSeq, oldSeq: src.seq, type: 'system/message' });
        } else {
          const emitted: SessionEventRecord = {
            type: 'system/message',
            seq: nextSeq,
            time: src.time,
            data: clonedData,
            surfaceOp: 'append',
          };
          output.push(emitted);
          oldSeqToNewSeq.set(src.seq, nextSeq);
          activeSurface.push({ newSeq: nextSeq, oldSeq: src.seq, type: 'system/message' });
        }
        continue;
      }

      // Rule 3: General replacement (e.g. compaction summary `user/message` / `developer/message`).
      // Protect surface node 0 when it holds a `system/message`.
      const minAllowedIdx = activeSurface[0]?.type === 'system/message' ? 1 : 0;
      const safeIndices = matchingIndices.filter((i) => i >= minAllowedIdx);

      if (safeIndices.length > 0) {
        const firstIdx = safeIndices[0]!;
        const lastIdx = safeIndices[safeIndices.length - 1]!;
        const shadowed = activeSurface.slice(firstIdx, lastIdx + 1);
        const startNode = shadowed[0]!;
        const endNode = shadowed[shadowed.length - 1]!;
        const emitted: SessionEventRecord = {
          type: src.type,
          seq: nextSeq,
          time: src.time,
          data: clonedData,
          surfaceOp: { op: 'replace', startSeq: startNode.newSeq, endSeq: endNode.newSeq },
          sourceEventSeqs: shadowed.map((n) => n.newSeq),
        };
        output.push(emitted);
        oldSeqToNewSeq.set(src.seq, nextSeq);
        activeSurface.splice(firstIdx, shadowed.length, { newSeq: nextSeq, oldSeq: src.seq, type: src.type });
      } else {
        // Every shadowed event was in dropped turns: emit as clean `'append'`.
        const emitted: SessionEventRecord = {
          type: src.type,
          seq: nextSeq,
          time: src.time,
          data: clonedData,
          surfaceOp: 'append',
        };
        output.push(emitted);
        oldSeqToNewSeq.set(src.seq, nextSeq);
        activeSurface.push({ newSeq: nextSeq, oldSeq: src.seq, type: src.type });
      }
      continue;
    }

    // Non-surface (log-only) event.
    const emitted: SessionEventRecord = {
      type: src.type,
      seq: nextSeq,
      time: src.time,
      data: clonedData,
      ...(src.ignorable === true ? { ignorable: true } : {}),
    };
    output.push(emitted);
    oldSeqToNewSeq.set(src.seq, nextSeq);
  }

  // Ensure the final session title is present and authoritative.
  const finalTitle = normalizedCustomTitle ?? originalTitle;
  if (normalizedCustomTitle !== null) {
    const lastTime = output.at(-1)?.time ?? header.createdAt;
    output.push({
      type: 'session/title',
      seq: output.length,
      time: Math.max(Date.now(), lastTime),
      data: {
        title: normalizedCustomTitle,
        messageSeqs: [],
        source: { kind: 'user' },
      },
    });
  } else if (!emittedTitle && originalTitle !== null) {
    const lastTime = output.at(-1)?.time ?? header.createdAt;
    output.push({
      type: 'session/title',
      seq: output.length,
      time: lastTime,
      data: {
        title: originalTitle,
        messageSeqs: [],
        source: { kind: 'fallback' },
      },
    });
  }

  return {
    header,
    events: output,
    effectiveTitle: finalTitle,
    selectedTurnCount: selectedTurns.length,
    totalTurnCount,
    sliced: !isFullTurnSet,
    titleModified,
  };
}
