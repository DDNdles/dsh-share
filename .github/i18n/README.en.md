<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/hero-en-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="../assets/hero-en.svg" />
  <img alt="dsh-share" src="../assets/hero-en.svg" width="100%" />
</picture>
<p>
  <a href="../../LICENSE"><img alt="License Apache-2.0" src="https://img.shields.io/badge/license-Apache_2.0-3A7BE0?style=flat-square&labelColor=24292F" /></a>
  <a href="../../package.json"><img alt="Node >=24" src="https://img.shields.io/badge/node-%E2%89%A524-3A7BE0?style=flat-square&labelColor=24292F&logo=node.js&logoColor=white" /></a>
  <a href="../../package.json"><img alt="DSH 0.2.x" src="https://img.shields.io/badge/dsh-0.2.x-3A7BE0?style=flat-square&labelColor=24292F" /></a>
  <a href="../../src/host/index.ts"><img alt="TypeScript 5.9" src="https://img.shields.io/badge/typescript-5.9-3A7BE0?style=flat-square&labelColor=24292F&logo=typescript&logoColor=white" /></a>
  <a href="../../src/core/slicer.ts"><img alt="Session V4 Native" src="https://img.shields.io/badge/format-Session_V4_native-3A7BE0?style=flat-square&labelColor=24292F" /></a>
</p>
<p>
  <img alt="DeepSeek Harness" src="../assets/logo-dsh.png" width="22" height="22" align="absmiddle" />
  &nbsp;<strong>DeepSeek Harness</strong>
</p>
<p>
  <a href="../../README.md">简体中文</a> ·
  <strong>English</strong> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.pt.md">Português</a> ·
  <a href="README.ru.md">Русский</a>
</p>
<p>
  <a href="#architecture">01 Architecture</a> &nbsp;&nbsp;
  <a href="#install--usage">02 Install &amp; Usage</a> &nbsp;&nbsp;
  <a href="#capabilities--ui">03 Capabilities &amp; UI</a> &nbsp;&nbsp;
  <a href="#ecosystem-integration">04 Integration</a> &nbsp;&nbsp;
  <a href="#repository-layout">05 Repository</a>
</p>
</div>

**Selective session export and native session import for DeepSeek Harness (DSH).** Built directly on top of DSH's native `dsh-session-*.zip` log archive format, `dsh-share` imports shared session logs back as **first-class native sessions**—complete with conversation history, reasoning, tool calls, images, file attachments, and subagent trees, indistinguishable from sessions you started yourself—while upgrading the session header menu to **Export Session Log** / **Import Session Log** and unifying `/export` into a single **`/share`** slash command with **turn-by-turn selection** and **custom title editing**.

<p align="center">
  <img alt="Session Share UI preview" src="../../docs/preview.svg" width="100%" />
</p>

> **Design scope & attribution**: Zero custom session event types and 100% parity with `@deepseek-ai/dsh-session-log-export`. Every imported session is validated through DSH's real `Session.create()` before persistence, uses official `sessionPersistence` / `attachments` / `workspaceRegistry` / `@deepseek-ai/dsh-client-ui-primitives`, adds zero settings clutter, and cleanly restores native menus and commands on unload. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) and [LICENSE](../../LICENSE).

<img alt="01" src="../assets/route-01.svg" width="100%" />

## Architecture

| Layer | Core Modules | Responsibility |
| --- | --- | --- |
| **Turn Parsing & Surface-Safe Slicing** | `src/core/turns.ts` + `slicer.ts` + `jsonl.ts` | Segments logs by native `turn/start` boundaries with prompt/reply/tool/attachment summaries; when slicing arbitrary turn subsets, rewrites contiguous `seq`, preserves system prompt head, adapts `surfaceOp` replacement ranges, `developer/message.headerSeq`, `image/offload` targets, and user-pinned `session/title` |
| **Cross-Platform ZIP & Attachment Mapping** | `src/core/archive.ts` + `attachments.ts` | In-memory `fflate` streaming ZIP pack/unpack that handles Windows-unsafe colon entry paths (`media/sha256:xxx.png`) cleanly, instant browser-side `.jsonl`-only preview, and full `AttachmentRef` + subagent session ID remapping |
| **Host Export & Native Import Pipeline** | `src/host/exporter.ts` + `importer.ts` + `rpc.ts` | Authenticated `/api/dsh-share/inspect`, streaming `/api/dsh-share/export`, and NDJSON `/api/dsh-share/import` routes; persists via `ctx.attachments.saveImage/saveFile`, `Session.create()`, `sessionPersistence.create()`, `projectionCache.coldSnapshot()`, and `workspace.attachSession()` |
| **Native UI & Unified `/share` Command** | `src/client/ExportModal.tsx` + `ImportModal.tsx` + `index.tsx` | Enhances `sessionLogDownload.download()` as "Export Session Log", aligns export/import menu icons and copy, and merges `/export` into a unified `/share` command popup with zero settings clutter |

