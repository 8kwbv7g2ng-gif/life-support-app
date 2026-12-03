/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "server" にするとサーバー API を使う */
  readonly VITE_API_MODE?: string;
  /** サーバーの URL（空なら同じオリジンの /api。開発中は Vite のプロキシ） */
  readonly VITE_API_BASE?: string;
  /** Web アプリ用トークン（サーバーの WEB_API_TOKEN と同じ値） */
  readonly VITE_API_TOKEN?: string;
}
