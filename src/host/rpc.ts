import { Remote, RemoteError, TypertRemoteService, type RemoteErrorCode } from '@deepseek-ai/dsh-typert-protocol';
import type { ShareLimits, ShareSettings } from '../core/types.js';
import { inspectStoredSession, type ShareExportDeps } from './exporter.js';
import type { ShareSettingsStore } from './settings.js';

declare module '@deepseek-ai/dsh-typert-protocol/types' {
  interface RemoteErrorDetailsMap {
    'share/unauthorized': Record<string, unknown>;
    'share/invalid': Record<string, unknown>;
    'share/not-found': Record<string, unknown>;
    'share/error': Record<string, unknown>;
  }
}

type Payload = Record<string, unknown>;

const MUTATING_ENDPOINTS = new Set(['updateSettings']);

function assertAuthorized(endpoint: string, peer: any): void {
  if (!MUTATING_ENDPOINTS.has(endpoint)) return;
  if (!peer) return;
  const principalKind = peer?.principal?.kind;
  const interactions = peer?.interactions;
  if (principalKind !== undefined && principalKind !== 'owner') {
    throw new RemoteError(
      'share/unauthorized' as RemoteErrorCode,
      'Only the session owner may modify dsh-share settings.',
      { endpoint },
    );
  }
  if (interactions !== undefined && interactions !== 'answer') {
    throw new RemoteError(
      'share/unauthorized' as RemoteErrorCode,
      'This connection does not have permission to modify dsh-share settings.',
      { endpoint },
    );
  }
}

export class ShareRpcService extends TypertRemoteService {
  constructor(
    ctx: any,
    private readonly settingsStore: ShareSettingsStore,
    private readonly getExportDeps: () => ShareExportDeps,
    private readonly limits: ShareLimits,
  ) {
    super(ctx, 'dshShare');
  }

  private async invoke(endpoint: string, payload: Payload = {}, signal?: AbortSignal): Promise<unknown> {
    assertAuthorized(endpoint, (this.ctx as any)?.invocation?.peer);
    try {
      switch (endpoint) {
        case 'getSettings': {
          const settings = await this.settingsStore.load();
          return { settings, limits: this.limits };
        }
        case 'updateSettings': {
          const patch: Partial<ShareSettings> = {};
          if (typeof payload['interceptNativeDownload'] === 'boolean') {
            patch.interceptNativeDownload = payload['interceptNativeDownload'];
          }
          if (typeof payload['defaultIncludeDescendants'] === 'boolean') {
            patch.defaultIncludeDescendants = payload['defaultIncludeDescendants'];
          }
          if (typeof payload['openAfterImport'] === 'boolean') {
            patch.openAfterImport = payload['openAfterImport'];
          }
          if (typeof payload['titleInFilename'] === 'boolean') {
            patch.titleInFilename = payload['titleInFilename'];
          }
          const settings = await this.settingsStore.update(patch);
          return { settings, limits: this.limits };
        }
        case 'inspectSession': {
          const sessionId = typeof payload['sessionId'] === 'string' ? payload['sessionId'].trim() : '';
          if (!sessionId) {
            throw new RemoteError('share/invalid' as RemoteErrorCode, 'Missing sessionId.', { endpoint });
          }
          const info = await inspectStoredSession(this.getExportDeps(), sessionId, signal);
          if (!info) {
            throw new RemoteError('share/not-found' as RemoteErrorCode, `Session "${sessionId}" was not found.`, {
              sessionId,
            });
          }
          return info;
        }
        case 'getLimits':
          return this.limits;
        default:
          throw new RemoteError('share/invalid' as RemoteErrorCode, `Unknown dshShare endpoint "${endpoint}".`, {
            endpoint,
          });
      }
    } catch (error) {
      if ((error as any)?.isDSHRemoteError) throw error;
      throw new RemoteError(
        'share/error' as RemoteErrorCode,
        error instanceof Error ? error.message : String(error),
        { endpoint },
        { cause: error },
      );
    }
  }

  @Remote
  async call(endpoint: string, payload: Payload, signal: AbortSignal) {
    return this.invoke(endpoint, payload, signal);
  }

  @Remote
  async getSettings(payload: Payload, signal: AbortSignal) {
    return this.invoke('getSettings', payload, signal);
  }

  @Remote
  async updateSettings(payload: Payload, signal: AbortSignal) {
    return this.invoke('updateSettings', payload, signal);
  }

  @Remote
  async inspectSession(payload: Payload, signal: AbortSignal) {
    return this.invoke('inspectSession', payload, signal);
  }

  @Remote
  async getLimits(payload: Payload, signal: AbortSignal) {
    return this.invoke('getLimits', payload, signal);
  }
}
