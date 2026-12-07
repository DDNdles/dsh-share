import React, { useEffect, useState } from 'react';
import {
  IconDownloadOutlineRegular,
  IconShareOutlineRegular,
  IconUploadOutlineRegular,
  Toast,
} from '@deepseek-ai/dsh-client-ui-primitives';
import de from '../../locale/de.json' with { type: 'json' };
import en from '../../locale/en.json' with { type: 'json' };
import es from '../../locale/es.json' with { type: 'json' };
import fr from '../../locale/fr.json' with { type: 'json' };
import ja from '../../locale/ja.json' with { type: 'json' };
import pt from '../../locale/pt.json' with { type: 'json' };
import ru from '../../locale/ru.json' with { type: 'json' };
import zh from '../../locale/zh.json' with { type: 'json' };
import type { ShareLimits, ShareSettings } from '../core/types.js';
import { ExportModal } from './ExportModal.js';
import { ImportModal } from './ImportModal.js';
import { flattenDictionary } from './locale.js';
import { rpc } from './rpc.js';
import { ShareUiStore } from './store.js';
import { SHARE_CSS } from './styles.js';

export { RemoteCallError, rpc } from './rpc.js';

const NS = 'dsh-share';
const PLUGIN_ID = 'dsh-share';
const COMMAND_NAME = 'share';
const NATIVE_EXPORT_COMMAND = 'export';
const NATIVE_DOWNLOAD_NS = 'session-log-download';
const NATIVE_DOWNLOAD_MENU_KEY = 'menu.download';
const NATIVE_DOWNLOAD_ICON_KEY = 'session-log-download.download';
const ICON_EXPORT_KEY = 'dsh-share.export';
const ICON_IMPORT_KEY = 'dsh-share.import';

type Translator = (key: string, params?: Record<string, unknown>) => string;

export function ShareIcon({ size }: { size?: number }) {
  return <IconShareOutlineRegular size={size ?? 14} />;
}

const SHARE_SEARCH_ALIASES = ['share', 'export', 'download', 'import', '导出', '下载', '导入', '分享'];

function matchesCommandQuery(label: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return false;
  const haystacks = [label.toLowerCase(), ...SHARE_SEARCH_ALIASES];
  for (const haystack of haystacks) {
    if (haystack.includes(needle)) return true;
    let at = 0;
    let matched = true;
    for (const ch of needle) {
      const found = haystack.indexOf(ch, at);
      if (found < 0) {
        matched = false;
        break;
      }
      at = found + 1;
    }
    if (matched) return true;
  }
  return false;
}

/**
 * Unify DSH's built-in `/export` ("下载日志") and `/share` ("会话分享") into a single `/share`
 * command entry in the `/` palette, and attach a native 2-option popup (Export / Import) for bare `/share`.
 */
