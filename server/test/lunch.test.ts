// お昼の提案の結合テスト（実際の PostgreSQL。店舗検索はモック、ジョブキューと Web Push は偽物）
// 2026-12-03 は木曜。判定を3回とも試せるよう、お昼の時間帯は詳細設計の初期値 11:30〜13:30 にして始める
// （docs/settings.json の 11:30〜12:30 では、45分の空きが取れるのは 11:30 の回だけ）
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Shop } from '@life-support/shared';
import { MockShopSearch } from '../src/services/external';
import { FakeJobQueue } from '../src/services/queue';
import { FakePushGateway } from '../src/services/push';
import { AGENT, WEB, harness, jst, shibuyaMitaka, subscription } from './helpers';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const queue = () => h.queue as FakeJobQueue;
const push = () => h.push as FakePushGateway;

/** 相方エージェントの報告（外出中・落ち着いている・カレンダー許可・12:30 から打合せ） */
const awayReport = {
  calendar: 'granted',
  events: [{ start: '12:30', end: '13:30', title: '打合せ', place: '品川' }],
  stay: 'settled',
  homeDistance: 'away',
  areaHint: '品川',
};

async function report(body: Record<string, unknown> = awayReport) {
  const r = await h.req('POST', '/api/agent/lunch/context', body, AGENT);
  expect(r.status).toBe(200);
  return r.json as { serviceDate: string; done: boolean; nextCheckAt: string | null };
}

async function today() {
  return (await h.req('GET', '/api/lunch/today')).json;
}

/** その時刻に判定ジョブを動かす */
async function tickAt(iso: string) {
  h.setNow(jst(iso));
  return h.lunch.tick();
}

/** 予約された通知のジョブを実行する（送信直前の判定を通る） */
async function runJobs() {
  const out = [];
  for (const j of queue().active()) {
    out.push(await h.notifications.deliver(j.notificationId, j.id));
    await queue().cancel(j.id);
  }
  return out;
}

beforeEach(async () => {
  h = await harness(jst('2026-12-03T11:00:00'));
  await h.req('POST', '/api/push/subscriptions', subscription);
  await h.req('PUT', '/api/settings', { lunch: { windowEnd: '13:30' } });
});
afterEach(async () => {
  await h.close();
});

