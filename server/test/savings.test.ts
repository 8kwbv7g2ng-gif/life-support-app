// 52週貯金チャレンジの結合テスト（実際の PostgreSQL。ジョブキューと Web Push は偽物）
// 2026-12-04 は金曜。土曜 09:00 で始めると、第1週の貯金日は 2026-12-05（土）
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeJobQueue } from '../src/services/queue';
import { FakePushGateway } from '../src/services/push';
import { harness, jst, subscription } from './helpers';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const queue = () => h.queue as FakeJobQueue;
const push = () => h.push as FakePushGateway;

const START = { mode: 'increment', baseAmount: 100, weekday: 6, notifyTime: '09:00', start: 'next' };

async function start(body: Record<string, unknown> = START) {
  const r = await h.req('POST', '/api/savings/challenges', body);
  expect(r.status).toBe(201);
  return r.json;
}

async function current() {
  const r = await h.req('GET', '/api/savings/current');
  expect(r.status).toBe(200);
  return r.json;
}

async function record(weekNo: number, status: 'done' | 'skipped' | 'none') {
  return h.req('PUT', `/api/savings/entries/${weekNo}`, { status });
}

/** 予約中の貯金の通知（DB） */
async function scheduled() {
  const { rows } = await h.pool.query(
    `SELECT id, scheduled_at FROM notifications WHERE kind LIKE 'savings_%' AND status = 'scheduled' ORDER BY scheduled_at, id`,
  );
  return rows.map((r) => ({ id: r.id as string, at: (r.scheduled_at as Date).toISOString() }));
}

async function notification(id: string) {
  const { rows } = await h.pool.query('SELECT status, skip_reason, job_id FROM notifications WHERE id = $1', [id]);
  return rows[0] as { status: string; skip_reason: string | null; job_id: string | null } | undefined;
}

/** 通知のジョブを1つ実行する（本番では pg-boss が予定時刻に動かし、送ったら予約を見直す） */
async function runJob(notificationId: string) {
  const job = queue().active().find((j) => j.notificationId === notificationId);
  expect(job, `${notificationId} のジョブ`).toBeDefined();
  h.setNow(job!.runAt);
  const out = await h.notifications.deliver(notificationId, job!.id);
  await queue().cancel(job!.id);
  await h.savings.tick();
  return out;
}

beforeEach(async () => {
  h = await harness(jst('2026-12-04T10:00:00'));
  await h.req('POST', '/api/push/subscriptions', subscription);
});
afterEach(async () => {
  await h.close();
});

