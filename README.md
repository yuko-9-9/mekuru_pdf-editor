# mekuru_pdf-editor

ローカルで動くPDFビューワー。閲覧・注釈・ページ編集をブラウザーで行い、結果はPDFや注釈ファイルとして書き出す。注釈とページ構成はメモリー保持で、更新してもサーバーには保存しない。

## 使い方

```sh
cd dev/practice/mekuru_pdf-editor
npm start
```

ブラウザーで `http://localhost:8123/` を開く。

画面のファイル（`index.html`・`app.mjs`・`styles.css`）は `public/` に置いている。`server.mjs` は手元で `public/` を配るだけのサーバー。

## 機能

- PDFを開く（ボタン・ドラッグ＆ドロップ）、ページ移動、拡大縮小、幅合わせ、回転、文字検索
- 注釈：ハイライト、メモ、ペン。色指定つき。注釈の保存・読み込み（JSON）
- ページ編集：並べ替え、回転、削除、PDFの結合、選択ページの抽出、編集結果のPDF書き出し

## 公開（Cloudflare Workers）

portfolio・tunagu と同じアカウントの別 Worker として、`public/` をそのまま配る（組み立ては無し）。設定は `wrangler.jsonc`。

- 本番: https://mekuru-pdf-editor.nyarumi.workers.dev （Worker の名前に `_` は使えないので `-`）
- 流れ: ブランチで直して PR → Cloudflare が PR のブランチでお試し用 URL を出す（`npx wrangler versions upload`）→ `main` にマージすると本番へ自動デプロイ（`npx wrangler deploy`）
