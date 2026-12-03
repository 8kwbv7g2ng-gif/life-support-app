# リポジトリ直下をビルドコンテキストにする（共有パッケージと docs/settings.json を使うため）
FROM node:22-alpine
WORKDIR /app
# 時刻は Node 内蔵の ICU で日本時間として扱う（tzdata は不要）
ENV TZ=Asia/Tokyo NODE_ENV=production
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace server --include-workspace-root=false --omit=dev
COPY packages/shared packages/shared
COPY server server
COPY docs/settings.json docs/settings.json
WORKDIR /app/server
EXPOSE 8787
CMD ["npx", "tsx", "src/index.ts"]
