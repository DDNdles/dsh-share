<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/hero-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/hero.svg" />
  <img alt="dsh-share" src=".github/assets/hero.svg" width="100%" />
</picture>
<p>
  <a href="LICENSE"><img alt="License Apache-2.0" src="https://img.shields.io/badge/license-Apache_2.0-3A7BE0?style=flat-square&labelColor=24292F" /></a>
  <a href="package.json"><img alt="Node >=24" src="https://img.shields.io/badge/node-%E2%89%A524-3A7BE0?style=flat-square&labelColor=24292F&logo=node.js&logoColor=white" /></a>
  <a href="package.json"><img alt="DSH 0.2.x" src="https://img.shields.io/badge/dsh-0.2.x-3A7BE0?style=flat-square&labelColor=24292F" /></a>
  <a href="src/host/index.ts"><img alt="TypeScript 5.9" src="https://img.shields.io/badge/typescript-5.9-3A7BE0?style=flat-square&labelColor=24292F&logo=typescript&logoColor=white" /></a>
  <a href="src/core/slicer.ts"><img alt="Session V4 Native" src="https://img.shields.io/badge/format-Session_V4_native-3A7BE0?style=flat-square&labelColor=24292F" /></a>
</p>
<p>
  <img alt="DeepSeek Harness" src=".github/assets/logo-dsh.png" width="22" height="22" align="absmiddle" />
  &nbsp;<strong>DeepSeek Harness</strong>
</p>
<p>
  <strong>简体中文</strong> ·
  <a href=".github/i18n/README.en.md">English</a> ·
  <a href=".github/i18n/README.ja.md">日本語</a> ·
  <a href=".github/i18n/README.de.md">Deutsch</a> ·
  <a href=".github/i18n/README.es.md">Español</a> ·
  <a href=".github/i18n/README.fr.md">Français</a> ·
  <a href=".github/i18n/README.pt.md">Português</a> ·
  <a href=".github/i18n/README.ru.md">Русский</a>
</p>
<p>
  <a href="#核心架构">01 核心架构</a> &nbsp;&nbsp;
  <a href="#安装与使用">02 安装与使用</a> &nbsp;&nbsp;
  <a href="#能力与界面">03 能力与界面</a> &nbsp;&nbsp;
  <a href="#生态联动">04 生态联动</a> &nbsp;&nbsp;
  <a href="#仓库结构">05 仓库结构</a>
</p>
</div>

面向 **DeepSeek Harness (DSH)** 的**会话分享、原生导入与按轮次选择导出插件**。基于 DSH 原生 Session 日志的 `dsh-session-*.zip` 格式，实现**无损导入为原生会话**——导入后自动刷新并直接打开原生会话，完整还原对话记录、思考过程、工具调用、图片/文件附件与子智能体历史，效果与自己手动开启的会话完全一致且可继续追问；同时将顶部菜单升级为 **导出 Session 日志** / **导入 Session 日志**，并将原生 `/export` 合并至统一的 **`/share`（会话分享）** 命令，支持**按轮次/数量自由裁剪导出**并**自定义导出标题**。

<p align="center">
  <img alt="会话分享与导入界面预览" src="docs/preview.zh.svg" width="100%" />
</p>

> **设计边界与致谢**：插件坚持零自定义会话事件类型与 100% 原生格式兼容——导出的 ZIP 与官方 `@deepseek-ai/dsh-session-log-export` 布局完全一致，导入前经真实 `Session.create()` 完整校验并复用官方 `sessionPersistence` / `attachments` / `workspaceRegistry` 与 `@deepseek-ai/dsh-client-ui-primitives` 组件，无额外设置页干扰，卸载即无痕还原原生行为。完整依赖归属见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 [LICENSE](LICENSE)。

<img alt="01" src=".github/assets/route-01.svg" width="100%" />

## 核心架构

