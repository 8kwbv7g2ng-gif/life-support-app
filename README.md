# life-support-app

生活サポートアプリ。電車の乗り換え・降車通知と、お昼のお店提案を、必要なタイミングで通知する。

設計書は `docs/` フォルダ:

- `docs/plan.md` — 企画書（コンセプト、MVP範囲、ロードマップ、決定事項）
- `docs/mvp-detailed-design.md` — MVP詳細設計（初期設定、通知条件と文面、共通ルール）
- `docs/screen-design.md` — 画面設計（9画面、遷移、操作の流れ、細かい仕様）
- `docs/architecture.md` — 技術構成の提案（Webアプリ／サーバー／相方エージェントの分担、API案）
- `docs/settings.json` — ユーザーの初期設定（自宅の目安: 春日部、お昼 11:30-12:30、予算 1,000円以内）

## Webアプリ（`web/`）

モバイルファーストの PWA（Vite + React + TypeScript）。画面設計の 9 画面と下部ナビの雛形で、外部 API（経路検索・店舗検索・Web Push 送信）はモックで動く。設定の初期値は `docs/settings.json` から読み込む。

```bash
cd web
npm install
npm run dev      # 開発サーバー
npm test         # 通知テンプレート・判定ルールの単体テスト
npm run build    # 本番ビルド（dist/）
```

- 外部依存のインターフェース：`web/src/services/interfaces.ts`
- モック実装：`web/src/services/mock/`
- 通知テンプレート・判定ルール（サーバーと共有予定の純粋関数）：`web/src/domain/`
- Service Worker（Web Push 受信・通知タップ時の画面遷移）：`web/public/sw.js`（本番ビルドでのみ登録）
- 設定画面の「動作確認（モック）」で、相方エージェントの連携・カレンダー許可・雨などを切り替えられる
