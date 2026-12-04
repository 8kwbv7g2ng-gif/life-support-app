// 52週貯金チャレンジ（docs/savings-challenge-design.md）。純粋関数のみ。
// - 日付は 'YYYY-MM-DD'（4:00 区切りの日付）。暦の計算は UTC で行い、端末やサーバーのタイムゾーンに左右されない
// - 通知の時刻だけは zonedTimestamp（日本時間）で実際の日時にする
import type { RenderedNotification } from './types';
import { zonedTimestamp } from './time';

export type SavingsMode = 'increment' | 'decrement' | 'flat';
export type SavingsChallengeStatus = 'active' | 'completed' | 'abandoned';
export type SavingsEntryStatus = 'done' | 'skipped';
/** 開始日の選び方：次の貯金曜日から／今日から（今日を貯金曜日にする） */
export type SavingsStart = 'next' | 'today';

export const SAVINGS_WEEKS = 52;
export const SAVINGS_BASE_PRESETS = [100, 300, 500, 1000] as const;
export const SAVINGS_BASE_MIN = 1;
export const SAVINGS_BASE_MAX = 10_000;
export const SAVINGS_DEFAULT_WEEKDAY = 6; // 土曜
export const SAVINGS_DEFAULT_TIME = '09:00';
/** 未記録フォローは貯金日の何日後か */
export const SAVINGS_FOLLOWUP_DAYS = 2;
export const SAVINGS_MILESTONES = [25, 50, 75, 100] as const;
export type SavingsMilestone = (typeof SAVINGS_MILESTONES)[number];

export const SAVINGS_MODE_LABEL: Record<SavingsMode, string> = {
  increment: '増加型',
  decrement: '減少型',
  flat: '均一型',
};
export const SAVINGS_MODE_HINT: Record<SavingsMode, string> = {
  increment: '週ごとに基本額ずつ増える（定番）',
  decrement: '最初が一番大きく、後半が軽い',
  flat: '毎週同じ金額',
};
/** 0=日〜6=土 */
export const WEEKDAY_JA = ['日', '月', '火', '水', '木', '金', '土'] as const;

export interface SavingsChallenge {
  id: string;
  mode: SavingsMode;
  baseAmount: number;
  weekday: number; // 0-6（0=日曜）
  notifyTime: string; // HH:MM
  startedOn: string; // 第1週の貯金日
  status: SavingsChallengeStatus;
  createdAt: string; // ISO
  endedAt?: string; // ISO
}

export interface SavingsEntry {
  weekNo: number; // 1-52
  status: SavingsEntryStatus;
  recordedAt: string; // ISO
}

// ---------- 日付（YYYY-MM-DD） ----------

const DAY_MS = 86_400_000;

