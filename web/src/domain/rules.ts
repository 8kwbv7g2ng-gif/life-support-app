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
import { alightBefore, transferBefore } from './templates';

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
      return 3;
    case 'test':
      return 0;
  }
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

  if (ctx.dayOff) {
    if (ctx.dayOff.scope === 'lunch_only' && p === 3) return { send: false, reason: '今日はお休み（お店提案だけ）' };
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
  if (opts.dayOff) return { ok: false, reason: '今日はお休みにしています' };
  if (opts.alreadySuggestedToday) return { ok: false, reason: '今日はもう提案しました' };
  if (!L.weekdays.includes(opts.weekday as never) || opts.isHoliday) return { ok: false, reason: '今日は提案する曜日ではありません' };
  if (toMin(opts.now) < toMin(L.windowStart)) return { ok: false, reason: `${L.windowStart}に判定します` };
  if (toMin(opts.now) >= toMin(L.windowEnd)) return { ok: false, reason: 'お昼の時間帯を過ぎました' };
  if (ctx.hasLunchEvent) return { ok: false, reason: '昼に予定があるので今日は出しません' };
  if (!ctx.awayFromHome) return { ok: false, reason: '自宅にいるため出していません' };
  if (!ctx.settled) return { ok: false, reason: '移動中のため、落ち着いてから判定します' };
  if (opts.riding) return { ok: false, reason: '移動中のため出していません' };
  if (!ctx.freeFrom || !ctx.freeTo || toMin(ctx.freeTo) - toMin(ctx.freeFrom) < 45) {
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
