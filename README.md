# 日検1級ドリル

日本語検定1級対策の自分専用PWA。ビルド不要、データは端末内だけ。

- 使い方: `app/` フォルダを静的ホスティングに置くか、`npm run serve` で http://localhost:8080 を開く
- テスト: `npm test`
- 問題データの作り直し: `npm run build:data`
- テキスト（解説）: 下部メニュー「テキスト」。検定の基本・内閣告示・送り仮名の通則1〜7などを公的資料に沿って解説し、記事から関連問題を解ける。本文は `app/js/texts.js`
- 資料: `docs/01-exam-overview.md`（試験の位置づけ）、`docs/02-architecture.md`（骨子）、`docs/03-question-db.md`（問題DB）

初回起動で送り仮名問題807問（うち本番形式299問）が入る。AI作成の想定問題100問（すべて本番形式）は「データ」画面から `import/ai-starter.json` を取り込む。出題形式は日本語検定1級の公式例題に合わせている（`docs/01-exam-overview.md`）。
