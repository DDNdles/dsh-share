/**
 * Minimalist stylesheet strictly aligned with DSH's native modal & settings surface tokens.
 * All colors, borders, and radii resolve through `--dsw-*` tokens for seamless light/dark support.
 */
export const SHARE_CSS = `
/* Sidebar import icon trigger (mirrors official dsh-deepseek-chat-import sidebar.session.action) */
.dshs-sidebar-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: var(--dsw-radius-md, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 140ms ease, color 140ms ease;
}

.dshs-sidebar-trigger.dshs-wide {
  width: 28px;
  height: 28px;
}

@media (hover: hover) {
  .dshs-sidebar-trigger:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
}

/* Modal sizing override */
.dshs-modal {
  width: min(580px, calc(100vw - 32px));
  max-width: 580px;
}

.dshs-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
}

.dshs-body *,
.dshs-body *::before,
.dshs-body *::after {
  box-sizing: border-box;
}

.dshs-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dshs-field-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dshs-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}

.dshs-hint {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}

.dshs-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dshs-title-row > *:first-child {
  flex: 1;
  min-width: 0;
}

/* Turn selection toolbar */
.dshs-turn-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dshs-count-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-module-platform);
}

.dshs-stepper {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dshs-stepper-input {
  width: 56px;
  height: 28px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm, 6px);
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.dshs-range-input {
  flex: 1;
  min-width: 140px;
}

.dshs-quick-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

/* Turn list */
.dshs-turn-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 280px;
  overflow-y: auto;
  padding: 2px;
}

.dshs-turn-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-base, transparent);
  cursor: pointer;
  user-select: none;
  transition: border-color 120ms ease, background-color 120ms ease;
}

@media (hover: hover) {
  .dshs-turn-card:hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}

.dshs-turn-card.dshs-selected {
  border-color: var(--dsw-alias-brand-primary, #3a7be0);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #3a7be0) 6%, transparent);
}

.dshs-turn-check {
  padding-top: 1px;
  flex-shrink: 0;
}

.dshs-turn-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dshs-turn-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dshs-turn-badges {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dshs-turn-num {
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary);
}

.dshs-turn-card.dshs-selected .dshs-turn-num {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #3a7be0) 16%, transparent);
  color: var(--dsw-alias-brand-primary, #3a7be0);
}

.dshs-turn-time {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.dshs-turn-prompt {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  word-break: break-word;
}

.dshs-turn-reply {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dshs-option-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-module-platform);
}

.dshs-option-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dshs-footer-wrap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  flex-wrap: wrap;
}

.dshs-footer-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}

.dshs-footer-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

/* Import dropzone & preview */
.dshs-dropzone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px 16px;
  border: 1.5px dashed var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-module-platform);
  text-align: center;
  cursor: pointer;
  transition: border-color 140ms ease, background-color 140ms ease;
}

.dshs-dropzone.dshs-dragover {
  border-color: var(--dsw-alias-brand-primary, #3a7be0);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #3a7be0) 8%, transparent);
}

.dshs-dropzone-icon {
  color: var(--dsw-alias-label-secondary);
}

.dshs-hidden-input {
  display: none;
}

.dshs-file-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-module-platform);
}

.dshs-file-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}

.dshs-file-name {
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dshs-meta-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

/* Workspace picker button matching official ImportSessions */
.dshs-workspace-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  cursor: pointer;
  text-align: left;
  transition: background-color 140ms ease;
}

@media (hover: hover) {
  .dshs-workspace-btn:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}

.dshs-workspace-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dshs-workspace-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dshs-workspace-path {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dshs-alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-state-error-primary, #dc2626);
  font-size: 12px;
  line-height: 18px;
}

.dshs-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-state-warning-primary, #d97706);
  font-size: 12px;
  line-height: 18px;
}

.dshs-progress {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  accent-color: var(--dsw-alias-brand-primary, #3a7be0);
}

.dshs-center-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 16px;
  color: var(--dsw-alias-label-secondary);
  text-align: center;
}

.dshs-summary-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-module-platform);
}

.dshs-summary-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}

/* Native Settings Section (aligned with dsh-toolsearch / General Settings) */
.dshs-settings {
  display: flex;
  flex-direction: column;
  width: 100%;
  padding-bottom: 24px;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 22px;
  box-sizing: border-box;
}

.dshs-settings *,
.dshs-settings *::before,
.dshs-settings *::after {
  box-sizing: border-box;
}

.dshs-settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 16px 0;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
}

.dshs-settings-row-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.dshs-settings-row-title {
  font-size: 14px;
  font-weight: 400;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
}

.dshs-settings-row-desc {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}

.dshs-settings-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 16px;
  padding: 14px 16px;
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-module-platform);
}

.dshs-settings-toast-wrap {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 9999;
}

.dshs-turn-toggle-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--dsw-alias-brand-primary, #3a7be0);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
`;
