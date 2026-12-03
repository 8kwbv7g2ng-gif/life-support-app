// お昼の提案のデータアクセス（lunch_context / lunch_checks / lunch_records / lunch_blocked_shops）
import type {
  LunchContext,
  LunchContinueAnswer,
  LunchReaction,
  LunchReport,
  NotificationStatus,
  Shop,
} from '@life-support/shared';
import type { Queryable } from './db';

// ---------- 相方エージェントの報告 ----------

export interface StoredReport extends LunchReport {
  receivedAt: Date;
}

export async function saveReport(q: Queryable, date: string, r: LunchReport, at: Date): Promise<void> {
  await q.query(
    `INSERT INTO lunch_context (service_date, calendar, events, stay, home_distance, near_work, raining, area_hint, received_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (service_date) DO UPDATE SET calendar = EXCLUDED.calendar, events = EXCLUDED.events, stay = EXCLUDED.stay,
       home_distance = EXCLUDED.home_distance, near_work = EXCLUDED.near_work, raining = EXCLUDED.raining,
       area_hint = EXCLUDED.area_hint, received_at = EXCLUDED.received_at`,
    [date, r.calendar, JSON.stringify(r.events), r.stay, r.homeDistance, !!r.nearWork, !!r.raining, r.areaHint ?? null, at],
  );
}

export async function getReport(q: Queryable, date: string): Promise<StoredReport | null> {
  const { rows } = await q.query('SELECT * FROM lunch_context WHERE service_date = $1', [date]);
  const r = rows[0];
  if (!r) return null;
  return {
    calendar: r.calendar,
    events: r.events,
    stay: r.stay,
    homeDistance: r.home_distance,
    nearWork: r.near_work,
    raining: r.raining,
    areaHint: r.area_hint ?? undefined,
    receivedAt: r.received_at,
  };
}

// ---------- 判定の記録 ----------

export type CheckResult = 'suggested' | 'no_shops' | 'not_met' | 'missed';
export interface LunchCheck {
  slot: number;
  checkTime: string;
  checkedAt: string;
  result: CheckResult;
  reason?: string;
}

export async function listChecks(q: Queryable, date: string): Promise<LunchCheck[]> {
  const { rows } = await q.query('SELECT * FROM lunch_checks WHERE service_date = $1 ORDER BY checked_at, slot', [date]);
  return rows.map((r) => ({
    slot: r.slot,
    checkTime: r.check_time,
    checkedAt: (r.checked_at as Date).toISOString(),
    result: r.result,
    reason: r.reason ?? undefined,
  }));
}

/** 判定を記録する。同じ回がすでにあれば false（別のプロセスが先に判定した） */
export async function insertCheck(
  q: Queryable,
  date: string,
  c: { slot: number; checkTime: string; result: CheckResult; reason?: string },
  at: Date,
): Promise<boolean> {
  const { rowCount } = await q.query(
    `INSERT INTO lunch_checks (service_date, slot, check_time, checked_at, result, reason)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [date, c.slot, c.checkTime, at, c.result, c.reason ?? null],
  );
  return (rowCount ?? 0) > 0;
}

// ---------- 提案と反応 ----------

export interface StoredLunch {
  date: string;
  shops: Shop[];
  chosenShopId?: string;
  reaction: LunchReaction;
  source: 'auto' | 'manual';
  notificationId?: string;
  notificationStatus?: NotificationStatus;
  notificationSentAt?: string;
  notificationSkipReason?: string;
  freeFrom?: string;
  freeTo?: string;
  raining: boolean;
  nextEvent?: LunchContext['nextEvent'];
  continueAsked: boolean;
  continueAnswer?: LunchContinueAnswer | 'auto_twice_weekly';
  reactedAt?: string;
  followupDone: boolean;
  createdAt: string;
}

const SELECT_LUNCH = `SELECT l.*, n.status AS n_status, n.sent_at AS n_sent_at, n.skip_reason AS n_skip_reason
  FROM lunch_records l LEFT JOIN notifications n ON n.id = l.notification_id`;

function toLunch(r: Record<string, any>): StoredLunch {
  return {
    date: r.service_date,
    shops: r.shops,
    chosenShopId: r.chosen_shop_id ?? undefined,
    reaction: r.reaction,
    source: r.source,
    notificationId: r.notification_id ?? undefined,
    notificationStatus: r.n_status ?? undefined,
    notificationSentAt: r.n_sent_at ? (r.n_sent_at as Date).toISOString() : undefined,
    notificationSkipReason: r.n_skip_reason ?? undefined,
    freeFrom: r.free_from ?? undefined,
    freeTo: r.free_to ?? undefined,
    raining: r.raining,
    nextEvent: r.next_event ?? undefined,
    continueAsked: r.continue_asked,
    continueAnswer: r.continue_answer ?? undefined,
    reactedAt: r.reacted_at ? (r.reacted_at as Date).toISOString() : undefined,
    followupDone: r.followup_done,
    createdAt: (r.created_at as Date).toISOString(),
  };
}

export async function getLunch(q: Queryable, date: string, forUpdate = false): Promise<StoredLunch | null> {
  const { rows } = await q.query(
    forUpdate
      ? `${SELECT_LUNCH} WHERE l.service_date = $1 FOR UPDATE OF l`
      : `${SELECT_LUNCH} WHERE l.service_date = $1`,
    [date],
  );
  return rows[0] ? toLunch(rows[0]) : null;
}

/** fromDate 以降（beforeDate より前）の記録。新しい順 */
export async function listLunches(q: Queryable, fromDate: string, beforeDate?: string): Promise<StoredLunch[]> {
  const { rows } = await q.query(
    `${SELECT_LUNCH} WHERE l.service_date >= $1 AND ($2::date IS NULL OR l.service_date < $2)
     ORDER BY l.service_date DESC`,
    [fromDate, beforeDate ?? null],
  );
  return rows.map(toLunch);
}

/** 通知で届けた自動の提案（「続けますか？」の判定に使う）。新しい順 */
export async function listDeliveredSuggestions(q: Queryable, beforeDate: string, limit = 10): Promise<StoredLunch[]> {
  const { rows } = await q.query(
    `${SELECT_LUNCH} WHERE l.service_date < $1 AND l.source = 'auto' AND jsonb_array_length(l.shops) > 0 AND n.status = 'sent'
     ORDER BY l.service_date DESC LIMIT $2`,
    [beforeDate, limit],
  );
  return rows.map(toLunch);
}

export interface NewLunch {
  date: string;
  shops: Shop[];
  source: 'auto' | 'manual';
  reaction?: LunchReaction;
  notificationId?: string;
  freeFrom?: string;
  freeTo?: string;
  raining: boolean;
  nextEvent?: LunchContext['nextEvent'];
  continueAsked?: boolean;
}

export async function insertLunch(q: Queryable, l: NewLunch, at: Date): Promise<void> {
  await q.query(
    `INSERT INTO lunch_records (service_date, shops, reaction, source, notification_id, free_from, free_to, raining,
       next_event, continue_asked, created_at, followup_done)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      l.date, JSON.stringify(l.shops), l.reaction ?? 'none', l.source, l.notificationId ?? null, l.freeFrom ?? null,
      l.freeTo ?? null, l.raining, l.nextEvent ? JSON.stringify(l.nextEvent) : null, !!l.continueAsked, at,
      // 手動で探した記録と、店が無かった日は、反応なしの見張りをしない
      l.source === 'manual' || l.shops.length === 0,
    ],
  );
}

