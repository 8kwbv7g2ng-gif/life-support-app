// API とサービスの結合テスト（実際の PostgreSQL を使う。ジョブキューと Web Push は偽物）
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeJobQueue } from '../src/services/queue';
import { FakePushGateway } from '../src/services/push';
import { AGENT, WEB, harness, jst, shibuyaMitaka, subscription } from './helpers';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const queue = () => h.queue as FakeJobQueue;
const push = () => h.push as FakePushGateway;

beforeEach(async () => {
  h = await harness(jst('2026-12-03T11:50:00')); // 木曜
});
afterEach(async () => {
  await h.close();
});

async function registerTrip(extra: Record<string, unknown> = {}) {
  const r = await h.req('POST', '/api/trips', { route: shibuyaMitaka, ...extra });
  expect(r.status).toBe(201);
  return r.json as { trip: { tripId: string; delayMin: number; state: string }; notifications: { id: string; kind: string; scheduledAt: string; scheduledAtIso: string; status: string; jobId?: string; rendered: { title: string; body: string } }[] };
}

describe('認証', () => {
  it('トークンがなければ 401、別の用途のトークンなら 403', async () => {
    expect((await h.req('GET', '/api/settings', undefined, null)).status).toBe(401);
    expect((await h.req('GET', '/api/settings', undefined, AGENT)).status).toBe(403);
    expect((await h.req('POST', '/api/agent/heartbeat', { location: 'always', calendar: 'granted' }, WEB)).status).toBe(403);
  });
  it('health と VAPID 公開鍵は認証なし', async () => {
    expect((await h.req('GET', '/api/health', undefined, null)).json).toEqual({ ok: true });
    expect((await h.req('GET', '/api/push/vapid-public-key', undefined, null)).json).toEqual({ publicKey: 'test-public-key' });
  });
});

describe('設定', () => {
  it('初期値は docs/settings.json の値', async () => {
    const r = await h.req('GET', '/api/settings');
    expect(r.json.homeArea).toBe('春日部');
    expect(r.json.lunch).toMatchObject({ windowStart: '11:30', windowEnd: '12:30', budgetMaxYen: 1000 });
    expect(r.json.quietHours).toEqual({ start: '22:30', end: '07:00' });
  });
  it('部分更新できて、保存される。不正な値は 400', async () => {
    const r = await h.req('PUT', '/api/settings', { notifyBeforeMin: 3, lunch: { budgetMaxYen: 1200 } });
    expect(r.status).toBe(200);
    expect(r.json.lunch).toMatchObject({ budgetMaxYen: 1200, windowStart: '11:30' });
    expect((await h.req('GET', '/api/settings')).json.notifyBeforeMin).toBe(3);
    expect((await h.req('PUT', '/api/settings', { notifyBeforeMin: 9 })).status).toBe(400);
    expect((await h.req('PUT', '/api/settings', { unknownField: 1 })).status).toBe(400);
  });
});

