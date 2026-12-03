#!/usr/bin/env sh
# 公開後の動作確認。 ./deploy/smoke.sh yourname.duckdns.org
# ローカルで DOMAIN=localhost にしたときは --insecure を付ける（Caddy 内部の自己署名証明書のため）
set -eu
HOST="${1:?使い方: $0 <ドメイン> [--insecure]}"
K=""
[ "${2:-}" = "--insecure" ] && K="-k"
BASE="https://$HOST"
fail() { echo "NG: $1" >&2; exit 1; }
ok() { echo "OK: $1"; }

curl -fsS $K "$BASE/api/health" | grep -q '"ok":true' || fail "/api/health が応答しない"
ok "API（/api/health）"
curl -fsS $K "$BASE/api/push/vapid-public-key" | grep -q '"publicKey":"B' || fail "VAPID 公開鍵が取れない（VAPID_PUBLIC_KEY を確認）"
ok "VAPID 公開鍵"
code=$(curl -s $K -o /dev/null -w '%{http_code}' "$BASE/api/settings")
[ "$code" = "401" ] || fail "トークンなしの /api/settings が 401 にならない（$code）"
ok "トークンなしは 401"
curl -fsS $K "$BASE/" | grep -q '<div id="root">' || fail "Web アプリ（index.html）が返らない"
ok "Web アプリ"
curl -fsS $K "$BASE/trip/x" | grep -q '<div id="root">' || fail "SPA のパスで index.html が返らない"
ok "SPA のパス"
curl -fsSI $K "$BASE/sw.js" | grep -qi '^cache-control: no-cache' || fail "sw.js が no-cache になっていない"
ok "Service Worker（no-cache）"
curl -fsS $K "$BASE/manifest.webmanifest" | grep -q '"display": "standalone"' || fail "manifest が返らない"
ok "manifest"
loc=$(curl -s -o /dev/null -w '%{redirect_url}' "http://$HOST/")
case "$loc" in https://*) ok "http → https へ転送";; *) fail "http が https へ転送されない（$loc）";; esac
echo "すべて OK: $BASE"