function registerCommandFace(
  ctx: any,
  t: Translator,
  store: ShareUiStore,
  getRawFallback: () => ((sessionId: string) => Promise<void>) | undefined,
): void {
  if (typeof ctx?.inject !== 'function') return;
  ctx.inject(['commandUi'], (scope: any) => {
    const commandUi = scope?.commandUi ?? scope?.get?.('commandUi');
    if (!commandUi || typeof commandUi.candidates !== 'function') return;
    const ownDesc = Object.getOwnPropertyDescriptor(commandUi, 'candidates');
    const proto = Object.getPrototypeOf(commandUi);
    const original = ownDesc ? ownDesc.value : proto?.candidates ?? commandUi.candidates;
    if (typeof original !== 'function') return;

    let disposed = false;
    const decorate = (row: any) => ({
      ...row,
      label: t('command.label'),
      description: t('command.description'),
      icon: ShareIcon,
    });

    const wrapped = async function (this: any, session: any, req: any) {
      const rows = await original.call(this, session, req);
      if (disposed || !Array.isArray(rows)) return rows;

      // Merge native `/export` into `/share` by removing the duplicate `export` candidate row.
      let matched = false;
      const filtered: any[] = [];
      for (const row of rows) {
        if (row?.name === NATIVE_EXPORT_COMMAND) continue;
        if (row?.name === COMMAND_NAME) {
          matched = true;
          filtered.push(decorate(row));
        } else {
          filtered.push(row);
        }
      }
      if (matched) return filtered;

      const query = typeof req?.query === 'string' ? req.query : '';
      const label = t('command.label');
      if (!query || !matchesCommandQuery(label, query)) return filtered;

      const sessionId = typeof session?.sessionId === 'string' ? session.sessionId : '';
      const descriptor = sessionId ? this?.directory?.resolve?.(sessionId, COMMAND_NAME) : undefined;
      if (!descriptor) return filtered;
      if (req?.position !== 'leading' && descriptor.input !== undefined) return filtered;

      return [
        ...filtered,
        decorate({
          name: descriptor.name,
          description: descriptor.description,
          ...(descriptor.input !== undefined ? { hint: descriptor.input.hint } : {}),
        }),
      ];
    };

    scope.effect(() => {
      commandUi.candidates = wrapped;
      return () => {
        disposed = true;
        const currentDesc = Object.getOwnPropertyDescriptor(commandUi, 'candidates');
        if (currentDesc?.value === wrapped) {
          if (ownDesc) Object.defineProperty(commandUi, 'candidates', ownDesc);
          else delete commandUi.candidates;
        }
      };
    }, 'dsh-share: unified /share command palette');

    if (typeof commandUi.decorate === 'function') {
      scope.effect(
        () =>
          commandUi.decorate({
            name: COMMAND_NAME,
            available: () => true,
            ui: {
              kind: 'popupSelect',
              options: async () => [
                {
                  id: 'export',
                  label: t('command.optionExport'),
                  detail: t('command.optionExportDetail'),
                },
                {
                  id: 'import',
                  label: t('command.optionImport'),
                  detail: t('command.optionImportDetail'),
                },
              ],
              onSelect: (option: { id: string }, session: { sessionId?: string }) => {
                if (option.id === 'import') {
                  store.openImport();
                } else if (option.id === 'export' && session?.sessionId) {
                  const raw = getRawFallback();
                  store.openExport(
                    session.sessionId,
                    raw ? () => raw(session.sessionId!) : undefined,
                  );
                }
              },
            },
          }),
        'dsh-share: /share bare popup',
      );
    }
  });
}

/**
 * Intercept DSH's native `sessionLogDownload.download(sessionId)` controller method so clicking
 * the session header "导出 Session 日志" menu item (or manually running `/export`) opens our
 * turn-selection & title-editing export dialog. Cleanly restores the original method on disposal.
 */
function hookNativeSessionLogDownload(
  ctx: any,
  store: ShareUiStore,
  setRawFallback: (fn: ((sessionId: string) => Promise<void>) | undefined) => void,
): void {
  if (typeof ctx?.inject !== 'function') return;
  ctx.inject(['sessionLogDownload'], (scope: any) => {
    const controller = scope?.sessionLogDownload ?? scope?.get?.('sessionLogDownload');
    if (!controller || typeof controller.download !== 'function') return;

    const ownDesc = Object.getOwnPropertyDescriptor(controller, 'download');
    const proto = Object.getPrototypeOf(controller);
    const original: (sessionId: string) => Promise<void> =
      ownDesc ? ownDesc.value : proto?.download ?? controller.download;
    if (typeof original !== 'function') return;

    let disposed = false;
    const rawBound = (sessionId: string) => original.call(controller, sessionId);
    const wrapped = function (this: any, sessionId: string): Promise<void> {
      if (disposed) {
        return original.call(this, sessionId);
      }
      store.openExport(sessionId, () => original.call(this, sessionId));
      return Promise.resolve();
    };

    scope.effect(() => {
      controller.download = wrapped;
      setRawFallback(rawBound);
      return () => {
        disposed = true;
        setRawFallback(undefined);
        const currentDesc = Object.getOwnPropertyDescriptor(controller, 'download');
        if (currentDesc?.value === wrapped) {
          if (ownDesc) Object.defineProperty(controller, 'download', ownDesc);
          else delete controller.download;
        }
      };
    }, 'dsh-share: native sessionLogDownload enhancement');
  });
}

/**
 * Refine DSH's native `sessionHeader` menu label from "下载 Session 日志" to "导出 Session 日志"
 * across all 8 locales while `dsh-share` is active, and restore cleanly on plugin disposal.
 */
