# API と通知スケジューラ（開発用 docker-compose.yml と本番用 docker-compose.prod.yml で共通）
# リポジトリ直下をビルドコンテキストにする（共有パッケージと docs/settings.json を使うため）
# node:22-alpine は amd64 / arm64 の両方があるので、Oracle Cloud の Ampere（ARM）でもそのまま動く
FROM node:22-alpine
WORKDIR /app
# 時刻は Node 内蔵の ICU で日本時間として扱う（tzdata は不要）
ENV TZ=Asia/Tokyo NODE_ENV=production
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace server --include-workspace-root=false --omit=dev && npm cache clean --force
COPY packages/shared packages/shared
COPY server server
COPY docs/settings.json docs/settings.json
WORKDIR /app/server
# root では動かさない
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8787/api/health || exit 1
# TypeScript はビルドせず tsx で実行する（npx を挟まず node から直接）
CMD ["node", "--import", "tsx", "src/index.ts"]
