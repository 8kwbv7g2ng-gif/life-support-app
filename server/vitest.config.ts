import { defineConfig } from 'vitest/config';

// DB を使うテストは 1 ファイルずつ順番に動かす（同じテスト用 DB を作り直すため）
export default defineConfig({
  test: {
    env: { TZ: 'Asia/Tokyo' },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