describe('経路の登録と通知の予約', () => {
  it('乗換駅・降車駅の 2 分前にジョブを予約する', async () => {
    const r = await registerTrip();
    expect(r.trip.tripId).toMatch(/^t_20261203_1203_/);
    expect(r.notifications.map((n) => [n.kind, n.scheduledAt, n.status])).toEqual([
      ['transfer_before', '12:08', 'scheduled'],
      ['alight_before', '12:38', 'scheduled'],
    ]);
    expect(r.notifications[0].rendered.title).toBe('次は新宿で乗り換えです');
    const jobs = queue().active();
    expect(jobs.map((j) => j.runAt.toISOString())).toEqual(['2026-12-03T03:08:00.000Z', '2026-12-03T03:38:00.000Z']);
    expect(r.notifications.every((n) => n.jobId)).toBe(true);
  });
  it('この移動だけの設定（降車通知オフ・タイミング）を使う', async () => {
    const r = await registerTrip({ alightingNotify: false, notifyBeforeMin: 4 });
    expect(r.notifications.map((n) => [n.kind, n.scheduledAt])).toEqual([['transfer_before', '12:06']]);
  });
  it('時間が重なる移動は 409。置き換えると前の移動は止まり、予約も取り消す', async () => {
    const first = await registerTrip();
    const dup = await h.req('POST', '/api/trips', { route: shibuyaMitaka });
    expect(dup.status).toBe(409);
    expect(dup.json.details.overlapping[0].tripId).toBe(first.trip.tripId);
    const second = await registerTrip({ replaceOverlapping: true });
    const old = await h.req('GET', `/api/trips/${first.trip.tripId}`);
    expect(old.json.trip.state).toBe('stopped');
    expect(old.json.notifications.every((n: { status: string }) => n.status === 'cancelled')).toBe(true);
    expect(queue().active().map((j) => j.notificationId).every((id) => id.startsWith(second.trip.tripId))).toBe(true);
  });
  it('経路の形が正しくなければ 400', async () => {
    const bad = { ...shibuyaMitaka, transfers: [] };
    expect((await h.req('POST', '/api/trips', { route: bad })).status).toBe(400);
  });
  it('今日の移動・止める・評価', async () => {
    const r = await registerTrip();
    const today = await h.req('GET', '/api/trips/today');
    expect(today.json.trips).toHaveLength(1);
    expect(today.json.trips[0].trip.state).toBe('scheduled');
    h.setNow(jst('2026-12-03T11:55:00'));
    expect((await h.req('GET', '/api/trips/today')).json.trips[0].trip.state).toBe('watching');

    const stopped = await h.req('POST', `/api/trips/${r.trip.tripId}/stop`);
    expect(stopped.json.trip.state).toBe('stopped');
    expect(queue().active()).toHaveLength(0);
    const fb = await h.req('POST', `/api/trips/${r.trip.tripId}/feedback`, { value: 'off', reason: 'too_late' });
    expect(fb.json.trip.feedback).toEqual({ value: 'off', reason: 'too_late' });
  });
});

describe('相方エージェントの遅れ補正（後ろ倒しのみ）', () => {
  it('2 分未満の変化は予約を動かさない', async () => {
    const t = await registerTrip();
    const r = await h.req('POST', `/api/agent/trips/${t.trip.tripId}/correction`, { delayMin: 1 }, AGENT);
    expect(r.status).toBe(200);
    expect(r.json.applied).toBe(false);
    expect(queue().active()).toHaveLength(2);
  });
  it('遅れた分だけ後ろへずらし、古いジョブを取り消して作り直す。遅れが減っても早めない', async () => {
    const t = await registerTrip();
    h.setNow(jst('2026-12-03T12:04:00'));
    // +2 分：新宿で 12:16 発に乗り継げる範囲（12:10 + 2 + 歩き 4 = 12:16）
    const r = await h.req('POST', `/api/agent/trips/${t.trip.tripId}/correction`, { delayMin: 2 }, AGENT);
    expect(r.json.applied).toBe(true);
    expect(r.json.added).toEqual([]);
    expect(r.json.postponed.map((p: { from: string; to: string }) => [p.from, p.to])).toEqual([['12:08', '12:10'], ['12:38', '12:40']]);
    const view = r.json.view;
    expect(view.trip.delayMin).toBe(2);
    const alight = view.notifications.find((n: { kind: string }) => n.kind === 'alight_before');
    expect(alight.rendered.body).toBe('12:42着予定。南口が近いです。');
    const active = queue().active();
    expect(active.map((j) => j.runAt.toISOString()).sort()).toEqual(['2026-12-03T03:10:00.000Z', '2026-12-03T03:40:00.000Z']);
    expect([...queue().jobs.values()].filter((j) => j.cancelled)).toHaveLength(2);

    // 遅れが 0 に戻っても、予約を早めない
    const back = await h.req('POST', `/api/agent/trips/${t.trip.tripId}/correction`, { delayMin: 0 }, AGENT);
    expect(back.json.applied).toBe(true);
    expect(back.json.postponed).toEqual([]);
    expect(back.json.view.notifications.map((n: { scheduledAt: string }) => n.scheduledAt)).toEqual(['12:10', '12:40']);
  });
  it('乗り継げない遅れなら、遅延通知をすぐ送る予約を作る', async () => {
    const t = await registerTrip();
    h.setNow(jst('2026-12-03T12:06:00'));
    const r = await h.req('POST', `/api/agent/trips/${t.trip.tripId}/correction`, { delayMin: 8 }, AGENT);
    expect(r.json.added).toEqual([{ id: `${t.trip.tripId}:delay_missed:新宿`, kind: 'delay_missed' }]);
    const job = queue().active().find((j) => j.notificationId.includes('delay_missed'))!;
    expect(job.runAt.toISOString()).toBe('2026-12-03T03:06:00.000Z');
  });
  it('止めた移動・知らない移動にはエラー', async () => {
    const t = await registerTrip();
    await h.req('POST', `/api/trips/${t.trip.tripId}/stop`);
    expect((await h.req('POST', `/api/agent/trips/${t.trip.tripId}/correction`, { delayMin: 5 }, AGENT)).status).toBe(409);
    expect((await h.req('POST', '/api/agent/trips/nope/correction', { delayMin: 5 }, AGENT)).status).toBe(404);
  });
  it('見張り中の移動の一覧と、連携状態', async () => {
    await registerTrip();
    h.setNow(jst('2026-12-03T11:55:00'));
    expect((await h.req('GET', '/api/agent/trips/active', undefined, AGENT)).json.trips).toHaveLength(1);
    await h.req('POST', '/api/agent/heartbeat', { location: 'always', calendar: 'granted' }, AGENT);
    expect((await h.req('GET', '/api/agent-status')).json).toMatchObject({ connected: true, location: 'always', calendar: 'granted' });
  });
});

