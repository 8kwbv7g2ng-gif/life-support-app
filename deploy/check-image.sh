#!/usr/bin/env sh
# サーバーのイメージに、実行に必要なファイルが入っているかを確かめる。
#   ./deploy/check-image.sh               … server/Dockerfile をビルドして確かめる
#   ./deploy/check-image.sh --no-build    … ビルド済みの life-support-server:latest を確かめる
set -eu
cd "$(dirname "$0")/.."
IMAGE=life-support-server:latest
if [ "${1:-}" != "--no-build" ]; then
  docker build -q -f server/Dockerfile -t "$IMAGE" . >/dev/null
fi
missing=0
for f in src/index.ts src/migrate.ts scripts/gen-vapid.ts scripts/agent-correct.ts \
         migrations/001_init.sql ../packages/shared/src/index.ts ../docs/settings.json; do
  if docker run --rm "$IMAGE" test -f "$f"; then
    echo "OK: /app/server/$f"
  else
    echo "NG: /app/server/$f がイメージにありません（.dockerignore を確認）" >&2
    missing=1
  fi
done
for f in .env .env.prod ../.env.prod; do
  if docker run --rm "$IMAGE" test -e "$f"; then
    echo "NG: /app/server/$f がイメージに入っています（鍵が漏れます）" >&2
    missing=1
  fi
done
[ "$missing" -eq 0 ] || exit 1
# 実際に VAPID 鍵を作れるか（値は表示しない）
out="$(docker run --rm "$IMAGE" node --import tsx scripts/gen-vapid.ts)" || { echo 'NG: gen-vapid.ts が動かない' >&2; exit 1; }
case "$out" in VAPID_PUBLIC_KEY=B*) ;; *) echo 'NG: gen-vapid.ts の出力が想定と違う' >&2; exit 1;; esac
echo "OK: scripts/gen-vapid.ts で VAPID 鍵を生成できる"
echo "すべて OK: $IMAGE"
