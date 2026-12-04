# Oracle Cloud（Always Free）へのデプロイ手順

Oracle Cloud の無料枠の ARM インスタンス（VM.Standard.A1.Flex、Ubuntu）で、サーバー・PostgreSQL・Caddy を Docker Compose で常に動かす。
Web Push は HTTPS が必要なので、無料のサブドメイン（DuckDNS）と Caddy の自動 HTTPS（Let's Encrypt）で公開する。

```
iPhone（ホーム画面に追加した PWA）
   │ https://yourname.duckdns.org
   ▼
┌──────────── Oracle Cloud A1（Ubuntu） ─────────────┐
│ caddy  :80 / :443   Web アプリの配信・HTTPS・/api を中継 │
│   └─ server :8787   API・通知スケジューラ（外へは出さない）  │
│        └─ db :5432  PostgreSQL（外へは出さない）          │
└───────────────────────────────────────────────────┘
相方エージェント ──（https://…/api/agent/*、AGENT_API_TOKEN）──▶ caddy
```

使うファイル：

| ファイル | 役割 |
|---|---|
| `docker-compose.prod.yml` | 本番の構成（db・server・caddy） |
| `.env.prod.example` | 本番の環境変数のひな形（`.env.prod` にコピー。コミットしない） |
| `server/Dockerfile` | API と通知スケジューラ |
| `web/Dockerfile` | Web アプリを本番ビルド（サーバー接続モード）し、Caddy で配信 |
| `deploy/Caddyfile` | HTTPS、`/api` の中継、キャッシュの設定 |
| `deploy/init-env.sh` | `.env.prod` を作る（DB パスワード・トークン・VAPID 鍵を生成） |
| `deploy/prod.sh` | `docker compose -f docker-compose.prod.yml --env-file .env.prod` の短縮形 |
| `deploy/smoke.sh` | 公開後の動作確認 |
| `deploy/backup.sh` | データベースのバックアップ |
| `deploy/check-image.sh` | サーバーのイメージに必要なファイル（`scripts/gen-vapid.ts` など）が入り、`.env` 類が入っていないかを確かめる |

所要時間の目安：アカウント作成済みなら 1 時間ほど（初回ビルドに 5〜10 分）。

---

## 1. インスタンスを作る

1. Oracle Cloud のコンソールにログインする。Always Free のリソースは**ホームリージョン**（アカウント作成時に選んだリージョン）でだけ作れる
2. 左上のメニュー →「コンピュート」→「インスタンス」→「インスタンスの作成」
3. 名前：例 `life-support`
4. 「イメージとシェイプ」
   - イメージ：**Canonical Ubuntu**（24.04 か 22.04。ARM 用の aarch64 版が自動で選ばれる）
   - シェイプ：「シェイプの変更」→「Ampere」→ **VM.Standard.A1.Flex**
   - OCPU 1・メモリ 6GB で十分（無料枠は合計 4 OCPU・24GB まで）
5. 「ネットワーキング」
   - 新しい仮想クラウド・ネットワーク（VCN）とパブリック・サブネットを作る（既定のままでよい）
   - 「パブリック IPv4 アドレスの割当て」を**はい**にする
6. 「SSH キーの追加」
   - 「キー・ペアを自動で生成」なら**秘密鍵を必ずダウンロード**する
   - 手元の公開鍵（`~/.ssh/id_ed25519.pub` など）を貼ってもよい
7. ブート・ボリュームは既定（50GB）でよい（無料枠は合計 200GB まで）
8. 「作成」。「実行中」になったら、**パブリック IP アドレス**を控える

> **「Out of capacity」と出て作れないとき**：ARM の無料枠は混み合うことがある。時間をおいて作り直すか、「配置」で別の可用性ドメインを選ぶ。

> **IP アドレスについて**：エフェメラル（一時的）なパブリック IP は、インスタンスを終了（削除）すると変わる。固定したい場合は「予約済みパブリック IP」を作って割り当てる（無料枠の範囲は契約内容で確認すること。未確認）。変わった場合でも、5 章の DuckDNS の自動更新を入れておけば追従できる。

## 2. ポートを開ける（80 と 443）

外から届く必要があるのは 80（証明書の取得と https への転送）と 443（本番）だけ。PostgreSQL とサーバーのポートは開けない。

### 2-1. セキュリティ・リスト（Oracle Cloud 側のファイアウォール）

1. インスタンスの詳細 →「プライマリ VNIC」のサブネット → 「セキュリティ・リスト」→ 既定のセキュリティ・リスト
2. 「イングレス・ルールの追加」で、次の 3 つを足す（ソース CIDR はすべて `0.0.0.0/0`）

