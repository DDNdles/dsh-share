import { describe, expect, it } from 'vitest';
import { Session, SessionId } from '@deepseek-ai/dsh-session';
import { extractLatestTitle, normalizeTitle, parseSessionJsonl, serializeSessionJsonl } from '../src/core/jsonl.js';
import { sliceSessionLog } from '../src/core/slicer.js';
import {
  formatTurnRangeSpec,
  parseTurnRangeSpec,
  segmentSessionEvents,
  selectFirstNTurns,
  selectLastNTurns,
} from '../src/core/turns.js';
import type { ParsedSessionLog, SessionEventRecord } from '../src/core/types.js';

function makeMultiTurnSession(): ParsedSessionLog {
  const base = 1796476954000;
  let seq = 0;
  const ev = (
    type: string,
    data: unknown,
    extra?: Partial<Pick<SessionEventRecord, 'surfaceOp' | 'sourceEventSeqs'>>,
  ): SessionEventRecord => ({
    type,
    seq: seq++,
    time: base + seq * 1000,
    data,
    ...extra,
  });

  const events: SessionEventRecord[] = [
    ev('permission/preset', { preset: 'workspace-write' }),
    ev('sandbox/mode', { mode: 'workspace-write' }),
    ev('approval/policy', { policy: 'ask' }),
    ev('session/end-seed', {}),
    // Turn 1
    ev('agent/inbox/spliced', {
      target: 'next-turn',
      start: 0,
      inserted: [{ role: 'user', id: 'm1', content: [{ type: 'text', text: 'First prompt' }], source: { kind: 'user' } }],
    }),
    ev('turn/start', { turn: 1 }),
    ev('step/start', { turn: 1, step: 1 }),
    ev(
      'system/message',
      { turn: 1, step: 1, message: { id: 'sys-1', role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: 'You are DSH.' }] } },
      { surfaceOp: 'append' },
    ),
    ev(
      'user/message',
      { id: 'm1', role: 'user', content: [{ type: 'text', text: 'First prompt' }], source: { kind: 'user' } },
      { surfaceOp: 'append' },
    ),
    ev('request/header', {
      header: {
        config: { provider: 'deepseek', model: 'deepseek-chat', maxTokens: 8192 },
        tools: [
          {
            name: 'read_file',
            description: 'Read a file',
            parameters: { type: 'object', properties: { path: { type: 'string' } } },
            deferLoading: true,
          },
        ],
      },
      reason: 'initial',
    }),
    ev('session/title', { title: 'Original Session Title', messageSeqs: [8], source: { kind: 'fallback' } }),
    ev(
      'assistant/message',
      {
        turn: 1,
        step: 1,
        message: { id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' }, content: [{ type: 'text', text: 'First answer' }] },
        usage: { inputTokens: 10, outputTokens: 5 },
        stream: [],
      },
      { surfaceOp: 'append' },
    ),
    ev('step/end', { turn: 1, step: 1 }),
    ev('turn/end', { turn: 1, reason: { kind: 'completed' } }),
    // Turn 2 (includes an image + tool call + tool result)
    ev('agent/inbox/spliced', {
      target: 'next-turn',
      start: 0,
      inserted: [{ role: 'user', id: 'm2', content: [{ type: 'text', text: 'Second prompt with screenshot' }], source: { kind: 'user' } }],
    }),
    ev('turn/start', { turn: 2 }),
    ev('step/start', { turn: 2, step: 1 }),
    ev(
      'user/message',
      {
        id: 'm2',
        role: 'user',
        content: [
          { type: 'text', text: 'Second prompt with screenshot' },
          {
            type: 'image',
            attachment: {
              attachmentId: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              mediaType: 'image/png',
              bytes: 128,
              width: 10,
              height: 10,
              name: 'screen.png',
            },
          },
        ],
        source: { kind: 'user' },
      },
      { surfaceOp: 'append' },
    ),
    ev('tool/call', { turn: 2, step: 1, callId: 'call_1', name: 'read_file', input: { path: 'a.txt' } }),
    ev(
      'tool/result',
      {
        turn: 2,
        step: 1,
        callId: 'call_1',
        name: 'read_file',
        isError: false,
        message: { id: 'tr1', role: 'tool', source: { kind: 'tool', callId: 'call_1' }, toolCallId: 'call_1', isError: false, content: [{ type: 'text', text: 'file contents' }] },
      },
      { surfaceOp: 'append' },
    ),
    ev(
      'assistant/message',
      {
        turn: 2,
        step: 1,
        message: { id: 'a2', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' }, content: [{ type: 'text', text: 'Second answer' }] },
        usage: { inputTokens: 20, outputTokens: 10 },
        stream: [],
      },
      { surfaceOp: 'append' },
    ),
    ev('step/end', { turn: 2, step: 1 }),
    ev('turn/end', { turn: 2, reason: { kind: 'completed' } }),
    // Turn 3 (developer/message referencing Turn 1's request/header at seq 9)
    ev('turn/start', { turn: 3 }),
    ev('step/start', { turn: 3, step: 1 }),
    ev(
      'developer/message',
      {
        turn: 3,
        step: 1,
        headerSeq: 9,
        message: { id: 'dev1', role: 'developer', source: { kind: 'tool-addition' }, content: [{ type: 'tool-addition', toolName: 'read_file' }] },
      },
      { surfaceOp: 'append' },
    ),
    ev(
      'user/message',
      { id: 'm3', role: 'user', content: [{ type: 'text', text: 'Third prompt' }], source: { kind: 'user' } },
      { surfaceOp: 'append' },
    ),
    ev(
      'assistant/message',
      {
        turn: 3,
        step: 1,
        message: { id: 'a3', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' }, content: [{ type: 'text', text: 'Third answer' }] },
        usage: { inputTokens: 30, outputTokens: 15 },
        stream: [],
      },
      { surfaceOp: 'append' },
    ),
    ev('step/end', { turn: 3, step: 1 }),
    ev('turn/end', { turn: 3, reason: { kind: 'aborted', reason: { kind: 'user' } } }),
  ];

  return {
    header: {
      type: 'session',
      version: 4,
      id: 'session-orig-1',
      createdAt: base,
      cwd: '/repo/original',
      isSeeded: false,
      delegationDepth: 0,
      agentPreset: 'standard',
    },
    events,
  };
}

function assertValidDshSession(log: { header: ParsedSessionLog['header']; events: readonly SessionEventRecord[] }) {
  const id = SessionId(log.header.id);
  const { type: _omit, ...cleanHeader } = log.header;
  return Session.create(id, log.events as any, { ...cleanHeader, id } as any);
}

describe('turns & range helpers', () => {
  it('segments multi-turn logs cleanly with previews, counts, and status', () => {
    const log = makeMultiTurnSession();
    const segmented = segmentSessionEvents(log.events);
    expect(segmented.turns).toHaveLength(3);
    expect(segmented.turns[0]!.summary.promptPreview).toBe('First prompt');
    expect(segmented.turns[0]!.summary.responsePreview).toBe('First answer');
    expect(segmented.turns[1]!.summary.imageCount).toBe(1);
    expect(segmented.turns[1]!.summary.toolCallCount).toBe(1);
    expect(segmented.turns[2]!.summary.status).toBe('aborted');
  });

  it('parses and formats turn range expressions', () => {
    expect(parseTurnRangeSpec('1-3, 5', 6)).toEqual([1, 2, 3, 5]);
    expect(parseTurnRangeSpec('3-1, 2', 5)).toEqual([1, 2, 3]);
    expect(parseTurnRangeSpec('0', 5)).toBeNull();
    expect(parseTurnRangeSpec('6', 5)).toBeNull();
    expect(parseTurnRangeSpec('abc', 5)).toBeNull();
    expect(formatTurnRangeSpec([1, 2, 3, 5, 7, 8])).toBe('1-3,5,7-8');
    expect(selectFirstNTurns(5, 2)).toEqual([1, 2]);
    expect(selectLastNTurns(5, 2)).toEqual([4, 5]);
  });

  it('normalizes titles with UTF-8 byte bounds', () => {
    expect(normalizeTitle('  hello \n  world  ')).toBe('hello world');
    expect(normalizeTitle('   ')).toBeNull();
    const longCjk = '中'.repeat(40); // 120 UTF-8 bytes
    const norm = normalizeTitle(longCjk, 80);
    expect(norm).not.toBeNull();
    expect(new TextEncoder().encode(norm!).byteLength).toBeLessThanOrEqual(80);
  });
});

describe('sliceSessionLog & real DSH Session.create validation', () => {
  it('applies a custom user-pinned title on a full session without losing events', () => {
    const log = makeMultiTurnSession();
    const res = sliceSessionLog(log, { customTitle: '精选分享标题' });
    expect(res.sliced).toBe(false);
    expect(res.titleModified).toBe(true);
    expect(extractLatestTitle(res.events)).toBe('精选分享标题');
    const last = res.events.at(-1)!;
    expect(last.type).toBe('session/title');
    expect((last.data as any).source).toEqual({ kind: 'user' });
    expect(() => assertValidDshSession(res)).not.toThrow();
  });

  it('slices Turn 2 & Turn 3 (skipping Turn 1), hoisting system/message & request/header for developer/message', () => {
    const log = makeMultiTurnSession();
    const res = sliceSessionLog(log, {
      selectedTurns: [2, 3],
      customTitle: '后两轮精选',
      stripSeedMarkers: true,
    });
    expect(res.sliced).toBe(true);
    expect(res.selectedTurnCount).toBe(2);
    expect(extractLatestTitle(res.events)).toBe('后两轮精选');

    // Verify contiguous seq from 0
    res.events.forEach((e, idx) => expect(e.seq).toBe(idx));

    // Verify turn numbers were renumbered cleanly to 1, 2
    const turnStarts = res.events.filter((e) => e.type === 'turn/start').map((e) => (e.data as any).turn);
    expect(turnStarts).toEqual([1, 2]);

    // Verify developer/message headerSeq was remapped to the hoisted request/header
    const devMsg = res.events.find((e) => e.type === 'developer/message');
    expect(devMsg).toBeDefined();
    const reqHdr = res.events[(devMsg!.data as any).headerSeq];
    expect(reqHdr?.type).toBe('request/header');

    // Verify DSH's real Session.create() accepts the sliced log with zero errors!
    const session = assertValidDshSession(res);
    expect(session.seq).toBeGreaterThanOrEqual(res.events.length);

    // Roundtrip JSONL serialize -> parse -> Session.create()
    const jsonl = serializeSessionJsonl(res.header, res.events);
    const reparsed = parseSessionJsonl(jsonl);
    expect(() => assertValidDshSession(reparsed)).not.toThrow();
  });

  it('handles surfaceOp replace (compaction summary & system head rewrite) across dropped turns', () => {
    const log = makeMultiTurnSession();
    // Append a Turn 4 with a compaction replace shadowing Turn 1..Turn 2 surface nodes AND a system head refresh.
    const extraEvents: SessionEventRecord[] = [...log.events];
    let seq = extraEvents.length;
    const base = 1796477900000;
    const push = (
      type: string,
      data: unknown,
      extra?: Partial<Pick<SessionEventRecord, 'surfaceOp' | 'sourceEventSeqs'>>,
    ) => {
      extraEvents.push({ type, seq: seq++, time: base + seq * 500, data, ...extra });
    };

    push('turn/start', { turn: 4 });
    push('step/start', { turn: 4, step: 1 });
    push(
      'system/message',
      { turn: 4, step: 1, message: { id: 'sys-2', role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: 'Updated system prompt.' }] } },
      { surfaceOp: { op: 'replace', startSeq: 7, endSeq: 7 }, sourceEventSeqs: [7] },
    );
    push(
      'user/message',
      { id: 'compact-1', role: 'user', content: [{ type: 'text', text: 'Summary of earlier turns' }], source: { kind: 'compaction' } },
      { surfaceOp: { op: 'replace', startSeq: 8, endSeq: 20 }, sourceEventSeqs: [8, 11, 17, 19, 20] },
    );
    push(
      'user/message',
      { id: 'm4', role: 'user', content: [{ type: 'text', text: 'Fourth prompt after compaction' }], source: { kind: 'user' } },
      { surfaceOp: 'append' },
    );
    push(
      'assistant/message',
      { turn: 4, step: 1, message: { id: 'a4', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' }, content: [{ type: 'text', text: 'Fourth answer' }] }, usage: { inputTokens: 12, outputTokens: 6 }, stream: [] },
      { surfaceOp: 'append' },
    );
    push('step/end', { turn: 4, step: 1 });
    push('turn/end', { turn: 4, reason: { kind: 'completed' } });

    const withCompaction: ParsedSessionLog = { header: log.header, events: extraEvents };
    // First confirm the full log itself is valid in DSH
    expect(() => assertValidDshSession(withCompaction)).not.toThrow();

    // Case A: Select ONLY Turn 4 (all replaced turns 1 & 2 dropped -> compaction becomes clean append, system head replaces hoisted node 0!)
    const onlyTurn4 = sliceSessionLog(withCompaction, { selectedTurns: [4] });
    expect(() => assertValidDshSession(onlyTurn4)).not.toThrow();

    // Case B: Select Turn 2 & Turn 4 (partial overlap with replacement range -> shrinks replacement range cleanly!)
    const turn2And4 = sliceSessionLog(withCompaction, { selectedTurns: [2, 4] });
    expect(() => assertValidDshSession(turn2And4)).not.toThrow();
  });
});
