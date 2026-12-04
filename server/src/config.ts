// 環境変数から設定を読む。秘密の値（VAPID 秘密鍵・トークン）はすべて環境変数で受け取る
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const DEFAULT_SETTINGS_JSON = fileURLToPath(new URL('../../docs/settings.json', import.meta.url));

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(8787),
  DATABASE_URL: z.string().min(1),
  WEB_API_TOKEN: z.string().min(8, 'WEB_API_TOKEN は 8 文字以上にしてください'),
  AGENT_API_TOKEN: z.string().min(8, 'AGENT_API_TOKEN は 8 文字以上にしてください'),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:admin@example.com'),
  SETTINGS_JSON_PATH: z.string().default(DEFAULT_SETTINGS_JSON),
  CORS_ORIGIN: z.string().optional(),
  SCHEDULER_POLL_SECONDS: z.coerce.number().min(0.5).default(2),
  LUNCH_TICK_SECONDS: z.coerce.number().min(5).max(120).default(60),
  // 貯金チャレンジの予約の見直し間隔（送信後にも見直すので、取りこぼしの保険）
  SAVINGS_TICK_SECONDS: z.coerce.number().min(30).max(3600).default(600),
});

export interface Config {
  port: number;
  databaseUrl: string;
  webToken: string;
  agentToken: string;
  vapid: { publicKey: string; privateKey: string; subject: string } | null;
  settingsJsonPath: string;
  corsOrigin?: string;
  schedulerPollSeconds: number;
  lunchTickSeconds: number;
  savingsTickSeconds: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = schema.parse(env);
  if (e.WEB_API_TOKEN === e.AGENT_API_TOKEN) throw new Error('WEB_API_TOKEN と AGENT_API_TOKEN は別の値にしてください');
  const vapid =
    e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY
      ? { publicKey: e.VAPID_PUBLIC_KEY, privateKey: e.VAPID_PRIVATE_KEY, subject: e.VAPID_SUBJECT }
      : null;
  return {
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    webToken: e.WEB_API_TOKEN,
    agentToken: e.AGENT_API_TOKEN,
    vapid,
    settingsJsonPath: e.SETTINGS_JSON_PATH,
    corsOrigin: e.CORS_ORIGIN,
    schedulerPollSeconds: e.SCHEDULER_POLL_SECONDS,
    lunchTickSeconds: e.LUNCH_TICK_SECONDS,
    savingsTickSeconds: e.SAVINGS_TICK_SECONDS,
  };
}