export async function updateLunchShops(q: Queryable, date: string, shops: Shop[]): Promise<void> {
  await q.query('UPDATE lunch_records SET shops = $2 WHERE service_date = $1', [date, JSON.stringify(shops)]);
}

export async function setReaction(q: Queryable, date: string, reaction: LunchReaction, chosenShopId: string | null, at: Date): Promise<void> {
  await q.query(
    'UPDATE lunch_records SET reaction = $2, chosen_shop_id = $3, reacted_at = $4 WHERE service_date = $1',
    [date, reaction, chosenShopId, at],
  );
}

export async function setContinueAnswer(q: Queryable, date: string, answer: StoredLunch['continueAnswer']): Promise<void> {
  await q.query('UPDATE lunch_records SET continue_answer = $2 WHERE service_date = $1', [date, answer]);
}

/** 反応なしの見張りが必要な提案（通知を送ってから minutes 分過ぎたもの） */
export async function listFollowupDue(q: Queryable, before: Date): Promise<StoredLunch[]> {
  const { rows } = await q.query(
    `${SELECT_LUNCH} WHERE NOT l.followup_done AND l.notification_id IS NOT NULL
       AND (n.status IN ('skipped', 'cancelled', 'failed') OR (n.status = 'sent' AND n.sent_at <= $1))
     ORDER BY l.service_date FOR UPDATE OF l SKIP LOCKED`,
    [before],
  );
  return rows.map(toLunch);
}

export async function markFollowupDone(q: Queryable, date: string): Promise<void> {
  await q.query('UPDATE lunch_records SET followup_done = true WHERE service_date = $1', [date]);
}

// ---------- 「この店は出さない」 ----------

export async function blockShop(q: Queryable, s: { id: string; name: string; genre?: string }): Promise<void> {
  await q.query(
    `INSERT INTO lunch_blocked_shops (shop_id, name, genre) VALUES ($1,$2,$3)
     ON CONFLICT (shop_id) DO UPDATE SET name = EXCLUDED.name, genre = EXCLUDED.genre`,
    [s.id, s.name, s.genre ?? null],
  );
}

export async function unblockShop(q: Queryable, id: string): Promise<void> {
  await q.query('DELETE FROM lunch_blocked_shops WHERE shop_id = $1', [id]);
}

export async function listBlockedShops(q: Queryable): Promise<{ id: string; name: string; genre?: string }[]> {
  const { rows } = await q.query('SELECT shop_id, name, genre FROM lunch_blocked_shops ORDER BY blocked_at DESC');
  return rows.map((r) => ({ id: r.shop_id, name: r.name, genre: r.genre ?? undefined }));
}
