import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Checkbox,
  fileSizeText,
  IconCheckCircleOutlineRegular,
  IconChevronDownOutlineRegular,
  IconEditOutlineRegular,
  IconFolderCloseRegular,
  IconUploadOutlineRegular,
  IconWarningOutlineRegular,
  Input,
  Modal,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { previewShareArchive, ShareArchiveError } from '../core/archive.js';
import { formatTurnRangeSpec } from '../core/turns.js';
import {
  DEFAULT_MAX_UPLOAD_BYTES,
  type ArchivePreviewResult,
  type ShareImportResult,
  type ShareLimits,
  type ShareSettings,
} from '../core/types.js';
import { uploadSessionArchive, type ImportUploadProgress } from './rpc.js';

type Translator = (key: string, params?: Record<string, unknown>) => string;

interface WorkspaceItem {
  readonly workspaceId: string;
  readonly title: string;
  readonly path: string;
  readonly sessionIds?: readonly string[];
}

export interface ImportModalProps {
  ctx: any;
  initialWorkspaceId?: string;
  settings: ShareSettings;
  limits: ShareLimits | null;
  t: Translator;
  useWorkspaces?: <T>(selector: (state: { items: readonly WorkspaceItem[] }) => T) => T;
  useSessions?: <T>(selector: (state: { byId: Record<string, { id: string; retainedBy?: { mainView?: number } }> }) => T) => T;
  renderFactorySlot?: (name: string, props: Record<string, unknown>) => React.ReactNode;
  onClose: () => void;
  onNotify: (text: string, tone?: 'default' | 'success' | 'error' | 'warning') => void;
}

type ModalPhase =
  | { readonly kind: 'editing'; readonly error: string | null }
  | { readonly kind: 'running'; readonly progress: ImportUploadProgress }
  | { readonly kind: 'done'; readonly result: ShareImportResult; readonly workspaceTitle: string };

function useFallbackWorkspaces(ctx: any): readonly WorkspaceItem[] {
  const [items, setItems] = useState<readonly WorkspaceItem[]>(() => {
    const ws = ctx?.get?.('workspaces') ?? ctx?.workspaces;
    return ws?.list?.getSnapshot?.()?.items ?? [];
  });
  useEffect(() => {
    const ws = ctx?.get?.('workspaces') ?? ctx?.workspaces;
    const list = ws?.list;
    if (!list?.subscribe) return;
    const sync = () => setItems(list.getSnapshot()?.items ?? []);
    sync();
    return list.subscribe(sync);
  }, [ctx]);
  return items;
}

