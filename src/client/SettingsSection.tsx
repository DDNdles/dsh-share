import React, { useEffect, useState } from 'react';
import {
  Button,
  IconUploadOutlineRegular,
  IconWarningOutlineRegular,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives';
import type { ShareLimits, ShareSettings } from '../core/types.js';
import { rpc } from './rpc.js';
import type { ShareUiStore } from './store.js';

type Translator = (key: string, params?: Record<string, unknown>) => string;

export function ShareSettingsSection({
  ctx,
  store,
  t,
}: {
  ctx: any;
  store: ShareUiStore;
  t: Translator;
}) {
  const [snap, setSnap] = useState(() => store.getSnapshot());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => store.subscribe(() => setSnap(store.getSnapshot())), [store]);

  useEffect(() => {
    const ac = new AbortController();
    void rpc<{ settings: ShareSettings; limits: ShareLimits }>(ctx, 'getSettings', {}, ac.signal)
      .then((res) => {
        if (!ac.signal.aborted && res?.settings) {
          store.setSettings(res.settings, res.limits ?? null);
        }
      })
      .catch((err: unknown) => {
        if (!ac.signal.aborted) {
          setError(err instanceof Error ? err.message : t('errors.load'));
        }
      });
    return () => ac.abort();
  }, [ctx, store, t]);

  const updateToggle = async (key: keyof ShareSettings, value: boolean) => {
    const previous = snap.settings;
    const optimistic = { ...previous, [key]: value };
    store.setSettings(optimistic);
    setSaving(true);
    setError(null);
    try {
      const res = await rpc<{ settings: ShareSettings; limits: ShareLimits }>(ctx, 'updateSettings', {
        [key]: value,
      });
      if (res?.settings) {
        store.setSettings(res.settings, res.limits ?? null);
      }
      store.notify(t('settings.saved'), 'success');
    } catch (err: unknown) {
      store.setSettings(previous);
      setError(err instanceof Error ? err.message : t('errors.save'));
    } finally {
      setSaving(false);
    }
  };

  const s = snap.settings;

  return (
    <div className="dshs-settings">
      {error && (
        <div className="dshs-alert" role="alert">
          <IconWarningOutlineRegular size={16} />
          <span>{error}</span>
        </div>
      )}

      <div className="dshs-settings-row">
        <div className="dshs-settings-row-info">
          <span className="dshs-settings-row-title">{t('settings.interceptNative.title')}</span>
          <span className="dshs-settings-row-desc">{t('settings.interceptNative.desc')}</span>
        </div>
        <Switch
          checked={s.interceptNativeDownload}
          disabled={saving}
          label={t('settings.interceptNative.title')}
          onChange={(next) => void updateToggle('interceptNativeDownload', next)}
        />
      </div>

      <div className="dshs-settings-row">
        <div className="dshs-settings-row-info">
          <span className="dshs-settings-row-title">{t('settings.includeSubagents.title')}</span>
          <span className="dshs-settings-row-desc">{t('settings.includeSubagents.desc')}</span>
        </div>
        <Switch
          checked={s.defaultIncludeDescendants}
          disabled={saving}
          label={t('settings.includeSubagents.title')}
          onChange={(next) => void updateToggle('defaultIncludeDescendants', next)}
        />
      </div>

      <div className="dshs-settings-row">
        <div className="dshs-settings-row-info">
          <span className="dshs-settings-row-title">{t('settings.openAfterImport.title')}</span>
          <span className="dshs-settings-row-desc">{t('settings.openAfterImport.desc')}</span>
        </div>
        <Switch
          checked={s.openAfterImport}
          disabled={saving}
          label={t('settings.openAfterImport.title')}
          onChange={(next) => void updateToggle('openAfterImport', next)}
        />
      </div>

      <div className="dshs-settings-row">
        <div className="dshs-settings-row-info">
          <span className="dshs-settings-row-title">{t('settings.titleInFilename.title')}</span>
          <span className="dshs-settings-row-desc">{t('settings.titleInFilename.desc')}</span>
        </div>
        <Switch
          checked={s.titleInFilename}
          disabled={saving}
          label={t('settings.titleInFilename.title')}
          onChange={(next) => void updateToggle('titleInFilename', next)}
        />
      </div>

      <div className="dshs-settings-card">
        <div className="dshs-settings-row-info">
          <span className="dshs-settings-row-title">
            {t('settings.quickImport.title')}{' '}
            <Tag tone="outline">/share</Tag>
          </span>
          <span className="dshs-settings-row-desc">{t('settings.quickImport.desc')}</span>
        </div>
        <Button
          variant="primary"
          size="sm"
          icon={<IconUploadOutlineRegular size={14} />}
          onClick={() => store.openImport()}
        >
          {t('settings.quickImport.button')}
        </Button>
      </div>
    </div>
  );
}
