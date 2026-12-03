// 本物の pg-boss で「予約 → 予定時刻にジョブが動く → Web Push（偽物）が送られる」を確かめる
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { addMin, nowHHMM, type RouteOption } from '@life-support/shared';
import { upsertSubscription } from '../src/repo';
import { NotificationService } from '../src/services/notifications';
import { FakePushGateway } from '../src/services/push';
import { PgBossQueue } from '../src/services/queue';
import { TripService } from '../src/services/trips';
import { TEST_DATABASE_URL, defaultSettings, freshDb, subscription } from './helpers';

let pool: pg.Pool;
let queue: PgBossQueue;
let trips: TripService;
const push = new FakePushGateway();

beforeAll(async () => {
  pool = await freshDb(); // pgboss スキーマも消してから始める
  queue = await PgBossQueue.start(TEST_DATABASE_URL);
  const clock = () => new Date(); // 実際の時計
  const notifications = new NotificationService({ pool, queue, push, clock, defaultSettings, log: () => undefined });
  trips = new TripService({ pool, notifications, clock, defaultSettings });
  await queue.work(0.5, async ({ notificationId }, jobId) => {
    await notifications.deliver(notificationId, jobId);
  });
});

afterAll(async () => {
  await queue?.stop();
  await pool?.end();
});

describe('pg-boss による予約送信', () => {
  it('予定時刻になったら Web Push を送る', async () => {
    await upsertSubscription(pool, subscription);
    // 今から 2 分後に降車駅に着く 1 区間の移動。通知は「到着の 2 分前」= 今の分に予約される
    const now = nowHHMM(new Date());
    const route: RouteOption = {
      id: 'r',
      legs: [{ line: 'テスト線', direction: '終点', from: 'A駅', to: 'B駅', dep: now, arr: addMin(now, 2), stops: [] }],
      transfers: [],
      destination: { station: 'B駅' },
      dep: now,
      arr: addMin(now, 2),
      durationMin: 2,
      transferCount: 0,
    };
    const v = await trips.register(route, {});
    expect(v.notifications[0].status).toBe('scheduled');
    expect(v.notifications[0].jobId).toBeTruthy();

    const deadline = Date.now() + 20_000;
    while (push.sent.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
    expect(push.sent[0]?.payload.title).toBe('次はB駅で降ります');

    // 送信済みの記録が残る
    const deadline2 = Date.now() + 5_000;
    let status = '';
    while (status !== 'sent' && Date.now() < deadline2) {
      status = (await trips.view(v.trip.tripId)).notifications[0].status;
      if (status !== 'sent') await new Promise((r) => setTimeout(r, 100));
    }
    expect(status).toBe('sent');
  });
});
