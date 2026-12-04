// 52週貯金チャレンジの純粋関数（docs/savings-challenge-design.md 6章のテスト観点）
import { describe, expect, it } from 'vitest';
import raw from '../../../docs/settings.json';
import { decideSend } from '../src/rules';
import {
  addDays,
  amountForWeek,
  canRecordWeek,
  firstSavingsDate,
  followupAt,
  milestonesReached,
  newMilestones,
  parseSavingsNotificationId,
  plannedSavingsNotifications,
  reminderAt,
  savingsComplete,
  savingsDateForWeek,
  savingsFollowup,
  savingsMilestone,
  savingsView,
  savingsWeekly,
  shiftStartForWeekday,
  summarize,
  targetTotal,
  weekNoForDate,
  type SavingsChallenge,
  type SavingsEntry,
} from '../src/savings';
import { settingsFromJson, type SettingsJson } from '../src/settings';

const S = settingsFromJson(raw as SettingsJson);
const jst = (s: string) => new Date(`${s}+09:00`);

// 2026-12-05 は土曜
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

const done = (...weeks: number[]): SavingsEntry[] =>
  weeks.map((weekNo) => ({ weekNo, status: 'done', recordedAt: '2026-12-05T00:00:00.000Z' }));
const skipped = (...weeks: number[]): SavingsEntry[] =>
  weeks.map((weekNo) => ({ weekNo, status: 'skipped', recordedAt: '2026-12-05T00:00:00.000Z' }));

describe('金額の計算（2章）', () => {
  it.each([
    ['increment', 1, 100],
    ['increment', 26, 2600],
    ['increment', 52, 5200],
    ['decrement', 1, 5200],
    ['decrement', 26, 2700],
    ['decrement', 52, 100],
    ['flat', 1, 100],
    ['flat', 26, 100],
    ['flat', 52, 100],
  ] as const)('%s・基本額100円・第%i週 = %i円', (mode, week, amount) => {
    expect(amountForWeek(mode, 100, week)).toBe(amount);
  });

  it('総額：増加型100円 = 137,800円、500円 = 689,000円。減少型は増加型と同じ、均一型は52倍', () => {
    expect(targetTotal('increment', 100)).toBe(137_800);
    expect(targetTotal('increment', 500)).toBe(689_000);
    expect(targetTotal('decrement', 100)).toBe(137_800);
    expect(targetTotal('flat', 300)).toBe(15_600);
  });

  it('週番号が 1〜52 の外なら例外', () => {
    expect(() => amountForWeek('increment', 100, 0)).toThrow(RangeError);
    expect(() => amountForWeek('increment', 100, 53)).toThrow(RangeError);
  });
});