| 层级 | 核心组件 | 职责说明 |
| --- | --- | --- |
| **轮次解析与表面安全裁剪** | `src/core/turns.ts` + `slicer.ts` + `jsonl.ts` | 按原生 `turn/start` 边界提取轮次摘要（提示词、回复、工具与附件数），裁剪任意子集轮次时自动重建连续 `seq`、系统提示词首节点、`surfaceOp` 替换区间、`developer/message.headerSeq`、`image/offload` 目标与用户置顶 `session/title` |
| **跨平台 ZIP 与附件映射** | `src/core/archive.ts` + `attachments.ts` | 全内存 `fflate` 流式打包与解压，安全处理 Windows 非法冒号路径（如 `media/sha256:xxx.png`），支持浏览器端毫秒级仅解压 `.jsonl` 预览，精确重写图片/文件 `AttachmentRef` 与子智能体 ID 引用 |
| **宿主导出与原生导入管道** | `src/host/exporter.ts` + `importer.ts` + `rpc.ts` | 提供 `/api/dsh-share/inspect`、流式 `/api/dsh-share/export` 与 NDJSON 进度 `/api/dsh-share/import`；导入时通过 `ctx.attachments.saveImage/saveFile`、`Session.create()` 校验、`sessionPersistence.create()`、`projectionCache.coldSnapshot()` 与 `workspace.attachSession()` 原生落盘 |
| **原生界面与命令融合** | `src/client/ExportModal.tsx` + `ImportModal.tsx` + `index.tsx` | 接管 `sessionLogDownload.download()` 升级「导出 Session 日志」、统一导出/导入图标与文案，并将原生 `/export` 合并至 `/share` 快捷弹窗，零侵入、无多余设置页 |

<img alt="02" src=".github/assets/route-02.svg" width="100%" />

## 安装与使用

### 运行要求

| 依赖 | 要求 | 说明 |
| --- | --- | --- |
| <img alt="DSH" src=".github/assets/logo-dsh.png" width="16" height="16" align="absmiddle" /> DeepSeek Harness | `>= 0.2.2-rc.1 < 0.3.0` | 同时兼容 CLI、Web 与 Desktop 客户端 |
| Node.js | `>= 24.0.0` | 原生 ESM 运行时与打包构建 |
| 零额外运行期依赖 | — | `fflate` 已打包内联，离线 `.tgz` 安装零外部 npm 依赖 |

### 安装插件

