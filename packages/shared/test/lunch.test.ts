import { describe, expect, it } from 'vitest';
import raw from '../../../docs/settings.json';
import {
  hasLunchEvent,
  longestFreeSlot,
  lunchCheckSlots,
  lunchContextFromReport,
  lunchDays,
  nextReaction,
  shouldAskToContinue,
  type LunchReport,
  type PastSuggestion,
} from '../src/lunch';
import { decideLunch, rankShops } from '../src/rules';
import { mergeSettings, settingsFromJson, type SettingsJson } from '../src/settings';
import type { LunchContext, Shop } from '../src/types';

const S = settingsFromJson(raw as SettingsJson); // 11:30〜12:30・平日
const S1330 = mergeSettings(S, { lunch: { windowEnd: '13:30' } });

describe('判定の時刻（3-1）', () => {
  it('開始・30分後・60分後の最大3回。45分の空きが取れない回は作らない', () => {
    expect(lunchCheckSlots(S1330)).toEqual([
      { slot: 0, at: '11:30' },
      { slot: 1, at: '12:00' },
      { slot: 2, at: '12:30' },
    ]);
    expect(lunchCheckSlots(S)).toEqual([{ slot: 0, at: '11:30' }]);
  });
});

describe('提案する曜日と頻度', () => {
  it('毎日なら提案する曜日、週2回なら火・木、止めるなら無し', () => {
    expect(lunchDays(S)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    expect(lunchDays(mergeSettings(S, { lunch: { frequency: 'twice_weekly' } }))).toEqual(['Tue', 'Thu']);
    expect(lunchDays(mergeSettings(S, { lunch: { frequency: 'off' } }))).toEqual([]);
  });

  it('decideLunch は頻度を見る', () => {
    const ctx: LunchContext = { awayFromHome: true, settled: true, freeFrom: '11:30', freeTo: '12:30', hasLunchEvent: false, raining: false };
    const opts = { now: '11:30', weekday: 'Wed', isHoliday: false, alreadySuggestedToday: false, riding: false };
    const twice = mergeSettings(S, { lunch: { frequency: 'twice_weekly' } });
    expect(decideLunch(twice, ctx, opts)).toEqual({ ok: false, reason: '週2回（火・木）に減らしています' });
    expect(decideLunch(twice, ctx, { ...opts, weekday: 'Thu' }).ok).toBe(true);
    expect(decideLunch(twice, ctx, { ...opts, weekday: 'Sat' })).toEqual({ ok: false, reason: '今日は提案する曜日ではありません' });
  });
});

describe('相方エージェントの報告から状況を作る', () => {
  it('一番長い空き時間。終日の予定は外す', () => {
    expect(longestFreeSlot([], '11:30', '13:30')).toEqual({ from: '11:30', to: '13:30' });
    expect(longestFreeSlot([{ start: '12:00', end: '12:15' }], '11:30', '13:30')).toEqual({ from: '12:15', to: '13:30' });
    expect(longestFreeSlot([{ start: '11:00', end: '13:30' }], '11:30', '13:30')).toBeNull();
    expect(longestFreeSlot([{ allDay: true, title: '出張' }], '11:30', '13:30')).toEqual({ from: '11:30', to: '13:30' });
    expect(longestFreeSlot([{ start: '11:40', end: '12:00' }, { start: '11:50', end: '12:40' }], '11:30', '13:30')).toEqual({ from: '12:40', to: '13:30' });
  });

  it('お昼の時間帯に「ランチ」「昼食」などを含む予定があれば昼の予定あり', () => {
    expect(hasLunchEvent([{ start: '12:00', end: '13:00', title: 'チームランチ' }], S)).toBe(true);
    expect(hasLunchEvent([{ start: '18:00', end: '20:00', title: '会食' }], S)).toBe(false);
    expect(hasLunchEvent([{ start: '12:00', end: '13:00', title: '打合せ' }], S)).toBe(false);
  });

  it('区分から LunchContext にする。空き時間は今から数え、次の予定を入れる', () => {
    const r: LunchReport = {
      calendar: 'granted',
      events: [{ start: '13:00', end: '14:00', title: '打合せ', place: '品川' }],
      stay: 'settled',
      homeDistance: 'away',
      raining: true,
    };
    expect(lunchContextFromReport(r, S1330, '11:45')).toEqual({
      awayFromHome: true,
      settled: true,
      freeFrom: '11:45',
      freeTo: '13:00',
      hasLunchEvent: false,
      nextEvent: { time: '13:00', title: '打合せ', place: '品川' },
      raining: true,
    });
    const home = lunchContextFromReport({ ...r, homeDistance: 'near', stay: 'moving' }, S1330, '11:30');
    expect(home).toMatchObject({ awayFromHome: false, settled: false });
  });
});

describe('反応なしが続いたときの確認（3-4）', () => {
  const p = (reaction: PastSuggestion['reaction'], continueAsked = false): PastSuggestion => ({ reaction, continueAsked });
  it('反応なしが3営業日続いたら付ける', () => {
    expect(shouldAskToContinue([p('none'), p('none'), p('none')])).toBe(true);
    expect(shouldAskToContinue([p('none'), p('none')])).toBe(false);
    expect(shouldAskToContinue([p('none'), p('viewed'), p('none'), p('none')])).toBe(false);
  });
  it('確認は1回だけ（前回確認を付けた提案より前は数えない）', () => {
    expect(shouldAskToContinue([p('none'), p('none', true), p('none'), p('none')])).toBe(false);
    expect(shouldAskToContinue([p('none'), p('none'), p('none'), p('none', true)])).toBe(true);
  });
  it('［今日はいらない］が直近5回のうち4回以上', () => {
    expect(shouldAskToContinue([p('declined'), p('chosen'), p('declined'), p('declined'), p('declined')])).toBe(true);
    expect(shouldAskToContinue([p('declined'), p('chosen'), p('declined'), p('viewed'), p('declined')])).toBe(false);
  });
  it('見ただけは、選んだ・今日はいらないを上書きしない', () => {
    expect(nextReaction('none', 'viewed')).toBe('viewed');
    expect(nextReaction('chosen', 'viewed')).toBe('chosen');
    expect(nextReaction('declined', 'viewed')).toBe('declined');
    expect(nextReaction('viewed', 'chosen')).toBe('chosen');
  });
});

describe('候補の点数：過去に選んだジャンルに +1', () => {
  it('同じ条件なら、選んだことのあるジャンルが上に来る', () => {
    const shops: Shop[] = [
      { id: 'a', name: 'A', genre: '中華', walkMin: 5, priceMaxYen: 900, closesAt: '15:00' },
      { id: 'b', name: 'B', genre: '定食', walkMin: 5, priceMaxYen: 900, closesAt: '15:00' },
    ];
    const ctx: LunchContext = { awayFromHome: true, settled: true, freeFrom: '11:30', freeTo: '12:30', hasLunchEvent: false, raining: false };
    const base = { shops, settings: S, ctx, now: '11:30', recentlyChosenIds: [], blockedIds: [], notChosenLastTimeIds: [] };
    expect(rankShops({ ...base, chosenGenres: ['定食'] }).map((s) => s.id)).toEqual(['b', 'a']);
    expect(rankShops({ ...base, chosenGenres: ['中華'] }).map((s) => s.id)).toEqual(['a', 'b']);
  });
});
