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
</p>
<p>
  <img alt="DeepSeek Harness" src="../assets/logo-dsh.png" width="22" height="22" align="absmiddle" />
  &nbsp;<strong>DeepSeek Harness</strong>
</p>
<p>
  <a href="../../README.md">简体中文</a> ·
  <a href="README.en.md">English</a> ·
  <a href="README.ja.md">日本語</a> ·
  <strong>Deutsch</strong> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.pt.md">Português</a> ·
  <a href="README.ru.md">Русский</a>
</p>
</div>

Plugin für **DeepSeek Harness (DSH)** zum **nativen Importieren von Sitzungslogs** (`dsh-session-*.zip`) und zum **selektiven Exportieren nach Gesprächsrunden mit benutzerdefiniertem Titel**. Importierte Sitzungen erscheinen sofort nativ im gewählten Workspace inklusive Verlauf, Bildern, Dateien und Subagents und lassen sich nahtlos fortsetzen.

<p align="center">
  <img alt="Session Share UI preview" src="../../docs/preview.svg" width="100%" />
</p>

## Funktionen

- **Nativer Sitzungsimport**: Importiert `dsh-session-*.zip` und `session.v4.jsonl` nach vollständiger `Session.create()`-Validierung direkt in einen Workspace.
- **Erweiterter Sitzungslog-Download**: Wählen Sie alle, erste N, letzte N oder beliebige Gesprächsrunden (`1-3, 5`) aus und bearbeiten Sie den Exporttitel.
- **Vollständige Anhänge & Subagents**: Stellt `media/`, `files/` und `subagents/` mit neu generierten Sitzungs-IDs wieder her.

## Installation

```bash
git clone https://github.com/DDNdles/dsh-share.git
cd dsh-share
npm install
node scripts/verify.mjs
npm pack --pack-destination ~/.dsh/plugin-cache
dsh plugin --profile web add ~/.dsh/plugin-cache/dsh-share-0.1.2.tgz
```

Siehe auch [English README](README.en.md) und [中文 README](../../README.md).
