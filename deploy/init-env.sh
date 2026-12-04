#!/usr/bin/env sh
# .env.prod を作る。DB パスワード・API トークンは openssl で、VAPID 鍵はサーバーのイメージで生成する。
#   ./deploy/init-env.sh yourname.duckdns.org you@example.com
# 生成した値は画面に出さない。すでに .env.prod があれば上書きしない。
set -eu
cd "$(dirname "$0")/.."
DOMAIN="${1:-}"
EMAIL="${2:-}"
if [ -z "$DOMAIN" ] || [ -z "$EMAIL" ]; then
  echo "使い方: $0 <ドメイン 例 yourname.duckdns.org> <メールアドレス>" >&2
  exit 1
fi
if [ -e .env.prod ]; then
  echo '.env.prod はすでにあります（VAPID 鍵を変えると購読が使えなくなるため、上書きしません）' >&2
  exit 1
fi
command -v openssl >/dev/null || { echo 'openssl が必要です（sudo apt install openssl）' >&2; exit 1; }

echo 'VAPID 鍵を作るため、サーバーのイメージをビルドします…'
docker build -q -f server/Dockerfile -t life-support-server:latest . >/dev/null
if ! docker run --rm life-support-server:latest test -f scripts/gen-vapid.ts; then
  echo 'イメージに scripts/gen-vapid.ts がありません。.dockerignore が server/scripts を除外していないか確認してください（./deploy/check-image.sh --no-build で詳しく確かめられます）' >&2
  exit 1
fi
VAPID="$(docker run --rm life-support-server:latest node --import tsx scripts/gen-vapid.ts)"

umask 077
{
  echo "DOMAIN=$DOMAIN"
  echo "ACME_EMAIL=$EMAIL"
  echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
  echo "WEB_API_TOKEN=$(openssl rand -hex 32)"
  echo "AGENT_API_TOKEN=$(openssl rand -hex 32)"
  echo "$VAPID"
  echo "VAPID_SUBJECT=mailto:$EMAIL"
  echo "SCHEDULER_POLL_SECONDS=2"
  echo "LUNCH_TICK_SECONDS=60"
} > .env.prod
echo '.env.prod を作りました（権限 600）。中身は表示しません。相方エージェントの設定には AGENT_API_TOKEN を使います。'