| IP プロトコル | 宛先ポート範囲 | 用途 |
|---|---|---|
| TCP | 80 | 証明書の取得、https への転送 |
| TCP | 443 | 本番（HTTPS） |
| UDP | 443 | HTTP/3（任意。なくても動く） |

SSH（TCP 22）は最初から開いている。

### 2-2. Ubuntu の中のファイアウォール（iptables）

Oracle Cloud の Ubuntu イメージは、iptables で 22 番以外の受信を拒否する設定になっている。3 章で SSH 接続したあとに、80 と 443 を許可する。

```bash
sudo iptables -L INPUT --line-numbers
```

`REJECT` の行の番号を確かめ（多くの場合 5 か 6）、その**前**に許可を入れる。例えば REJECT が 5 行目なら：

```bash
sudo iptables -I INPUT 5 -m state --state NEW -p tcp --dport 80 -j ACCEPT
```

```bash
sudo iptables -I INPUT 5 -m state --state NEW -p tcp --dport 443 -j ACCEPT
```

```bash
sudo iptables -I INPUT 5 -m state --state NEW -p udp --dport 443 -j ACCEPT
```

再起動しても残るよう保存する。

```bash
sudo netfilter-persistent save
```

> Docker が公開するポートは Docker 自身が iptables に入れるルールでも通るため、環境によってはこの手順なしでも届く。届かないときに確かめる場所として覚えておく。`ufw` は Oracle の設定とぶつかるので有効にしない。

## 3. SSH で接続する

手元の PC から（`<IP>` は 1 章で控えたパブリック IP）：

```bash
chmod 600 ~/Downloads/ssh-key-*.key
```

```bash
ssh -i ~/Downloads/ssh-key-XXXX.key ubuntu@<IP>
```

以降のコマンドは、特に断りがなければインスタンスの中で実行する。まず更新する。

```bash
sudo apt update && sudo apt -y upgrade
```

カーネルが更新されたら再起動して入り直す（`sudo reboot`）。

## 4. Docker を入れる

Docker の公式の手順（apt リポジトリ）で入れる。ARM（aarch64）にも対応している。

```bash
curl -fsSL https://get.docker.com -o get-docker.sh && sudo sh get-docker.sh
```

`sudo` なしで docker を使えるようにして、一度ログインし直す。

```bash
sudo usermod -aG docker ubuntu && exit
```

入り直したら、確かめる。

```bash
docker run --rm hello-world && docker compose version
```

> スクリプトの中身を先に読みたい場合は `less get-docker.sh`。同じことを手で行う手順は Docker の公式ドキュメント「Install Docker Engine on Ubuntu」にある。

## 5. 無料のドメインを用意する（DuckDNS）

1. https://www.duckdns.org にログインする（GitHub などのアカウントで入れる）
2. 好きなサブドメインを追加する。例：`yourname` → `yourname.duckdns.org`
3. そのサブドメインの「current ip」に、1 章のパブリック IP を入れて「update ip」
4. 手元の PC で、名前が IP を向いているか確かめる

```bash
nslookup yourname.duckdns.org
```

### IP の自動更新（任意）

IP が変わったときに追従させる。DuckDNS の画面上部の **token** を使う（この値は秘密。リポジトリや `.env.prod` に入れない）。インスタンスの中で：

```bash
mkdir -p ~/duckdns && chmod 700 ~/duckdns
```

```bash
nano ~/duckdns/duck.sh
```

次の 1 行を書き、`yourname` と `TOKEN` を自分の値にする。

```
curl -fsS "https://www.duckdns.org/update?domains=yourname&token=TOKEN&ip=" -o ~/duckdns/duck.log
```

```bash
chmod 700 ~/duckdns/duck.sh && ~/duckdns/duck.sh && cat ~/duckdns/duck.log
```

`OK` と出れば成功。5 分ごとに実行する。

```bash
(crontab -l 2>/dev/null; echo '*/5 * * * * ~/duckdns/duck.sh >/dev/null 2>&1') | crontab -
```

> HTTPS 証明書は Caddy が HTTP で確認して取る（HTTP-01）。DuckDNS 用のプラグインや DNS の API キーは要らない。80 番が外から届くことだけが条件。

## 6. リポジトリを取得する

```bash
sudo apt -y install git
```

公開リポジトリなら：

```bash
git clone https://github.com/8kwbv7g2ng-gif/life-support-app.git && cd life-support-app
```

**非公開リポジトリの場合**は、読み取り専用のデプロイキーを使う。

```bash
ssh-keygen -t ed25519 -N '' -f ~/.ssh/life_support_deploy && cat ~/.ssh/life_support_deploy.pub
```

