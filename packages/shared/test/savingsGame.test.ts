// 貯金キャラ育成ゲームの純粋関数（docs/savings-game-layer-design.md）
import { describe, expect, it } from 'vitest';
import { savingsDateForWeek, summarize, type SavingsChallenge, type SavingsEntry } from '../src/savings';
import {
  affectionLevel,
  affectionOf,
  albumEntry,
  applyEquip,
  buildZukan,
  canPat,
  formOf,
  isOnTime,
  itemAvailability,
  itemById,
  mealFor,
  nextStage,
  petView,
  pointsEarned,
  pointsForWeek,
  recordEffects,
  stageOf,
  type OwnedItem,
  type PetState,
} from '../src/savingsGame';

// 2026-12-05 は土曜。日本時間の正午に記録したことにする
const C: SavingsChallenge = {
  id: '1',
  mode: 'increment',
  baseAmount: 100,
  weekday: 6,
  notifyTime: '09:00',
  startedOn: '2026-12-05',
  status: 'active',
  createdAt: '2026-12-04T10:00:00.000Z',
};
const FLAT = { ...C, mode: 'flat' as const }; // 目標 5,200円・毎週 100円

const at = (date: string) => new Date(`${date}T12:00:00+09:00`).toISOString();
/** 週 n をその週の貯金日に記録した */
const onTime = (status: 'done' | 'skipped', ...weeks: number[]): SavingsEntry[] =>
  weeks.map((weekNo) => ({ weekNo, status, recordedAt: at(savingsDateForWeek(C.startedOn, weekNo)) }));
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

const PET: PetState = { name: 'こがねまる', patCount: 0, lastPattedOn: null, items: [] };

describe('成長ステージ', () => {
  it('たまご → あかちゃん（初回の済）', () => {
    expect(stageOf(summarize(C, []))).toBe(0);
    expect(stageOf(summarize(C, onTime('skipped', 1)))).toBe(0); // スキップだけではかえらない
    expect(stageOf(summarize(C, onTime('done', 1)))).toBe(1);
  });

  it('25% ちょうどで こども、50% で わかもの、75% で おとな', () => {
    expect(stageOf(summarize(FLAT, onTime('done', ...range(1, 12))))).toBe(1);
    expect(stageOf(summarize(FLAT, onTime('done', ...range(1, 13))))).toBe(2);
    expect(stageOf(summarize(FLAT, onTime('done', ...range(1, 26))))).toBe(3);
    expect(stageOf(summarize(FLAT, onTime('done', ...range(1, 39))))).toBe(4);
  });

  it('第52週を記録したら最終形態（スキップがあって100%に届かなくても卒業できる）', () => {
    const entries = [...onTime('done', ...range(1, 20)), ...onTime('skipped', 52)];
    const s = summarize(FLAT, entries);
    expect(s.percent).toBeLessThan(100);
    expect(stageOf(s)).toBe(5);
  });

  it('次の進化の条件', () => {
    expect(nextStage(summarize(C, []))).toMatchObject({ stage: 1, label: 'あかちゃん' });
    expect(nextStage(summarize(FLAT, onTime('done', 1)))).toMatchObject({ stage: 2, condition: '累計が目標の25%に届く' });
    expect(nextStage(summarize(FLAT, onTime('done', ...range(1, 39))))).toMatchObject({ stage: 5 });
    expect(nextStage(summarize(FLAT, onTime('done', 52)))).toBeNull();
  });
});

describe('進化分岐', () => {
  it('方式で決まる：増加型＝特急、減少型＝金庫、均一型＝まんまる', () => {
    const some = onTime('done', 1, 52);
    expect(formOf('increment', some)).toBe('express');
    expect(formOf('decrement', some)).toBe('safe');
    expect(formOf('flat', some)).toBe('round');
  });

  it('52週すべて済ならレジェンド。1週でもスキップ・未記録があれば方式のフォーム', () => {
    expect(formOf('increment', onTime('done', ...range(1, 52)))).toBe('legend');
    expect(formOf('flat', [...onTime('done', ...range(1, 51)), ...onTime('skipped', 52)])).toBe('round');
    expect(formOf('decrement', onTime('done', ...range(2, 52)))).toBe('safe');
  });
});

