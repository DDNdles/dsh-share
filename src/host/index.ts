import path from 'node:path';
import Schema from '@deepseek-ai/schemastery';
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths';
import {
  DEFAULT_COMPRESSION_LEVEL,
  DEFAULT_MAX_ENTRY_BYTES,
  DEFAULT_MAX_TITLE_BYTES,
  DEFAULT_MAX_UPLOAD_BYTES,
  SHARE_EXPORT_PATH,
  SHARE_IMPORT_PATH,
  SHARE_INSPECT_PATH,
  type ShareCompressionLevel,
  type ShareLimits,
} from '../core/types.js';
import { registerShareCommand } from './command.js';
import type {
  HostAttachmentStore,
  HostConnectionService,
  HostSessionPersistence,
  HostSessionProjectionCache,
  HostSessionQueryEngine,
  HostSessionStore,
  HostWorkspaceRegistry,
} from './dsh.d.ts';
import { handleExportRoute, handleInspectRoute, type ShareExportDeps } from './exporter.js';
import { createImportUploadRoute, type ImportClaim, type ShareImportDeps } from './importer.js';
import { ShareRpcService } from './rpc.js';
import { ShareSettingsStore } from './settings.js';

export const name = 'dsh-share';
export const inject = ['typertGateway'];

export interface Config {
  dataDir?: string;
  compressionLevel?: ShareCompressionLevel;
  maxUploadBytes?: number;
  maxEntryBytes?: number;
  maxTitleBytes?: number;
}

export const Config: Schema<Config> = Schema.object({
  dataDir: Schema.string().default(''),
  compressionLevel: Schema.number().step(1).min(0).max(9).default(DEFAULT_COMPRESSION_LEVEL) as Schema<ShareCompressionLevel>,
  maxUploadBytes: Schema.natural().min(1).default(DEFAULT_MAX_UPLOAD_BYTES),
  maxEntryBytes: Schema.natural().min(1).default(DEFAULT_MAX_ENTRY_BYTES),
  maxTitleBytes: Schema.natural().min(1).default(DEFAULT_MAX_TITLE_BYTES),
});

export function apply(ctx: any, config: Config = {}): void {
  const dataDir = config.dataDir && config.dataDir.trim().length > 0
    ? path.resolve(config.dataDir)
    : path.join(resolveDshHome(), 'dsh-share');

  const compressionLevel = (config.compressionLevel ?? DEFAULT_COMPRESSION_LEVEL) as ShareCompressionLevel;
  const limits: ShareLimits = {
    maxUploadBytes: config.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES,
    maxEntryBytes: config.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES,
    maxTitleBytes: config.maxTitleBytes ?? DEFAULT_MAX_TITLE_BYTES,
  };

  const settingsStore = new ShareSettingsStore(dataDir);

  const getExportDeps = (): ShareExportDeps => ({
    sessionPersistence: ctx.get?.('sessionPersistence') as HostSessionPersistence | undefined,
    sessionQuery: ctx.get?.('sessionQuery') as HostSessionQueryEngine | undefined,
    attachments: ctx.get?.('attachments') as HostAttachmentStore | undefined,
    sessions: ctx.get?.('sessions') as HostSessionStore | undefined,
  });

  const getWorkspaceRegistry = (): HostWorkspaceRegistry | undefined =>
    ctx.get?.('workspaceRegistry') as HostWorkspaceRegistry | undefined;

  const createImportDeps = (): ShareImportDeps | undefined => {
    const persistence = ctx.get?.('sessionPersistence') as HostSessionPersistence | undefined;
    const registry = getWorkspaceRegistry();
    if (!persistence || !registry) return undefined;
    const sessions = ctx.get?.('sessions') as HostSessionStore | undefined;
    return {
      persistence,
      projectionCache: ctx.get?.('sessionProjectionCache') as HostSessionProjectionCache | undefined,
      attachments: ctx.get?.('attachments') as HostAttachmentStore | undefined,
      messageProjections: sessions?.messageProjections,
      workspaceRegistered: (id) => registry.get(id) !== undefined,
      warn: (msg) => ctx.logger?.warn?.(msg),
    };
  };

  // Single-slot import lock so concurrent imports serialize cleanly and unload cancels cleanly.
  let activeImport: { readonly controller: AbortController; readonly settled: Promise<void> } | undefined;
  const claimImport = (): ImportClaim | undefined => {
    if (activeImport !== undefined) return undefined;
    const controller = new AbortController();
    let resolveSettled!: () => void;
    const settled = new Promise<void>((resolve) => {
      resolveSettled = resolve;
    });
    activeImport = { controller, settled };
    return {
      signal: controller.signal,
      release: () => {
        activeImport = undefined;
        resolveSettled();
      },
    };
  };

  ctx.effect(
    () => async () => {
      activeImport?.controller.abort();
      await activeImport?.settled;
    },
    'dsh-share: active import lifecycle',
  );

  // Mount HTTP routes on DSH's authenticated Connection service whenever available.
  const mountHttpRoutes = (scope: any) => {
    const connection = (scope?.get?.('connection') ?? scope?.connection) as HostConnectionService | undefined;
    if (!connection?.fetch?.register) return;
    scope.effect(
      () =>
        connection.fetch.register({
          path: SHARE_INSPECT_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: (request) => handleInspectRoute(getExportDeps(), request),
        }),
      'dsh-share: inspect route',
    );

    scope.effect(
      () =>
        connection.fetch.register({
          path: SHARE_EXPORT_PATH,
          methods: ['GET', 'HEAD'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const settings = await settingsStore.load();
            return handleExportRoute(getExportDeps(), request, settings, compressionLevel);
          },
        }),
      'dsh-share: export route',
    );

    const importRoute = createImportUploadRoute({
      maxUploadBytes: limits.maxUploadBytes,
      maxEntryBytes: limits.maxEntryBytes,
      maxTitleBytes: limits.maxTitleBytes,
      claim: claimImport,
      resolveWorkspace: (id) => getWorkspaceRegistry()?.get(id),
      createDeps: createImportDeps,
      onError: (error) => ctx.logger?.error?.('dsh-share: import failed', error),
    });

    scope.effect(
      () =>
        connection.fetch.register({
          path: SHARE_IMPORT_PATH,
          methods: ['POST'],
          requestBody: 'streaming',
          fetch: importRoute,
        }),
      'dsh-share: import upload route',
    );
  };

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], mountHttpRoutes);
  } else {
    mountHttpRoutes(ctx);
  }

  // Mount Typert RPC service (`dshShare`).
  new ShareRpcService(ctx, settingsStore, getExportDeps, limits);

  // Register `/share` slash command.
  registerShareCommand(ctx, settingsStore);
  ctx.logger?.info?.('[dsh-share] active (selective export & native import ready)');
}

export { inspectStoredSession, prepareSelectiveExport, streamSelectiveZip } from './exporter.js';
export { importSessionArchive, ShareImportError } from './importer.js';
export { ShareSettingsStore, sanitizeShareSettings } from './settings.js';
