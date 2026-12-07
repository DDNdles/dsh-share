import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_SHARE_SETTINGS, type ShareSettings } from '../core/types.js';

export function sanitizeShareSettings(raw: unknown): ShareSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SHARE_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    interceptNativeDownload: typeof obj['interceptNativeDownload'] === 'boolean'
      ? obj['interceptNativeDownload']
      : DEFAULT_SHARE_SETTINGS.interceptNativeDownload,
    defaultIncludeDescendants: typeof obj['defaultIncludeDescendants'] === 'boolean'
      ? obj['defaultIncludeDescendants']
      : DEFAULT_SHARE_SETTINGS.defaultIncludeDescendants,
    openAfterImport: typeof obj['openAfterImport'] === 'boolean'
      ? obj['openAfterImport']
      : DEFAULT_SHARE_SETTINGS.openAfterImport,
    titleInFilename: typeof obj['titleInFilename'] === 'boolean'
      ? obj['titleInFilename']
      : DEFAULT_SHARE_SETTINGS.titleInFilename,
  };
}

export class ShareSettingsStore {
  private readonly filePath: string;
  private cached: ShareSettings | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'settings.json');
  }

  async load(): Promise<ShareSettings> {
    if (this.cached) return { ...this.cached };
    try {
      const text = await fs.readFile(this.filePath, 'utf8');
      this.cached = sanitizeShareSettings(JSON.parse(text));
    } catch (error: any) {
      if (error?.code !== 'ENOENT') {
        this.cached = { ...DEFAULT_SHARE_SETTINGS };
      } else {
        this.cached = { ...DEFAULT_SHARE_SETTINGS };
      }
    }
    return { ...this.cached };
  }

  async update(patch: Partial<ShareSettings>): Promise<ShareSettings> {
    const current = await this.load();
    const next = sanitizeShareSettings({ ...current, ...patch });
    this.cached = next;
    const write = async () => {
      const dir = path.dirname(this.filePath);
      await fs.mkdir(dir, { recursive: true });
      const tmp = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
      await fs.writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
      await fs.rename(tmp, this.filePath);
    };
    this.writeChain = this.writeChain.then(write, write);
    await this.writeChain;
    return { ...next };
  }
}