describe('ごはん', () => {
  it('金額でごはんが変わる', () => {
    expect(mealFor(100).id).toBe('senbei');
    expect(mealFor(300).id).toBe('senbei');
    expect(mealFor(301).id).toBe('onigiri');
    expect(mealFor(1000).id).toBe('onigiri');
    expect(mealFor(3000).id).toBe('bento');
    expect(mealFor(3001).id).toBe('feast');
  });
});

describe('なかよし度', () => {
  it('期限どおり +3、連続 +1、キャッチアップ +1、なでる +1、スキップ 0', () => {
    expect(affectionOf(C, onTime('done', 1), 0)).toBe(3);
    expect(affectionOf(C, onTime('done', 1, 2), 0)).toBe(3 + 3 + 1);
    // 第1週を3週目になってから記録（キャッチアップ）
    const late: SavingsEntry = { weekNo: 1, status: 'done', recordedAt: at('2026-12-19') };
    expect(affectionOf(C, [late], 0)).toBe(1);
    expect(affectionOf(C, onTime('skipped', 1, 2), 0)).toBe(0);
    expect(affectionOf(C, [], 5)).toBe(5);
    // スキップを挟むと連続ボーナスは付かない
    expect(affectionOf(C, [...onTime('done', 1, 3), ...onTime('skipped', 2)], 0)).toBe(6);
  });

  it('期限は次の貯金日の前日まで（4:00区切りの日付で判定）', () => {
    expect(isOnTime(C, { weekNo: 1, recordedAt: at('2026-12-11') })).toBe(true);
    expect(isOnTime(C, { weekNo: 1, recordedAt: at('2026-12-12') })).toBe(false);
    // 12/12 の 2:00 はまだ 12/11 扱い
    expect(isOnTime(C, { weekNo: 1, recordedAt: new Date('2026-12-12T02:00:00+09:00').toISOString() })).toBe(true);
    // 開始前に先に記録しても期限どおり
    expect(isOnTime(C, { weekNo: 1, recordedAt: at('2026-12-04') })).toBe(true);
  });

  it('レベルの境目', () => {
    expect(affectionLevel(0)).toEqual({ level: 1, toNext: 15, max: false });
    expect(affectionLevel(14).level).toBe(1);
    expect(affectionLevel(15)).toEqual({ level: 2, toNext: 30, max: false });
    expect(affectionLevel(330)).toEqual({ level: 7, toNext: null, max: true });
    expect(affectionLevel(9999).level).toBe(7);
  });

  it('なでるのは1日1回（4:00区切りの日付）', () => {
    expect(canPat(null, '2026-12-05')).toBe(true);
    expect(canPat('2026-12-05', '2026-12-05')).toBe(false);
    expect(canPat('2026-12-04', '2026-12-05')).toBe(true);
  });
});

describe('ごほうびポイント', () => {
  it('済の週ごとに 10P ＋ 100円ごとに1P（1週の上乗せは最大50P）', () => {
    expect(pointsForWeek(1)).toBe(10);
    expect(pointsForWeek(100)).toBe(11);
    expect(pointsForWeek(5200)).toBe(60);
    expect(pointsForWeek(99_999)).toBe(60);
  });

  it('記録から計算する。スキップは0P、取り消せば減る', () => {
    expect(pointsEarned(C, onTime('done', 1, 2, 3))).toBe(11 + 12 + 13);
    expect(pointsEarned(C, onTime('skipped', 1))).toBe(0);
    expect(pointsEarned(C, onTime('done', ...range(1, 52)))).toBe(1895); // 第51・52週は上乗せ50Pで頭打ち
    expect(pointsEarned(FLAT, onTime('done', ...range(1, 52)))).toBe(572);
  });
});

