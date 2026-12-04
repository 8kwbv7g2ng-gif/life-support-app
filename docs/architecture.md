# 技術構成：生活サポートWebアプリ

2026-12-03 時点の提案。前提は `docs/screen-design.md` 0章の役割分担（Webアプリ／サーバー／相方エージェント）と、`docs/mvp-detailed-design.md` の仕様。

## 0. 前提と制約

iPhone の Web アプリ（PWA）には次の制約がある。構成はすべてここから決まる。

- 画面を閉じている間に位置情報を取れない。Background Sync なども使えない
- 端末内で通知を予約できない。通知は **サーバーから Web Push** で届ける
- Web Push は **ホーム画面に追加した PWA** でだけ受け取れる（iOS 16.4 以降）
- 通知の許可は、ボタンを押すなど **ユーザー操作をきっかけに** しか求められない
- iPhone では通知上のアクションボタンが使えない場合があるため、同じボタンを必ず通知タップ後の画面にも置く

このため、詳細設計 5章 #2 の「端末側で通知を予約する」案は Web アプリ構成では使えず、**サーバー側で予約・送信し、相方エージェントからの補正で予約時刻をずらす** 方式に置き換える。

## 1. 全体像

```
┌───────────────────────┐   HTTPS (REST/JSON)   ┌──────────────────────────┐
│ Webアプリ (PWA)        │ ───────────────────▶ │ サーバー (API)             │
│ - 9画面 / 下部ナビ      │ ◀─────────────────── │ - 移動プラン・お休み・記録  │
│ - Service Worker       │                       │ - 通知テンプレート(唯一の源)│
│   (push受信・タップ遷移)│ ◀── Web Push ──────── │ - 通知スケジューラ          │
└───────────────────────┘                       │ - Web Push 送信 (VAPID)    │
                                                 │ - 経路検索/店舗検索の中継   │
┌───────────────────────┐   HTTPS (REST/JSON)   │                            │
│ 相方エージェント(iPhone)│ ───────────────────▶ │                            │
│ - 位置・カレンダー取得   │  補正(遅れ分)/在席/   └─────┬──────────┬─────────┘
│ - 乗車中の遅れ補正      │  予定/店舗候補              │          │
│ - お店検索・運行情報     │                         外部API    データベース
└───────────────────────┘                    (経路・店舗・天気)  (PostgreSQL)
```

| 担当 | やること | このリポジトリでの状態 |
|---|---|---|
| Webアプリ | 画面、経路の登録、設定、履歴、通知の受け取りと通知タップ後の画面 | `web/`。モック単体でも、サーバー接続（`VITE_API_MODE=server`）でも動く |
| サーバー | 通知の予約と送信、移動プラン・お休み・記録の保存、テンプレート管理、外部APIの中継 | `server/` に実装（3章）。外部 API の中継は未接続 |
| 相方エージェント | 位置情報・カレンダーの取得、遅れの補正、お店検索、運行情報。結果をサーバーへ送る | 対象外（API 契約のみ本書で定義） |

## 2. Webアプリ（`web/`）

| 項目 | 選定 | 理由 |
|---|---|---|
| 言語 | TypeScript | サーバーとテンプレート・型を共有するため |
| UI | React 19 | 9画面・状態の多いカード UI に向く。人材・情報が多い |
| ビルド | Vite | 設定が少なく、PWA の静的配信に向く |
| ルーティング | React Router | 通知タップで `/trip/:id` などへ直接開くため URL ベースにする |
| PWA | 手書きの `manifest.webmanifest` と `sw.js` | push 受信と `notificationclick` の遷移を自前で書く必要があるため、プラグインに頼らない |
| 状態 | React Context + localStorage（今はモック） | 本番ではサーバーが正。画面はサーバーの状態を表示するだけにする |
| テスト | Vitest | 通知テンプレート・判定ルールの単体テスト |
| スタイル | 素の CSS（CSS 変数） | モバイルファースト、依存を増やさない |

ディレクトリ構成:

