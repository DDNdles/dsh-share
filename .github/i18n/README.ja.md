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
  <strong>日本語</strong> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.pt.md">Português</a> ·
  <a href="README.ru.md">Русский</a>
</p>
</div>

**DeepSeek Harness (DSH)** 向けの**セッション選択エクスポート＆ネイティブインポート**プラグインです。DSH 標準の `dsh-session-*.zip` 形式をそのまま使い、共有されたセッションを会話履歴・思考・ツール呼び出し・画像/ファイル添付・サブエージェント込みで**通常のセッションと全く同じネイティブ表示で復元**できます。さらに標準の「セッションログをダウンロード」と `/export` を拡張し、**ターン単位での選択・件数指定（先頭 N 件 / 最新 N 件 / 範囲指定）**と**タイトル編集**に対応します。

<p align="center">
  <img alt="Session Share UI preview" src="../../docs/preview.svg" width="100%" />
</p>

## 主な機能

- **ネイティブセッション復元（インポート）**：`dsh-session-*.zip` や `session.v4.jsonl` をワークスペースにインポートし、`Session.create()` 検証後に永続化・一覧更新・自動表示を行います。
- **ターン選択＆タイトル編集付きエクスポート**：標準の「セッションログをダウンロード」から全ターン／先頭 N ターン／最新 N ターン／カスタムチェック＆範囲入力（`1-3, 5`）とタイトル変更が可能です。
- **添付・サブエージェントの完全移行**：`media/`・`files/`・`subagents/` をメモリ上で安全に処理し、新しいセッション ID へ自動リマップします。

## インストール

```bash
git clone https://github.com/DDNdles/dsh-share.git
cd dsh-share
npm install
node scripts/verify.mjs
npm pack --pack-destination ~/.dsh/plugin-cache
dsh plugin --profile web add ~/.dsh/plugin-cache/dsh-share-0.1.0.tgz
```

詳細は [中文 README](../../README.md) または [English README](README.en.md) を参照してください。
