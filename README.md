# life-support-app

生活サポートアプリ。電車の乗り換え・降車通知と、お昼のお店提案を、必要なタイミングで通知する。

設計書は `docs/` フォルダ:

- `docs/plan.md` — 企画書（コンセプト、MVP範囲、ロードマップ、決定事項）
- `docs/mvp-detailed-design.md` — MVP詳細設計（初期設定、通知条件と文面、共通ルール）
- `docs/screen-design.md` — 画面設計（9画面、遷移、操作の流れ、細かい仕様）
- `docs/architecture.md` — 技術構成（Webアプリ／サーバー／相方エージェントの分担、API）
- `docs/deploy-oracle.md` — 本番のデプロイ手順（Oracle Cloud Always Free + DuckDNS + Caddy）
- `docs/settings.json` — ユーザーの初期設定（自宅の目安: 春日部、お昼 11:30-12:30、予算 1,000円以内）

## 構成

npm workspaces のモノレポ。

| ディレクトリ | 中身 |
|---|---|
| `packages/shared` | Web とサーバーで共有するドメイン（型、通知テンプレート、優先度・上限・静かな時間帯・今日はお休みの判定、遅れの補正）。DOM にも Node にも依存しない純粋な TypeScript |
| `web` | モバイルファーストの PWA（Vite + React）。画面設計の 9 画面 |
| `server` | API と通知スケジューラ（Node.js + Hono + PostgreSQL + pg-boss + web-push） |

必要なもの：Node.js 22 以上、Docker（PostgreSQL 用）

## すぐ試す（サーバーなし・モックだけ）

```bash
npm install
```

```bash
npm run dev:web
```

http://localhost:5173 を開く。設定・移動・通知はすべて端末内（localStorage）のモックで動く。

## サーバーにつないで動かす

### 1. 環境変数を用意する

```bash
cp server/.env.example server/.env
```

VAPID 鍵（Web Push の送信者の鍵）を作り、表示された 2 行を `server/.env` の `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` に貼る。

```bash
npm run vapid -w server
```

`WEB_API_TOKEN` と `AGENT_API_TOKEN` も、それぞれ別の値（8 文字以上）に変える。秘密鍵とトークンはコミットしない（`server/.env` は `.gitignore` 済み）。

### 2. PostgreSQL とサーバーを起動する

どちらか一方で起動する。

**A. すべて Docker で（PostgreSQL + サーバー）**

```bash
docker compose up -d --build
```

**B. PostgreSQL だけ Docker、サーバーはホストで（コードの変更がすぐ反映される）**

```bash
docker compose up -d db
```

```bash
npm run dev:server
```

起動時にマイグレーション（`server/migrations/`）が自動で適用される。手で適用する場合は `npm run migrate -w server`。

動作確認：

```bash
curl http://localhost:8787/api/health
```

### 3. Web アプリをサーバーにつなぐ

```bash
cp web/.env.example web/.env.local
```

`web/.env.local` の `VITE_API_TOKEN` を、`server/.env` の `WEB_API_TOKEN` と同じ値にする。

```bash
npm run dev:web
```

開発中は Vite が `/api` を http://localhost:8787 へ中継する。サーバーに保存されるのは、設定・移動・今日はお休み・履歴・Web Push の購読。経路検索と店舗検索は外部 API が未接続のため、どちらのモードでもモック。

### 4. 通知を受け取る

1. 設定画面で「この端末で受け取る」を押すと、ブラウザで Web Push の購読を作り、サーバーへ登録する（初回設定の「通知を受け取る」でも登録される）
2. 経路を登録すると、サーバーが乗換駅・降車駅の到着 2 分前に通知を予約し、時刻になると Web Push で送る
3. 設定画面の「通知文を確認する」→「テスト通知を送る」で、すぐに届くか確かめられる

- iPhone は、ホーム画面に追加したアプリでだけ Web Push を受け取れる。ホーム画面に追加するには HTTPS で公開する必要がある（localhost 以外）
- PC の Chrome / Edge / Firefox なら http://localhost でも試せる

### お昼の提案

サーバーが、お昼の時間帯の開始・30分後・60分後（45分の空きが取れる回だけ。`settings.json` の 11:30〜12:30 なら 11:30 の1回）に判定し、条件を満たせば近くの店を最大3件、Web Push で知らせる。判定には相方エージェントの報告が必要。手で送るなら：

```bash
curl -X POST http://localhost:8787/api/agent/lunch/context -H "authorization: Bearer $AGENT_API_TOKEN" -H 'content-type: application/json' -d '{"calendar":"granted","events":[{"start":"13:00","end":"14:00","title":"打合せ"}],"stay":"settled","homeDistance":"away"}'
```

座標は受け取らない（自宅からの距離は `near`／`away` の区分だけ）。店舗検索 API は未接続のため、店は架空のモック。

### 相方エージェントの遅れ報告を手で送る

実際のエージェントの代わりに、遅れの補正を送れる。

```bash
npm run agent:correct -w server -- --active
```

```bash
npm run agent:correct -w server -- <tripId> 3
```

遅れが前回から 2 分以上変わったときだけ、未送信の予約を後ろへずらす（早めることはしない）。乗り継げない遅れなら、遅延の通知がすぐ送られる。

## 本番（Oracle Cloud の無料枠）

`docker-compose.prod.yml` で PostgreSQL・サーバー・Caddy（Web アプリの配信と自動 HTTPS）を常に動かす。手順は `docs/deploy-oracle.md`。

```bash
./deploy/init-env.sh yourname.duckdns.org you@example.com
```

```bash
./deploy/prod.sh up -d --build
```

```bash
./deploy/smoke.sh yourname.duckdns.org
```

ローカルで本番構成を試すときは、`.env.prod` の `DOMAIN=localhost` にする（Caddy の自己署名証明書になるので、`smoke.sh` には `--insecure` を付ける）。

## テスト

PostgreSQL を起動してから実行する（テスト用 DB `life_support_test` は `docker compose up -d db` で自動作成される）。

```bash
docker compose up -d db
```

```bash
npm test
```

- `packages/shared`：通知テンプレート、送信の判定、遅れの補正（後ろ倒しのみ）、お昼の判定
- `server`：API と DB の結合テスト（お昼の判定・反応・続けるかの確認を含む）、本物の pg-boss で予約から送信まで、本物の web-push の暗号化と VAPID 署名を偽の push サービスで復号して確認

別の DB を使う場合は `TEST_DATABASE_URL` を指定する。

## 主な場所

- API：`server/src/app.ts`（一覧は `docs/architecture.md` 3-3）
- スキーマ：`server/migrations/001_init.sql`
- 通知の予約と送信：`server/src/services/notifications.ts`
- 移動・補正・お休み・履歴：`server/src/services/trips.ts`
- お昼の判定・反応・続けるかの確認：`server/src/services/lunch.ts`（共有の判定は `packages/shared/src/lunch.ts`）
- 共有の判定ロジック：`packages/shared/src/rules.ts`
- Web のサーバー接続：`web/src/services/api.ts`、`web/src/services/apiPush.ts`
- Service Worker（Web Push の受信・通知タップ時の画面遷移）：`web/public/sw.js`
