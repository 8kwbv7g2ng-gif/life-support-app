// 通知の判定ルール（詳細設計 2-3・3-1・3-2・4章）。純粋関数のみ。
import type {
  AppSettings,
  DayOff,
  LunchContext,
  NotificationKind,
  Priority,
  ScheduledNotification,
  Shop,
  TripPlan,
} from './types';
import { addMin, inRange, toMin } from './time';
import { LUNCH_MIN_FREE_MIN, lunchDays } from './lunch';
import { alightBefore, delayLate, delayMissed, transferBefore } from './templates';

// ---------- 4-1 優先順位と上限 ----------

export function priorityOf(kind: NotificationKind): Priority {
  switch (kind) {
    case 'transfer_before':
    case 'alight_before':
    case 'delay_missed':
      return 1;
    case 'delay_late':
      return 2;
    case 'lunch':
    case 'lunch_continue':
    case 'savings_weekly':
    case 'savings_followup':
    case 'savings_milestone':
    case 'savings_complete':
      return 3;
    case 'test':
      return 0;
  }
}

/** お店提案の通知か（「お店提案だけお休み」の対象） */
export function isLunchKind(kind: NotificationKind): boolean {
  return kind === 'lunch' || kind === 'lunch_continue';
}

/**
 * 「今日はお休み」の対象外の通知。貯金の節目・完走は、ユーザーが記録したその場で送るため
 * （52週貯金 設計 4章「節目・完走は記録時のみなので対象外」）
 */
export function isDayOffExempt(kind: NotificationKind): boolean {
  return kind === 'savings_milestone' || kind === 'savings_complete';
}

export interface SendContext {
  now: string; // HH:MM
  settings: AppSettings;
  sentCountPriority23: number;
  dayOff?: DayOff;
  /** 優先度1の場合：お休みにした後で登録した移動か */
  tripRegisteredAfterDayOff?: boolean;
}

export type SendDecision = { send: true } | { send: false; reason: string };

/** 送信直前の判定（優先度・上限・静かな時間帯・今日はお休み） */
export function decideSend(kind: NotificationKind, ctx: SendContext): SendDecision {
  const p = priorityOf(kind);
  if (p === 0) return { send: true };

  if (ctx.dayOff && !isDayOffExempt(kind)) {
    if (ctx.dayOff.scope === 'lunch_only' && isLunchKind(kind)) return { send: false, reason: '今日はお休み（お店提案だけ）' };
    if (ctx.dayOff.scope === 'all') {
      if (p !== 1) return { send: false, reason: '今日はお休み（全部）' };
      if (!ctx.tripRegisteredAfterDayOff) return { send: false, reason: '今日はお休み（全部）。お休みの前に登録した移動' };
    }
  }

  if (p === 1 && ctx.settings.tripOverrideQuietAndCap) return { send: true };

  const { start, end } = ctx.settings.quietHours;
  if (inRange(ctx.now, start, end)) return { send: false, reason: '静かな時間帯' };
  if (ctx.sentCountPriority23 >= ctx.settings.dailyCapPriority23) return { send: false, reason: '1日の上限に達した' };
  return { send: true };
}

// ---------- 2-1 移動プランから通知予定を作る ----------

export function buildTripSchedule(trip: TripPlan, settings: AppSettings): ScheduledNotification[] {
  const out: ScheduledNotification[] = [];
  const before = trip.notifyBeforeMin;
  const delay = trip.delayMin;

  trip.transfers.forEach((t, i) => {
    const nextLeg = trip.legs[i + 1];
    if (!nextLeg) return;
    out.push({
      id: `${trip.tripId}:transfer:${t.station}`,
      tripId: trip.tripId,
      kind: 'transfer_before',
      station: t.station,
      scheduledAt: addMin(t.arr, delay - before),
      rendered: transferBefore({
        tripId: trip.tripId,
        station: t.station,
        nextLine: nextLeg.line,
        direction: nextLeg.direction,
        platform: settings.includeInfo.platform ? nextLeg.platform : undefined,
        walkMin: settings.includeInfo.transferWalk ? t.walkMin : undefined,
        depTime: t.dep,
      }),
    });
  });

  if (trip.alightingNotify) {
    const last = trip.legs[trip.legs.length - 1];
    out.push({
      id: `${trip.tripId}:alight:${last.to}`,
      tripId: trip.tripId,
      kind: 'alight_before',
      station: last.to,
      scheduledAt: addMin(last.arr, delay - before),
      rendered: alightBefore({
        tripId: trip.tripId,
        station: last.to,
        arrTime: addMin(last.arr, delay),
        exitHint: settings.includeInfo.exit ? trip.destination.exitHint : undefined,
      }),
    });
  }
  return out;
}

// ---------- 2-2 移動の状態と推定区間（時刻表ベース） ----------

export function tripStateAt(trip: TripPlan, now: string): TripPlan['state'] {
  if (trip.state === 'stopped' || trip.state === 'finished') return trip.state;
  const dep = toMin(trip.legs[0].dep);
  const arr = toMin(trip.legs[trip.legs.length - 1].arr) + trip.delayMin;
  const n = toMin(now);
  if (n >= arr + 5) return 'finished';
  if (n >= dep) return 'riding';
  if (n >= dep - 10) return 'watching';
  return 'scheduled';
}