function toUtc(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new RangeError(`日付の形式が正しくありません: ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function fromUtc(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return fromUtc(toUtc(date) + days * DAY_MS);
}

/** b − a（日数） */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
}

/** 0=日〜6=土 */
export function weekdayOfDate(date: string): number {
  return new Date(toUtc(date)).getUTCDay();
}

/** 「12月5日（土）」 */
export function formatSavingsDate(date: string): string {
  const d = new Date(toUtc(date));
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${WEEKDAY_JA[d.getUTCDay()]}）`;
}

/** 「1,300円」（概算の「〜」を付ける yen() とは別。貯金額はちょうどの額） */
export function formatYenExact(n: number): string {
  return `${n.toLocaleString('ja-JP')}円`;
}

// ---------- 金額 ----------

function assertWeek(weekNo: number) {
  if (!Number.isInteger(weekNo) || weekNo < 1 || weekNo > SAVINGS_WEEKS) {
    throw new RangeError(`週番号は 1〜${SAVINGS_WEEKS} です: ${weekNo}`);
  }
}

export function isValidBaseAmount(base: number): boolean {
  return Number.isInteger(base) && base >= SAVINGS_BASE_MIN && base <= SAVINGS_BASE_MAX;
}

/** 週 n の金額（設計 2章） */
export function amountForWeek(mode: SavingsMode, base: number, weekNo: number): number {
  assertWeek(weekNo);
  switch (mode) {
    case 'increment':
      return base * weekNo;
    case 'decrement':
      return base * (SAVINGS_WEEKS + 1 - weekNo);
    case 'flat':
      return base;
  }
}

/** 52週の総額（目標額） */
export function targetTotal(mode: SavingsMode, base: number): number {
  let sum = 0;
  for (let n = 1; n <= SAVINGS_WEEKS; n++) sum += amountForWeek(mode, base, n);
  return sum;
}

// ---------- 週番号と日付 ----------

/**
 * date が第何週か。週 n は「第 n 週の貯金日」から「次の貯金日の前日」まで。
 * 開始日（第1週の貯金日）より前は 0、第52週の終わり（開始日 + 364日）以降は 53 を返す。
 */
export function weekNoForDate(startedOn: string, date: string): number {
  const d = diffDays(startedOn, date);
  if (d < 0) return 0;
  const n = Math.floor(d / 7) + 1;
  return n > SAVINGS_WEEKS ? SAVINGS_WEEKS + 1 : n;
}

/** 第 n 週の貯金日 */
export function savingsDateForWeek(startedOn: string, weekNo: number): string {
  assertWeek(weekNo);
  return addDays(startedOn, (weekNo - 1) * 7);
}

/**
 * 第1週の貯金日を決める（設計 2章「開始日は次の貯金曜日または当日開始」）。
 * - next：今日より後で、最初の貯金曜日（今日が貯金曜日なら1週間後）
 * - today：今日。貯金曜日は今日の曜日になる
 */
export function firstSavingsDate(today: string, weekday: number, start: SavingsStart): { startedOn: string; weekday: number } {
  if (start === 'today') return { startedOn: today, weekday: weekdayOfDate(today) };
  const delta = (weekday - weekdayOfDate(today) + 7) % 7 || 7;
  return { startedOn: addDays(today, delta), weekday };
}

/**
 * 実施中に貯金曜日を変えたときの、新しい第1週の貯金日。
 * 週番号のずれを最小にするため、前後3日以内で一番近い同じ曜日へずらす（記録済みの週番号はそのまま）。
 */
export function shiftStartForWeekday(startedOn: string, newWeekday: number): string {
  let delta = (newWeekday - weekdayOfDate(startedOn) + 7) % 7;
  if (delta > 3) delta -= 7;
  return addDays(startedOn, delta);
}

// ---------- 集計 ----------

export interface SavingsSummary {
  target: number;
  total: number; // 済の週の合計
  percent: number; // 0〜100（切り捨て。100 は目標額ちょうどのときだけ）
  doneWeeks: number;
  skippedWeeks: number;
  recordedWeeks: number; // 済＋スキップ
  /** 連続で「済」にした週数（今週が未記録なら先週から数える。スキップ・未記録で途切れる） */
  streak: number;
  /** 到達した節目（25/50/75/100） */
  milestones: SavingsMilestone[];
  /** 第52週を記録したか（済・スキップどちらでも） */
  finalWeekRecorded: boolean;
}

/**
 * 累計・進捗・ストリーク・節目（設計 5章 summarize）。
 * today を渡すと、その日の週を起点にストリークを数える（省略時・終了後は第52週まで）。
 */
export function summarize(
  challenge: Pick<SavingsChallenge, 'mode' | 'baseAmount' | 'startedOn'>,
  entries: Pick<SavingsEntry, 'weekNo' | 'status'>[],
  today?: string,
): SavingsSummary {
  const target = targetTotal(challenge.mode, challenge.baseAmount);
  const byWeek = new Map<number, SavingsEntryStatus>();
  for (const e of entries) if (e.weekNo >= 1 && e.weekNo <= SAVINGS_WEEKS) byWeek.set(e.weekNo, e.status);

  let total = 0;
  let doneWeeks = 0;
  let skippedWeeks = 0;
  for (const [n, s] of byWeek) {
    if (s === 'done') {
      total += amountForWeek(challenge.mode, challenge.baseAmount, n);
      doneWeeks++;
    } else skippedWeeks++;
  }

  const current = today ? Math.min(weekNoForDate(challenge.startedOn, today), SAVINGS_WEEKS) : SAVINGS_WEEKS;
  let from = current;
  if (from >= 1 && !byWeek.has(from)) from--; // 今週はまだ記録していなくても途切れたことにしない
  let streak = 0;
  for (let n = from; n >= 1 && byWeek.get(n) === 'done'; n--) streak++;

  return {
    target,
    total,
    percent: Math.floor((total * 100) / target),
    doneWeeks,
    skippedWeeks,
    recordedWeeks: byWeek.size,
    streak,
    milestones: milestonesReached(total, target),
    finalWeekRecorded: byWeek.has(SAVINGS_WEEKS),
  };
}

/** 累計が目標額の m% 以上になった節目（整数で比べるので 25% ちょうども到達） */
export function milestonesReached(total: number, target: number): SavingsMilestone[] {
  return SAVINGS_MILESTONES.filter((m) => total * 100 >= target * m);
}

/** 記録の前後で新しく到達した節目 */
export function newMilestones(before: SavingsSummary, after: SavingsSummary): SavingsMilestone[] {
  return after.milestones.filter((m) => !before.milestones.includes(m));
}

// ---------- 画面に出す状態（サーバーとモックで共通） ----------

export type SavingsWeekState = 'done' | 'skipped' | 'current' | 'missed' | 'future';

export interface SavingsWeekView {
  weekNo: number;
  date: string;
  amount: number;
  status: SavingsEntryStatus | null;
  recordedAt?: string;
  /** グリッドの見た目：済／スキップ／今週（未記録）／過去の未記録／未来 */
  state: SavingsWeekState;
}

export interface SavingsView {
  challenge: SavingsChallenge;
  today: string;
  /** 今日が第何週か（0=開始前、53=52週が終わった） */
  currentWeek: number;
  /** S1 の「今週の貯金」に出す週（開始前は第1週、終了後は第52週） */
  focusWeek: number;
  weeks: SavingsWeekView[];
  summary: SavingsSummary;
  /** 次の貯金日（52週が終わったら null） */
  next: { weekNo: number; date: string; amount: number } | null;
}

export function savingsView(challenge: SavingsChallenge, entries: SavingsEntry[], today: string): SavingsView {
  const currentWeek = weekNoForDate(challenge.startedOn, today);
  const byWeek = new Map(entries.map((e) => [e.weekNo, e]));
  const weeks: SavingsWeekView[] = [];
  for (let n = 1; n <= SAVINGS_WEEKS; n++) {
    const e = byWeek.get(n);
    const state: SavingsWeekState = e
      ? e.status
      : n === currentWeek
        ? 'current'
        : n < currentWeek
          ? 'missed'
          : 'future';
    weeks.push({
      weekNo: n,
      date: savingsDateForWeek(challenge.startedOn, n),
      amount: amountForWeek(challenge.mode, challenge.baseAmount, n),
      status: e?.status ?? null,
      recordedAt: e?.recordedAt,
      state,
    });
  }
  // 今日が貯金日で、まだ記録していなければ今日。それ以外は今日より後の最初の貯金日
  const nextWeek = weeks.find((w) => w.date > today || (w.date === today && !w.status));
  return {
    challenge,
    today,
    currentWeek,
    focusWeek: Math.min(Math.max(currentWeek, 1), SAVINGS_WEEKS),
    weeks,
    summary: summarize(challenge, entries, today),
    next: nextWeek ? { weekNo: nextWeek.weekNo, date: nextWeek.date, amount: nextWeek.amount } : null,
  };
}

/** 記録してよい週か（未来の週は記録できない。開始前でも第1週は先に記録できる） */
export function canRecordWeek(challenge: Pick<SavingsChallenge, 'startedOn'>, weekNo: number, today: string): boolean {
  if (!Number.isInteger(weekNo) || weekNo < 1 || weekNo > SAVINGS_WEEKS) return false;
  return weekNo <= Math.max(1, weekNoForDate(challenge.startedOn, today));
}

// ---------- 通知の予約（設計 4章・5章 ジョブ） ----------

export function reminderAt(c: Pick<SavingsChallenge, 'startedOn' | 'notifyTime'>, weekNo: number): Date {
  return zonedTimestamp(savingsDateForWeek(c.startedOn, weekNo), c.notifyTime);
}

export function followupAt(c: Pick<SavingsChallenge, 'startedOn' | 'notifyTime'>, weekNo: number): Date {
  return zonedTimestamp(addDays(savingsDateForWeek(c.startedOn, weekNo), SAVINGS_FOLLOWUP_DAYS), c.notifyTime);
}

export interface SavingsPlannedNotification {
  id: string;
  kind: 'savings_weekly' | 'savings_followup';
  weekNo: number;
  at: Date;
}

export function savingsNotificationId(challengeId: string, weekNo: number, kind: 'weekly' | 'followup'): string {
  return `savings:${challengeId}:w${weekNo}:${kind}`;
}

/** 通知IDから、チャレンジと週を取り出す（貯金の通知でなければ null） */
export function parseSavingsNotificationId(id: string): { challengeId: string; weekNo: number; kind: string } | null {
  const m = /^savings:([^:]+):w(\d+):(\w+)$/.exec(id);
  return m ? { challengeId: m[1], weekNo: Number(m[2]), kind: m[3] } : null;
}

/**
 * いま予約しておくべき通知（最大2件）。
 * - 週次：予定時刻が now より後の、最初の週（その週がすでに記録済みなら次の週）
 * - フォロー：予定時刻（貯金日＋2日）が now より後の、最初の週。その週が未記録のときだけ
 * 実施中でなければ何も予約しない。同じ週・同じ種類は同じIDになるので、何度呼んでも重複しない。
 */
export function plannedSavingsNotifications(
  c: Pick<SavingsChallenge, 'id' | 'startedOn' | 'notifyTime' | 'status'>,
  entries: Pick<SavingsEntry, 'weekNo'>[],
  now: Date,
): SavingsPlannedNotification[] {
  if (c.status !== 'active') return [];
  const recorded = new Set(entries.map((e) => e.weekNo));
  const out: SavingsPlannedNotification[] = [];
  for (let n = 1; n <= SAVINGS_WEEKS; n++) {
    const at = reminderAt(c, n);
    if (at.getTime() <= now.getTime()) continue;
    if (recorded.has(n)) continue;
    out.push({ id: savingsNotificationId(c.id, n, 'weekly'), kind: 'savings_weekly', weekNo: n, at });
    break;
  }
  for (let n = 1; n <= SAVINGS_WEEKS; n++) {
    const at = followupAt(c, n);
    if (at.getTime() <= now.getTime()) continue;
    if (!recorded.has(n)) out.push({ id: savingsNotificationId(c.id, n, 'followup'), kind: 'savings_followup', weekNo: n, at });
    break;
  }
  return out;
}

// ---------- 通知文（読み上げ向けの短文。テンプレートのルールに合わせる） ----------
// キャラの声を少しだけ混ぜる（docs/savings-game-layer-design.md 9章）

export function savingsWeekly(v: { weekNo: number; amount: number }): RenderedNotification {
  return {
    kind: 'savings_weekly',
    title: `今週のごはんは${formatYenExact(v.amount)}です`,
    body: `第${v.weekNo}週です。貯金したら記録してください。`,
    url: `/savings?week=${v.weekNo}`,
    actions: ['貯金した'],
  };
}

export function savingsFollowup(v: { weekNo: number; amount: number }): RenderedNotification {
  return {
    kind: 'savings_followup',
    title: 'ごはん、まだみたいです',
    body: `第${v.weekNo}週の${formatYenExact(v.amount)}です。`,
    url: `/savings?week=${v.weekNo}`,
    actions: ['貯金した', '今週はスキップ'],
  };
}

/** キャラの名前（名前を付けていなければ初期値） */
const petName = (name?: string) => (name && name.trim()) || 'こがねまる';

/** 節目。25/50/75% は進化、100%（52週すべて済）はレジェンドフォーム */
export function savingsMilestone(v: { milestone: SavingsMilestone; total: number; petName?: string }): RenderedNotification {
  return {
    kind: 'savings_milestone',
    title: v.milestone === 100 ? `${petName(v.petName)}がレジェンドフォームになりました` : `${petName(v.petName)}が進化しそうです`,
    body: `累計${formatYenExact(v.total)}です。`,
    url: '/savings',
    actions: [],
  };
}

export function savingsComplete(v: { total: number }): RenderedNotification {
  return {
    kind: 'savings_complete',
    title: '卒業のときがきました',
    body: `合計${formatYenExact(v.total)}貯まりました。`,
    url: '/savings',
    actions: [],
  };
}

export const MILESTONE_LABEL: Record<SavingsMilestone, string> = {
  25: '25% 到達',
  50: '半分 到達',
  75: '75% 到達',
  100: '目標達成',
};