表示された公開鍵を、GitHub のリポジトリの Settings → Deploy keys →「Add deploy key」に貼る（「Allow write access」は付けない）。

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/life_support_deploy\n' >> ~/.ssh/config && chmod 600 ~/.ssh/config
```

```bash
git clone git@github.com:8kwbv7g2ng-gif/life-support-app.git && cd life-support-app
```

## 7. `.env.prod` を作る（鍵とトークンの生成）

### 7-1. スクリプトで作る（おすすめ）

ドメインとメールアドレスを渡すと、DB パスワード・API トークン 2 つ（`openssl rand`）・VAPID 鍵（サーバーのイメージをビルドして生成）を作り、権限 600 で `.env.prod` に書く。値は画面に出さない。

```bash
./deploy/init-env.sh yourname.duckdns.org you@example.com
```

### 7-2. 手で作る場合

```bash
cp .env.prod.example .env.prod && chmod 600 .env.prod
```

それぞれの値を生成して、`nano .env.prod` で貼る。

| 変数 | 生成のしかた |
|---|---|
| `DOMAIN` | `yourname.duckdns.org` |
| `ACME_EMAIL` | 自分のメールアドレス（証明書の期限切れが近いときの連絡先） |
| `POSTGRES_PASSWORD` | `openssl rand -hex 24`（英数字だけにする。接続 URL にそのまま入るため） |
| `WEB_API_TOKEN` | `openssl rand -hex 32` |
| `AGENT_API_TOKEN` | `openssl rand -hex 32`（`WEB_API_TOKEN` とは別の値） |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | 下のコマンド |
| `VAPID_SUBJECT` | `mailto:自分のメールアドレス` |

```bash
docker build -f server/Dockerfile -t life-support-server:latest .
```

```bash
docker run --rm life-support-server:latest node --import tsx scripts/gen-vapid.ts
```

### 注意

- **VAPID 鍵は一度決めたら変えない。** 変えると、登録済みの端末の購読がすべて使えなくなる（端末側でもう一度「この端末で受け取る」が必要）
- `WEB_API_TOKEN` は Web アプリの JS に埋め込まれるため、サイトを開ける人なら読める。URL を人に教えないこと。今後ログイン機能を入れるまでの割り切り
- `AGENT_API_TOKEN` は相方エージェント（iPhone 側）にだけ設定し、外に出さない
- `.env.prod` はコミットしない（`.gitignore` 済み）。別の場所にも控えておく（パスワード管理アプリなど）

## 8. 起動する

```bash
./deploy/prod.sh up -d --build
```

初回は Web アプリとサーバーのビルドで数分かかる。状態を見る：

```bash
./deploy/prod.sh ps
```

`db` と `server` が `healthy`、`caddy` が `Up` になれば起動済み。ログ：

```bash
./deploy/prod.sh logs -f caddy server
```

Caddy のログに `certificate obtained successfully` が出れば、HTTPS 証明書が取れている。マイグレーションはサーバーの起動時に自動で適用される。

`restart: unless-stopped` なので、インスタンスを再起動しても Docker が起動すれば自動で立ち上がる。

## 9. 動作確認

インスタンスの中か、手元の PC から：

```bash
./deploy/smoke.sh yourname.duckdns.org
```

次をまとめて確かめる。すべて `OK` なら公開できている。

- API（`/api/health`）が応答する
- VAPID 公開鍵が取れる
- トークンなしの API は 401 になる
- Web アプリと SPA のパスが返る
- `sw.js` がキャッシュされない設定になっている
- manifest が返る
- http が https へ転送される

PC のブラウザで `https://yourname.duckdns.org` を開き、画面が出て、上部に「サーバーとつながりません」の帯が出ないことも確かめる。

## 10. iPhone でホーム画面に追加し、Push の購読を確かめる

iPhone の Web Push は、**iOS 16.4 以降**で、**ホーム画面に追加したアプリから開いたとき**だけ使える。

1. iPhone の **Safari** で `https://yourname.duckdns.org` を開く（Chrome など他のブラウザでは追加できない場合がある）
2. 下の共有ボタン（□に↑）→「ホーム画面に追加」→「追加」
3. ホーム画面の「生活サポート」のアイコンから開く（Safari のタブのままでは通知を受け取れない）
4. 初回設定の「通知の許可」で「**通知を受け取る**」を押し、iPhone の確認で「許可」
   - このとき購読が作られ、サーバーへ登録される
   - 失敗すると赤い帯が出る
5. 設定画面 →「**通知文を確認する**」→「**テスト通知を送る**」で、通知が届くことを確かめる
   - 設定画面の「この端末で受け取る」でも、購読を登録し直せる