describe('送信（ジョブが動いたとき）', () => {
  async function fire(id: string) {
    const job = queue().active().find((j) => j.notificationId === id)!;
    return h.notifications.deliver(id, job.id);
  }

  it('予定時刻に購読中の端末へ Web Push を送り、送信済みにする', async () => {
    await h.req('POST', '/api/push/subscriptions', subscription);
    const t = await registerTrip();
    h.setNow(jst('2026-12-03T12:08:00'));
    const out = await fire(t.notifications[0].id);
    expect(out).toEqual({ status: 'sent', delivered: 1 });
    expect(push().sent[0].payload).toMatchObject({ title: '次は新宿で乗り換えです', url: `/trip/${t.trip.tripId}`, kind: 'transfer_before' });
    const v = await h.req('GET', `/api/trips/${t.trip.tripId}`);
    expect(v.json.notifications[0]).toMatchObject({ status: 'sent', sentAt: '12:08' });
    // 2 回目は送らない
    expect((await h.notifications.deliver(t.notifications[0].id)).status).toBe('ignored');
  });
  it('後ろ倒し前の古いジョブが動いても送らない', async () => {
    await h.req('POST', '/api/push/subscriptions', subscription);
    const t = await registerTrip();
    const oldJob = queue().active()[0];
    h.setNow(jst('2026-12-03T12:04:00'));
    await h.req('POST', `/api/agent/trips/${t.trip.tripId}/correction`, { delayMin: 2 }, AGENT);
    h.setNow(jst('2026-12-03T12:08:00'));
    const out = await h.notifications.deliver(oldJob.notificationId, oldJob.id);
    expect(out.status).toBe('ignored');
    expect(push().sent).toHaveLength(0);
  });
  it('移動中の通知は静かな時間帯でも送る', async () => {
    await h.req('POST', '/api/push/subscriptions', subscription);
    await h.req('PUT', '/api/settings', { quietHours: { start: '12:00', end: '13:00' } });
    const t = await registerTrip();
    h.setNow(jst('2026-12-03T12:08:00'));
    expect((await fire(t.notifications[0].id)).status).toBe('sent');
  });
  it('全部お休み：お休みの前に登録した移動は送らず、後に登録した移動は送る', async () => {
    await h.req('POST', '/api/push/subscriptions', subscription);
    const before = await registerTrip();
    await h.req('PUT', '/api/day-off', { scope: 'all' });
    h.setNow(jst('2026-12-03T12:08:00'));
    expect(await fire(before.notifications[0].id)).toMatchObject({ status: 'skipped' });

    h.setNow(jst('2026-12-03T11:50:00'));
    const after = await registerTrip({ replaceOverlapping: true });
    h.setNow(jst('2026-12-03T12:08:00'));
    expect((await fire(after.notifications[0].id)).status).toBe('sent');
  });
  it('お休みを解除すれば、まだ時刻が来ていない予約は送る', async () => {
    await h.req('POST', '/api/push/subscriptions', subscription);
    const t = await registerTrip();
    await h.req('PUT', '/api/day-off', { scope: 'all' });
    expect((await h.req('GET', '/api/day-off')).json.dayOff).toMatchObject({ scope: 'all', until: '2026-12-03T19:00:00.000Z' });
    await h.req('PUT', '/api/day-off', { scope: null });
    h.setNow(jst('2026-12-03T12:08:00'));
    expect((await fire(t.notifications[0].id)).status).toBe('sent');
  });
  it('優先度2の遅延通知は 1 日の上限と静かな時間帯で止まる', async () => {
    await h.req('POST', '/api/push/subscriptions', subscription);
    await h.req('PUT', '/api/settings', { dailyCapPriority23: 0 });
    const lastLeg = { ...shibuyaMitaka, legs: [shibuyaMitaka.legs[1]], transfers: [], dep: '12:16' };
    const t = (await h.req('POST', '/api/trips', { route: lastLeg })).json;
    h.setNow(jst('2026-12-03T12:20:00'));
    const c = await h.req('POST', `/api/agent/trips/${t.trip.tripId}/correction`, { delayMin: 6 }, AGENT);
    expect(c.json.added[0].kind).toBe('delay_late');
    const out = await fire(c.json.added[0].id);
    expect(out).toEqual({ status: 'skipped', reason: '1日の上限に達した' });
  });
  it('購読がなければ failed、無効になった購読は削除する', async () => {
    const t = await registerTrip();
    h.setNow(jst('2026-12-03T12:08:00'));
    expect(await fire(t.notifications[0].id)).toMatchObject({ status: 'failed', reason: '届けられる購読がない' });

    await h.req('POST', '/api/push/subscriptions', subscription);
    push().goneEndpoints.add(subscription.endpoint);
    h.setNow(jst('2026-12-03T12:38:00'));
    expect((await fire(t.notifications[1].id)).status).toBe('failed');
    const { rows } = await h.pool.query('SELECT count(*)::int AS n FROM push_subscriptions');
    expect(rows[0].n).toBe(0);
  });
  it('予定時刻を大きく過ぎた通知は送らない', async () => {
    await h.req('POST', '/api/push/subscriptions', subscription);
    const t = await registerTrip();
    h.setNow(jst('2026-12-03T12:30:00'));
    expect(await fire(t.notifications[0].id)).toMatchObject({ status: 'skipped' });
  });
});

