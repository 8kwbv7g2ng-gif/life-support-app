import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    server: {
      // docs/settings.json をアプリの初期値として読み込むため、リポジトリ直下へのアクセスを許可する
      fs: { allow: ['..'] },
      // サーバー接続時（VITE_API_MODE=server）は /api をサーバーへ送る
      proxy: { '/api': env.API_PROXY_TARGET || 'http://localhost:8787' },
    },
  };
});