サーバー側で購読が登録されたかを確かめる（Apple の端末は `web.push.apple.com` になる）：

```bash
./deploy/prod.sh exec db psql -U life -d life_support -c "select left(endpoint, 40) as endpoint, created_at, last_success_at from push_subscriptions"
```

届かないとき：

- iPhone の「設定」→「通知」→「生活サポート」で、通知が許可されているか
- ホーム画面のアイコンから開いているか（Safari のタブではないか）
- 集中モードで止められていないか
- サーバーのログに `送信に失敗しました` や `購読を削除しました（無効）` が出ていないか：`./deploy/prod.sh logs server | grep -i push`

## 11. 相方エージェントをつなぐ

相方エージェントには、次の 2 つを設定する。

- API の URL：`https://yourname.duckdns.org/api/agent/`
- トークン：`.env.prod` の `AGENT_API_TOKEN`

トークンは、インスタンスの中で `grep AGENT_API_TOKEN .env.prod` で確かめる。API の一覧は `docs/architecture.md` 3-3。

## 12. 更新するとき

```bash
cd ~/life-support-app && ./deploy/backup.sh
```

```bash
git pull
```

```bash
./deploy/prod.sh up -d --build
```

- データベースのマイグレーションは、サーバーの起動時に自動で適用される
- Web アプリは Service Worker がキャッシュしないよう設定してあるので、iPhone ではアプリを開き直せば新しい版になる
- 古いイメージがたまったら消す：`docker image prune -f`
- `WEB_API_TOKEN` を変えたときは、Web アプリにトークンが埋め込まれているため、必ず `--build` 付きで起動し直す
- `VAPID_*` は変えない（7 章の注意）

## 13. バックアップ

```bash
./deploy/backup.sh
```

`backups/` に日付付きで保存し、14 日より古いものを消す。毎日 4:30 に自動で取るなら：

```bash
(crontab -l 2>/dev/null; echo '30 4 * * * cd ~/life-support-app && ./deploy/backup.sh >/dev/null 2>&1') | crontab -
```

戻すとき：

```bash
gunzip -c backups/life_support-YYYYmmdd-HHMM.sql.gz | ./deploy/prod.sh exec -T db psql -U life -d life_support
```

インスタンスが壊れたときに備え、ときどき手元の PC へもコピーしておく（手元の PC で実行）。

```bash
scp -i ~/Downloads/ssh-key-XXXX.key 'ubuntu@<IP>:life-support-app/backups/*.sql.gz' .
```

## 14. うまくいかないとき

| 症状 | 確かめること |
|---|---|
| 証明書が取れない（Caddy のログに `challenge failed` など） | DuckDNS の IP がインスタンスの IP と同じか（`nslookup`）。セキュリティ・リストと iptables で 80 番が開いているか（2 章）。何度も失敗すると Let's Encrypt の回数制限にかかるので、直してから 1 時間ほど待つ |
| `502` が返る | `./deploy/prod.sh ps` で server が `healthy` か。`./deploy/prod.sh logs server` で起動エラー（`.env.prod` の値の不足など）を見る |
| 起動時に「〜を設定してください」と出る | `.env.prod` に必須の値がない |
| `init-env.sh` や VAPID 鍵の生成で `Cannot find module '/app/server/scripts/gen-vapid.ts'` | イメージに必要なファイルが入っていない。`./deploy/check-image.sh` で確かめる。`.dockerignore` に `**/scripts` のようなどの階層にも効く行を足していないか確認する（末尾の `!/server/scripts` などで含め直している） |
| 画面に「サーバーとつながりません」 | `WEB_API_TOKEN` を変えたあと `--build` していない。または server が止まっている |
| 通知が届かない | 10 章の「届かないとき」 |
| ディスクが足りない | `docker system df`、`docker image prune -f`。ログは 1 コンテナ 30MB までに制限してある |

## 15. 無料枠について（未確認の点を含む）

- Always Free の A1 は、合計 4 OCPU・24GB メモリ・ブロックボリューム 200GB まで無料とされている（本書を書いた時点の理解。変わることがあるので、作成前に公式の案内とコンソールの表示で確かめる）
- Oracle は、**一定期間ほとんど使われていない Always Free のインスタンスを回収（停止）することがある**と案内している。このアプリは負荷が軽いため、条件に当たる可能性がある。回収された場合はインスタンスを起動し直す（データはブート・ボリュームに残る）。有料アカウント（Pay As You Go）に切り替えると、無料枠の範囲のまま対象外になると案内されている（いずれも未確認。最新の公式の案内を確かめること）
- アウトバウンドの通信量は月 10TB まで無料（同上）。このアプリの使い方では問題にならない