describe('テスト通知と履歴', () => {
  it('テスト通知はすぐ送り、上限に数えない', async () => {
    await h.req('POST', '/api/push/subscriptions', subscription);
    const r = await h.req('POST', '/api/push/test', { title: '次は新宿で乗り換えです', body: 'テスト' });
    expect(r.json.delivered).toBe(1);
    expect(push().sent[0].payload.title).toBe('［テスト］次は新宿で乗り換えです');
    expect((await h.req('GET', '/api/today')).json.sentCountPriority23).toBe(0);
  });
  it('履歴に通知の予定・実際の送信と評価、2 週間の集計が出る', async () => {
    await h.req('POST', '/api/push/subscriptions', subscription);
    const t = await registerTrip();
    h.setNow(jst('2026-12-03T12:08:00'));
    const job = queue().active()[0];
    await h.notifications.deliver(job.notificationId, job.id);
    await h.req('POST', `/api/trips/${t.trip.tripId}/feedback`, { value: 'good' });
    const r = await h.req('GET', '/api/history?days=14');
    expect(r.json.trips[0]).toMatchObject({ summary: '渋谷 → 三鷹', feedback: { value: 'good' } });
    expect(r.json.trips[0].notifications[0]).toMatchObject({ scheduledAt: '12:08', sentAt: '12:08', status: 'sent' });
    expect(r.json.stats).toEqual({ ratedTrips: 1, offRate: 0, targetOffRate: 0.05 });
  });
  it('経路検索は未接続なので 501', async () => {
    expect((await h.req('GET', '/api/routes/search?from=渋谷&to=三鷹')).status).toBe(501);
  });
});
