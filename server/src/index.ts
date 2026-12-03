// サーバーの起動。時刻の判定（静かな時間帯・4:00 区切り）は日本時間で行う
process.env.TZ = 'Asia/Tokyo';

import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { settingsFromJson, type SettingsJson } from '@life-support/shared';
import { createApp } from './app';
import { loadConfig } from './config';
import { createPool } from './db';
import { migrate } from './migrate';
import { MockShopSearch, notConfiguredRoutes } from './services/external';
import { LunchService } from './services/lunch';
import { NotificationService } from './services/notifications';
import { DisabledPushGateway, WebPushGateway } from './services/push';
import { PgBossQueue } from './services/queue';
import { TripService } from './services/trips';

async function main() {
  const config = loadConfig();
  const defaultSettings = settingsFromJson(JSON.parse(readFileSync(config.settingsJsonPath, 'utf8')) as SettingsJson);
  const pool = createPool(config.databaseUrl);
  await waitForDb(pool);
  await migrate(pool);

  const queue = await PgBossQueue.start(config.databaseUrl);
  const push = config.vapid ? new WebPushGateway(config.vapid) : new DisabledPushGateway();
  if (!config.vapid) console.warn('[push] VAPID 鍵が未設定のため、Web Push は送りません（npm run vapid -w server で生成できます）');

  const clock = () => new Date();
  const notifications = new NotificationService({ pool, queue, push, clock, defaultSettings });
  const trips = new TripService({ pool, notifications, clock, defaultSettings });
  // 店舗検索 API は未接続のため、モックの店を使う（ShopSearchProvider を差し替えれば本物になる）
  const lunch = new LunchService({ pool, notifications, shops: new MockShopSearch(), clock, defaultSettings });

  await queue.work(config.schedulerPollSeconds, async ({ notificationId }, jobId) => {
    await notifications.deliver(notificationId, jobId);
  });
  // お昼の判定ジョブ。1分ごとに見て、判定の時刻（時間帯の開始・30分後・60分後）が来た回だけ判定する
  const lunchTick = () => lunch.tick().catch((e) => console.error('[lunch]', e));
  const lunchTimer = setInterval(lunchTick, config.lunchTickSeconds * 1000);
  void lunchTick();
  const recovered = await notifications.reconcile();
  if (recovered) console.log(`[notify] ジョブのない予約を ${recovered} 件拾い直しました`);

  const app = createApp({
    pool,
    trips,
    lunch,
    notifications,
    routes: notConfiguredRoutes,
    webToken: config.webToken,
    agentToken: config.agentToken,
    vapidPublicKey: config.vapid?.publicKey ?? null,
    corsOrigin: config.corsOrigin,
  });
  const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
    console.log(`life-support server: http://localhost:${info.port}`);
  });

  const shutdown = async () => {
    clearInterval(lunchTimer);
    server.close();
    await queue.stop();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

/** 起動直後は DB（や Docker の名前解決）がまだ準備できていないことがあるので、少し待つ */
async function waitForDb(pool: ReturnType<typeof createPool>, attempts = 30): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (e) {
      if (i >= attempts) throw e;
      console.warn(`[db] 接続を待っています（${i}/${attempts}）: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
