// 貯金キャラ育成ゲーム（ゲーム層）の結合テスト（実際の PostgreSQL。ジョブキューと Web Push は偽物）
// 2026-12-04 は金曜。土曜 09:00 で始めると、第1週の貯金日は 2026-12-05（土）
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakePushGateway } from '../src/services/push';
import { harness, jst, subscription } from './helpers';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const push = () => h.push as FakePushGateway;

const START = { mode: 'flat', baseAmount: 100, weekday: 6, notifyTime: '09:00', start: 'next' };

async function start(body: Record<string, unknown> = START) {
  const r = await h.req('POST', '/api/savings/challenges', body);
  expect(r.status).toBe(201);
  return r.json;
}
const record = (weekNo: number, status: 'done' | 'skipped' | 'none') => h.req('PUT', `/api/savings/entries/${weekNo}`, { status });
const current = async () => (await h.req('GET', '/api/savings/current')).json;

beforeEach(async () => {
  h = await harness(jst('2026-12-04T10:00:00'));
  await h.req('POST', '/api/push/subscriptions', subscription);
});
afterEach(async () => {
  await h.close();
});

describe('キャラの誕生と成長', () => {
  it('開始と同時にたまごが生まれる。実施中がなければキャラもない', async () => {
    expect((await current()).pet).toBeNull();
    const r = await start();
    expect(r.pet).toMatchObject({
      name: 'こがねまる',
      stage: 0,
      stageLabel: 'たまご',
      form: null,
      canPat: true,
      points: { earned: 0, spent: 0, balance: 0 },
      affection: { points: 0, level: 1 },
      equipped: { hat: null, accessory: null, furniture: [] },
    });
    expect(r.pet.next).toMatchObject({ stage: 1, label: 'あかちゃん' });
  });

  it('記録するとごはん。初回であかちゃん、25%でこどもへ進化し、節目通知はキャラの名前で届く', async () => {
    await start();
    await h.req('PATCH', '/api/savings/pet', { name: 'まめちょき' });
    h.setNow(jst('2027-03-01T10:00:00')); // 第13週
    const first = await record(1, 'done');
    expect(first.json.feed).toEqual({ id: 'senbei', label: 'こばんせんべい', amount: 100, points: 11 });
    expect(first.json.evolution).toEqual({ from: 0, to: 1 });
    expect(first.json.pet).toMatchObject({ stage: 1, points: { earned: 11, balance: 11 } });
    for (let n = 2; n <= 12; n++) expect((await record(n, 'done')).json.evolution).toBeNull();
    const r = await record(13, 'done');
    expect(r.json.evolution).toEqual({ from: 1, to: 2 });
    expect(r.json.pet.stageLabel).toBe('こども');
    expect(push().sent.at(-1)?.payload).toMatchObject({ title: 'まめちょきが進化しそうです', body: '累計1,300円です。' });
  });

  it('スキップではごはんも進化もない。取り消すとポイントも戻る', async () => {
    await start();
    h.setNow(jst('2026-12-12T10:00:00'));
    const skip = await record(1, 'skipped');
    expect(skip.json).toMatchObject({ feed: null, evolution: null });
    expect(skip.json.pet.stage).toBe(0);
    await record(2, 'done');
    expect((await current()).pet.points.earned).toBe(11);
    await record(2, 'none');
    expect((await current()).pet).toMatchObject({ stage: 0, points: { earned: 0 } });
  });

  it('第52週の記録で卒業：最終形態。均一型でスキップがあればまんまるフォーム', async () => {
    await start();
    h.setNow(jst('2027-12-01T10:00:00'));
    await record(1, 'skipped');
    const r = await record(52, 'done');
    expect(r.json.evolution).toEqual({ from: 0, to: 5 }); // スキップだけではかえらないので、たまごから一気に卒業
    expect(r.json.pet).toMatchObject({ stage: 5, stageLabel: '最終形態', form: 'round', next: null });
    expect(push().sent.at(-1)?.payload).toMatchObject({ title: '卒業のときがきました' });
  });
});