describe('週番号の計算', () => {
  it('開始日の前は 0、開始日当日は第1週', () => {
    expect(weekNoForDate(C.startedOn, '2026-12-04')).toBe(0);
    expect(weekNoForDate(C.startedOn, '2026-12-05')).toBe(1);
  });

  it('週の境界：次の貯金日の前日までが同じ週', () => {
    expect(weekNoForDate(C.startedOn, '2026-12-11')).toBe(1); // 金
    expect(weekNoForDate(C.startedOn, '2026-12-12')).toBe(2); // 土
    expect(weekNoForDate(C.startedOn, '2027-01-01')).toBe(4); // 年をまたぐ
  });

  it('52週の終わりまでは 52、それ以降は 53', () => {
    const w52 = savingsDateForWeek(C.startedOn, 52);
    expect(w52).toBe('2027-11-27');
    expect(weekNoForDate(C.startedOn, w52)).toBe(52);
    expect(weekNoForDate(C.startedOn, addDays(w52, 6))).toBe(52);
    expect(weekNoForDate(C.startedOn, addDays(w52, 7))).toBe(53);
    expect(weekNoForDate(C.startedOn, '2030-01-01')).toBe(53);
  });

  it('開始日：次の貯金曜日（今日が貯金曜日なら1週間後）／今日から', () => {
    expect(firstSavingsDate('2026-12-04', 6, 'next')).toEqual({ startedOn: '2026-12-05', weekday: 6 });
    expect(firstSavingsDate('2026-12-05', 6, 'next')).toEqual({ startedOn: '2026-12-12', weekday: 6 });
    expect(firstSavingsDate('2026-12-04', 6, 'today')).toEqual({ startedOn: '2026-12-04', weekday: 5 });
  });

  it('実施中に曜日を変えると、前後3日以内の同じ曜日へずらす', () => {
    expect(shiftStartForWeekday('2026-12-05', 0)).toBe('2026-12-06'); // 土→日：+1
    expect(shiftStartForWeekday('2026-12-05', 3)).toBe('2026-12-02'); // 土→水：-3
    expect(shiftStartForWeekday('2026-12-05', 6)).toBe('2026-12-05');
  });

  it('記録できるのは今週まで（開始前でも第1週は記録できる）', () => {
    expect(canRecordWeek(C, 1, '2026-12-04')).toBe(true);
    expect(canRecordWeek(C, 2, '2026-12-04')).toBe(false);
    expect(canRecordWeek(C, 2, '2026-12-12')).toBe(true);
    expect(canRecordWeek(C, 3, '2026-12-12')).toBe(false);
    expect(canRecordWeek(C, 52, '2030-01-01')).toBe(true);
    expect(canRecordWeek(C, 53, '2030-01-01')).toBe(false);
  });
});

describe('集計', () => {
  it('累計は済の週だけを足す。スキップは数えない', () => {
    const s = summarize(C, [...done(1, 2), ...skipped(3)], '2026-12-19');
    expect(s.total).toBe(300);
    expect(s.doneWeeks).toBe(2);
    expect(s.skippedWeeks).toBe(1);
    expect(s.recordedWeeks).toBe(3);
    expect(s.target).toBe(137_800);
    expect(s.percent).toBe(0);
  });

  it('ストリーク：スキップを挟むと途切れ、スキップの後から数え直す', () => {
    const entries = [...done(1, 2), ...skipped(3), ...done(4, 5)];
    // 今日は第6週（未記録）→ 先週（第5週）から数える
    expect(summarize(C, entries, savingsDateForWeek(C.startedOn, 6)).streak).toBe(2);
    // 今週（第5週）を記録済み
    expect(summarize(C, entries, savingsDateForWeek(C.startedOn, 5)).streak).toBe(2);
    // 第3週の時点：今週がスキップなので 0
    expect(summarize(C, entries, savingsDateForWeek(C.startedOn, 3)).streak).toBe(0);
  });

  it('ストリーク：今週が未記録でも途切れないが、先週が未記録なら 0', () => {
    expect(summarize(C, done(1, 2, 3), savingsDateForWeek(C.startedOn, 4)).streak).toBe(3);
    expect(summarize(C, done(1, 2, 3), savingsDateForWeek(C.startedOn, 5)).streak).toBe(0);
    expect(summarize(C, [], '2026-12-01').streak).toBe(0);
  });

  it('節目：25% ちょうどで到達、1円でも足りなければ未到達', () => {
    const flat = { ...C, mode: 'flat' as const }; // 目標 5,200円・毎週 100円
    expect(summarize(flat, done(...range(1, 12))).milestones).toEqual([]);
    const s13 = summarize(flat, done(...range(1, 13)));
    expect(s13.total).toBe(1300);
    expect(s13.percent).toBe(25);
    expect(s13.milestones).toEqual([25]);
    expect(milestonesReached(34_449, 137_800)).toEqual([]);
    expect(milestonesReached(34_450, 137_800)).toEqual([25]);
    expect(milestonesReached(137_800, 137_800)).toEqual([25, 50, 75, 100]);
  });

  it('節目：記録の前後で新しく到達したものだけを返す', () => {
    const flat = { ...C, mode: 'flat' as const };
    const before = summarize(flat, done(...range(1, 25)));
    const after = summarize(flat, done(...range(1, 26)));
    expect(newMilestones(before, after)).toEqual([50]);
    expect(newMilestones(after, after)).toEqual([]);
  });

  it('全部済で 100%・第52週記録済み', () => {
    const s = summarize(C, done(...range(1, 52)));
    expect(s.total).toBe(137_800);
    expect(s.percent).toBe(100);
    expect(s.finalWeekRecorded).toBe(true);
    expect(s.streak).toBe(52);
  });
});