```
packages/shared/src/            Web とサーバーで共有する純粋な TypeScript
  types.ts                      型（設定・移動プラン・店舗・通知・記録）
  time.ts                       時刻・4:00 区切り・日本時間の日時
  templates.ts                  通知文テンプレート
  rules.ts                      優先度・上限・静かな時間帯・今日はお休み・遅れの補正・お店の絞り込み
  settings.ts                   docs/settings.json → 設定、設定の部分更新
  savings.ts                    52週貯金：金額・週番号・集計・節目・予約する通知・通知文（純粋関数）
  savingsGame.ts                貯金キャラ（ゲーム層）：ステージ・分岐・なかよし度・ポイント・アイテム・ずかん（純粋関数）
web/
  public/manifest.webmanifest, sw.js, icon.svg
  src/
    config/defaultSettings.ts   docs/settings.json を読み込み、初期値にする
    services/interfaces.ts      外部依存のインターフェース
    services/mock/              モック実装（経路・店舗・Push・エージェント）
    services/api.ts             サーバー API のクライアント
    services/apiPush.ts         Web Push の購読をサーバーへ登録する
    services/index.ts           モック／サーバーの切り替え口
    state/AppState.tsx          画面の状態（モック時は localStorage、サーバー接続時はサーバーのキャッシュ）
    state/savingsLocal.ts       52週貯金のモック（サーバーなしのとき端末内に記録）
    screens/S0..S8              9画面
    screens/S10Savings.tsx      52週貯金の詳細（ホームのキャラパネル SavingsCard・設定の SavingsSettings から開く。タブは増やさない）
    screens/S11Room.tsx, S12Zukan.tsx  貯金キャラのへや・ずかん（docs/savings-game-layer-design.md）
    components/PetSprite.tsx    貯金キャラの絵（SVG）。キャラの見た目はここだけで描く
```

画面設計 4章「テンプレートはサーバーの1か所で管理し、通知とプレビューで同じものを使う」を満たすため、テンプレートと判定は `packages/shared` に置き、サーバーの送信と画面のプレビュー（S3・S8）が同じ関数を使う。

## 3. サーバー（`server/`）

| 項目 | 選定案 | 理由 |
|---|---|---|
| ランタイム | Node.js 22 + TypeScript | Web とテンプレート・型を共有できる |
| フレームワーク | Hono | 軽量。Node でもエッジでも動く |
| DB | PostgreSQL 16（ローカルは docker compose。本番は Supabase 等のマネージド、または Fly.io/Render） | 記録 90 日保存、通知予約のジョブ管理 |
| スケジューラ | DB を使うジョブキュー（pg-boss） | 「予約→補正で取り消して入れ直す」を DB の行で表せる。分単位の精度で十分 |
| Web Push | `web-push`（VAPID） | iOS Safari の Web Push は標準 VAPID で届く |
| 認証 | 単一ユーザー前提で、Webアプリ用・エージェント用の 2 つの Bearer トークン（環境変数） | MVP はユーザー本人のみ。Web 用トークンはビルドに埋め込まれるため、公開前にログインの仕組みが必要 |
| 入力検証 | zod | API の入力を型と一緒に検証する |
| 実行 | tsx（TypeScript をそのまま実行） | 共有パッケージをビルドなしで使える |

### 3-1. 通知の予約と補正

1. Web アプリが移動プランを登録すると、サーバーが乗換駅・降車駅ごとに「到着予定 − 通知タイミング（初期値 2 分）」で `notifications` の行を作り、pg-boss のジョブ（`startAfter` = 予約時刻）を作って、ジョブ ID を行に記録する
2. 相方エージェントが遅れ（分）を送ると、前回反映した遅れから 2 分以上変わった場合だけ、未送信の予約を後ろへずらす（早めない）。古いジョブを取り消し、新しい時刻でジョブを作り直す。乗り継げない遅れや、到着が 5 分以上遅れる場合は、遅延の通知をすぐ送る予約を追加する（`applyDelayCorrection`）
3. ジョブが動いたら、行のジョブ ID と一致するか確かめる（後ろ倒し前の古いジョブなら何もしない）。続けて、送信直前に共通ルール（優先度・上限・静かな時間帯・今日はお休み）を `decideSend` で判定し、購読中の端末すべてへ Web Push を送る
4. 送信結果（予約時刻・実送信時刻・遅れ・送らなかった理由）を `notifications` に残す。無効になった購読（404/410）は削除する
5. 起動時に、ジョブが作られていない予約を拾い直す（登録直後に落ちた場合など）

52週貯金（docs/savings-challenge-design.md）の週次リマインド・未記録フォローも同じ仕組みで送る。予約は常に「次の1件ずつ」で、開始・記録・曜日や時刻の変更・送信のたびに `SavingsService` が作り直す（通知IDは `savings:{チャレンジ}:w{週}:weekly`・`…:followup` で、同じ週・種類は二度作らない）。送信直前には、その週が記録済み・チャレンジが終わっていれば送らない。節目・完走は記録 API の中で判定してすぐ送り、「今日はお休み」の対象外にする（`isDayOffExempt`）。「お店提案だけお休み」はお店提案の通知だけを止める。

「今日はお休み」は予約を取り消さず、送信直前の判定で止める。解除すれば、まだ時刻が来ていない予約はそのまま送られる（画面設計 4章の「取り消し・予約し直し」と同じ結果になる）。