/** 時刻表と遅れから、いまの推定区間を「A〜B」で返す */
export function estimatedSection(trip: TripPlan, now: string): string {
  const n = toMin(now) - trip.delayMin;
  const points: { station: string; t: number }[] = [];
  trip.legs.forEach((leg) => {
    points.push({ station: leg.from, t: toMin(leg.dep) });
    leg.stops.forEach((s) => points.push({ station: s.station, t: toMin(s.arr) }));
    points.push({ station: leg.to, t: toMin(leg.arr) });
  });
  if (n < points[0].t) return `${points[0].station}（出発前）`;
  for (let i = 0; i < points.length - 1; i++) {
    if (n >= points[i].t && n < points[i + 1].t) {
      if (points[i].station === points[i + 1].station) return `${points[i].station}（乗換中）`;
      return `${points[i].station}〜${points[i + 1].station}`;
    }
  }
  return `${points[points.length - 1].station}（到着）`;
}

// ---------- 3-1 お昼の提案を出す条件 ----------

export type LunchDecision = { ok: true } | { ok: false; reason: string };

export function decideLunch(
  settings: AppSettings,
  ctx: LunchContext,
  opts: { now: string; weekday: string; isHoliday: boolean; alreadySuggestedToday: boolean; riding: boolean; dayOff?: DayOff },
): LunchDecision {
  const L = settings.lunch;
  if (L.frequency === 'off') return { ok: false, reason: 'お店提案は止めています' };
  if (L.frequency === 'twice_weekly' && L.weekdays.includes(opts.weekday as never) && !lunchDays(settings).includes(opts.weekday as never)) {
    return { ok: false, reason: '週2回（火・木）に減らしています' };
  }
  if (opts.dayOff) return { ok: false, reason: '今日はお休みにしています' };
  if (opts.alreadySuggestedToday) return { ok: false, reason: '今日はもう提案しました' };
  if (!lunchDays(settings).includes(opts.weekday as never) || opts.isHoliday) return { ok: false, reason: '今日は提案する曜日ではありません' };
  if (toMin(opts.now) < toMin(L.windowStart)) return { ok: false, reason: `${L.windowStart}に判定します` };
  if (toMin(opts.now) >= toMin(L.windowEnd)) return { ok: false, reason: 'お昼の時間帯を過ぎました' };
  if (ctx.hasLunchEvent) return { ok: false, reason: '昼に予定があるので今日は出しません' };
  if (!ctx.awayFromHome) return { ok: false, reason: '自宅にいるため出していません' };
  if (!ctx.settled) return { ok: false, reason: '移動中のため、落ち着いてから判定します' };
  if (opts.riding) return { ok: false, reason: '移動中のため出していません' };
  if (!ctx.freeFrom || !ctx.freeTo || toMin(ctx.freeTo) - toMin(ctx.freeFrom) < LUNCH_MIN_FREE_MIN) {
    return { ok: false, reason: '45分以上の空き時間がありません' };
  }
  return { ok: true };
}

// ---------- 3-2 候補の絞り込み ----------

export interface RankInput {
  shops: Shop[];
  settings: AppSettings;
  ctx: LunchContext;
  now: string;
  recentlyChosenIds: string[];
  blockedIds: string[];
  notChosenLastTimeIds: string[];
  /** 過去に選んだ店のジャンル（3-4「ジャンルの好みに＋1として次回から使う」） */
  chosenGenres?: string[];
}

export function walkLimit(settings: AppSettings, raining: boolean): number {
  return raining ? settings.lunch.walkMaxMinRain : settings.lunch.walkMaxMin;
}

export function rankShops(input: RankInput): Shop[] {
  const { settings, ctx, now } = input;
  const L = settings.lunch;
  const limit = walkLimit(settings, ctx.raining);
  const freeMin = ctx.freeFrom && ctx.freeTo ? toMin(ctx.freeTo) - Math.max(toMin(ctx.freeFrom), toMin(now)) : 0;

  const filtered = input.shops.filter((s) => {
    if (toMin(s.closesAt) - toMin(now) < 45) return false;
    if (s.priceMaxYen !== undefined && s.priceMaxYen > L.budgetMaxYen) return false;
    if (L.excludeKeywords.some((k) => k && (s.name.includes(k) || s.genre.includes(k)))) return false;
    if (input.recentlyChosenIds.includes(s.id) || input.blockedIds.includes(s.id)) return false;
    if (s.walkMin > limit) return false;
    if (s.walkMin * 2 + L.mealMin > freeMin) return false;
    return true;
  });

  const score = (s: Shop) =>
    (L.favoriteGenres.includes(s.genre) ? 2 : 0) +
    (input.chosenGenres?.includes(s.genre) ? 1 : 0) +
    (1 - s.walkMin / limit) * 2 +
    (s.rating ?? 0) -
    (s.priceMaxYen === undefined ? 1 : 0) -
    (input.notChosenLastTimeIds.includes(s.id) ? 1 : 0);

  const sorted = [...filtered].sort((a, b) => score(b) - score(a));
  const picked: Shop[] = [];
  const genres = new Set<string>();
  for (const s of sorted) {
    if (genres.has(s.genre)) continue;
    picked.push(s);
    genres.add(s.genre);
    if (picked.length === 3) break;
  }
  return picked;
}