function hookNativeExportMenuLabel(ctx: any): void {
  const locale = ctx?.locale ?? ctx?.get?.('locale');
  if (!locale) return;

  const ownDesc = Object.getOwnPropertyDescriptor(locale, 'translate');
  const proto = Object.getPrototypeOf(locale);
  const original = ownDesc ? ownDesc.value : proto?.translate ?? locale.translate;
  if (typeof original !== 'function') return;

  let disposed = false;
  const wrapped = function (this: any, ns: string, key: string, params?: Record<string, unknown>) {
    if (!disposed && ns === NATIVE_DOWNLOAD_NS && key === NATIVE_DOWNLOAD_MENU_KEY) {
      return original.call(this, NS, 'menu.exportLog', params);
    }
    return original.call(this, ns, key, params);
  };

  ctx.effect(() => {
    locale.translate = wrapped;
    return () => {
      disposed = true;
      const currentDesc = Object.getOwnPropertyDescriptor(locale, 'translate');
      if (currentDesc?.value === wrapped) {
        if (ownDesc) Object.defineProperty(locale, 'translate', ownDesc);
        else delete locale.translate;
      }
    };
  }, 'dsh-share: export menu label localization');
}

/** Root overlay hosting the selective export modal, native import modal, and toast notices. */
function ShareOverlayHost(props: {
  ctx: any;
  store: ShareUiStore;
  t: Translator;
  useWorkspaces?: any;
  useSessions?: any;
  renderFactorySlot?: any;
}) {
  const { ctx, store, t, useWorkspaces, useSessions, renderFactorySlot } = props;
  const [snap, setSnap] = useState(() => store.getSnapshot());
  useEffect(() => store.subscribe(() => setSnap(store.getSnapshot())), [store]);

  return (
    <>
      {snap.exportRequest && (
        <ExportModal
          key={snap.exportRequest.sessionId}
          ctx={ctx}
          sessionId={snap.exportRequest.sessionId}
          rawFallback={snap.exportRequest.rawFallback}
          settings={snap.settings}
          t={t}
          onClose={() => store.closeExport()}
          onNotify={(text, tone) => store.notify(text, tone)}
        />
      )}
      {snap.importRequest && (
        <ImportModal
          key={snap.importRequest.workspaceId ?? 'default'}
          ctx={ctx}
          initialWorkspaceId={snap.importRequest.workspaceId}
          limits={snap.limits}
          t={t}
          useWorkspaces={useWorkspaces}
          useSessions={useSessions}
          renderFactorySlot={renderFactorySlot}
          onClose={() => store.closeImport()}
          onNotify={(text, tone) => store.notify(text, tone)}
        />
      )}
      {snap.toast && (
        <div className="dshs-toast-wrap">
          <Toast
            key={snap.toast.id}
            text={snap.toast.text}
            tone={snap.toast.tone}
            onDone={() => store.clearToast(snap.toast?.id)}
          />
        </div>
      )}
    </>
  );
}

export const inject = ['connection', 'locale', 'slots'];

