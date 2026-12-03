# Web アプリ（PWA）を本番ビルドし、Caddy で配信する。Caddy は /api をサーバーへ中継し、HTTPS 証明書を自動で取る
# リポジトリ直下をビルドコンテキストにする（共有パッケージと docs/settings.json を使うため）

# ---- 1. ビルド（サーバー接続モード） ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace web --include-workspace-root=false
COPY packages/shared packages/shared
COPY web web
COPY docs/settings.json docs/settings.json
# Web アプリ用のトークンはビルド時に JS に埋め込まれる（ブラウザから読める値。相方エージェント用とは別にすること）
ARG VITE_API_TOKEN
ENV VITE_API_MODE=server VITE_API_TOKEN=${VITE_API_TOKEN}
RUN test -n "$VITE_API_TOKEN" || (echo 'VITE_API_TOKEN（= WEB_API_TOKEN）を build arg で渡してください' >&2 && exit 1)
RUN npm run build -w web

# ---- 2. 配信（Caddy） ----
FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/web/dist /srv