describe('なでる', () => {
  it('1日1回（4:00区切り）。なかよし度が上がる', async () => {
    await start();
    const r = await h.req('POST', '/api/savings/pet/pat');
    expect(r.status).toBe(200);
    expect(r.json.pet).toMatchObject({ canPat: false, patCount: 1, affection: { points: 1 } });
    const again = await h.req('POST', '/api/savings/pet/pat');
    expect(again.status).toBe(409);
    expect(again.json.error).toBe('already_patted');
    // 翌日の 3:59 はまだ同じ日
    h.setNow(jst('2026-12-05T03:59:00'));
    expect((await h.req('POST', '/api/savings/pet/pat')).status).toBe(409);
    h.setNow(jst('2026-12-05T04:00:00'));
    expect((await h.req('POST', '/api/savings/pet/pat')).json.pet).toMatchObject({ patCount: 2, affection: { points: 2 } });
  });

  it('実施中のチャレンジがなければ 404', async () => {
    expect((await h.req('POST', '/api/savings/pet/pat')).status).toBe(404);
  });
});

describe('なかよし度', () => {
  it('期限どおり +3・連続 +1・キャッチアップ +1', async () => {
    await start();
    h.setNow(jst('2026-12-12T10:00:00')); // 第2週
    await record(2, 'done'); // 期限どおり +3
    await record(1, 'done'); // 第1週の期限（12/11）を過ぎてから：+1、第2週との連続で第2週に +1
    expect((await current()).pet.affection.points).toBe(3 + 1 + 1);
  });
});

describe('アイテム', () => {
  async function earn(weeks: number) {
    h.setNow(jst('2027-12-01T10:00:00'));
    for (let n = 1; n <= weeks; n++) await record(n, 'done');
  }

  it('ポイントで交換して着ける。残高が減る。帽子は1つだけ', async () => {
    await start(); // 均一型100円：1週 11P
    await earn(10); // 110P
    const buy = await h.req('POST', '/api/savings/pet/items/ribbon/buy');
    expect(buy.status).toBe(201);
    expect(buy.json.pet.points).toEqual({ earned: 110, spent: 30, balance: 80 });
    expect(buy.json.pet.items).toHaveLength(1);
    expect((await h.req('POST', '/api/savings/pet/items/ribbon/buy')).status).toBe(409);

    await h.req('POST', '/api/savings/pet/items/straw_hat/buy'); // 80P → 残 0
    await h.req('PUT', '/api/savings/pet/items/ribbon', { equipped: true });
    const r = await h.req('PUT', '/api/savings/pet/items/straw_hat', { equipped: true });
    expect(r.json.pet.equipped.hat).toBe('straw_hat');
    expect(r.json.pet.items.find((i: { itemId: string }) => i.itemId === 'ribbon').equipped).toBe(false);

    const off = await h.req('PUT', '/api/savings/pet/items/straw_hat', { equipped: false });
    expect(off.json.pet.equipped.hat).toBeNull();
  });

  it('ポイント不足・未解放・ない・持っていないアイテムは断る', async () => {
    await start();
    await earn(2); // 22P
    const short = await h.req('POST', '/api/savings/pet/items/cushion/buy');
    expect(short.status).toBe(400);
    expect(short.json).toMatchObject({ error: 'not_enough_points', message: 'ポイントが足りません（あと18P）' });
    expect((await h.req('POST', '/api/savings/pet/items/piggy/buy')).json.error).toBe('locked');
    expect((await h.req('POST', '/api/savings/pet/items/nothing/buy')).status).toBe(404);
    expect((await h.req('PUT', '/api/savings/pet/items/lamp', { equipped: true })).status).toBe(404);
  });

  it('節目に届くと限定アイテムを 0P で手に入れられる。家具はいくつでも置ける', async () => {
    await start();
    await earn(13); // 25% ・143P
    const r = await h.req('POST', '/api/savings/pet/items/piggy/buy');
    expect(r.status).toBe(201);
    expect(r.json.pet.points.spent).toBe(0);
    await h.req('POST', '/api/savings/pet/items/cushion/buy');
    await h.req('PUT', '/api/savings/pet/items/piggy', { equipped: true });
    const both = await h.req('PUT', '/api/savings/pet/items/cushion', { equipped: true });
    expect([...both.json.pet.equipped.furniture].sort()).toEqual(['cushion', 'piggy']);
  });

  it('記録を取り消して残高がマイナスになっても、アイテムは取り上げない', async () => {
    await start();
    await earn(3); // 33P
    await h.req('POST', '/api/savings/pet/items/ribbon/buy');
    await record(3, 'none');
    await record(2, 'none');
    const pet = (await current()).pet;
    expect(pet.points).toEqual({ earned: 11, spent: 30, balance: -19 });
    expect(pet.items.map((i: { itemId: string }) => i.itemId)).toEqual(['ribbon']);
  });
});