// ---------- 2-2・2-3 遅れの補正と遅延通知 ----------

/** 遅れの補正を反映する最小の変化量（分）。詳細設計 2-2「遅れが2分以上変わったら」 */
export const DELAY_CHANGE_THRESHOLD_MIN = 2;

/** 乗り継げなくなる乗換（到着予定＋遅れ＋歩き時間 > 乗り継ぐ列車の発車）の位置。なければ -1 */
export function missedTransferIndex(trip: TripPlan): number {
  return trip.transfers.findIndex((t) => toMin(t.arr) + trip.delayMin + (t.walkMin ?? 0) > toMin(t.dep));
}

/**
 * 遅延の通知（詳細設計 2-3）。乗り継げない／到着が5分以上遅れる（さらに10分以上で2回目）。
 * existingIds にある通知は作らない（同じ内容は1回だけ）。scheduledAt は now（すぐ送る）。
 */
export function delayNotifications(
  trip: TripPlan,
  settings: AppSettings,
  existingIds: string[],
  now: string,
): ScheduledNotification[] {
  const out: ScheduledNotification[] = [];
  const exists = (id: string) => existingIds.includes(id);
  const missedIdx = missedTransferIndex(trip);
  if (missedIdx >= 0) {
    const t = trip.transfers[missedIdx];
    const id = `${trip.tripId}:delay_missed:${t.station}`;
    if (!exists(id)) {
      out.push({
        id,
        tripId: trip.tripId,
        kind: 'delay_missed',
        station: t.station,
        scheduledAt: now,
        rendered: delayMissed({
          tripId: trip.tripId,
          depTime: t.dep,
          nextLine: trip.legs[missedIdx + 1].line,
          delayedLine: trip.legs[missedIdx].line,
          delayMin: trip.delayMin,
          // 代替経路は経路検索APIの接続後に入れる（いまは S4 で再検索して表示）
        }),
      });
    }
    return out; // 乗り継げない通知を出したばかりのときは、到着遅れの通知は出さない
  }
  if (settings.delayCriterion === 'missed_or_5min' && trip.delayMin >= 5) {
    const last = trip.legs[trip.legs.length - 1];
    const id = `${trip.tripId}:delay_late:${trip.delayMin >= 15 ? 2 : 1}`;
    if (!exists(id)) {
      out.push({
        id,
        tripId: trip.tripId,
        kind: 'delay_late',
        station: last.to,
        scheduledAt: now,
        rendered: delayLate({
          tripId: trip.tripId,
          lateMin: trip.delayMin,
          delayedLine: last.line,
          station: last.to,
          newArr: addMin(last.arr, trip.delayMin),
        }),
      });
    }
  }
  return out;
}

export interface DelayCorrectionResult {
  /** 遅れの変化が閾値未満なら false（何も変えない） */
  applied: boolean;
  delayMin: number;
  /** 後ろ倒しする通知（早めることはしない） */
  postponed: { id: string; from: string; to: string; rendered: ScheduledNotification['rendered'] }[];
  /** 新しく予約する遅延通知 */
  added: ScheduledNotification[];
}

/**
 * 相方エージェントから届いた遅れ（分）を反映する（詳細設計 2-2 補正のしかた）。
 * - 前回反映した遅れから 2 分以上変わったときだけ反映する
 * - 未送信の乗換前・降車前の予約は、新しい予定時刻が今より遅いときだけ後ろへずらす。早めない
 * - 遅延通知（乗り継げない／到着が遅れる）を必要なら追加する
 */
export function applyDelayCorrection(
  trip: TripPlan,
  schedule: ScheduledNotification[],
  newDelayMin: number,
  settings: AppSettings,
  now: string,
): DelayCorrectionResult {
  if (Math.abs(newDelayMin - trip.delayMin) < DELAY_CHANGE_THRESHOLD_MIN) {
    return { applied: false, delayMin: trip.delayMin, postponed: [], added: [] };
  }
  const updated: TripPlan = { ...trip, delayMin: newDelayMin };
  const rebuilt = buildTripSchedule(updated, settings);
  const postponed: DelayCorrectionResult['postponed'] = [];
  for (const n of schedule) {
    if (n.sentAt || (n.kind !== 'transfer_before' && n.kind !== 'alight_before')) continue;
    const r = rebuilt.find((x) => x.id === n.id);
    if (r && toMin(r.scheduledAt) > toMin(n.scheduledAt)) {
      postponed.push({ id: n.id, from: n.scheduledAt, to: r.scheduledAt, rendered: r.rendered });
    }
  }
  const added = delayNotifications(updated, settings, schedule.map((n) => n.id), now);
  return { applied: true, delayMin: newDelayMin, postponed, added };
}
