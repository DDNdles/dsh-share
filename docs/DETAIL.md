![Selective turn-by-turn export with custom title and native session import into DeepSeek Harness](preview.svg)

## Highlights

- **First-class native session import**: Import any native DSH `dsh-session-*.zip` archive (or `session.v4.jsonl`) into a chosen workspace, restoring messages, reasoning, tool calls, images, file attachments, and subagent trees so the imported session renders and continues identically to a manually created session.
- **Upgraded native "Download session log"**: Enhances the native session header menu action and `/export` with interactive turn selection (All / First N / Last N / range expressions / Shift-click checkboxes) and inline title editing before packing a standard DSH ZIP archive.
- **Surface-safe slicing & 100% format parity**: Automatically renumbers `seq` and `turn`, preserves system prompt head and `request/header` references, adapts `surfaceOp` replacement ranges and `image/offload` targets, and keeps only attachments and subagents referenced by the selected turns.
- **Seamless native entry points**: Integrated into the sidebar action bar, workspace & session context menus, session header menu, `/share` slash command, and **Settings → Session Share**.
