// お昼の提案（詳細設計 3章）のうち、判定の時刻・曜日・相方エージェントの報告の解釈・
// 「続けますか？」の確認を付けるかどうか。純粋関数のみ（Web とサーバーで共有）。
import type { AppSettings, LunchContext, LunchReaction, Weekday } from './types';
import { addMin, toMin } from './time';

/** 判定する時刻：お昼の時間帯の開始時刻、その30分後、60分後の最大3回（3-1） */
export const LUNCH_CHECK_OFFSETS_MIN = [0, 30, 60] as const;
/** 判定の時刻からこの時間を過ぎても判定できなかった回（サーバーが止まっていた等）は飛ばす */
export const LUNCH_CHECK_GRACE_MIN = 10;
/** 提案してからこの時間、何もしなければ「反応なし」（3-4） */
export const LUNCH_NO_REACTION_MIN = 30;
/** 相方エージェントの報告がこれより古ければ使わない（場所・滞在が変わっているかもしれない） */
export const LUNCH_CONTEXT_MAX_AGE_MIN = 30;
/** 空き時間の最小（分） */
export const LUNCH_MIN_FREE_MIN = 45;
/** 「週2回」に減らしたときの曜日（3-4） */
export const TWICE_WEEKLY_DAYS: Weekday[] = ['Tue', 'Thu'];

export interface LunchCheckSlot {
  slot: number; // 0, 1, 2
  at: string; // HH:MM
}

/**
 * 今日の判定時刻。その時刻から時間帯の終わりまでに 45 分の空きが取れない回は、判定しても必ず外れるので作らない
 * （例：時間帯が 11:30〜12:30 なら 11:30 の1回だけ、11:30〜13:30 なら 11:30・12:00・12:30 の3回）
 */
export function lunchCheckSlots(settings: AppSettings): LunchCheckSlot[] {
  const { windowStart, windowEnd } = settings.lunch;
  return LUNCH_CHECK_OFFSETS_MIN.map((off, slot) => ({ slot, at: addMin(windowStart, off) })).filter(
    (s) => toMin(s.at) + LUNCH_MIN_FREE_MIN <= toMin(windowEnd),
  );
}

/** 提案する曜日。頻度が「週2回」なら火・木だけ（提案する曜日に含まれるもの）、「止める」なら無し */
export function lunchDays(settings: AppSettings): Weekday[] {
  const L = settings.lunch;
  if (L.frequency === 'off') return [];
  if (L.frequency === 'twice_weekly') return L.weekdays.filter((d) => TWICE_WEEKLY_DAYS.includes(d));
  return L.weekdays;
}

// ---------- 相方エージェントからの報告 ----------

/** 滞在状態。settled = 直近30分の移動が300m以内（どこかに落ち着いている） */
export type StayState = 'settled' | 'moving' | 'unknown';
/** 自宅からの距離区分。座標は受け取らず、区分だけを受け取る。near = 500m 未満、away = 500m 以上 */
export type HomeDistance = 'near' | 'away' | 'unknown';

/** カレンダーの予定（今日の分）。時刻だけで、終日の予定は空き時間の計算から外す */
export interface CalendarBlock {
  start?: string; // HH:MM（終日なら省略可）
  end?: string;
  title?: string;
  place?: string;
  allDay?: boolean;
}

export interface LunchReport {
  calendar: 'granted' | 'denied' | 'unknown';
  events: CalendarBlock[];
  stay: StayState;
  homeDistance: HomeDistance;
  /** 勤務地の近くにいるか（いれば勤務地を中心に探す） */
  nearWork?: boolean;
  raining?: boolean;
  /** 店舗検索の中心に使うおおまかな場所（最寄り駅名など）。座標ではない */
  areaHint?: string;
}

/** from〜to のうち、予定が入っていない一番長い時間 */
export function longestFreeSlot(events: CalendarBlock[], from: string, to: string): { from: string; to: string } | null {
  const s = toMin(from);
  const e = toMin(to);
  if (e <= s) return null;
  const busy = events
    .filter((ev) => !ev.allDay && ev.start && ev.end)
    .map((ev) => [toMin(ev.start!), toMin(ev.end!)] as const)
    .filter(([a, b]) => b > s && a < e)
    .sort((x, y) => x[0] - y[0]);
  let best: [number, number] | null = null;
  let cur = s;
  for (const [a, b] of busy) {
    if (a > cur && (!best || a - cur > best[1] - best[0])) best = [cur, a];
    cur = Math.max(cur, b);
  }
  if (e > cur && (!best || e - cur > best[1] - best[0])) best = [cur, e];
  if (!best) return null;
  const fmt = (m: number) => addMin('00:00', m);
  return { from: fmt(best[0]), to: fmt(best[1]) };
}

/** 予定名に「ランチ」「昼食」などを含む予定が、お昼の時間帯にあるか */
export function hasLunchEvent(events: CalendarBlock[], settings: AppSettings): boolean {
  const { windowStart, windowEnd, lunchEventWords } = settings.lunch;
  const s = toMin(windowStart);
  const e = toMin(windowEnd);
  return events.some((ev) => {
    if (!ev.title || !lunchEventWords.some((w) => w && ev.title!.includes(w))) return false;
    if (ev.allDay || !ev.start || !ev.end) return true;
    return toMin(ev.end) > s && toMin(ev.start) < e;
  });
}

/** 相方エージェントの報告を、判定に使う LunchContext にする。now より前の時間は空き時間に数えない */
export function lunchContextFromReport(report: LunchReport, settings: AppSettings, now: string): LunchContext {
  const { windowStart, windowEnd } = settings.lunch;
  const from = toMin(now) > toMin(windowStart) ? now : windowStart;
  const free = longestFreeSlot(report.events, from, windowEnd);
  const next = free
    ? report.events
        .filter((ev) => !ev.allDay && ev.start && toMin(ev.start) >= toMin(free.to))
        .sort((a, b) => toMin(a.start!) - toMin(b.start!))[0]
    : undefined;
  return {
    awayFromHome: report.homeDistance === 'away',
    settled: report.stay === 'settled',
    freeFrom: free?.from,
    freeTo: free?.to,
    hasLunchEvent: hasLunchEvent(report.events, settings),
    nextEvent: next ? { time: next.start!, title: next.title ?? '予定', place: next.place } : undefined,
    raining: !!report.raining,
  };
}

// ---------- 反応がなかった場合（3-4） ----------

export interface PastSuggestion {
  reaction: LunchReaction;
  continueAsked: boolean;
}

/**
 * 次の提案に「お昼の提案、続けますか？」を付けるか。
 * history は通知で届けた提案だけを新しい順に並べたもの。前回確認を付けた提案より後だけを数える（確認は1回だけ）。
 * - 反応なしが3営業日続いた
 * - ［今日はいらない］が直近5回のうち4回以上
 */
export function shouldAskToContinue(history: PastSuggestion[]): boolean {
  const lastAsked = history.findIndex((h) => h.continueAsked);
  const since = lastAsked === -1 ? history : history.slice(0, lastAsked);
  if (since.length >= 3 && since.slice(0, 3).every((h) => h.reaction === 'none')) return true;
  const last5 = since.slice(0, 5);
  return last5.length >= 4 && last5.filter((h) => h.reaction === 'declined').length >= 4;
}

/** 反応の上書きの可否。「見ただけ」は「選んだ」「今日はいらない」を上書きしない */
export function nextReaction(current: LunchReaction, incoming: Exclude<LunchReaction, 'none'>): LunchReaction {
  if (incoming === 'viewed') return current === 'none' ? 'viewed' : current;
  return incoming;
}