describe('画面の状態（S1・S10）', () => {
  it('開始前：第1週を「今週」として出し、次の貯金日は第1週', () => {
    const v = savingsView(C, [], '2026-12-04');
    expect(v.currentWeek).toBe(0);
    expect(v.focusWeek).toBe(1);
    expect(v.next).toEqual({ weekNo: 1, date: '2026-12-05', amount: 100 });
    expect(v.weeks.every((w) => w.state === 'future')).toBe(true);
  });

  it('マスの状態：済／スキップ／今週／過去の未記録／未来', () => {
    const v = savingsView(C, [...done(1), ...skipped(2)], savingsDateForWeek(C.startedOn, 4));
    expect(v.weeks.slice(0, 5).map((w) => w.state)).toEqual(['done', 'skipped', 'missed', 'current', 'future']);
    expect(v.weeks).toHaveLength(52);
  });

  it('次の貯金日：今日が貯金日で未記録なら今日、記録済みなら次の週', () => {
    const day2 = savingsDateForWeek(C.startedOn, 2);
    expect(savingsView(C, done(1), day2).next?.weekNo).toBe(2);
    expect(savingsView(C, done(1, 2), day2).next).toEqual({ weekNo: 3, date: '2026-12-19', amount: 300 });
    expect(savingsView(C, [], addDays(day2, 1)).next?.weekNo).toBe(3);
  });

  it('52週が終わったら次の貯金日はない', () => {
    const v = savingsView(C, [], '2030-01-01');
    expect(v.currentWeek).toBe(53);
    expect(v.focusWeek).toBe(52);
    expect(v.next).toBeNull();
  });
});

