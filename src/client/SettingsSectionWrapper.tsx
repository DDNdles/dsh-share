import React from 'react';
import { ShareSettingsSection } from './SettingsSection.js';
import type { ShareUiStore } from './store.js';

export function SettingsSectionWrapper({
  ctx,
  store,
  t,
}: {
  ctx: any;
  store: ShareUiStore;
  t: (key: string, params?: Record<string, unknown>) => string;
}) {
  return <ShareSettingsSection ctx={ctx} store={store} t={t} />;
}