export function ImportModal({
  ctx,
  initialWorkspaceId,
  settings,
  limits,
  t,
  useWorkspaces,
  useSessions,
  renderFactorySlot,
  onClose,
  onNotify,
}: ImportModalProps) {
  const fallbackWorkspaces = useFallbackWorkspaces(ctx);
  const slotWorkspaces = useWorkspaces ? useWorkspaces((s) => s.items) : undefined;
  const workspaces = slotWorkspaces ?? fallbackWorkspaces;

  const activeSessionId = useSessions
    ? useSessions((s) =>
      Object.values(s.byId ?? {}).find((item) => (item?.retainedBy?.mainView ?? 0) > 0)?.id)
    : undefined;

  const [workspaceId, setWorkspaceId] = useState<string | undefined>(() => {
    if (initialWorkspaceId) return initialWorkspaceId;
    if (activeSessionId) {
      const match = workspaces.find((w) => w.sessionIds?.includes(activeSessionId));
      if (match) return match.workspaceId;
    }
    return workspaces[0]?.workspaceId;
  });

  useEffect(() => {
    if (!workspaceId && workspaces.length > 0) {
      if (initialWorkspaceId && workspaces.some((w) => w.workspaceId === initialWorkspaceId)) {
        setWorkspaceId(initialWorkspaceId);
        return;
      }
      if (activeSessionId) {
        const match = workspaces.find((w) => w.sessionIds?.includes(activeSessionId));
        if (match) {
          setWorkspaceId(match.workspaceId);
          return;
        }
      }
      setWorkspaceId(workspaces[0]?.workspaceId);
    }
  }, [activeSessionId, initialWorkspaceId, workspaceId, workspaces]);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ArchivePreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [titleDraft, setTitleDraft] = useState('');
  const [showTurnFilter, setShowTurnFilter] = useState(false);
  const [selectedTurns, setSelectedTurns] = useState<Set<number>>(new Set());
  const [openAfterImport, setOpenAfterImport] = useState(settings.openAfterImport);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [phase, setPhase] = useState<ModalPhase>({ kind: 'editing', error: null });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const workspaceBtnRef = useRef<HTMLButtonElement>(null);
  const requestAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    requestAbortRef.current?.abort();
  }, []);

  const selectedWorkspace = useMemo(
    () => workspaces.find((w) => w.workspaceId === workspaceId),
    [workspaceId, workspaces],
  );

  const inspectPickedFile = async (picked: File) => {
    setFile(picked);
    setPreview(null);
    setPhase({ kind: 'editing', error: null });
    const maxBytes = limits?.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
    if (picked.size > maxBytes) {
      setPhase({
        kind: 'editing',
        error: t('import.errorTooLarge', { limit: fileSizeText(maxBytes) }),
      });
      return;
    }
    setPreviewing(true);
    try {
      const buf = new Uint8Array(await picked.arrayBuffer());
      const parsed = previewShareArchive(buf, picked.name, {
        maxEntryBytes: limits?.maxEntryBytes,
      });
      setPreview(parsed);
      setTitleDraft(parsed.title);
      setSelectedTurns(new Set(parsed.turns.map((turn) => turn.index)));
      setShowTurnFilter(false);
    } catch (err: unknown) {
      const msg = err instanceof ShareArchiveError
        ? err.message
        : (err instanceof Error ? err.message : String(err));
      setPhase({ kind: 'editing', error: msg });
    } finally {
      setPreviewing(false);
    }
  };

  const handleOpenImportedSession = (sessionId: string) => {
    try {
      const uiWorkspace = ctx?.get?.('uiWorkspace') ?? ctx?.uiWorkspace;
      if (typeof uiWorkspace?.openSession === 'function') {
        uiWorkspace.openSession(sessionId);
      }
    } catch {
      // Ignore navigation failures if uiWorkspace is not mounted.
    }
  };

  const handleImport = async () => {
    if (!file || !preview || !selectedWorkspace || phase.kind === 'running') return;
    if (preview.turns.length > 0 && selectedTurns.size === 0) return;

    const ac = new AbortController();
    requestAbortRef.current = ac;
    setPhase({ kind: 'running', progress: { phase: 'uploading', fraction: 0 } });

    const allSelected = preview.turns.length === 0 || selectedTurns.size === preview.turns.length;
    const turnsSpec = allSelected ? undefined : formatTurnRangeSpec([...selectedTurns]);
    const trimmedTitle = titleDraft.trim();
    const customTitle = trimmedTitle && trimmedTitle !== preview.title ? trimmedTitle : undefined;

    try {
      const answer = await uploadSessionArchive(
        file,
        {
          workspaceId: selectedWorkspace.workspaceId,
          title: customTitle,
          turnsSpec,
        },
        (progress) => {
          if (!ac.signal.aborted) {
            setPhase({ kind: 'running', progress });
          }
        },
        ac.signal,
      );

      // Always refresh DSH's native session & workspace lists so the newly stored session appears immediately.
      try {
        const sessionsSvc = ctx?.get?.('sessions') ?? ctx?.sessions;
        await sessionsSvc?.refresh?.();
      } catch {
        // Non-fatal refresh warning
      }
      try {
        const workspacesSvc = ctx?.get?.('workspaces') ?? ctx?.workspaces;
        await workspacesSvc?.refresh?.();
      } catch {
        // Optional refresh
      }

      if (ac.signal.aborted) return;

      if ('transport' in answer) {
        setPhase({ kind: 'editing', error: answer.transport });
        return;
      }
      if (!answer.ok) {
        setPhase({ kind: 'editing', error: answer.error.message });
        return;
      }

      const imported = answer.value;
      if (openAfterImport) {
        handleOpenImportedSession(imported.sessionId);
        onNotify(
          t('import.toastSuccess', { title: imported.title || imported.sessionId }),
          'success',
        );
        onClose();
        return;
      }

      setPhase({
        kind: 'done',
        result: imported,
        workspaceTitle: selectedWorkspace.title,
      });
    } catch (err: unknown) {
      if (ac.signal.aborted) return;
      setPhase({
        kind: 'editing',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const closeSafely = () => {
    requestAbortRef.current?.abort();
    onClose();
  };

  const running = phase.kind === 'running';
  const canSubmit = !running
    && !previewing
    && file !== null
    && preview !== null
    && selectedWorkspace !== undefined
    && (preview.turns.length === 0 || selectedTurns.size > 0);

  const progressLabel = (progress: ImportUploadProgress): string => {
    switch (progress.phase) {
      case 'uploading':
        return t('import.progressUploading', { percent: String(Math.floor(progress.fraction * 100)) });
      case 'reading':
        return t('import.progressReading');
      case 'attachments':
        return t('import.progressAttachments', { done: String(progress.done), total: String(progress.total) });
      case 'writing':
        return t('import.progressWriting', { done: String(progress.done), total: String(progress.total) });
      case 'attaching':
        return t('import.progressAttaching');
    }
  };

  const progressProps = (progress: ImportUploadProgress): { value?: number; max?: number } => {
    if (progress.phase === 'uploading') return { value: progress.fraction, max: 1 };
    if (progress.phase === 'attachments' && progress.total > 0) return { value: progress.done, max: progress.total };
    if (progress.phase === 'writing' && progress.total > 0) return { value: progress.done, max: progress.total };
    return {};
  };

  if (phase.kind === 'done') {
    const { result, workspaceTitle } = phase;
    return (
      <Modal
        open
        onClose={closeSafely}
        closeLabel={t('common.close')}
        title={t('import.title')}
        className="dshs-modal"
        footer={
          <div className="dshs-footer-wrap">
            <div className="dshs-footer-right">
              <Button variant="outline" onClick={closeSafely}>
                {t('common.done')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  handleOpenImportedSession(result.sessionId);
                  closeSafely();
                }}
              >
                {t('import.openSession')}
              </Button>
            </div>
          </div>
        }
      >
        <div className="dshs-body">
          <div className="dshs-summary-card" role="status">
            <div className="dshs-summary-title">
              <IconCheckCircleOutlineRegular size={18} />
              <span>{t('import.doneTitle')}</span>
            </div>
            <div className="dshs-hint">
              {t('import.doneDesc', {
                title: result.title || result.sessionId,
                workspace: workspaceTitle,
                turns: String(result.turnCount),
              })}
            </div>
            <div className="dshs-meta-tags">
              <Tag tone="quiet">{t('import.metaTurns', { count: String(result.turnCount) })}</Tag>
              {result.importedImages > 0 && (
                <Tag tone="quiet">{t('import.metaImages', { count: String(result.importedImages) })}</Tag>
              )}
              {result.importedFiles > 0 && (
                <Tag tone="quiet">{t('import.metaFiles', { count: String(result.importedFiles) })}</Tag>
              )}
              {result.subagentCount > 0 && (
                <Tag tone="quiet">{t('import.metaSubagents', { count: String(result.subagentCount) })}</Tag>
              )}
            </div>
          </div>
          {result.warnings.length > 0 && (
            <div className="dshs-warning">
              <IconWarningOutlineRegular size={15} />
              <span>{result.warnings.join(' · ')}</span>
            </div>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onClose={closeSafely}
      closeLabel={t('common.close')}
      title={t('import.title')}
      description={t('import.description')}
      className="dshs-modal"
      footer={
        <div className="dshs-footer-wrap">
          <div className="dshs-footer-right">
            <Button variant="outline" onClick={closeSafely}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={!canSubmit}
              icon={<IconUploadOutlineRegular size={15} />}
              onClick={() => void handleImport()}
            >
              {phase.kind === 'running' ? progressLabel(phase.progress) : t('import.submit')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="dshs-body">
        {/* Dropzone / File Selection */}
        <div className="dshs-section">
          <span className="dshs-label">{t('import.fileLabel')}</span>
          <input
            ref={fileInputRef}
            className="dshs-hidden-input"
            type="file"
            accept=".zip,application/zip,.jsonl"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              if (picked) void inspectPickedFile(picked);
              e.target.value = '';
            }}
          />

          {!file ? (
            <div
              className={`dshs-dropzone${dragOver ? ' dshs-dragover' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => !running && fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !running) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (!running) setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (running) return;
                const dropped = e.dataTransfer?.files?.[0];
                if (dropped) void inspectPickedFile(dropped);
              }}
            >
              <div className="dshs-dropzone-icon">
                <IconUploadOutlineRegular size={22} />
              </div>
              <span>{t('import.dropHint')}</span>
              <span className="dshs-hint">{t('import.acceptHint')}</span>
            </div>
          ) : (
            <div className="dshs-file-summary">
              <div className="dshs-file-meta">
                <span className="dshs-file-name" title={file.name}>
                  {file.name}
                </span>
                <div className="dshs-meta-tags">
                  <Tag tone="quiet">{fileSizeText(file.size)}</Tag>
                  {previewing && <Tag tone="info">{t('import.previewing')}</Tag>}
                  {preview && (
                    <>
                      <Tag tone="quiet">{t('import.metaTurns', { count: String(preview.turns.length) })}</Tag>
                      {preview.imageCount > 0 && (
                        <Tag tone="quiet">{t('import.metaImages', { count: String(preview.imageCount) })}</Tag>
                      )}
                      {preview.fileCount > 0 && (
                        <Tag tone="quiet">{t('import.metaFiles', { count: String(preview.fileCount) })}</Tag>
                      )}
                      {preview.subagentCount > 0 && (
                        <Tag tone="quiet">{t('import.metaSubagents', { count: String(preview.subagentCount) })}</Tag>
                      )}
                    </>
                  )}
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={running}
                onClick={() => fileInputRef.current?.click()}
              >
                {t('import.changeFile')}
              </Button>
            </div>
          )}
        </div>

        {/* Archive Preview & Editable Title */}
        {preview && (
          <>
            {preview.missingAttachments.length > 0 && (
              <div className="dshs-warning">
                <IconWarningOutlineRegular size={15} />
                <span>
                  {t('import.missingAttachmentsWarn', { count: String(preview.missingAttachments.length) })}
                </span>
              </div>
            )}

            <div className="dshs-section">
              <div className="dshs-field-header">
                <span className="dshs-label">{t('import.titleLabel')}</span>
                {preview.turns.length > 1 && (
                  <button
                    type="button"
                    className="dshs-turn-toggle-link"
                    disabled={running}
                    onClick={() => setShowTurnFilter((v) => !v)}
                  >
                    {showTurnFilter
                      ? t('import.hideTurnFilter')
                      : t('import.showTurnFilter', {
                        selected: String(selectedTurns.size),
                        total: String(preview.turns.length),
                      })}
                  </button>
                )}
              </div>
              <Input
                icon={<IconEditOutlineRegular size={15} />}
                value={titleDraft}
                placeholder={t('import.titlePlaceholder')}
                disabled={running}
                onChange={(e) => setTitleDraft(e.target.value)}
              />
            </div>

            {showTurnFilter && preview.turns.length > 0 && (
              <div className="dshs-turn-list">
                {preview.turns.map((turn) => {
                  const checked = selectedTurns.has(turn.index);
                  return (
                    <div
                      key={turn.index}
                      className={`dshs-turn-card${checked ? ' dshs-selected' : ''}`}
                      onClick={() => {
                        if (running) return;
                        setSelectedTurns((prev) => {
                          const next = new Set(prev);
                          if (next.has(turn.index)) next.delete(turn.index);
                          else next.add(turn.index);
                          return next;
                        });
                      }}
                    >
                      <div className="dshs-turn-check" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={checked}
                          disabled={running}
                          onChange={(nextChecked) => {
                            setSelectedTurns((prev) => {
                              const next = new Set(prev);
                              if (nextChecked) next.add(turn.index);
                              else next.delete(turn.index);
                              return next;
                            });
                          }}
                          label=""
                        />
                      </div>
                      <div className="dshs-turn-main">
                        <div className="dshs-turn-badges">
                          <span className="dshs-turn-num">#{turn.index}</span>
                          {turn.imageCount > 0 && (
                            <Tag tone="quiet">{t('export.imagesTag', { count: String(turn.imageCount) })}</Tag>
                          )}
                        </div>
                        <div className="dshs-turn-prompt">
                          {turn.promptPreview || t('export.emptyPrompt')}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* Target Workspace Picker */}
        <div className="dshs-section">
          <span className="dshs-label">{t('import.workspaceLabel')}</span>
          {renderFactorySlot ? (
            <>
              <button
                ref={workspaceBtnRef}
                type="button"
                className="dshs-workspace-btn"
                disabled={running || workspaces.length === 0}
                aria-haspopup="menu"
                aria-expanded={pickerOpen}
                title={selectedWorkspace?.path}
                onClick={() => setPickerOpen((open) => !open)}
              >
                <IconFolderCloseRegular size={16} />
                <span className="dshs-workspace-title">
                  {selectedWorkspace?.title ?? t('import.chooseWorkspace')}
                </span>
                {selectedWorkspace?.path && (
                  <span className="dshs-workspace-path">{selectedWorkspace.path}</span>
                )}
                <IconChevronDownOutlineRegular size={14} />
              </button>
              {renderFactorySlot('workspace.picker', {
                open: pickerOpen,
                anchorRef: workspaceBtnRef,
                selectedId: workspaceId,
                onPick: (id: string) => {
                  setWorkspaceId(id);
                  setPickerOpen(false);
                },
                onClose: () => setPickerOpen(false),
              })}
            </>
          ) : (
            <select
              className="dshs-workspace-btn"
              value={workspaceId ?? ''}
              disabled={running || workspaces.length === 0}
              onChange={(e) => setWorkspaceId(e.target.value || undefined)}
            >
              {workspaces.map((w) => (
                <option key={w.workspaceId} value={w.workspaceId}>
                  {w.title} ({w.path})
                </option>
              ))}
            </select>
          )}
          {workspaces.length === 0 && (
            <span className="dshs-hint">{t('import.noWorkspaces')}</span>
          )}
        </div>

        {/* Open After Import Toggle */}
        <div className="dshs-option-row">
          <div className="dshs-option-text">
            <span className="dshs-label">{t('import.openAfterImport')}</span>
            <span className="dshs-hint">{t('import.openAfterImportDesc')}</span>
          </div>
          <Switch
            checked={openAfterImport}
            disabled={running}
            label={t('import.openAfterImport')}
            onChange={setOpenAfterImport}
          />
        </div>

        {phase.kind === 'running' && (
          <progress
            className="dshs-progress"
            aria-label={progressLabel(phase.progress)}
            {...progressProps(phase.progress)}
          />
        )}

        {phase.kind === 'editing' && phase.error && (
          <div className="dshs-alert" role="alert">
            <IconWarningOutlineRegular size={16} />
            <span>{phase.error}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