テーブル（`server/migrations/`）：`settings`、`push_subscriptions`、`trips`、`notifications`、`day_off`、`agent_status`、`lunch_records`、`lunch_context`（相方エージェントの報告：予定の時刻・滞在状態・自宅からの距離区分）、`lunch_checks`（お昼の判定の記録）、`lunch_blocked_shops`、`savings_challenges`（52週貯金。実施中は1件だけ）、`savings_entries`（週ごとの済／スキップ。未記録は行なし）、`savings_pets`（貯金キャラ：名前・なでた回数）、`savings_pet_items`（交換したアイテムと着けているか）。位置の座標・軌跡を持つテーブルはない。

### 3-2. 日付の区切り

上限の数・お休みの期限は 4:00 区切り（詳細設計 4-1）。タイムゾーンは `Asia/Tokyo` 固定。

### 3-3. API

Webアプリ向け（`Authorization: Bearer <WEB_API_TOKEN>`）:

| メソッド | パス | 内容 | 状態 |
|---|---|---|---|
| GET | `/api/health` | 死活確認（認証なし） | 実装 |
| GET | `/api/push/vapid-public-key` | 購読に使う VAPID 公開鍵（認証なし） | 実装 |
| GET/PUT | `/api/settings` | 設定。PUT は部分更新 | 実装 |
| POST/DELETE | `/api/push/subscriptions` | Web Push の購読の登録・削除 | 実装 |
| POST | `/api/push/test` | テスト通知（上限に数えない） | 実装 |
| POST | `/api/trips` | 移動プランを登録して通知を予約。重なる移動は 409（`replaceOverlapping` で置き換え） | 実装 |
| GET | `/api/trips/today` | 今日の移動と通知 | 実装 |
| GET | `/api/trips/:id` | 移動と通知 | 実装 |
| POST | `/api/trips/:id/stop` | 通知を止める（未送信の予約を取り消す） | 実装 |
| POST | `/api/trips/:id/feedback` | ちょうどよかった／ずれていた（+理由） | 実装 |
| GET/PUT | `/api/day-off` | 今日はお休み（全部／お店提案だけ／解除） | 実装 |
| GET | `/api/today` | 今日の通知数と上限、お休み | 実装 |
| GET | `/api/history?days=14` | 履歴と集計（移動・お昼） | 実装 |
| GET | `/api/agent-status` | 相方エージェントの連携状態 | 実装 |
| GET | `/api/routes/search` | 経路検索（外部 API の中継） | 501（未接続） |
| GET | `/api/lunch/today` | お昼の今日の状態（提案・判定の記録・状況・S1 の1行） | 実装 |
| POST | `/api/lunch/reaction` | 反応（選んだ／見ただけ／今日はいらない）。見ただけは他を上書きしない | 実装 |
| POST | `/api/lunch/continue` | 「続けますか？」への答え（続ける／週2回／止める）。頻度の設定を変える | 実装 |
| POST | `/api/lunch/search` | 今いる場所で探す（通知しない・上限に数えない） | 実装 |
| GET/POST/DELETE | `/api/lunch/blocked-shops` | この店は出さない | 実装 |
| GET | `/api/savings/current` | 52週貯金：実施中のチャレンジ・52週の状態・集計・次の貯金日・予約中の通知・終わったチャレンジ | 実装 |
| POST | `/api/savings/challenges` | 開始（方式・基本額・曜日・通知時刻・次の貯金曜日から／今日から）。実施中があれば 409 | 実装 |
| PATCH | `/api/savings/challenges/:id` | 曜日・通知時刻の変更（方式・基本額は 400） | 実装 |
| POST | `/api/savings/challenges/:id/abandon` `complete` `reset` | 中断／終了（達成）／リセット（同じ設定で始め直す） | 実装 |
| POST | `/api/savings/pet/pat` | 貯金キャラをなでる（1日1回、2回目は 409） | 実装 |
| PATCH | `/api/savings/pet` | キャラの名前の変更 | 実装 |
| POST/PUT | `/api/savings/pet/items/:itemId(/buy)` | アイテムの交換／着ける・置く | 実装 |
| GET | `/api/savings/zukan` | ずかん（フォーム・アイテム・卒業アルバム） | 実装 |
| PUT | `/api/savings/entries/:weekNo` | 週の記録 `status` は `done`／`skipped`／`none`（none=取り消し）。節目・完走ならその場で通知 | 実装 |

相方エージェント向け（`Authorization: Bearer <AGENT_API_TOKEN>`）:

| メソッド | パス | 内容 | 状態 |
|---|---|---|---|
| POST | `/api/agent/heartbeat` | 連携状態（位置・カレンダーの許可）。15 分来なければ未連携 | 実装 |
| GET | `/api/agent/trips/active` | 見張るべき移動（出発監視・乗車中） | 実装 |
| POST | `/api/agent/trips/:id/correction` | 遅れ（分）の報告。予約は後ろ倒しのみ。座標は受け取らない | 実装 |
| PUT | `/api/agent/day-off` | 話しかけからの「今日はお休み」 | 実装 |
| POST | `/api/agent/lunch/context` | お昼の状況：カレンダーの許可と今日の予定（時刻・予定名・場所・終日）、滞在状態（settled/moving）、自宅からの距離区分（near=500m 未満/away）、雨、おおまかな場所。座標を送ると 400 | 実装 |
| GET | `/api/agent/lunch/today` | お昼の今日の状態（報告を続けるかの判断用） | 実装 |
| POST | `/api/agent/lunch/candidates` | エージェントが探したお店の候補 | 未実装（店舗検索はサーバーの `ShopSearchProvider`） |
| POST | `/api/agent/service-status` | 運行情報（取得失敗も「取れない」として送る） | 未実装 |

位置の座標・軌跡はサーバーに送らず、保存もしない（企画書の方針）。エージェントは「推定区間」「遅れ」「自宅から離れているか」だけを送る。

## 4. 外部 API（キーが必要な部分）

Web アプリからは直接呼ばず、サーバー（または相方エージェント）経由にする。キーをブラウザに置かないため。

| 用途 | インターフェース | 候補 | 現在 |
|---|---|---|---|
| 経路検索（途中駅の時刻・番線・出口） | `RouteSearchProvider` | NAVITIME Route API、駅すぱあと Web サービス | モック |
| 店舗検索（営業時間・価格帯） | `ShopSearchProvider` | ホットペッパーグルメ API、Google Places API | モック |
| Web Push 送信 | `PushSender`（Web）／`PushGateway`（サーバー） | `web-push`（VAPID 鍵） | 実装済み（サーバー接続時） |
| 運行情報 | （エージェント側） | 公共交通オープンデータ等 | 未着手 |
| 祝日 | （サーバー側） | 内閣府の祝日 CSV | 未着手 |

詳細設計 5章 #1 のとおり、途中駅の到着時刻がない経路 API は補正ができないため採用しない。

## 5. 段階的な進め方

1. **済**：Web アプリの雛形（9 画面、モックで一通り動く）、テンプレート・ルールの純粋関数とテスト
2. **済**：サーバーの最小実装（設定・移動プラン・お休み・履歴・Push 購読・スケジューラ・テスト通知・エージェントの遅れ補正）
3. 経路検索 API の接続、実機（ホーム画面追加した iPhone）で Web Push の受信確認（本番の構成と手順は**済**：5-1）
4. 相方エージェント API と補正
5. お昼提案の判定ジョブ（**済**：時間帯の開始・30分後・60分後、店舗検索はモック）、お店検索 API の接続
6. 試し運転モード（詳細設計 5章 #12）

## 5-1. 本番の構成（決定：Oracle Cloud Always Free）

- Ampere A1（VM.Standard.A1.Flex、Ubuntu）1 台に、Docker Compose で `db`（PostgreSQL）・`server`・`caddy` を常に動かす（`docker-compose.prod.yml`）
- 公開するのは Caddy の 80/443 だけ。Caddy が Let's Encrypt の証明書を自動で取り、Web アプリ（サーバー接続モードで本番ビルドしたもの）を配信し、`/api` をサーバーへ中継する。Web とAPI が同じオリジンなので CORS は不要
- ドメインは環境変数 `DOMAIN`。無料サブドメイン（DuckDNS）でよい（HTTP-01 で証明書を取るので DNS の API キーは不要）
- 鍵・トークンは `.env.prod`（コミットしない）。手順は `docs/deploy-oracle.md`

## 6. 未決事項

- 設計書間の値のずれ：画面設計・詳細設計ではお昼 11:30〜13:30／予算 1,200 円だが、`settings.json`（ユーザー決定）は 11:30〜12:30／1,000 円。**雛形は settings.json を採用**
- 通知文の形：詳細設計のテンプレート（タイトル＋本文）と、企画書の「読み上げ向けに 1 文だけ」のルールが一部合わない。雛形ではタイトルを読み上げ向けの 1 文にし、お昼の本文には店名を入れず S5 で見せる形にした（`templates.ts`）
- 経路検索・店舗検索 API の契約先（費用・利用規約）
- ~~ホスティング先とドメイン~~ → Oracle Cloud Always Free + DuckDNS + Caddy（5-1）
- Web アプリ用トークンがビルドに埋め込まれる（サイトを開ける人なら読める）。本当のログイン（パスキー等）を入れるか