describe('名前・リセット・ずかん', () => {
  it('名前は 1〜12 文字。リセットでは新しいたまごになり、名前は引き継ぐ', async () => {
    const id = (await start()).current.challenge.id;
    expect((await h.req('PATCH', '/api/savings/pet', { name: '' })).status).toBe(400);
    expect((await h.req('PATCH', '/api/savings/pet', { name: 'あ'.repeat(13) })).status).toBe(400);
    expect((await h.req('PATCH', '/api/savings/pet', { name: 'コバン' })).json.pet.name).toBe('コバン');
    h.setNow(jst('2026-12-12T10:00:00'));
    await record(1, 'done');
    const r = await h.req('POST', `/api/savings/challenges/${id}/reset`);
    expect(r.json.pet).toMatchObject({ name: 'コバン', stage: 0, points: { earned: 0 } });
  });

  it('ずかん：卒業したフォーム・集めたアイテム・卒業アルバム（チャレンジをまたいで）', async () => {
    // 1年目：減少型で卒業（スキップあり → 金庫フォーム）。ちょうネクタイ（50%）をもらう
    const first = await start({ ...START, mode: 'decrement' });
    h.setNow(jst('2027-12-01T10:00:00'));
    for (let n = 1; n <= 30; n++) await record(n, 'done');
    await h.req('POST', '/api/savings/pet/items/bowtie/buy');
    await record(52, 'skipped');
    await h.req('POST', `/api/savings/challenges/${first.current.challenge.id}/complete`);
    // 2年目：始めたばかり
    await start();

    const z = (await h.req('GET', '/api/savings/zukan')).json;
    expect(z.forms.filter((f: { obtained: boolean }) => f.obtained).map((f: { form: string }) => f.form)).toEqual(['safe']);
    expect(z.items.filter((i: { obtained: boolean }) => i.obtained).map((i: { item: { id: string } }) => i.item.id)).toEqual(['bowtie']);
    expect(z.albums).toHaveLength(2);
    expect(z.albums[1]).toMatchObject({ graduated: true, form: 'safe', stage: 5, status: 'completed', doneWeeks: 30, skippedWeeks: 1, name: 'こがねまる' });
    expect(z.albums[0]).toMatchObject({ graduated: false, stage: 0, status: 'active' });
  });
});

describe('マイグレーション', () => {
  it('キャラのいないチャレンジ（マイグレーション前に始めたもの）でも、なでた時にキャラを用意する', async () => {
    const id = (await start()).current.challenge.id;
    await h.pool.query('DELETE FROM savings_pets WHERE challenge_id = $1', [id]);
    expect((await current()).pet).toMatchObject({ name: 'こがねまる', stage: 0 });
    expect((await h.req('POST', '/api/savings/pet/pat')).status).toBe(200);
  });
});
