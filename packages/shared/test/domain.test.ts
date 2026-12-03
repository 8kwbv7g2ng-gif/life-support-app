import { describe, expect, it } from 'vitest';
import raw from '../../../docs/settings.json';
import { alightBefore, lunchSuggest, transferBefore } from '../src/templates';
import {
  applyDelayCorrection,
  buildTripSchedule,
  decideLunch,
  decideSend,
  delayNotifications,
  estimatedSection,
  rankShops,
} from '../src/rules';
import { serviceDate, inRange, zonedTimestamp } from '../src/time';
import { mergeSettings, settingsFromJson, type SettingsJson } from '../src/settings';
import type { LunchContext, Shop, TripPlan } from '../src/types';

const DEFAULT_SETTINGS = settingsFromJson(raw as SettingsJson);

const trip: TripPlan = {
  tripId: 't1',
  date: '2026-12-03',
  legs: [
    { line: 'JR山手線', direction: '新宿・池袋', from: '渋谷', to: '新宿', dep: '12:03', arr: '12:10', platform: '2',
      stops: [{ station: '原宿', arr: '12:05' }, { station: '代々木', arr: '12:08' }] },
    { line: 'JR中央線快速', direction: '高尾', from: '新宿', to: '三鷹', dep: '12:16', arr: '12:40', platform: '12', stops: [] },
  ],
  transfers: [{ station: '新宿', arr: '12:10', dep: '12:16', walkMin: 4 }],
  destination: { station: '三鷹', exitHint: '南口' },
  delayMin: 0,
  state: 'scheduled',
  alightingNotify: true,
  notifyBeforeMin: 2,
  registeredAt: '2026-12-03T03:00:00Z',
  registeredDuringDayOff: false,
};

describe('初期設定は docs/settings.json の値', () => {
  it('自宅・お昼・予算・通知', () => {
    expect(DEFAULT_SETTINGS.homeArea).toBe('春日部');
    expect(DEFAULT_SETTINGS.lunch.windowStart).toBe('11:30');
    expect(DEFAULT_SETTINGS.lunch.windowEnd).toBe('12:30');
    expect(DEFAULT_SETTINGS.lunch.budgetMaxYen).toBe(1000);
    expect(DEFAULT_SETTINGS.lunch.weekdays).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
    expect(DEFAULT_SETTINGS.quietHours).toEqual({ start: '22:30', end: '07:00' });
    expect(DEFAULT_SETTINGS.dailyCapPriority23).toBe(6);
    expect(DEFAULT_SETTINGS.notifyBeforeMin).toBe(2);
    expect(DEFAULT_SETTINGS.alightingNotify).toBe(true);
  });
});

describe('テンプレート', () => {
  it('乗換前：値がない項目は文ごと省く', () => {
    const full = transferBefore({ tripId: 't', station: '新宿', nextLine: '中央線快速', direction: '高尾', platform: '12', walkMin: 4, depTime: '12:16' });
    expect(full.title).toBe('次は新宿で乗り換えです');
    expect(full.body).toBe('中央線快速（高尾方面） 12番線へ。乗換4分、12:16発。');
    const bare = transferBefore({ tripId: 't', station: '新宿', nextLine: '中央線快速', depTime: '12:16' });
    expect(bare.body).toBe('中央線快速へ。12:16発。');
  });
  it('降車前：出口がなければ省く', () => {
    expect(alightBefore({ tripId: 't', station: '三鷹', arrTime: '12:40' }).body).toBe('12:40着予定。');
  });
  it('お昼：読み上げ部分に店名を入れない', () => {
    const n = lunchSuggest({ count: 3, freeFrom: '12:00', freeTo: '13:00', raining: true });
    expect(n.title).toBe('近くのお昼を3件見つけました');
    expect(n.body).toContain('雨なので');
    expect(n.url).toBe('/lunch');
  });
});

