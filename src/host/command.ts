import { brandString } from '@deepseek-ai/dsh-brand';
import type { ShareSettingsStore } from './settings.js';

export function registerShareCommand(ctx: any, _settingsStore?: ShareSettingsStore): void {
  if (typeof ctx?.inject !== 'function') return;
  ctx.inject(['commands'], (scope: any) => {
    const commands = scope?.commands ?? scope?.get?.('commands');
    if (!commands || typeof commands.register !== 'function') return;
    scope.effect(
      () =>
        commands.register({
          definitionId: brandString('dsh-share'),
          name: 'share',
          description: 'Export selected turns with a custom title or import a DSH session log ZIP',
          input: {
            hint: '[export | import]',
          },
          handler: async (invocation: { rawInput?: string }) => {
            const arg = (invocation?.rawInput ?? '').trim().toLowerCase();
            if (arg === '' || arg === 'export') {
              return {
                kind: 'success',
                text: 'Opened dsh-share export dialog.',
              };
            }
            if (arg === 'import') {
              return {
                kind: 'success',
                text: 'Opened dsh-share import dialog.',
              };
            }
            return {
              kind: 'error',
              text: 'Usage: /share [export | import]',
            };
          },
        }),
      'dsh-share: /share command',
    );
  });
}