可直接从 [Releases](https://github.com/DDNdles/dsh-share/releases) 下载最新 `dsh-share-0.1.1.tgz`，或从源码自行构建打包：

```bash
git clone https://github.com/DDNdles/dsh-share.git
cd dsh-share
npm install
node scripts/verify.mjs
npm pack --pack-destination ~/.dsh/plugin-cache
```

**方式一：CLI / Web profile 安装**

```bash
dsh plugin --profile web add ~/.dsh/plugin-cache/dsh-share-0.1.1.tgz
node scripts/verify-profile.mjs --profile web
```

**方式二：Desktop 客户端安装**

在客户端 **设置 → 插件 → 从文件安装** 中选择 `.tgz` 包，或在客户端退出后使用内置 CLI 安装并重启：

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "$env:USERPROFILE\.dsh\plugin-cache\dsh-share-0.1.1.tgz"
node scripts/verify-profile.mjs --profile desktop
```

安装重启后即刻生效，开箱即用：
1. **选择性导出与改标题**：点击会话右上角 `...` → **导出 Session 日志**（或右键左侧会话行 → **导出 Session 日志**，或在输入框选择 `/share` → **导出 Session 日志**），在弹窗中编辑导出标题、选择导出全部 / 前 N 轮 / 后 N 轮 / 范围表达式或手动勾选轮次（支持 Shift 连选），一键导出标准 `dsh-session-*.zip`。
2. **原生导入共享会话**：点击会话右上角 `...` → **导入 Session 日志**（或右键左侧目标工作区 → **导入 Session 日志**，或在输入框选择 `/share` → **导入 Session 日志**），拖入 `.zip`（或 `.jsonl`）即时预览轮次、图片与子会话，选择工作区后点击导入即原生还原并自动打开。

<img alt="03" src=".github/assets/route-03.svg" width="100%" />

## 能力与界面

| 界面 / 能力 | 位置 | 特性说明 |
| --- | --- | --- |
| **原生「导出 Session 日志」升级** | 会话顶部 `...` 菜单 & 侧边栏会话右键 | 将菜单文案升级为「导出 Session 日志」，弹出含标题编辑与轮次选择器的原生弹窗，并保留「直接导出原版日志」一键回退 |
| **灵活按轮次/数量裁剪** | 导出弹窗 & 导入弹窗 | 支持「全部」「前 N 轮」「后 N 轮」「自定义勾选」、`1-3, 5` 范围语法、Shift 连选、反选与单轮工具/图片/压缩状态预览 |
| **自定义导出/导入标题** | 标题输入框（`80 B` 规范） | 自动写入 `source: { kind: "user" }` 的原生 `session/title` 事件，导入后自动锁定不被 LLM 标题覆盖 |
| **无损原生会话导入** | 会话顶部 `...` 菜单 & 工作区右键菜单 | 全内存解析 `dsh-session-*.zip` 与 `session.v4.jsonl`，经 `Session.create()` 校验写入持久化并预热缓存，导入完成后直接刷新并打开原生会话 |
| **附件与子智能体完整迁徙** | `media/*` · `files/*` · `subagents/*` | 自动将图片与文件存入目标端 `ctx.attachments` 并重写引用，为根会话与子会话重新签发全新 ID 并按拓扑顺序还原血缘关系 |
| **统一 `/share` 斜杠命令** | 输入框 `/` 命令面板 | 将官方 `/export` 与分享命令合并至唯一的 `/share`（会话分享），点选即可选择导出或导入，也支持 `/share export` 与 `/share import` |

<img alt="04" src=".github/assets/route-04.svg" width="100%" />

## 生态联动

`dsh-share` 与 DSH 全部原生会话能力及社区插件（如 [`dsh-toolsearch`](https://github.com/DDNdles/dsh-toolsearch)、[`dsh-turn-rail`](https://github.com/DDNdles/dsh-turn-rail)、[`dsh-autocompact`](https://github.com/DDNdles/dsh-autocompact)、[`dsh-office-annotate`](https://github.com/DDNdles/dsh-office-annotate)）**无缝协同**：

- **跨机器 / 跨工作区分享完整上下文**：导出含截图批注、工具调用与压缩摘要的 Session ZIP 发送给同事，对方导入到自己的工作区后自动改写 `cwd` 与附件存储索引，侧边栏与轮次导航栏（`dsh-turn-rail`）立即原生呈现，并可直接在其基础上继续对话。
- **零侵入回退与兼容**：所有导出包均遵循 DSH 原生 Session V4 ZIP 格式；即使接收方仅使用原生工具查看日志，也能直接读取 `session.v4.jsonl` 与 `media/`；插件卸载后原生菜单与 `/export` 命令立即无痕恢复。

<img alt="05" src=".github/assets/route-05.svg" width="100%" />

## 仓库结构

```text
dsh-share/
├── src/
│   ├── core/                     # 纯领域引擎：JSONL 解析/序列化、轮次提取、表面安全裁剪器、附件映射与 ZIP 引擎
│   ├── host/                     # Cordis 插件入口、流式选择性导出、原生导入器、Typert RPC 与 /share 命令
│   └── client/                   # 导出/导入原生弹窗、原生菜单升级、图标覆盖与统一 /share 命令面板
├── locale/                       # 8 门 DSH 界面语言包（zh / en / ja / de / es / fr / pt / ru）
├── docs/                         # DSH 插件详情页文档与矢量预览图（DETAIL.zh.md / DETAIL.md / preview*.svg）
├── scripts/                      # build / verify / verify-profile
└── tests/                        # 单元测试 + 真实 DSH Session.create 端到端导入导出闭环 + 打包激活校验
```

<details>
<summary>展开查看 /share 命令与宿主 HTTP / RPC 接口一览</summary>

| 名称 | 类型 | 作用 |
| --- | --- | --- |
| `/share` | 斜杠命令 | 打开原生导出 / 导入快捷选择器（合并原生 `/export`） |
| `/share export` | 斜杠命令 | 打开当前会话的选择性导出对话框（按轮次选择 + 修改标题） |
| `/share import` | 斜杠命令 | 打开原生 Session 日志导入对话框 |
| `GET /api/dsh-share/inspect` | 宿主 HTTP | 返回指定会话的轮次列表、标题、附件统计与子智能体 ID |
| `GET\|HEAD /api/dsh-share/export` | 宿主 HTTP | 按 `turns`、`title`、`includeDescendants` 流式导出原生兼容 ZIP |
| `POST /api/dsh-share/import` | 宿主 HTTP | 接收 `.zip` / `.jsonl` 流式上传，返回 NDJSON 进度与新会话 ID |
| `dshShare` | Typert RPC | 提供 `getSettings`、`inspectSession`、`getLimits` |

</details>