describe('通知予定', () => {
  it('乗換駅・降車駅の到着2分前', () => {
    const s = buildTripSchedule(trip, DEFAULT_SETTINGS);
    expect(s.map((n) => [n.kind, n.scheduledAt])).toEqual([
      ['transfer_before', '12:08'],
      ['alight_before', '12:38'],
    ]);
  });
  it('遅れの分だけ後ろへずらす', () => {
    const s = buildTripSchedule({ ...trip, delayMin: 3 }, DEFAULT_SETTINGS);
    expect(s[0].scheduledAt).toBe('12:11');
  });
  it('推定区間', () => {
    expect(estimatedSection(trip, '12:06')).toBe('原宿〜代々木');
    expect(estimatedSection(trip, '12:12')).toBe('新宿（乗換中）');
  });
});

describe('送信の判定（4章）', () => {
  const base = { settings: DEFAULT_SETTINGS, sentCountPriority23: 0 };
  it('移動中の通知は静かな時間帯・上限でも出す', () => {
    expect(decideSend('transfer_before', { ...base, now: '23:00', sentCountPriority23: 99 }).send).toBe(true);
  });
  it('お店提案は静かな時間帯・上限で止める', () => {
    expect(decideSend('lunch', { ...base, now: '23:00' }).send).toBe(false);
    expect(decideSend('lunch', { ...base, now: '12:00', sentCountPriority23: 6 }).send).toBe(false);
    expect(decideSend('lunch', { ...base, now: '12:00' }).send).toBe(true);
  });
  it('全部お休み：お休みの後に登録した移動だけ出す', () => {
    const dayOff = { scope: 'all' as const, until: '' };
    expect(decideSend('alight_before', { ...base, now: '12:00', dayOff, tripRegisteredAfterDayOff: false }).send).toBe(false);
    expect(decideSend('alight_before', { ...base, now: '12:00', dayOff, tripRegisteredAfterDayOff: true }).send).toBe(true);
  });
  it('4:00区切りと日またぎの範囲', () => {
    expect(serviceDate(new Date(2026, 11, 4, 3, 59))).toBe('2026-12-03');
    expect(serviceDate(new Date(2026, 11, 4, 4, 0))).toBe('2026-12-04');
    expect(inRange('06:59', '22:30', '07:00')).toBe(true);
    expect(inRange('07:00', '22:30', '07:00')).toBe(false);
  });
});

describe('お昼（3章）', () => {
  const ctx: LunchContext = { awayFromHome: true, settled: true, freeFrom: '11:30', freeTo: '12:30', hasLunchEvent: false, raining: false };
  const opts = { now: '11:30', weekday: 'Wed', isHoliday: false, alreadySuggestedToday: false, riding: false };
  it('条件がそろえば出す・自宅や予定があれば出さない', () => {
    expect(decideLunch(DEFAULT_SETTINGS, ctx, opts).ok).toBe(true);
    expect(decideLunch(DEFAULT_SETTINGS, { ...ctx, awayFromHome: false }, opts)).toEqual({ ok: false, reason: '自宅にいるため出していません' });
    expect(decideLunch(DEFAULT_SETTINGS, { ...ctx, hasLunchEvent: true }, opts).ok).toBe(false);
    expect(decideLunch(DEFAULT_SETTINGS, ctx, { ...opts, weekday: 'Sat' }).ok).toBe(false);
  });
  it('予算超え・遠い店を外し、同じジャンルは1件、最大3件', () => {
    const shops: Shop[] = [
      { id: 'a', name: 'A', genre: 'そば', walkMin: 3, priceMaxYen: 900, closesAt: '15:00' },
      { id: 'b', name: 'B', genre: 'そば', walkMin: 2, priceMaxYen: 800, closesAt: '15:00' },
      { id: 'c', name: 'C', genre: '定食', walkMin: 5, priceMaxYen: 1500, closesAt: '15:00' },
      { id: 'd', name: 'D', genre: 'カレー', walkMin: 12, priceMaxYen: 900, closesAt: '15:00' },
      { id: 'e', name: 'E', genre: '中華', walkMin: 4, closesAt: '15:00' },
      { id: 'f', name: 'F', genre: 'ラーメン', walkMin: 6, priceMaxYen: 900, closesAt: '15:00' },
    ];
    const r = rankShops({ shops, settings: DEFAULT_SETTINGS, ctx, now: '11:30', recentlyChosenIds: [], blockedIds: [], notChosenLastTimeIds: [] });
    expect(r.map((s) => s.id)).toEqual(['b', 'f', 'e']);
  });
});