<img alt="02" src="../assets/route-02.svg" width="100%" />

## Install & Usage

### Requirements

| Dependency | Requirement | Notes |
| --- | --- | --- |
| <img alt="DSH" src="../assets/logo-dsh.png" width="16" height="16" align="absmiddle" /> DeepSeek Harness | `>= 0.2.2-rc.1 < 0.3.0` | Compatible with CLI, Web, and Desktop clients |
| Node.js | `>= 24.0.0` | Native ESM runtime & build |
| Zero runtime npm deps | — | `fflate` is bundled inline for offline `.tgz` installation |

### Installation

Download `dsh-share-0.1.1.tgz` from [Releases](https://github.com/DDNdles/dsh-share/releases) or build from source:

```bash
git clone https://github.com/DDNdles/dsh-share.git
cd dsh-share
npm install
node scripts/verify.mjs
npm pack --pack-destination ~/.dsh/plugin-cache
```

**CLI / Web profile:**

```bash
dsh plugin --profile web add ~/.dsh/plugin-cache/dsh-share-0.1.1.tgz
node scripts/verify-profile.mjs --profile web
```

**Desktop client:**

Install via **Settings → Plugins → Install from file**, or using the bundled CLI while Desktop is closed:

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "$env:USERPROFILE\.dsh\plugin-cache\dsh-share-0.1.1.tgz"
node scripts/verify-profile.mjs --profile desktop
```

<img alt="03" src="../assets/route-03.svg" width="100%" />

## Capabilities & UI

| Surface / Capability | Location | Highlights |
| --- | --- | --- |
| **Upgraded "Export Session Log"** | Session header `...` menu & sidebar session menu | Upgrades menu copy & icon to **Export Session Log**, opening the turn-selection + title-editing modal with 1-click fallback to raw original ZIP |
| **Turn-by-Turn & Count Selection** | Export & Import modals | All / First N / Last N / Custom checkboxes, `1-3, 5` range syntax, Shift-click range selection, invert, per-turn tool/image/compaction badges |
| **Custom Title Editing** | Export & Import modals | Writes a user-pinned `session/title` (`source: { kind: "user" }`) so imported sessions display the chosen title natively |
| **First-Class Native Import** | Session header `...` & workspace menus | Unpacks `dsh-session-*.zip` or `.jsonl`, validates with `Session.create()`, stores attachments, attaches to chosen workspace, refreshes sidebar & opens immediately |
| **Subagent & Media Restoration** | `media/*` · `files/*` · `subagents/*` | Restores images/files into `ctx.attachments`, mints fresh non-colliding session IDs, remaps parent-child links in topological order |
| **Unified `/share` Command** | `/` command palette | Merges native `/export` into `/share` with a native Export / Import quick selector (plus `/share export` and `/share import`) |

<img alt="04" src="../assets/route-04.svg" width="100%" />

## Ecosystem Integration

`dsh-share` works seamlessly with DSH's native session engine and plugins such as [`dsh-toolsearch`](https://github.com/DDNdles/dsh-toolsearch), [`dsh-turn-rail`](https://github.com/DDNdles/dsh-turn-rail), and [`dsh-autocompact`](https://github.com/DDNdles/dsh-autocompact):

- **Cross-machine sharing**: Export selected turns with images and subagents from one machine and import into any workspace on another—`cwd` and attachment references adapt automatically, and you can immediately continue the conversation natively.
- **100% native format parity**: Exported archives follow DSH's official Session V4 ZIP specification with zero proprietary wrappers.

<img alt="05" src="../assets/route-05.svg" width="100%" />

## Repository Layout

```text
dsh-share/
├── src/
│   ├── core/                     # Pure engine: JSONL parser/serializer, turn segmenter, surface-safe slicer, attachment mapper, ZIP archive
│   ├── host/                     # Cordis host plugin, selective streaming exporter, native importer, Typert RPC, /share command
│   └── client/                   # Export/Import modals, native menu & icon enhancements, and unified /share command palette
├── locale/                       # 8 DSH UI locales (zh / en / ja / de / es / fr / pt / ru)
├── docs/                         # Plugin detail pages & vector previews (DETAIL*.md, preview*.svg)
├── scripts/                      # build / verify / verify-profile
└── tests/                        # Unit tests, real Session.create() roundtrip tests, and packed install-context checks
```