describe('通知の予約（4章・5章 ジョブ）', () => {
  it('週次は貯金日の指定時刻、フォローは貯金日の2日後の同じ時刻', () => {
    expect(reminderAt(C, 1)).toEqual(jst('2026-12-05T09:00:00'));
    expect(followupAt(C, 1)).toEqual(jst('2026-12-07T09:00:00'));
    expect(reminderAt(C, 52)).toEqual(jst('2027-11-27T09:00:00'));
  });

  it('開始直後：第1週の週次とフォローを予約する', () => {
    expect(plannedSavingsNotifications(C, [], jst('2026-12-04T10:00:00'))).toEqual([
      { id: 'savings:1:w1:weekly', kind: 'savings_weekly', weekNo: 1, at: jst('2026-12-05T09:00:00') },
      { id: 'savings:1:w1:followup', kind: 'savings_followup', weekNo: 1, at: jst('2026-12-07T09:00:00') },
    ]);
  });

  it('週次を送った後は次の週の週次。フォローはまだ第1週', () => {
    const p = plannedSavingsNotifications(C, [], jst('2026-12-05T09:00:00'));
    expect(p.map((x) => x.id)).toEqual(['savings:1:w2:weekly', 'savings:1:w1:followup']);
  });

  it('その週を記録済みならフォローは予約しない（未記録のときだけ1回）', () => {
    const p = plannedSavingsNotifications(C, done(1), jst('2026-12-05T12:00:00'));
    expect(p.map((x) => x.id)).toEqual(['savings:1:w2:weekly']);
    // フォローの時刻を過ぎたら、次の週のフォローに移る（同じ週に2回目は出さない）
    const later = plannedSavingsNotifications(C, [], jst('2026-12-07T09:00:00'));
    expect(later.map((x) => x.id)).toEqual(['savings:1:w2:weekly', 'savings:1:w2:followup']);
  });

  it('週次の前に記録済みなら、その週の週次は出さず次の週へ', () => {
    const p = plannedSavingsNotifications(C, done(1), jst('2026-12-04T10:00:00'));
    expect(p.map((x) => x.id)).toEqual(['savings:1:w2:weekly']);
  });

  it('何度計算しても同じID（重複して予約しない）', () => {
    const now = jst('2026-12-20T12:00:00');
    const a = plannedSavingsNotifications(C, [], now);
    const b = plannedSavingsNotifications(C, [], now);
    expect(a).toEqual(b);
    expect(new Set(a.map((x) => x.id)).size).toBe(a.length);
    expect(a.filter((x) => x.kind === 'savings_weekly')).toHaveLength(1);
    expect(a.filter((x) => x.kind === 'savings_followup')).toHaveLength(1);
  });

  it('52週が終わった後・実施中でないときは予約しない', () => {
    expect(plannedSavingsNotifications(C, [], jst('2027-11-29T09:00:00'))).toEqual([]);
    expect(plannedSavingsNotifications(C, [], jst('2027-11-27T10:00:00')).map((x) => x.id)).toEqual(['savings:1:w52:followup']);
    expect(plannedSavingsNotifications({ ...C, status: 'abandoned' }, [], jst('2026-12-04T10:00:00'))).toEqual([]);
  });

  it('通知IDからチャレンジと週を取り出せる', () => {
    expect(parseSavingsNotificationId('savings:12:w3:followup')).toEqual({ challengeId: '12', weekNo: 3, kind: 'followup' });
    expect(parseSavingsNotificationId('t_1:transfer:新宿')).toBeNull();
  });

  it('「今日はお休み（全部）」では週次・フォローを送らない。節目・完走は送る', () => {
    const dayOff = { scope: 'all' as const, until: '2026-12-06T04:00:00+09:00' };
    const ctx = { now: '09:00', settings: S, sentCountPriority23: 0, dayOff };
    expect(decideSend('savings_weekly', ctx)).toEqual({ send: false, reason: '今日はお休み（全部）' });
    expect(decideSend('savings_followup', ctx).send).toBe(false);
    expect(decideSend('savings_milestone', ctx)).toEqual({ send: true });
    expect(decideSend('savings_complete', ctx)).toEqual({ send: true });
  });

  it('「お店提案だけお休み」では貯金の通知は止めない。お店提案は止める', () => {
    const ctx = { now: '09:00', settings: S, sentCountPriority23: 0, dayOff: { scope: 'lunch_only' as const, until: '' } };
    expect(decideSend('savings_weekly', ctx)).toEqual({ send: true });
    expect(decideSend('lunch', ctx).send).toBe(false);
  });

  it('優先度3なので、静かな時間帯と1日の上限の対象', () => {
    expect(decideSend('savings_weekly', { now: '23:00', settings: S, sentCountPriority23: 0 }).send).toBe(false);
    expect(decideSend('savings_weekly', { now: '09:00', settings: S, sentCountPriority23: 99 }).send).toBe(false);
  });
});

describe('通知文', () => {
  it('読み上げで一度で分かる短い文。キャラの声を少しだけ混ぜる', () => {
    expect(savingsWeekly({ weekNo: 3, amount: 300 }).title).toBe('今週のごはんは300円です');
    expect(savingsFollowup({ weekNo: 3, amount: 300 }).title).toBe('ごはん、まだみたいです');
    const half = savingsMilestone({ milestone: 50, total: 68_900 });
    expect(`${half.title}。${half.body}`).toBe('こがねまるが進化しそうです。累計68,900円です。');
    expect(savingsMilestone({ milestone: 25, total: 1, petName: 'まめちょき' }).title).toBe('まめちょきが進化しそうです');
    expect(savingsMilestone({ milestone: 100, total: 1 }).title).toBe('こがねまるがレジェンドフォームになりました');
    const fin = savingsComplete({ total: 137_800 });
    expect(`${fin.title}。${fin.body}`).toBe('卒業のときがきました。合計137,800円貯まりました。');
  });
});

function range(a: number, b: number): number[] {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}
