import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { settingsFromJson, type RouteOption, type SettingsJson } from '@life-support/shared';
import { createApp } from '../src/app';
import { createPool } from '../src/db';
import { migrate } from '../src/migrate';
import { MockShopSearch, notConfiguredRoutes, type ShopSearchProvider } from '../src/services/external';
import { LunchService } from '../src/services/lunch';
import { NotificationService } from '../src/services/notifications';
import { FakePushGateway, type PushGateway } from '../src/services/push';
import { FakeJobQueue, type JobQueue } from '../src/services/queue';
import { SavingsService } from '../src/services/savings';
import { TripService } from '../src/services/trips';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://life:life@localhost:5433/life_support_test';

export const WEB = 'test-web-token';
export const AGENT = 'test-agent-token';

export const defaultSettings = settingsFromJson(
  JSON.parse(readFileSync(fileURLToPath(new URL('../../docs/settings.json', import.meta.url)), 'utf8')) as SettingsJson,
);

/** 日本時間の日時を作る */
export const jst = (s: string) => new Date(`${s}+09:00`);

/** テスト用 DB をまっさらにしてマイグレーションする */
export async function freshDb() {
  const pool = createPool(TEST_DATABASE_URL);
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS pgboss CASCADE;');
  await migrate(pool, () => undefined);
  return pool;
}

export async function harness(start: Date, opts: { queue?: JobQueue; push?: PushGateway; shops?: ShopSearchProvider } = {}) {
  const pool = await freshDb();
  let now = start;
  const clock = () => now;
  const queue = opts.queue ?? new FakeJobQueue();
  const push = opts.push ?? new FakePushGateway();
  const notifications = new NotificationService({ pool, queue, push, clock, defaultSettings, log: () => undefined });
  const trips = new TripService({ pool, notifications, clock, defaultSettings });
  const lunch = new LunchService({ pool, notifications, shops: opts.shops ?? new MockShopSearch(), clock, defaultSettings, log: () => undefined });
  const savings = new SavingsService({ pool, notifications, clock, log: () => undefined });
  const app = createApp({
    pool, trips, lunch, savings, notifications, routes: notConfiguredRoutes,
    webToken: WEB, agentToken: AGENT, vapidPublicKey: 'test-public-key',
  });
  const req = async (method: string, path: string, body?: unknown, token: string | null = WEB) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return {
    pool, queue, push, notifications, trips, lunch, savings, app, req,
    setNow: (d: Date) => { now = d; },
    close: () => pool.end(),
  };
}

/** 詳細設計 2-1 のデータ例（渋谷 12:03 発 → 新宿乗換 → 三鷹 12:40 着） */
export const shibuyaMitaka: RouteOption = {
  id: 'r1',
  legs: [
    { line: 'JR山手線', direction: '新宿・池袋', from: '渋谷', to: '新宿', dep: '12:03', arr: '12:10', platform: '2',
      stops: [{ station: '原宿', arr: '12:05' }, { station: '代々木', arr: '12:08' }] },
    { line: 'JR中央線快速', direction: '高尾', from: '新宿', to: '三鷹', dep: '12:16', arr: '12:40', platform: '12', stops: [] },
  ],
  transfers: [{ station: '新宿', arr: '12:10', dep: '12:16', walkMin: 4 }],
  destination: { station: '三鷹', exitHint: '南口' },
  dep: '12:03',
  arr: '12:40',
  durationMin: 37,
  transferCount: 1,
};

export const subscription = {
  endpoint: 'https://push.example.test/sub/abc',
  keys: { p256dh: 'BPfake-p256dh', auth: 'fake-auth' },
};
