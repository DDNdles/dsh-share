import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Checkbox,
  IconCheckCircleOutlineRegular,
  IconDownloadOutlineRegular,
  IconEditOutlineRegular,
  IconPaperclipOutlineRegular,
  IconWarningOutlineRegular,
  Input,
  Modal,
  Pill,
  SegmentedControl,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { buildExportZipFilename } from '../core/jsonl.js';
import {
  formatTurnRangeSpec,
  parseTurnRangeSpec,
  selectFirstNTurns,
  selectLastNTurns,
} from '../core/turns.js';
import {
  DEFAULT_MAX_TITLE_BYTES,
  type SessionInspectResult,
  type ShareSettings,
  type TurnSummary,
} from '../core/types.js';
import { downloadSelectiveSessionZip, inspectSessionClient } from './rpc.js';

type Translator = (key: string, params?: Record<string, unknown>) => string;
type SelectionMode = 'all' | 'first' | 'last' | 'custom';

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function formatTurnTime(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '';
  }
}

export interface ExportModalProps {
  ctx: any;
  sessionId: string;
  rawFallback?: () => Promise<void>;
  settings: ShareSettings;
  t: Translator;
  onClose: () => void;
  onNotify: (text: string, tone?: 'default' | 'success' | 'error' | 'warning') => void;
}