describe('相方エージェントの報告', () => {
  it('区分だけを受け取る。座標を送ると 400、Web のトークンでは 403', async () => {
    expect((await h.req('POST', '/api/agent/lunch/context', { ...awayReport, lat: 35.6, lng: 139.7 }, AGENT)).status).toBe(400);
    expect((await h.req('POST', '/api/agent/lunch/context', awayReport, WEB)).status).toBe(403);
    expect((await h.req('POST', '/api/agent/lunch/context', { ...awayReport, homeDistance: '320m' }, AGENT)).status).toBe(400);
    const r = await report();
    expect(r).toEqual({ serviceDate: '2026-12-03', done: false, nextCheckAt: '11:30' });
    const cols = await h.pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'lunch_context'`);
    expect(cols.rows.map((c) => c.column_name)).not.toEqual(expect.arrayContaining(['lat', 'lng', 'latitude']));
  });

  it('空き時間と次の予定は、報告された予定から求める', async () => {
    await report();
    const t = await today();
    expect(t.context).toMatchObject({ freeFrom: '11:30', freeTo: '12:30', nextEvent: { time: '12:30', title: '打合せ', place: '品川' }, hasLunchEvent: false });
    expect(t.plannedChecks.map((c: { at: string }) => c.at)).toEqual(['11:30', '12:00', '12:30']);
    // docs/settings.json の 11:30〜12:30 なら、45分の空きが取れる 11:30 の1回だけ
    await h.req('PUT', '/api/settings', { lunch: { windowEnd: '12:30' } });
    expect((await today()).plannedChecks.map((c: { at: string }) => c.at)).toEqual(['11:30']);
    expect(t.status).toBe('11:30に判定します');
  });
});

describe('判定ジョブ', () => {
  it('判定の時刻になるまでは判定しない。11:30 に条件を満たせば提案し、通知を予約する', async () => {
    await report();
    expect((await tickAt('2026-12-03T11:29:00')).checked).toBeUndefined();
    const r = await tickAt('2026-12-03T11:30:00');
    expect(r.checked).toMatchObject({ slot: 0, at: '11:30', result: 'suggested', continueAsked: false });

    const t = await today();
    const shops: Shop[] = t.record.shops;
    expect(shops.length).toBe(3);
    expect(new Set(shops.map((s) => s.genre)).size).toBe(3); // 同じジャンルは1件まで
    // 予算超え（s6, s7）・遠い（s9）・もうすぐ閉店（s10）は出ない
    expect(shops.map((s) => s.id)).not.toEqual(expect.arrayContaining(['s6']));
    for (const id of ['s6', 's7', 's9', 's10']) expect(shops.some((s) => s.id === id)).toBe(false);
    expect(t.record).toMatchObject({ source: 'auto', reaction: 'none', freeFrom: '11:30', freeTo: '12:30', notificationStatus: 'scheduled' });

    // 既存の通知スケジューラで送る
    const jobs = queue().active();
    expect(jobs.map((j) => j.notificationId)).toEqual(['lunch:2026-12-03']);
    expect(await runJobs()).toEqual([{ status: 'sent', delivered: 1 }]);
    expect(push().sent.at(-1)!.payload).toMatchObject({
      title: '近くのお昼を3件見つけました',
      body: '11:30〜12:30が空いています。',
      url: '/lunch',
      kind: 'lunch',
      actions: ['今日はいらない'],
    });
    // 1日の上限に数える
    expect((await h.req('GET', '/api/today')).json.sentCountPriority23).toBe(1);

    // その日はもう判定しない
    expect((await tickAt('2026-12-03T12:00:00')).checked).toBeUndefined();
    expect((await h.req('GET', '/api/lunch/today')).json.checks).toHaveLength(1);
    expect((await report()).done).toBe(true);
  });

  it('最大3回まで。条件を満たさない回は理由を記録し、次の回でまた判定する', async () => {
    await report({ ...awayReport, homeDistance: 'near' });
    expect((await tickAt('2026-12-03T11:30:00')).checked).toMatchObject({ result: 'not_met', reason: '自宅にいるため出していません' });
    expect((await tickAt('2026-12-03T11:31:00')).checked).toBeUndefined(); // 同じ回は2度判定しない
    h.setNow(jst('2026-12-03T11:55:00'));
    await report({ ...awayReport, events: [{ start: '13:00', end: '14:00', title: '打合せ' }] });
    const r = await tickAt('2026-12-03T12:00:00');
    expect(r.checked).toMatchObject({ slot: 1, result: 'suggested' });
    // 空き時間は「今から」で数える
    expect((await today()).record).toMatchObject({ freeFrom: '12:00', freeTo: '13:00' });
  });

  it('11:30・12:00・12:30 の最大3回。判定できなかった回は飛ばす', async () => {
    await report({ ...awayReport, stay: 'moving' });
    expect((await tickAt('2026-12-03T11:45:00')).missed).toBe(1); // 11:30 の回は 10 分過ぎたので飛ばす
    await report({ ...awayReport, stay: 'moving' });
    expect((await tickAt('2026-12-03T12:00:00')).checked).toMatchObject({ slot: 1, result: 'not_met', reason: '移動中のため、落ち着いてから判定します' });
    await report({ ...awayReport, stay: 'moving' });
    expect((await tickAt('2026-12-03T12:30:00')).checked).toMatchObject({ slot: 2, result: 'not_met' });
    expect((await tickAt('2026-12-03T13:00:00')).checked).toBeUndefined(); // 4回目はない
    const t = await today();
    expect(t.checks.map((c: { result: string }) => c.result)).toEqual(['missed', 'not_met', 'not_met']);
    expect(t.record).toBeNull();
  });

  it('その日のうちに時間帯を変えたら、新しい時刻で判定する（1日に判定するのは最大3回まで）', async () => {
    await report({ ...awayReport, homeDistance: 'near' });
    await tickAt('2026-12-03T11:30:00');
    await report({ ...awayReport, homeDistance: 'near' });
    await tickAt('2026-12-03T12:00:00');
    await h.req('PUT', '/api/settings', { lunch: { windowStart: '12:15', windowEnd: '14:00' } });
    await report({ ...awayReport, homeDistance: 'near' });
    expect((await tickAt('2026-12-03T12:15:00')).checked).toMatchObject({ at: '12:15', result: 'not_met' });
    await report({ ...awayReport, events: [] });
    expect((await tickAt('2026-12-03T12:45:00')).checked).toBeUndefined(); // 3回判定したので終わり
  });

  it.each([
    ['昼の予定がある', { ...awayReport, events: [{ start: '11:30', end: '12:30', title: '会食' }] }, '昼に予定があるので今日は出しません'],
    ['45分の空きがない', { ...awayReport, events: [{ start: '11:50', end: '13:00', title: '打合せ' }] }, '45分以上の空き時間がありません'],
    ['終日の予定は空き時間から外す（予定名にランチの語がなければ提案する）', { ...awayReport, events: [{ allDay: true, title: '出張' }] }, null],
    ['カレンダーの許可がない', { ...awayReport, calendar: 'denied' }, 'カレンダーの許可がないため止まっています'],
    ['自宅からの距離が分からない', { ...awayReport, homeDistance: 'unknown' }, '自宅から離れているか分からないため判定できません'],
  ])('%s', async (_name, body, reason) => {
    await report(body);
    const r = await tickAt('2026-12-03T11:30:00');
    if (reason) expect(r.checked).toMatchObject({ result: 'not_met', reason });
    else expect(r.checked).toMatchObject({ result: 'suggested' });
  });

  it('報告が届いていない・古いときは判定しない', async () => {
    expect((await tickAt('2026-12-03T11:30:00')).checked?.reason).toBe('相方エージェントから今日の状況が届いていません');
    h.setNow(jst('2026-12-03T11:20:00'));
    await report();
    expect((await tickAt('2026-12-03T12:00:00')).checked?.reason).toBe('相方エージェントの報告が古いため判定できません');
  });

  it('乗り換え通知の移動中（出発監視・乗車中）は出さない', async () => {
    await h.req('PUT', '/api/settings', { lunch: { windowStart: '12:00', windowEnd: '14:00' } });
    h.setNow(jst('2026-12-03T11:50:00'));
    expect((await h.req('POST', '/api/trips', { route: shibuyaMitaka })).status).toBe(201);
    await report({ ...awayReport, events: [] });
    // 12:03 発の移動は 11:53 から出発監視
    expect((await tickAt('2026-12-03T12:00:00')).checked).toMatchObject({ result: 'not_met', reason: '移動中のため出していません' });
  });

  it('平日だけ（土曜は出さない）。祝日判定は未実装', async () => {
    h.setNow(jst('2026-12-05T11:00:00'));
    await report();
    expect((await tickAt('2026-12-05T11:30:00')).checked).toMatchObject({ result: 'not_met', reason: '今日は提案する曜日ではありません' });
  });

  it('頻度：週2回なら火・木だけ、止めるなら出さない', async () => {
    await h.req('PUT', '/api/settings', { lunch: { frequency: 'twice_weekly' } });
    h.setNow(jst('2026-12-02T11:00:00')); // 水曜
    await report();
    expect((await tickAt('2026-12-02T11:30:00')).checked).toMatchObject({ result: 'not_met', reason: '週2回（火・木）に減らしています' });
    h.setNow(jst('2026-12-03T11:00:00')); // 木曜
    await report();
    expect((await tickAt('2026-12-03T11:30:00')).checked).toMatchObject({ result: 'suggested' });

    await h.req('PUT', '/api/settings', { lunch: { frequency: 'off' } });
    h.setNow(jst('2026-12-04T11:00:00'));
    await report();
    expect((await tickAt('2026-12-04T11:30:00')).checked).toMatchObject({ result: 'not_met', reason: 'お店提案は止めています' });
  });

  it('共通ルール：お休み・1日の上限・静かな時間帯に当たる日は出さない', async () => {
    await report();
    await h.req('PUT', '/api/day-off', { scope: 'lunch_only' });
    expect((await tickAt('2026-12-03T11:30:00')).checked?.reason).toBe('今日はお休みにしています');
    await h.req('PUT', '/api/day-off', { scope: null });
    await h.req('PUT', '/api/settings', { dailyCapPriority23: 0 });
    await report({ ...awayReport, events: [] });
    expect((await tickAt('2026-12-03T12:00:00')).checked?.reason).toBe('1日の上限に達した');
  });

  it('静かな時間帯にお昼の時間帯が重なっていれば出さない', async () => {
    await h.req('PUT', '/api/settings', { quietHours: { start: '11:00', end: '13:00' } });
    await report();
    expect((await tickAt('2026-12-03T11:30:00')).checked?.reason).toBe('静かな時間帯');
  });

  it('予約したあとでお休みにしたら、送信直前の判定で送らない', async () => {
    await report();
    await tickAt('2026-12-03T11:30:00');
    await h.req('PUT', '/api/day-off', { scope: 'all' });
    expect(await runJobs()).toEqual([{ status: 'skipped', reason: '今日はお休み（全部）' }]);
    expect((await today()).status).toBe('近くの3件を見つけました（通知はしていません：今日はお休み（全部））');
  });

  it('条件に合う店が1件もない日は通知しない', async () => {
    await h.close();
    h = await harness(jst('2026-12-03T11:00:00'), { shops: new MockShopSearch([]) });
    await report();
    expect((await tickAt('2026-12-03T11:30:00')).checked).toMatchObject({ result: 'no_shops' });
    expect(queue().active()).toHaveLength(0);
    expect((await today()).status).toBe('条件に合う店がありませんでした');
  });
});

describe('反応の記録', () => {
  beforeEach(async () => {
    await report();
    await tickAt('2026-12-03T11:30:00');
  });

  it('見ただけ → 選んだ。見ただけは選んだを上書きしない。候補にない店は 400', async () => {
    await runJobs();
    expect((await h.req('POST', '/api/lunch/reaction', { reaction: 'viewed' })).json.record.reaction).toBe('viewed');
    const shop = (await today()).record.shops[1];
    expect((await h.req('POST', '/api/lunch/reaction', { reaction: 'chosen', shopId: 'nope' })).status).toBe(400);
    const r = await h.req('POST', '/api/lunch/reaction', { reaction: 'chosen', shopId: shop.id });
    expect(r.json.record).toMatchObject({ reaction: 'chosen', chosenShopId: shop.id });
    expect(r.json.status).toBe('お店を選びました');
    const again = await h.req('POST', '/api/lunch/reaction', { reaction: 'viewed' });
    expect(again.json.record).toMatchObject({ reaction: 'chosen', chosenShopId: shop.id });
  });

  it('送る前に［今日はいらない］を押したら、通知を取り消す', async () => {
    const r = await h.req('POST', '/api/lunch/reaction', { reaction: 'declined' });
    expect(r.json.record).toMatchObject({ reaction: 'declined', notificationStatus: 'cancelled' });
    expect(queue().active()).toHaveLength(0);
  });

  it('履歴 API にお昼の記録が入る', async () => {
    await runJobs();
    const shop = (await today()).record.shops[0];
    await h.req('POST', '/api/lunch/reaction', { reaction: 'chosen', shopId: shop.id });
    const hist = (await h.req('GET', '/api/history?days=7')).json;
    expect(hist.lunches).toEqual([
      expect.objectContaining({ date: '2026-12-03', reaction: 'chosen', chosenShopId: shop.id, source: 'auto', notificationStatus: 'sent' }),
    ]);
    expect(hist.lunchStats).toMatchObject({ suggested: 1, chosen: 1, chosenRate: 1 });
    expect(hist.trips).toEqual([]);
  });
});

describe('絞り込みに記録を使う', () => {
  it('選んだ店は7日間出さない。「この店は出さない」にした店も出さない', async () => {
    await report();
    await tickAt('2026-12-03T11:30:00');
    const first: Shop[] = (await today()).record.shops;
    await h.req('POST', '/api/lunch/reaction', { reaction: 'chosen', shopId: first[0].id });
    const blocked = await h.req('POST', '/api/lunch/blocked-shops', first[1]);
    expect(blocked.status).toBe(201);
    expect((await today()).record.shops.map((s: Shop) => s.id)).not.toContain(first[1].id);

    h.setNow(jst('2026-12-04T11:00:00'));
    await report();
    await tickAt('2026-12-04T11:30:00');
    const ids = (await today()).record.shops.map((s: Shop) => s.id);
    expect(ids).not.toContain(first[0].id);
    expect(ids).not.toContain(first[1].id);

    expect((await h.req('DELETE', `/api/lunch/blocked-shops/${first[1].id}`)).json.shops).toEqual([]);
  });

  it('「今いる場所で探す」は条件を見ずに探し、通知はしない。その日の自動の提案はしない', async () => {
    await report({ ...awayReport, homeDistance: 'near' });
    h.setNow(jst('2026-12-03T11:10:00'));
    const r = await h.req('POST', '/api/lunch/search');
    expect(r.json.record).toMatchObject({ source: 'manual', reaction: 'viewed' });
    expect(r.json.record.shops.length).toBeGreaterThan(0);
    expect(queue().active()).toHaveLength(0);
    await report();
    expect((await tickAt('2026-12-03T11:30:00')).checked).toBeUndefined();
  });
});

describe('反応なしが続いたとき（3-4）', () => {
  /** その日の 11:30 に提案して送る（反応はしない） */
  async function suggestOn(day: string) {
    h.setNow(jst(`${day}T11:25:00`));
    await report();
    const r = await tickAt(`${day}T11:30:00`);
    expect(r.checked?.result).toBe('suggested');
    await runJobs();
    return r;
  }

  it('3営業日続いたら、次の提案に「続けますか？」を1回だけ付ける。答えなければ週2回に減らす', async () => {
    await suggestOn('2026-11-27'); // 金
    await suggestOn('2026-11-30'); // 月
    await suggestOn('2026-12-01'); // 火
    const r = await suggestOn('2026-12-02'); // 水
    expect(r.checked?.continueAsked).toBe(true);
    expect(push().sent.at(-1)!.payload).toMatchObject({
      kind: 'lunch_continue',
      body: '11:30〜12:30が空いています。お昼の提案、続けますか？',
      url: '/lunch?confirm=1',
      actions: ['続ける', '週2回に減らす', '止める'],
    });

    // 30分たっても答えがない → 週2回（火・木）
    h.setNow(jst('2026-12-02T12:01:00'));
    expect((await h.lunch.tick()).followups).toBe(1);
    expect((await h.req('GET', '/api/settings')).json.lunch.frequency).toBe('twice_weekly');
    expect((await h.req('GET', '/api/history?days=7')).json.lunches[0]).toMatchObject({ date: '2026-12-02', continueAnswer: 'auto_twice_weekly' });

    // 次（木曜）の提案には付けない（1回だけ）
    h.setNow(jst('2026-12-03T11:25:00'));
    const next = await suggestOn('2026-12-03');
    expect(next.checked?.continueAsked).toBe(false);
  });

  it('確認に答えれば、その頻度にする（続ける／週2回／止める）', async () => {
    await suggestOn('2026-11-27');
    await suggestOn('2026-11-30');
    await suggestOn('2026-12-01');
    await suggestOn('2026-12-02');
    const r = await h.req('POST', '/api/lunch/continue', { answer: 'off' });
    expect(r.json.frequency).toBe('off');
    expect(r.json.today.record.continueAnswer).toBe('off');
    h.setNow(jst('2026-12-02T12:05:00'));
    await h.lunch.tick();
    expect((await h.req('GET', '/api/settings')).json.lunch.frequency).toBe('off'); // 自動で上書きしない

    expect((await h.req('POST', '/api/lunch/continue', { answer: 'continue' })).json.frequency).toBe('daily');
  });

  it('見ただけの日があれば数え直す', async () => {
    await suggestOn('2026-11-27');
    await suggestOn('2026-11-30');
    await h.req('POST', '/api/lunch/reaction', { reaction: 'viewed' });
    await suggestOn('2026-12-01');
    const r = await suggestOn('2026-12-02');
    expect(r.checked?.continueAsked).toBe(false);
  });

  it('［今日はいらない］が5回のうち4回以上でも確認を付ける', async () => {
    for (const d of ['2026-11-26', '2026-11-27', '2026-11-30', '2026-12-01']) {
      await suggestOn(d);
      await h.req('POST', '/api/lunch/reaction', { reaction: 'declined' });
    }
    expect((await suggestOn('2026-12-02')).checked?.continueAsked).toBe(true);
  });
});
