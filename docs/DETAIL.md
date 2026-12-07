![Selective turn-by-turn export with custom title and native session import into DeepSeek Harness](preview.svg)

## Highlights

- **First-class native session import**: Import any native DSH `dsh-session-*.zip` archive (or `session.v4.jsonl`) into a chosen workspace, restoring messages, reasoning, tool calls, images, file attachments, and subagent trees, then opening the restored session natively so it renders and continues identically to a manually created session.
- **Upgraded "Export Session Log"**: Enhances the session header menu with **Export Session Log** and **Import Session Log**, offering interactive turn selection (All / First N / Last N / range expressions / Shift-click checkboxes) and inline title editing before packing a standard DSH ZIP archive.
- **Unified `/share` slash command**: Merges the built-in `/export` command into a single `/share` command with a native Export / Import quick selector (plus `/share export` and `/share import`).
- **Surface-safe slicing & 100% format parity**: Automatically renumbers `seq` and `turn`, preserves system prompt head and `request/header` references, adapts `surfaceOp` replacement ranges and `image/offload` targets, and keeps only attachments and subagents referenced by the selected turns.
