import { DEFAULT_SHARE_SETTINGS, type ShareLimits, type ShareSettings } from '../core/types.js';

export interface ExportModalRequest {
  readonly sessionId: string;
  readonly rawFallback?: () => Promise<void>;
}

export interface ImportModalRequest {
  readonly workspaceId?: string;
}

export interface ShareToastNotice {
  readonly id: number;
  readonly text: string;
  readonly tone: 'default' | 'success' | 'error' | 'warning';
}

export interface ShareUiSnapshot {
  readonly exportRequest: ExportModalRequest | null;
  readonly importRequest: ImportModalRequest | null;
  readonly settings: ShareSettings;
  readonly limits: ShareLimits | null;
  readonly toast: ShareToastNotice | null;
}

export class ShareUiStore {
  private snapshot: ShareUiSnapshot = {
    exportRequest: null,
    importRequest: null,
    settings: { ...DEFAULT_SHARE_SETTINGS },
    limits: null,
    toast: null,
  };
  private toastSeq = 0;
  private readonly listeners = new Set<() => void>();

  getSnapshot = (): ShareUiSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<ShareUiSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  openExport(sessionId: string, rawFallback?: () => Promise<void>): void {
    this.emit({
      importRequest: null,
      exportRequest: { sessionId, rawFallback },
    });
  }

  closeExport(): void {
    if (!this.snapshot.exportRequest) return;
    this.emit({ exportRequest: null });
  }

  openImport(workspaceId?: string): void {
    this.emit({
      exportRequest: null,
      importRequest: { workspaceId },
    });
  }

  closeImport(): void {
    if (!this.snapshot.importRequest) return;
    this.emit({ importRequest: null });
  }

  setSettings(settings: ShareSettings, limits?: ShareLimits | null): void {
    this.emit({
      settings: { ...settings },
      ...(limits !== undefined ? { limits } : {}),
    });
  }

  notify(text: string, tone: ShareToastNotice['tone'] = 'default'): void {
    this.emit({
      toast: { id: ++this.toastSeq, text, tone },
    });
  }

  clearToast(id?: number): void {
    if (!this.snapshot.toast) return;
    if (id !== undefined && this.snapshot.toast.id !== id) return;
    this.emit({ toast: null });
  }
}