export function ExportModal({
  ctx,
  sessionId,
  rawFallback,
  settings,
  t,
  onClose,
  onNotify,
}: ExportModalProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [info, setInfo] = useState<SessionInspectResult | null>(null);

  const [titleDraft, setTitleDraft] = useState('');
  const [mode, setMode] = useState<SelectionMode>('all');
  const [countN, setCountN] = useState(5);
  const [selectedSet, setSelectedSet] = useState<Set<number>>(new Set());
  const [rangeText, setRangeText] = useState('');
  const [rangeError, setRangeError] = useState(false);
  const [includeDescendants, setIncludeDescendants] = useState(settings.defaultIncludeDescendants);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [doneFilename, setDoneFilename] = useState<string | null>(null);

  const lastClickedTurnRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    abortRef.current = ac;
    setLoading(true);
    setLoadError(null);
    setDoneFilename(null);
    setExportError(null);

    void inspectSessionClient(ctx, sessionId, ac.signal)
      .then((res) => {
        if (ac.signal.aborted) return;
        setInfo(res);
        setTitleDraft(res.title);
        const all = res.turns.map((turn) => turn.index);
        setSelectedSet(new Set(all));
        setCountN(Math.max(1, Math.min(5, all.length || 1)));
        setRangeText(formatTurnRangeSpec(all));
        setMode('all');
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => {
      ac.abort();
    };
  }, [ctx, sessionId]);

  const totalTurns = info?.turns.length ?? 0;

  const selectedSorted = useMemo(
    () => [...selectedSet].sort((a, b) => a - b),
    [selectedSet],
  );

  const applyMode = useCallback(
    (nextMode: SelectionMode, nextCount?: number) => {
      setMode(nextMode);
      setRangeError(false);
      if (totalTurns === 0) {
        setSelectedSet(new Set());
        setRangeText('');
        return;
      }
      const n = Math.max(1, Math.min(nextCount ?? countN, totalTurns));
      let nextList: number[];
      if (nextMode === 'all') {
        nextList = Array.from({ length: totalTurns }, (_, i) => i + 1);
      } else if (nextMode === 'first') {
        nextList = selectFirstNTurns(totalTurns, n);
      } else if (nextMode === 'last') {
        nextList = selectLastNTurns(totalTurns, n);
      } else {
        nextList = selectedSorted;
      }
      setSelectedSet(new Set(nextList));
      setRangeText(formatTurnRangeSpec(nextList));
    },
    [countN, selectedSorted, totalTurns],
  );

  const handleCountChange = (raw: number) => {
    const clamped = Math.max(1, Math.min(Math.trunc(raw) || 1, Math.max(1, totalTurns)));
    setCountN(clamped);
    if (mode === 'first' || mode === 'last') {
      applyMode(mode, clamped);
    }
  };

  const toggleTurn = (turnIndex: number, shiftKey: boolean) => {
    setMode('custom');
    setRangeError(false);
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedTurnRef.current !== null) {
        const lo = Math.min(lastClickedTurnRef.current, turnIndex);
        const hi = Math.max(lastClickedTurnRef.current, turnIndex);
        const targetState = !prev.has(turnIndex);
        for (let i = lo; i <= hi; i++) {
          if (targetState) next.add(i);
          else next.delete(i);
        }
      } else if (next.has(turnIndex)) {
        next.delete(turnIndex);
      } else {
        next.add(turnIndex);
      }
      const sorted = [...next].sort((a, b) => a - b);
      setRangeText(formatTurnRangeSpec(sorted));
      return next;
    });
    lastClickedTurnRef.current = turnIndex;
  };

  const handleRangeTextChange = (value: string) => {
    setRangeText(value);
    setMode('custom');
    if (!value.trim()) {
      setSelectedSet(new Set());
      setRangeError(false);
      return;
    }
    const parsed = parseTurnRangeSpec(value, totalTurns);
    if (parsed === null) {
      setRangeError(true);
      return;
    }
    setRangeError(false);
    setSelectedSet(new Set(parsed));
  };

  const invertSelection = () => {
    setMode('custom');
    setRangeError(false);
    const next = new Set<number>();
    for (let i = 1; i <= totalTurns; i++) {
      if (!selectedSet.has(i)) next.add(i);
    }
    setSelectedSet(next);
    setRangeText(formatTurnRangeSpec([...next]));
  };

  const clearSelection = () => {
    setMode('custom');
    setRangeError(false);
    setSelectedSet(new Set());
    setRangeText('');
  };

  const selectAllTurns = () => {
    applyMode('all');
  };

  const trimmedTitle = titleDraft.trim();
  const titleChanged = info !== null && trimmedTitle !== '' && trimmedTitle !== info.title;
  const titleBytes = utf8Bytes(trimmedTitle);
  const allSelected = totalTurns === 0 || selectedSorted.length === totalTurns;
  const canExport = !loading && info !== null && !exporting && (totalTurns === 0 || selectedSorted.length > 0) && !rangeError;

  const selectedImageEstimate = useMemo(() => {
    if (!info) return 0;
    if (allSelected) return info.imageCount;
    let sum = 0;
    for (const turn of info.turns) {
      if (selectedSet.has(turn.index)) sum += turn.imageCount;
    }
    return sum;
  }, [allSelected, info, selectedSet]);

  const handleExport = async () => {
    if (!canExport || !info) return;
    setExporting(true);
    setExportError(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const turnsSpec = allSelected ? undefined : formatTurnRangeSpec(selectedSorted);
      const effectiveTitle = trimmedTitle || info.title;
      const fallbackFilename = buildExportZipFilename(sessionId, {
        title: effectiveTitle,
        titleInFilename: settings.titleInFilename,
      });
      const result = await downloadSelectiveSessionZip(
        {
          sessionId,
          turnsSpec,
          title: titleChanged ? trimmedTitle : undefined,
          includeDescendants,
          titleInFilename: settings.titleInFilename,
          fallbackFilename,
        },
        ac.signal,
      );
      if (ac.signal.aborted) return;
      setDoneFilename(result.filename);
      onNotify(t('export.toastStarted', { filename: result.filename }), 'success');
    } catch (err: unknown) {
      if (ac.signal.aborted) return;
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const handleRawNativeExport = () => {
    if (!rawFallback) return;
    onClose();
    void rawFallback();
  };

  const closeSafely = () => {
    abortRef.current?.abort();
    onClose();
  };

  return (
    <Modal
      open
      onClose={closeSafely}
      closeLabel={t('common.close')}
      title={t('export.title')}
      description={t('export.description')}
      className="dshs-modal"
      footer={
        doneFilename ? (
          <div className="dshs-footer-wrap">
            <div className="dshs-footer-right">
              <Button variant="primary" onClick={closeSafely}>
                {t('common.done')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="dshs-footer-wrap">
            <div className="dshs-footer-left">
              {rawFallback && !loading && info && (
                <Button variant="ghost" size="sm" disabled={exporting} onClick={handleRawNativeExport}>
                  {t('export.rawNative')}
                </Button>
              )}
            </div>
            <div className="dshs-footer-right">
              <Button variant="outline" disabled={exporting} onClick={closeSafely}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={!canExport}
                icon={<IconDownloadOutlineRegular size={15} />}
                onClick={() => void handleExport()}
              >
                {exporting ? t('export.exporting') : t('export.submit')}
              </Button>
            </div>
          </div>
        )
      }
    >
      <div className="dshs-body">
        {loading && (
          <div className="dshs-center-state">
            <span>{t('export.loading')}</span>
          </div>
        )}

        {!loading && loadError && (
          <div className="dshs-alert" role="alert">
            <IconWarningOutlineRegular size={16} />
            <span>{t('export.loadFailed', { message: loadError })}</span>
          </div>
        )}

        {!loading && info && doneFilename && (
          <div className="dshs-summary-card" role="status">
            <div className="dshs-summary-title">
              <IconCheckCircleOutlineRegular size={18} />
              <span>{t('export.successTitle')}</span>
            </div>
            <div className="dshs-hint">
              {t('export.successDesc', {
                filename: doneFilename,
                selected: String(selectedSorted.length),
                total: String(totalTurns),
              })}
            </div>
          </div>
        )}

        {!loading && info && !doneFilename && (
          <>
            {/* Session Title Editor */}
            <div className="dshs-section">
              <div className="dshs-field-header">
                <span className="dshs-label">{t('export.titleLabel')}</span>
                <span className="dshs-hint">
                  {titleChanged && <Tag tone="info">{t('export.titleEdited')}</Tag>}{' '}
                  {titleBytes} / {DEFAULT_MAX_TITLE_BYTES} B
                </span>
              </div>
              <div className="dshs-title-row">
                <Input
                  icon={<IconEditOutlineRegular size={15} />}
                  value={titleDraft}
                  placeholder={t('export.titlePlaceholder')}
                  disabled={exporting}
                  onChange={(e) => setTitleDraft(e.target.value)}
                />
                {titleChanged && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={exporting}
                    onClick={() => setTitleDraft(info.title)}
                  >
                    {t('common.reset')}
                  </Button>
                )}
              </div>
            </div>

            {/* Turn Selection Controls */}
            <div className="dshs-section">
              <div className="dshs-field-header">
                <span className="dshs-label">{t('export.turnsLabel')}</span>
                <span className="dshs-hint">
                  {t('export.selectedSummary', {
                    selected: String(selectedSorted.length),
                    total: String(totalTurns),
                  })}
                  {selectedImageEstimate > 0
                    ? ` · ${t('export.imagesCount', { count: String(selectedImageEstimate) })}`
                    : ''}
                </span>
              </div>

              {totalTurns > 0 ? (
                <>
                  <div className="dshs-turn-controls">
                    <SegmentedControl<SelectionMode>
                      id="dsh-share-export-mode"
                      label={t('export.turnsLabel')}
                      value={mode}
                      disabled={exporting}
                      onChange={(next) => applyMode(next)}
                      options={[
                        { value: 'all', label: t('export.modeAll', { total: String(totalTurns) }) },
                        { value: 'first', label: t('export.modeFirst') },
                        { value: 'last', label: t('export.modeLast') },
                        { value: 'custom', label: t('export.modeCustom') },
                      ]}
                    />
                  </div>

                  {(mode === 'first' || mode === 'last') && (
                    <div className="dshs-count-bar">
                      <span className="dshs-hint">
                        {mode === 'first' ? t('export.pickFirstLabel') : t('export.pickLastLabel')}
                      </span>
                      <div className="dshs-stepper">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={exporting || countN <= 1}
                          onClick={() => handleCountChange(countN - 1)}
                        >
                          -
                        </Button>
                        <input
                          type="number"
                          className="dshs-stepper-input"
                          min={1}
                          max={totalTurns}
                          value={countN}
                          disabled={exporting}
                          aria-label={t('export.countInputAria')}
                          onChange={(e) => handleCountChange(Number(e.target.value))}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={exporting || countN >= totalTurns}
                          onClick={() => handleCountChange(countN + 1)}
                        >
                          +
                        </Button>
                      </div>
                      <span className="dshs-hint">{t('export.turnsUnit')}</span>
                    </div>
                  )}

                  {mode === 'custom' && (
                    <div className="dshs-count-bar">
                      <Input
                        className="dshs-range-input"
                        value={rangeText}
                        placeholder={t('export.rangePlaceholder', { total: String(totalTurns) })}
                        disabled={exporting}
                        onChange={(e) => handleRangeTextChange(e.target.value)}
                      />
                      <div className="dshs-quick-actions">
                        <Pill onClick={selectAllTurns}>{t('export.selectAll')}</Pill>
                        <Pill onClick={invertSelection}>{t('export.invert')}</Pill>
                        <Pill onClick={clearSelection}>{t('export.clear')}</Pill>
                      </div>
                    </div>
                  )}

                  {rangeError && (
                    <div className="dshs-alert" role="alert">
                      <IconWarningOutlineRegular size={15} />
                      <span>{t('export.invalidRange', { total: String(totalTurns) })}</span>
                    </div>
                  )}

                  {/* Interactive Turn Checklist */}
                  <div className="dshs-turn-list" role="list" aria-label={t('export.turnsLabel')}>
                    {info.turns.map((turn: TurnSummary) => {
                      const checked = selectedSet.has(turn.index);
                      return (
                        <div
                          key={turn.index}
                          role="listitem"
                          className={`dshs-turn-card${checked ? ' dshs-selected' : ''}`}
                          onClick={(e) => {
                            if (exporting) return;
                            toggleTurn(turn.index, e.shiftKey);
                          }}
                        >
                          <div className="dshs-turn-check" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={checked}
                              disabled={exporting}
                              onChange={() => toggleTurn(turn.index, false)}
                              label=""
                            />
                          </div>
                          <div className="dshs-turn-main">
                            <div className="dshs-turn-top">
                              <div className="dshs-turn-badges">
                                <span className="dshs-turn-num">#{turn.index}</span>
                                {turn.toolCallCount > 0 && (
                                  <Tag tone="quiet">
                                    {t('export.toolsTag', { count: String(turn.toolCallCount) })}
                                  </Tag>
                                )}
                                {turn.imageCount > 0 && (
                                  <Tag tone="quiet">
                                    <IconPaperclipOutlineRegular size={11} />{' '}
                                    {t('export.imagesTag', { count: String(turn.imageCount) })}
                                  </Tag>
                                )}
                                {turn.fileCount > 0 && (
                                  <Tag tone="quiet">
                                    {t('export.filesTag', { count: String(turn.fileCount) })}
                                  </Tag>
                                )}
                                {turn.status === 'aborted' && (
                                  <Tag tone="warning">{t('export.abortedTag')}</Tag>
                                )}
                                {turn.hasCompaction && (
                                  <Tag tone="info">{t('export.compactedTag')}</Tag>
                                )}
                              </div>
                              <span className="dshs-turn-time">{formatTurnTime(turn.timestamp)}</span>
                            </div>
                            <div className="dshs-turn-prompt">
                              {turn.promptPreview || t('export.emptyPrompt')}
                            </div>
                            {turn.responsePreview && (
                              <div className="dshs-turn-reply">{turn.responsePreview}</div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="dshs-center-state">
                  <span>{t('export.noTurns')}</span>
                </div>
              )}
            </div>

            {/* Subagent Inclusion Option */}
            {info.subagentCount > 0 && (
              <div className="dshs-option-row">
                <div className="dshs-option-text">
                  <span className="dshs-label">{t('export.includeSubagents')}</span>
                  <span className="dshs-hint">
                    {t('export.includeSubagentsDesc', { count: String(info.subagentCount) })}
                  </span>
                </div>
                <Switch
                  checked={includeDescendants}
                  disabled={exporting}
                  label={t('export.includeSubagents')}
                  onChange={setIncludeDescendants}
                />
              </div>
            )}

            {exportError && (
              <div className="dshs-alert" role="alert">
                <IconWarningOutlineRegular size={16} />
                <span>{exportError}</span>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