export function apply(ctx: any) {
  ctx.effect(() =>
    ctx.locale.register(NS, {
      de: flattenDictionary(de),
      en: flattenDictionary(en),
      es: flattenDictionary(es),
      fr: flattenDictionary(fr),
      ja: flattenDictionary(ja),
      pt: flattenDictionary(pt),
      ru: flattenDictionary(ru),
      zh: flattenDictionary(zh),
    }),
  );
  const t = ctx.locale.bind(NS);
  const store = new ShareUiStore();
  let rawDownloadFallback: ((sessionId: string) => Promise<void>) | undefined;

  // Sync limits & settings from host as soon as connection is live.
  void rpc<{ settings: ShareSettings; limits: ShareLimits }>(ctx, 'getSettings')
    .then((res) => {
      if (res?.settings) store.setSettings(res.settings, res.limits ?? null);
    })
    .catch(() => {
      // Keep defaults when host RPC is not ready yet.
    });

  // Inject scoped stylesheet.
  ctx.effect(() => {
    const style = document.createElement('style');
    style.dataset.plugin = PLUGIN_ID;
    style.textContent = SHARE_CSS;
    document.head.append(style);
    return () => style.remove();
  });

  // 1) Enhance DSH's native session log export with turn selection + title editor.
  hookNativeSessionLogDownload(ctx, store, (fn) => {
    rawDownloadFallback = fn;
  });
  hookNativeExportMenuLabel(ctx);

  // 2) Register context menu icons: Export = arrow out (upload), Import = arrow in (download).
  //    Also shadow DSH's native `session-log-download.download` icon with priority -10 so both
  //    rows in the sessionHeader `...` menu use the consistent export/import icon direction.
  ctx.effect(() =>
    ctx.slots.inject('contextMenu.icon', function* () {
      yield ctx.slots.register(
        { name: 'contextMenu.icon', key: NATIVE_DOWNLOAD_ICON_KEY, priority: -10 },
        () => <IconUploadOutlineRegular size={16} />,
      );
      yield ctx.slots.register({ name: 'contextMenu.icon', key: ICON_EXPORT_KEY }, () => (
        <IconUploadOutlineRegular size={16} />
      ));
      yield ctx.slots.register({ name: 'contextMenu.icon', key: ICON_IMPORT_KEY }, () => (
        <IconDownloadOutlineRegular size={16} />
      ));
    }),
  );

  // 3) Register context menu items across sessionHeader, sidebar session rows, and workspaces.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['contextMenus'], (scope: any) => {
      const menus = scope?.contextMenus ?? scope?.get?.('contextMenus');
      if (!menus || typeof menus.register !== 'function') return;

      // Top-right `...` menu of an open session (right after "导出 Session 日志").
      scope.effect(
        () =>
          menus.register({
            id: 'dsh-share.header-import',
            target: 'sessionHeader',
            order: 105,
            observe: () => [ctx.locale],
            resolve: () => [
              {
                id: 'import-session',
                label: t('menu.importSession'),
                icon: { key: ICON_IMPORT_KEY },
                run: () => store.openImport(),
              },
            ],
          }),
        'dsh-share: sessionHeader import menu item',
      );

      // Sidebar session row context menu: selective export directly from sidebar.
      scope.effect(
        () =>
          menus.register({
            id: 'dsh-share.session-export',
            target: 'session',
            order: 350,
            observe: () => [ctx.locale],
            resolve: ({ sessionId }: { sessionId?: string }) =>
              sessionId
                ? [
                  {
                    id: 'export-session',
                    label: t('menu.exportLog'),
                    icon: { key: ICON_EXPORT_KEY },
                    run: () =>
                      store.openExport(
                        sessionId,
                        rawDownloadFallback ? () => rawDownloadFallback!(sessionId) : undefined,
                      ),
                  },
                ]
                : [],
          }),
        'dsh-share: sidebar session export menu item',
      );

      // Sidebar workspace folder context menu: import directly into that workspace.
      scope.effect(
        () =>
          menus.register({
            id: 'dsh-share.workspace-import',
            target: 'workspace',
            order: 150,
            observe: () => [ctx.locale],
            resolve: ({ workspaceId }: { workspaceId?: string }) =>
              workspaceId
                ? [
                  {
                    id: 'import-into-workspace',
                    label: t('menu.importSession'),
                    icon: { key: ICON_IMPORT_KEY },
                    run: () => store.openImport(workspaceId),
                  },
                ]
                : [],
          }),
        'dsh-share: sidebar workspace import menu item',
      );
    });
  }

  // 4) Root overlay for ExportModal, ImportModal, and Toasts.
  ctx.effect(() =>
    ctx.slots.inject('shell.overlay', () =>
      ctx.slots.register(
        {
          name: 'shell.overlay',
          id: 'dsh-share-overlay',
          locale: NS,
          inject: () => ({ ctx, store, t }),
        },
        ShareOverlayHost,
      ),
    ),
  );

  // 5) `/share` slash command dispatch (`export` / `import`) + unified palette face.
  if (typeof ctx.on === 'function') {
    ctx.on('command/executed', (sessionId: string, commandName: string, result: any) => {
      if (commandName !== COMMAND_NAME || result?.kind !== 'success') return;
      const text = typeof result?.text === 'string' ? result.text : '';
      if (text.includes('import dialog')) {
        store.openImport();
      } else if (text.includes('export dialog') && sessionId) {
        store.openExport(
          sessionId,
          rawDownloadFallback ? () => rawDownloadFallback!(sessionId) : undefined,
        );
      }
    });
  }

  registerCommandFace(ctx, t, store, () => rawDownloadFallback);
}