describe('アイテム', () => {
  const owned = (id: string, equipped = false, price = 0): OwnedItem => ({ itemId: id, price, equipped, acquiredAt: at('2026-12-05') });

  it('手に入れられるか：持っている／未解放／ポイント不足／交換できる', () => {
    const ctx = { milestones: [] as (25 | 50 | 75 | 100)[], owned: [owned('ribbon')], balance: 40 };
    expect(itemAvailability(itemById('ribbon')!, ctx)).toBe('owned');
    expect(itemAvailability(itemById('piggy')!, ctx)).toBe('locked');
    expect(itemAvailability(itemById('piggy')!, { ...ctx, milestones: [25] })).toBe('available');
    expect(itemAvailability(itemById('straw_hat')!, ctx)).toBe('short');
    expect(itemAvailability(itemById('cushion')!, ctx)).toBe('available');
  });

  it('帽子・アクセサリーは1つずつ。家具はいくつでも置ける', () => {
    let items = [owned('ribbon', true), owned('straw_hat'), owned('scarf', true), owned('cushion', true), owned('plant')];
    items = applyEquip(items, 'straw_hat', true);
    expect(items.filter((i) => i.equipped).map((i) => i.itemId)).toEqual(['straw_hat', 'scarf', 'cushion']);
    items = applyEquip(items, 'plant', true);
    expect(items.filter((i) => i.equipped).map((i) => i.itemId)).toEqual(['straw_hat', 'scarf', 'cushion', 'plant']);
    items = applyEquip(items, 'scarf', false);
    expect(items.find((i) => i.itemId === 'scarf')?.equipped).toBe(false);
    // 持っていないものは変えない
    expect(applyEquip(items, 'crown', true)).toEqual(items);
  });
});

describe('キャラの状態・記録の演出', () => {
  it('ポイント残高＝獲得−使った分。着けているものを種類ごとに返す', () => {
    const pet: PetState = {
      ...PET,
      patCount: 2,
      lastPattedOn: '2026-12-12',
      items: [
        { itemId: 'ribbon', price: 30, equipped: true, acquiredAt: at('2026-12-12') },
        { itemId: 'cushion', price: 40, equipped: true, acquiredAt: at('2026-12-12') },
      ],
    };
    const entries = onTime('done', ...range(1, 5));
    const v = petView(C, entries, pet, '2026-12-12');
    expect(v.stage).toBe(1);
    expect(v.points).toEqual({ earned: 11 + 12 + 13 + 14 + 15, spent: 70, balance: 65 - 70 });
    expect(v.canPat).toBe(false);
    expect(v.affection.points).toBe(5 * 3 + 4 + 2);
    expect(v.equipped).toEqual({ hat: 'ribbon', accessory: null, furniture: ['cushion'] });
    expect(v.form).toBeNull();
  });

  it('済にしたらごはん、ステージが上がったら進化', () => {
    const before = summarize(FLAT, onTime('done', ...range(1, 12)));
    const after = summarize(FLAT, onTime('done', ...range(1, 13)));
    expect(recordEffects(FLAT, 13, 'done', before, after)).toEqual({
      feed: { id: 'senbei', label: 'こばんせんべい', amount: 100, points: 11 },
      evolution: { from: 1, to: 2 },
    });
    expect(recordEffects(FLAT, 13, 'skipped', before, before)).toEqual({ feed: null, evolution: null });
  });
});

describe('ずかん', () => {
  it('卒業したフォームと、チャレンジをまたいで集めたアイテム', () => {
    const grad = albumEntry({ ...C, status: 'completed' }, onTime('done', ...range(1, 52)), PET);
    const quit = albumEntry({ ...FLAT, id: '2', status: 'abandoned', startedOn: '2027-12-04' }, onTime('done', 1), PET);
    expect(grad).toMatchObject({ graduated: true, form: 'legend', stage: 5, total: 137_800, doneWeeks: 52 });
    expect(quit).toMatchObject({ graduated: false, form: null, stage: 1 });
    const z = buildZukan([grad, quit], ['ribbon', 'piggy', 'ribbon']);
    expect(z.forms.find((f) => f.form === 'legend')).toEqual({ form: 'legend', obtained: true, count: 1 });
    expect(z.forms.filter((f) => f.obtained)).toHaveLength(1);
    expect(z.items.filter((i) => i.obtained).map((i) => i.item.id)).toEqual(['ribbon', 'piggy']);
    expect(z.albums.map((a) => a.challengeId)).toEqual(['2', '1']);
  });
});