describe('開始 → 記録 → 集計（API）', () => {
  it('開始すると第1週は次の土曜。週次とフォローを1件ずつ予約する', async () => {
    const r = await start();
    expect(r.current.challenge).toMatchObject({ mode: 'increment', baseAmount: 100, weekday: 6, startedOn: '2026-12-05', status: 'active' });
    expect(r.current.currentWeek).toBe(0);
    expect(r.current.weeks).toHaveLength(52);
    expect(r.current.summary).toMatchObject({ target: 137_800, total: 0, percent: 0 });
    expect(r.current.next).toEqual({ weekNo: 1, date: '2026-12-05', amount: 100 });
    expect(r.upcoming).toEqual([
      { kind: 'savings_weekly', weekNo: 1, at: jst('2026-12-05T09:00:00').toISOString() },
      { kind: 'savings_followup', weekNo: 1, at: jst('2026-12-07T09:00:00').toISOString() },
    ]);
    const ids = r.current.challenge.id;
    expect(await scheduled()).toEqual([
      { id: `savings:${ids}:w1:weekly`, at: jst('2026-12-05T09:00:00').toISOString() },
      { id: `savings:${ids}:w1:followup`, at: jst('2026-12-07T09:00:00').toISOString() },
    ]);
    expect(queue().active()).toHaveLength(2);
  });

  it('記録すると累計・進捗・ストリークが変わる。取り消しもできる', async () => {
    await start();
    h.setNow(jst('2026-12-12T10:00:00')); // 第2週
    expect((await record(1, 'done')).status).toBe(200);
    const r = await record(2, 'done');
    expect(r.json.current.summary).toMatchObject({ total: 300, doneWeeks: 2, streak: 2, recordedWeeks: 2 });
    expect(r.json.current.weeks.slice(0, 3).map((w: { state: string }) => w.state)).toEqual(['done', 'done', 'future']);
    expect(r.json.celebrations).toEqual([]);

    const skip = await record(2, 'skipped');
    expect(skip.json.current.summary).toMatchObject({ total: 100, doneWeeks: 1, skippedWeeks: 1, streak: 0 });
    const undo = await record(2, 'none');
    expect(undo.json.current.weeks[1]).toMatchObject({ status: null, state: 'current' });
    expect((await current()).current.summary.total).toBe(100);
  });

  it('まだ来ていない週は記録できない。実施中がなければ 404', async () => {
    expect((await record(1, 'done')).status).toBe(404);
    await start();
    expect((await record(1, 'done')).status).toBe(200); // 開始前でも第1週は先に記録できる
    const r = await record(2, 'done');
    expect(r.status).toBe(400);
    expect(r.json.error).toBe('future_week');
    expect((await h.req('PUT', '/api/savings/entries/53', { status: 'done' })).status).toBe(400);
    expect((await h.req('PUT', '/api/savings/entries/1', { status: 'paid' })).status).toBe(400);
  });

  it('実施中は1つだけ（API は 409、DB の制約でも作れない）', async () => {
    await start();
    const r = await h.req('POST', '/api/savings/challenges', START);
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('already_active');
    await expect(
      h.pool.query(`INSERT INTO savings_challenges (mode, base_amount, weekday, notify_time, started_on) VALUES ('flat', 100, 6, '09:00', '2026-12-05')`),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('入力の範囲：基本額 1〜10,000円、曜日 0〜6、時刻 HH:MM', async () => {
    for (const bad of [{ baseAmount: 0 }, { baseAmount: 10_001 }, { baseAmount: 1.5 }, { weekday: 7 }, { notifyTime: '9:00' }, { mode: 'random' }]) {
      expect((await h.req('POST', '/api/savings/challenges', { ...START, ...bad })).status).toBe(400);
    }
    expect((await start({ ...START, baseAmount: 10_000 })).current.summary.target).toBe(13_780_000);
  });

  it('今日から始めると、今日が第1週の貯金日（曜日は今日の曜日）', async () => {
    const r = await start({ ...START, start: 'today' });
    expect(r.current.challenge).toMatchObject({ startedOn: '2026-12-04', weekday: 5 });
    expect(r.current.currentWeek).toBe(1);
    // 今日の 09:00 は過ぎているので、週次は第2週から。第1週のフォローは 12/6 09:00
    expect(r.upcoming.map((u: { kind: string; weekNo: number }) => `${u.kind}:${u.weekNo}`)).toEqual(['savings_weekly:2', 'savings_followup:1']);
  });
});

describe('週次リマインドと未記録フォロー（ジョブ）', () => {
  it('週次：貯金日の指定時刻に「今週の貯金は◯円です」。送ったら次の週を予約する', async () => {
    const id = (await start()).current.challenge.id;
    const out = await runJob(`savings:${id}:w1:weekly`);
    expect(out).toEqual({ status: 'sent', delivered: 1 });
    expect(push().sent.at(-1)?.payload).toMatchObject({ title: '今週の貯金は100円です', url: '/savings?week=1', kind: 'savings_weekly' });
    expect((await scheduled()).map((s) => s.id)).toEqual([`savings:${id}:w1:followup`, `savings:${id}:w2:weekly`]);
    expect((await scheduled())[1].at).toBe(jst('2026-12-12T09:00:00').toISOString());
  });

  it('何度見直しても重複して予約しない', async () => {
    await start();
    const before = await scheduled();
    for (let i = 0; i < 3; i++) await h.savings.tick();
    expect(await scheduled()).toEqual(before);
    expect(queue().active()).toHaveLength(2);
    const { rows } = await h.pool.query(`SELECT count(*)::int AS n FROM notifications WHERE kind LIKE 'savings_%'`);
    expect(rows[0].n).toBe(2);
  });

  it('予定時刻を過ぎてジョブ待ちの週次は、見直しで取り消さない', async () => {
    const id = (await start()).current.challenge.id;
    h.setNow(jst('2026-12-05T09:00:01'));
    await h.savings.tick();
    expect((await notification(`savings:${id}:w1:weekly`))?.status).toBe('scheduled');
    expect((await scheduled()).map((s) => s.id)).toContain(`savings:${id}:w2:weekly`);
  });

  it('フォロー：貯金日の2日後、未記録なら「今週の貯金、まだ記録がありません」を1回だけ', async () => {
    const id = (await start()).current.challenge.id;
    await runJob(`savings:${id}:w1:weekly`);
    const out = await runJob(`savings:${id}:w1:followup`);
    expect(out.status).toBe('sent');
    expect(push().sent.at(-1)?.payload).toMatchObject({ title: '今週の貯金、まだ記録がありません', actions: ['貯金した', '今週はスキップ'] });
    // 次のフォローは第2週の分。第1週のフォローはもう予約されない
    expect((await scheduled()).map((s) => s.id)).toEqual([`savings:${id}:w2:weekly`, `savings:${id}:w2:followup`]);
    await h.savings.tick();
    const { rows } = await h.pool.query(`SELECT count(*)::int AS n FROM notifications WHERE id = $1`, [`savings:${id}:w1:followup`]);
    expect(rows[0].n).toBe(1);
  });

  it('記録したらその週のフォローを取り消す。取り消したら予約し直す', async () => {
    const id = (await start()).current.challenge.id;
    const fid = `savings:${id}:w1:followup`;
    h.setNow(jst('2026-12-05T12:00:00'));
    await record(1, 'done');
    expect(await notification(fid)).toMatchObject({ status: 'cancelled' });
    const oldJob = queue().jobs.get((await h.pool.query('SELECT job_id FROM notifications WHERE id = $1', [fid])).rows[0].job_id);
    expect(oldJob?.cancelled).toBe(true);

    await record(1, 'none');
    expect(await notification(fid)).toMatchObject({ status: 'scheduled', skip_reason: null });
    expect(queue().active().filter((j) => j.notificationId === fid)).toHaveLength(1);
  });

  it('送信直前にその週が記録済みなら送らない（予約の取り消し漏れの保険）', async () => {
    const id = (await start()).current.challenge.id;
    await h.pool.query(`INSERT INTO savings_entries (challenge_id, week_no, status, recorded_at) VALUES ($1, 1, 'skipped', now())`, [id]);
    const out = await runJob(`savings:${id}:w1:weekly`);
    expect(out).toEqual({ status: 'cancelled', reason: 'その週は記録済み' });
    expect(push().sent).toHaveLength(0);
  });

  it('「今日はお休み（全部）」の日は週次を送らない。「お店提案だけ」なら送る', async () => {
    const id = (await start()).current.challenge.id;
    h.setNow(jst('2026-12-05T08:00:00'));
    await h.req('PUT', '/api/day-off', { scope: 'all' });
    const out = await runJob(`savings:${id}:w1:weekly`);
    expect(out).toEqual({ status: 'skipped', reason: '今日はお休み（全部）' });
    expect(push().sent).toHaveLength(0);

    // 翌週は「お店提案だけ」お休み
    h.setNow(jst('2026-12-12T08:00:00'));
    await h.req('PUT', '/api/day-off', { scope: 'lunch_only' });
    expect((await runJob(`savings:${id}:w2:weekly`)).status).toBe('sent');
  });

  it('「今日はお休み（全部）」の日はフォローも送らない', async () => {
    const id = (await start()).current.challenge.id;
    await runJob(`savings:${id}:w1:weekly`);
    h.setNow(jst('2026-12-07T07:00:00'));
    await h.req('PUT', '/api/day-off', { scope: 'all' });
    expect((await runJob(`savings:${id}:w1:followup`)).status).toBe('skipped');
  });

  it('中断したら予約を取り消し、もう送らない', async () => {
    const id = (await start()).current.challenge.id;
    const jobs = queue().active().map((j) => j.id);
    const r = await h.req('POST', `/api/savings/challenges/${id}/abandon`);
    expect(r.status).toBe(200);
    expect(r.json.current).toBeNull();
    expect(r.json.ended[0]).toMatchObject({ id, status: 'abandoned' });
    expect(await scheduled()).toEqual([]);
    for (const j of jobs) expect(queue().jobs.get(j)?.cancelled).toBe(true);
    // 取り消し済みのジョブが動いても送らない
    expect((await h.notifications.deliver(`savings:${id}:w1:weekly`)).status).toBe('ignored');
    // 中断したら新しく始められる
    await start();
  });
});

describe('節目・完走（記録時にすぐ送る）', () => {
  // 均一型 100円：目標 5,200円。13週で 25% ちょうど
  const FLAT = { ...START, mode: 'flat' };

  it('25% ちょうどで節目の通知。取り消して記録し直しても二度は送らない', async () => {
    await start(FLAT);
    h.setNow(jst('2027-03-01T10:00:00')); // 第13週
    for (let n = 1; n <= 12; n++) expect((await record(n, 'done')).json.celebrations).toEqual([]);
    const r = await record(13, 'done');
    expect(r.json.current.summary).toMatchObject({ total: 1300, percent: 25, milestones: [25] });
    expect(r.json.celebrations).toHaveLength(1);
    expect(r.json.celebrations[0]).toMatchObject({ kind: 'savings_milestone', milestone: 25, delivery: { status: 'sent', delivered: 1 } });
    expect(push().sent.at(-1)?.payload).toMatchObject({ title: '貯金が4分の1まできました', body: '累計1,300円です。' });

    await record(13, 'none');
    expect((await record(13, 'done')).json.celebrations).toEqual([]);
    expect(push().sent.filter((s) => s.payload.kind === 'savings_milestone')).toHaveLength(1);
  });

  it('節目は「今日はお休み（全部）」でも送る', async () => {
    await start(FLAT);
    h.setNow(jst('2027-03-01T10:00:00'));
    await h.req('PUT', '/api/day-off', { scope: 'all' });
    for (let n = 1; n <= 12; n++) await record(n, 'done');
    expect((await record(13, 'done')).json.celebrations[0].delivery.status).toBe('sent');
  });

  it('第52週を記録したら完走の通知。100% の節目は完走にまとめて1回だけ鳴らす', async () => {
    const id = (await start(FLAT)).current.challenge.id;
    h.setNow(jst('2027-12-01T10:00:00')); // 52週が終わった後
    const kinds: string[] = [];
    for (let n = 1; n <= 51; n++) {
      for (const c of (await record(n, 'done')).json.celebrations) kinds.push(`${c.kind}:${c.milestone}`);
    }
    expect(kinds).toEqual(['savings_milestone:25', 'savings_milestone:50', 'savings_milestone:75']);
    const r = await record(52, 'done');
    expect(r.json.current.summary).toMatchObject({ total: 5200, percent: 100, finalWeekRecorded: true });
    expect(r.json.celebrations.map((c: { kind: string }) => c.kind)).toEqual(['savings_complete']);
    expect(push().sent.at(-1)?.payload).toMatchObject({ title: '52週完走です', body: '合計5,200円貯まりました。' });
    expect(await notification(`savings:${id}:milestone:100`)).toMatchObject({ status: 'skipped', skip_reason: '完走の通知にまとめた' });
    // 52週が終わった後は、週次もフォローも予約しない
    expect(await scheduled()).toEqual([]);
  });
});

describe('設定の変更・終了・リセット（S7）', () => {
  it('曜日と時刻は変えられる（予約も作り直す）。方式と基本額は変えられない', async () => {
    const id = (await start()).current.challenge.id;
    const oldJob = queue().active().find((j) => j.notificationId === `savings:${id}:w1:weekly`)!;
    const r = await h.req('PATCH', `/api/savings/challenges/${id}`, { weekday: 0, notifyTime: '20:00' });
    expect(r.status).toBe(200);
    expect(r.json.current.challenge).toMatchObject({ weekday: 0, notifyTime: '20:00', startedOn: '2026-12-06' });
    expect(queue().jobs.get(oldJob.id)?.cancelled).toBe(true);
    expect(await scheduled()).toEqual([
      { id: `savings:${id}:w1:weekly`, at: jst('2026-12-06T20:00:00').toISOString() },
      { id: `savings:${id}:w1:followup`, at: jst('2026-12-08T20:00:00').toISOString() },
    ]);
    expect(queue().active()).toHaveLength(2);

    expect((await h.req('PATCH', `/api/savings/challenges/${id}`, { mode: 'flat' })).status).toBe(400);
    expect((await h.req('PATCH', `/api/savings/challenges/${id}`, { baseAmount: 500 })).status).toBe(400);
  });

  it('終了（達成）：実施中ではなくなり、終わったチャレンジに累計が残る', async () => {
    const id = (await start()).current.challenge.id;
    await record(1, 'done');
    const r = await h.req('POST', `/api/savings/challenges/${id}/complete`);
    expect(r.json.current).toBeNull();
    expect(r.json.ended[0]).toMatchObject({ id, status: 'completed', total: 100, doneWeeks: 1 });
    expect((await h.req('POST', `/api/savings/challenges/${id}/complete`)).status).toBe(409);
    expect((await h.req('POST', '/api/savings/challenges/999/abandon')).status).toBe(404);
  });

  it('リセット：同じ方式・基本額・曜日・時刻で、次の貯金曜日から始め直す', async () => {
    const id = (await start({ ...START, mode: 'decrement', baseAmount: 300 })).current.challenge.id;
    h.setNow(jst('2026-12-12T10:00:00'));
    await record(1, 'done');
    const r = await h.req('POST', `/api/savings/challenges/${id}/reset`);
    expect(r.status).toBe(200);
    expect(r.json.current.challenge).toMatchObject({ mode: 'decrement', baseAmount: 300, startedOn: '2026-12-19', status: 'active' });
    expect(r.json.current.challenge.id).not.toBe(id);
    expect(r.json.current.summary.total).toBe(0);
    expect(r.json.ended[0]).toMatchObject({ id, status: 'abandoned', total: 15_600 });
    // 古いチャレンジの予約は残らない
    expect((await scheduled()).every((s) => s.id.startsWith(`savings:${r.json.current.challenge.id}:`))).toBe(true);
  });
});
