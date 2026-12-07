import React, { useEffect, useState } from 'react';
import {
  IconDownloadOutlineRegular,
  IconShareOutlineMedium,
  IconShareOutlineRegular,
  IconUploadOutlineMedium,
  IconUploadOutlineRegular,
  Toast,
  Tooltip,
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
import { SettingsSectionWrapper } from './SettingsSectionWrapper.js';
import { ShareUiStore } from './store.js';
import { SHARE_CSS } from './styles.js';

export { RemoteCallError, rpc } from './rpc.js';

const NS = 'dsh-share';
const PLUGIN_ID = 'dsh-share';
const COMMAND_NAME = 'share';
const ICON_EXPORT_KEY = 'dsh-share.export';
const ICON_IMPORT_KEY = 'dsh-share.import';

type Translator = (key: string, params?: Record<string, unknown>) => string;

export function ShareIcon({ size }: { size?: number }) {
  return <IconShareOutlineRegular size={size ?? 14} />;
}

function matchesCommandLabel(label: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return false;
  const haystack = label.toLowerCase();
  if (haystack.includes(needle)) return true;
  let at = 0;
  for (const ch of needle) {
    const found = haystack.indexOf(ch, at);
    if (found < 0) return false;
    at = found + 1;
  }
  return true;
}

function registerCommandFace(ctx: any, t: Translator): void {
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

      let matched = false;
      const next = rows.map((row: any) => {
        if (row?.name !== COMMAND_NAME) return row;
        matched = true;
        return decorate(row);
      });
      if (matched) return next;

      const query = typeof req?.query === 'string' ? req.query : '';
      const label = t('command.label');
      if (!query || !matchesCommandLabel(label, query)) return next;

      const sessionId = typeof session?.sessionId === 'string' ? session.sessionId : '';
      const descriptor = sessionId ? this?.directory?.resolve?.(sessionId, COMMAND_NAME) : undefined;
      if (!descriptor) return next;
      if (req?.position !== 'leading' && descriptor.input !== undefined) return next;

      return [
        ...next,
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
    });
  });
}

/**
 * Intercept DSH's native `sessionLogDownload.download(sessionId)` controller method so clicking
 * the official "下载 Session 日志" menu item (or running `/export`) opens our turn-selection &
 * title-editing export dialog. Cleanly restores the original method on plugin disposal.
 */
function hookNativeSessionLogDownload(ctx: any, store: ShareUiStore): void {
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
    const wrapped = function (this: any, sessionId: string): Promise<void> {
      if (disposed || !store.getSnapshot().settings.interceptNativeDownload) {
        return original.call(this, sessionId);
      }
      store.openExport(sessionId, () => original.call(this, sessionId));
      return Promise.resolve();
    };

    scope.effect(() => {
      controller.download = wrapped;
      return () => {
        disposed = true;
        const currentDesc = Object.getOwnPropertyDescriptor(controller, 'download');
        if (currentDesc?.value === wrapped) {
          if (ownDesc) Object.defineProperty(controller, 'download', ownDesc);
          else delete controller.download;
        }
      };
    }, 'dsh-share: native sessionLogDownload enhancement');
  });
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
          settings={snap.settings}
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
        <div className="dshs-settings-toast-wrap">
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

/** Native sidebar action button placed right alongside "New Session" (mirrors official chat-import). */
function SidebarImportAction(props: {
  wide?: boolean;
  children?: React.ReactNode;
  store: ShareUiStore;
  t: Translator;
}) {
  const { wide, children, store, t } = props;
  return (
    <>
      {children}
      <Tooltip label={t('sidebar.importTooltip')} delayMs={450} side={wide ? 'bottom' : 'right'}>
        <button
          type="button"
          className={`dshs-sidebar-trigger${wide ? ' dshs-wide' : ''}`}
          aria-label={t('sidebar.importTooltip')}
          onClick={() => store.openImport()}
        >
          {wide ? <IconUploadOutlineMedium size={14} /> : <IconUploadOutlineRegular size={18} />}
        </button>
      </Tooltip>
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

  // Sync persisted settings from host as soon as connection is live.
  void rpc<{ settings: ShareSettings; limits: ShareLimits }>(ctx, 'getSettings')
    .then((res) => {
      if (res?.settings) store.setSettings(res.settings, res.limits ?? null);
    })
    .catch(() => {
      // Keep defaults until settings panel or next call succeeds.
    });

  // Inject scoped stylesheet.
  ctx.effect(() => {
    const style = document.createElement('style');
    style.dataset.plugin = PLUGIN_ID;
    style.textContent = SHARE_CSS;
    document.head.append(style);
    return () => style.remove();
  });

  // 1) Enhance DSH's native "下载 Session 日志" (and `/export`) with turn selection + title editor.
  hookNativeSessionLogDownload(ctx, store);

  // 2) Register context menu icons.
  ctx.effect(() =>
    ctx.slots.inject('contextMenu.icon', function* () {
      yield ctx.slots.register({ name: 'contextMenu.icon', key: ICON_EXPORT_KEY }, () => (
        <IconDownloadOutlineRegular size={16} />
      ));
      yield ctx.slots.register({ name: 'contextMenu.icon', key: ICON_IMPORT_KEY }, () => (
        <IconUploadOutlineRegular size={16} />
      ));
    }),
  );

  // 3) Register context menu items across sessionHeader, sidebar session rows, and workspaces.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['contextMenus'], (scope: any) => {
      const menus = scope?.contextMenus ?? scope?.get?.('contextMenus');
      if (!menus || typeof menus.register !== 'function') return;

      // Top-right `...` menu of an open session (right after native "下载 Session 日志").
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
                    label: t('menu.exportSession'),
                    icon: { key: ICON_EXPORT_KEY },
                    run: () => store.openExport(sessionId),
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

  // 4) Sidebar action button beside "New Session" for 1-click import.
  ctx.effect(() =>
    ctx.slots.inject('sidebar.session.action', () =>
      ctx.slots.register(
        {
          name: 'sidebar.session.action',
          id: 'dsh-share-import',
          locale: NS,
          inject: () => ({ store, t }),
        },
        SidebarImportAction,
      ),
    ),
  );

  // 5) Root overlay for ExportModal, ImportModal, and Toasts.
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

  // 6) Native Settings -> 会话分享 page.
  ctx.effect(() =>
    ctx.slots.inject('settings.section', () =>
      ctx.slots.register(
        {
          name: 'settings.section',
          id: PLUGIN_ID,
          order: 28,
          label: () => t('settings.nav'),
          locale: NS,
          inject: () => ({ ctx, store, t }),
        },
        SettingsSectionWrapper,
      ),
    ),
  );

  ctx.effect(() =>
    ctx.slots.inject('settings.section.icon', () =>
      ctx.slots.register(
        {
          name: 'settings.section.icon',
          id: PLUGIN_ID,
          locale: NS,
        },
        ({ size }: any) => <IconShareOutlineMedium size={size ?? 16} />,
      ),
    ),
  );

  // 7) `/share` slash command dispatch (`export` / `import`).
  if (typeof ctx.on === 'function') {
    ctx.on('command/executed', (sessionId: string, commandName: string, result: any) => {
      if (commandName !== COMMAND_NAME || result?.kind !== 'success') return;
      const text = typeof result?.text === 'string' ? result.text : '';
      if (text.includes('import dialog')) {
        store.openImport();
      } else if (text.includes('export dialog') && sessionId) {
        store.openExport(sessionId);
      }
    });
  }

  registerCommandFace(ctx, t);
}