describe('遅れの補正（2-2）', () => {
  const schedule = buildTripSchedule(trip, DEFAULT_SETTINGS);
  it('2分未満の変化は反映しない', () => {
    const r = applyDelayCorrection(trip, schedule, 1, DEFAULT_SETTINGS, '12:05');
    expect(r.applied).toBe(false);
    expect(r.postponed).toEqual([]);
  });
  it('遅れたら未送信の予約を後ろへずらす', () => {
    const r = applyDelayCorrection(trip, schedule, 2, DEFAULT_SETTINGS, '12:05');
    expect(r.applied).toBe(true);
    expect(r.postponed.map((p) => [p.from, p.to])).toEqual([['12:08', '12:10'], ['12:38', '12:40']]);
    expect(r.postponed[1].rendered.body).toBe('12:42着予定。南口が近いです。');
  });
  it('遅れが減っても早めない', () => {
    const delayedTrip = { ...trip, delayMin: 6 };
    const delayedSchedule = buildTripSchedule(delayedTrip, DEFAULT_SETTINGS);
    const r = applyDelayCorrection(delayedTrip, delayedSchedule, 0, DEFAULT_SETTINGS, '12:05');
    expect(r.applied).toBe(true);
    expect(r.delayMin).toBe(0);
    expect(r.postponed).toEqual([]);
  });
  it('送信済みの通知は動かさない', () => {
    const sent = schedule.map((n, i) => (i === 0 ? { ...n, sentAt: '12:08' } : n));
    const r = applyDelayCorrection(trip, sent, 3, DEFAULT_SETTINGS, '12:09');
    expect(r.postponed.map((p) => p.id)).toEqual(['t1:alight:三鷹']);
  });
  it('乗り継げない遅延なら遅延通知を追加し、到着遅れの通知は出さない', () => {
    const r = applyDelayCorrection(trip, schedule, 8, DEFAULT_SETTINGS, '12:05');
    expect(r.added.map((n) => n.kind)).toEqual(['delay_missed']);
    expect(r.added[0].rendered.title).toBe('12:16のJR中央線快速に間に合いません');
  });
  it('同じ遅延通知は1回だけ', () => {
    const late = { ...trip, transfers: [], legs: [trip.legs[1]], delayMin: 6 };
    const first = delayNotifications(late, DEFAULT_SETTINGS, [], '12:20');
    expect(first.map((n) => n.kind)).toEqual(['delay_late']);
    expect(delayNotifications(late, DEFAULT_SETTINGS, first.map((n) => n.id), '12:21')).toEqual([]);
  });
});

describe('日時と設定', () => {
  it('4:00より前の時刻は翌日の暦日', () => {
    expect(zonedTimestamp('2026-12-03', '12:08').toISOString()).toBe('2026-12-03T03:08:00.000Z');
    expect(zonedTimestamp('2026-12-03', '00:30').toISOString()).toBe('2026-12-03T15:30:00.000Z');
  });
  it('設定の部分更新', () => {
    const m = mergeSettings(DEFAULT_SETTINGS, { notifyBeforeMin: 3, lunch: { budgetMaxYen: 1200 } });
    expect(m.notifyBeforeMin).toBe(3);
    expect(m.lunch.budgetMaxYen).toBe(1200);
    expect(m.lunch.windowStart).toBe('11:30');
  });
});
