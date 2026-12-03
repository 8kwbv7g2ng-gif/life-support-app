#!/usr/bin/env sh
# 本番用 compose の短縮形。例: ./deploy/prod.sh up -d --build / ./deploy/prod.sh logs -f server
set -eu
cd "$(dirname "$0")/.."
if [ ! -f .env.prod ]; then
  echo '.env.prod がありません。cp .env.prod.example .env.prod か ./deploy/init-env.sh で作ってください' >&2
  exit 1
fi
exec docker compose -f docker-compose.prod.yml --env-file .env.prod "$@"
