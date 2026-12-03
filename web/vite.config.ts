import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// docs/settings.json をアプリの初期値として読み込むため、リポジトリ直下の docs/ へのアクセスを許可する
export default defineConfig({
  plugins: [react()],
  server: { fs: { allow: ['..'] } },
  test: { environment: 'node' },
});
