// データアクセス。SQL はここに集め、行 ⇔ 共有パッケージの型の変換もここで行う
import {
  nowHHMM,
  type AgentStatus,
  type AppSettings,
  type DayOff,
  type DayOffScope,
  type FeedbackReason,
  type NotificationKind,
  type NotificationStatus,
  type Priority,
  type RenderedNotification,
  type ScheduledNotification,
  type TripFeedback,
  type TripPlan,
  type TripState,
} from '@life-support/shared';
import type { Queryable } from './db';

export type { NotificationStatus };

// ---------- 設定 ----------

export async function getSettings(q: Queryable, defaults: AppSettings): Promise<AppSettings> {
  const { rows } = await q.query('SELECT data FROM settings WHERE id = 1');
  if (rows[0]) return { ...defaults, ...rows[0].data };
  await q.query('INSERT INTO settings (id, data) VALUES (1, $1) ON CONFLICT (id) DO NOTHING', [defaults]);
  return defaults;
}

export async function saveSettings(q: Queryable, s: AppSettings): Promise<void> {
  await q.query(
    `INSERT INTO settings (id, data, updated_at) VALUES (1, $1, now())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [s],
  );
}

// ---------- 移動プラン ----------

interface TripRow {
  trip_id: string;
  service_date: string;
  legs: TripPlan['legs'];
  transfers: TripPlan['transfers'];
  destination: TripPlan['destination'];
  delay_min: number;
  state: TripState;
  alighting_notify: boolean;
  notify_before_min: number;
  registered_at: Date;
  registered_during_day_off: boolean;
  last_correction_at: Date | null;
  corrected_by_location: boolean;
  feedback_value: TripFeedback['value'] | null;
  feedback_reason: FeedbackReason | null;
}

export interface StoredTrip extends TripPlan {
  lastCorrectionAt?: string;
  correctedByLocation: boolean;
}

function toTrip(r: TripRow): StoredTrip {
  return {
    tripId: r.trip_id,
    date: r.service_date,
    legs: r.legs,
    transfers: r.transfers,
    destination: r.destination,
    delayMin: r.delay_min,
    state: r.state,
    alightingNotify: r.alighting_notify,
    notifyBeforeMin: r.notify_before_min,
    registeredAt: r.registered_at.toISOString(),
    registeredDuringDayOff: r.registered_during_day_off,
    feedback: r.feedback_value ? { value: r.feedback_value, reason: r.feedback_reason ?? undefined } : undefined,
    lastCorrectionAt: r.last_correction_at?.toISOString(),
    correctedByLocation: r.corrected_by_location,
  };
}

export async function insertTrip(q: Queryable, t: TripPlan, departsAt: Date, arrivesAt: Date): Promise<void> {
  await q.query(
    `INSERT INTO trips (trip_id, service_date, legs, transfers, destination, delay_min, state,
       alighting_notify, notify_before_min, departs_at, arrives_at, registered_at, registered_during_day_off)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      t.tripId, t.date, JSON.stringify(t.legs), JSON.stringify(t.transfers), JSON.stringify(t.destination),
      t.delayMin, t.state, t.alightingNotify, t.notifyBeforeMin, departsAt, arrivesAt, t.registeredAt,
      t.registeredDuringDayOff,
    ],
  );
}

export async function getTrip(q: Queryable, tripId: string, forUpdate = false): Promise<StoredTrip | null> {
  const { rows } = await q.query<TripRow>(`SELECT * FROM trips WHERE trip_id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [tripId]);
  return rows[0] ? toTrip(rows[0]) : null;
}

export async function listTripsByDate(q: Queryable, date: string): Promise<StoredTrip[]> {
  const { rows } = await q.query<TripRow>('SELECT * FROM trips WHERE service_date = $1 ORDER BY departs_at', [date]);
  return rows.map(toTrip);
}

export async function listTripsSince(q: Queryable, fromDate: string, beforeDate?: string): Promise<StoredTrip[]> {
  const { rows } = await q.query<TripRow>(
    `SELECT * FROM trips WHERE service_date >= $1 AND ($2::date IS NULL OR service_date < $2)
     ORDER BY departs_at DESC`,
    [fromDate, beforeDate ?? null],
  );
  return rows.map(toTrip);
}

export async function updateTripDelay(q: Queryable, tripId: string, delayMin: number, at: Date, byLocation: boolean): Promise<void> {
  await q.query(
    'UPDATE trips SET delay_min = $2, last_correction_at = $3, corrected_by_location = $4 WHERE trip_id = $1',
    [tripId, delayMin, at, byLocation],
  );
}

export async function touchTripCorrection(q: Queryable, tripId: string, at: Date, byLocation: boolean): Promise<void> {
  await q.query('UPDATE trips SET last_correction_at = $2, corrected_by_location = $3 WHERE trip_id = $1', [tripId, at, byLocation]);
}

export async function stopTrip(q: Queryable, tripId: string, at: Date): Promise<void> {
  await q.query(`UPDATE trips SET state = 'stopped', stopped_at = $2 WHERE trip_id = $1`, [tripId, at]);
}

export async function setTripFeedback(q: Queryable, tripId: string, fb: TripFeedback): Promise<boolean> {
  const { rowCount } = await q.query(
    'UPDATE trips SET feedback_value = $2, feedback_reason = $3 WHERE trip_id = $1',
    [tripId, fb.value, fb.value === 'off' ? (fb.reason ?? null) : null],
  );
  return (rowCount ?? 0) > 0;
}

// ---------- 通知 ----------


interface NotificationRow {
  id: string;
  trip_id: string | null;
  kind: NotificationKind;
  priority: Priority;
  station: string | null;
  service_date: string;
  scheduled_at: Date;
  status: NotificationStatus;
  sent_at: Date | null;
  skip_reason: string | null;
  delay_min: number | null;
  payload: RenderedNotification;
  job_id: string | null;
}

/** API で返す通知。Web の ScheduledNotification に、状態と ISO 時刻を足したもの */
export interface StoredNotification extends ScheduledNotification {
  priority: Priority;
  serviceDate: string;
  status: NotificationStatus;
  skipReason?: string;
  scheduledAtIso: string;
  sentAtIso?: string;
  jobId?: string;
}

function toNotification(r: NotificationRow): StoredNotification {
  return {
    id: r.id,
    tripId: r.trip_id ?? undefined,
    kind: r.kind,
    station: r.station ?? undefined,
    scheduledAt: nowHHMM(r.scheduled_at),
    sentAt: r.sent_at ? nowHHMM(r.sent_at) : undefined,
    rendered: r.payload,
    priority: r.priority,
    serviceDate: r.service_date,
    status: r.status,
    skipReason: r.skip_reason ?? undefined,
    scheduledAtIso: r.scheduled_at.toISOString(),
    sentAtIso: r.sent_at?.toISOString(),
    jobId: r.job_id ?? undefined,
  };
}

export interface NewNotification {
  id: string;
  tripId?: string;
  kind: NotificationKind;
  priority: Priority;
  station?: string;
  serviceDate: string;
  scheduledAt: Date;
  payload: RenderedNotification;
  status?: NotificationStatus;
  skipReason?: string;
}

export async function insertNotification(q: Queryable, n: NewNotification): Promise<void> {
  await q.query(
    `INSERT INTO notifications (id, trip_id, kind, priority, station, service_date, scheduled_at, payload, status, skip_reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [n.id, n.tripId ?? null, n.kind, n.priority, n.station ?? null, n.serviceDate, n.scheduledAt, n.payload,
      n.status ?? 'scheduled', n.skipReason ?? null],
  );
}

/** 同じIDがすでにあれば何もしない（一度だけ送る通知用）。入れたら true */
export async function insertNotificationIfAbsent(q: Queryable, n: NewNotification): Promise<boolean> {
  const { rowCount } = await q.query(
    `INSERT INTO notifications (id, trip_id, kind, priority, station, service_date, scheduled_at, payload, status, skip_reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
    [n.id, n.tripId ?? null, n.kind, n.priority, n.station ?? null, n.serviceDate, n.scheduledAt, n.payload,
      n.status ?? 'scheduled', n.skipReason ?? null],
  );
  return (rowCount ?? 0) > 0;
}

export async function getNotification(q: Queryable, id: string, forUpdate = false): Promise<StoredNotification | null> {
  const { rows } = await q.query<NotificationRow>(`SELECT * FROM notifications WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [id]);
  return rows[0] ? toNotification(rows[0]) : null;
}

export async function listNotificationsByTrip(q: Queryable, tripId: string): Promise<StoredNotification[]> {
  const { rows } = await q.query<NotificationRow>(
    'SELECT * FROM notifications WHERE trip_id = $1 ORDER BY scheduled_at, id',
    [tripId],
  );
  return rows.map(toNotification);
}

export async function listNotificationsByTrips(q: Queryable, tripIds: string[]): Promise<StoredNotification[]> {
  if (!tripIds.length) return [];
  const { rows } = await q.query<NotificationRow>(
    'SELECT * FROM notifications WHERE trip_id = ANY($1) ORDER BY scheduled_at, id',
    [tripIds],
  );
  return rows.map(toNotification);
}

export async function listScheduledWithoutJob(q: Queryable): Promise<StoredNotification[]> {
  const { rows } = await q.query<NotificationRow>(
    `SELECT * FROM notifications WHERE status = 'scheduled' AND job_id IS NULL ORDER BY scheduled_at`,
  );
  return rows.map(toNotification);
}

export async function setNotificationJob(q: Queryable, id: string, jobId: string | null): Promise<void> {
  await q.query('UPDATE notifications SET job_id = $2 WHERE id = $1', [id, jobId]);
}

export async function rescheduleNotification(q: Queryable, id: string, at: Date, payload: RenderedNotification): Promise<void> {
  await q.query(
    `UPDATE notifications SET scheduled_at = $2, payload = $3 WHERE id = $1 AND status = 'scheduled'`,
    [id, at, payload],
  );
}

export async function finishNotification(
  q: Queryable,
  id: string,
  status: Exclude<NotificationStatus, 'scheduled'>,
  at: Date,
  opts: { reason?: string; delayMin?: number } = {},
): Promise<void> {
  await q.query(
    `UPDATE notifications SET status = $2, sent_at = CASE WHEN $2 = 'sent' THEN $3::timestamptz ELSE sent_at END,
       skip_reason = $4, delay_min = $5 WHERE id = $1`,
    [id, status, at, opts.reason ?? null, opts.delayMin ?? null],
  );
}

/** 指定した移動の未送信の通知を取り消し、取り消したジョブIDを返す */
export async function cancelPendingForTrip(q: Queryable, tripId: string, reason: string): Promise<string[]> {
  const { rows } = await q.query<{ job_id: string | null }>(
    `UPDATE notifications SET status = 'cancelled', skip_reason = $2
     WHERE trip_id = $1 AND status = 'scheduled' RETURNING job_id`,
    [tripId, reason],
  );
  return rows.map((r) => r.job_id).filter((j): j is string => !!j);
}

/** 1日の上限に数える通知（優先度2・3）の送信数 */
export async function countSentPriority23(q: Queryable, serviceDate: string): Promise<number> {
  const { rows } = await q.query<{ n: string }>(
    `SELECT count(*) AS n FROM notifications WHERE service_date = $1 AND status = 'sent' AND priority >= 2`,
    [serviceDate],
  );
  return Number(rows[0].n);
}

// ---------- 今日はお休み ----------

export async function getActiveDayOff(q: Queryable, now: Date): Promise<(DayOff & { source: string }) | null> {
  const { rows } = await q.query<{ scope: DayOffScope; until: Date; source: string }>(
    'SELECT scope, until, source FROM day_off WHERE until > $1 ORDER BY until DESC LIMIT 1',
    [now],
  );
  return rows[0] ? { scope: rows[0].scope, until: rows[0].until.toISOString(), source: rows[0].source } : null;
}

export async function setDayOff(q: Queryable, serviceDate: string, scope: DayOffScope, until: Date, source: 'web' | 'agent'): Promise<void> {
  await q.query(
    `INSERT INTO day_off (service_date, scope, until, source, set_at) VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (service_date) DO UPDATE SET scope = EXCLUDED.scope, until = EXCLUDED.until, source = EXCLUDED.source, set_at = now()`,
    [serviceDate, scope, until, source],
  );
}

export async function clearDayOff(q: Queryable, serviceDate: string): Promise<void> {
  await q.query('DELETE FROM day_off WHERE service_date = $1', [serviceDate]);
}

// ---------- Web Push の購読 ----------

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export async function upsertSubscription(q: Queryable, s: Subscription, userAgent?: string): Promise<void> {
  await q.query(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent) VALUES ($1,$2,$3,$4)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
       user_agent = EXCLUDED.user_agent, failure_count = 0`,
    [s.endpoint, s.keys.p256dh, s.keys.auth, userAgent ?? null],
  );
}

export async function deleteSubscription(q: Queryable, endpoint: string): Promise<void> {
  await q.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
}

export async function listSubscriptions(q: Queryable): Promise<Subscription[]> {
  const { rows } = await q.query<{ endpoint: string; p256dh: string; auth: string }>(
    'SELECT endpoint, p256dh, auth FROM push_subscriptions ORDER BY created_at',
  );
  return rows.map((r) => ({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }));
}

export async function markSubscriptionResult(q: Queryable, endpoint: string, ok: boolean): Promise<void> {
  await q.query(
    ok
      ? 'UPDATE push_subscriptions SET last_success_at = now(), failure_count = 0 WHERE endpoint = $1'
      : 'UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE endpoint = $1',
    [endpoint],
  );
}

// ---------- 相方エージェント ----------

export async function upsertAgentStatus(q: Queryable, s: Pick<AgentStatus, 'location' | 'calendar'>, at: Date): Promise<void> {
  await q.query(
    `INSERT INTO agent_status (id, location, calendar, last_seen_at) VALUES (1,$1,$2,$3)
     ON CONFLICT (id) DO UPDATE SET location = EXCLUDED.location, calendar = EXCLUDED.calendar, last_seen_at = EXCLUDED.last_seen_at`,
    [s.location, s.calendar, at],
  );
}

/** 最後の連絡から staleMinutes 以上たっていたら「未連携」とみなす */
export async function getAgentStatus(q: Queryable, now: Date, staleMinutes = 15): Promise<AgentStatus> {
  const { rows } = await q.query<{ location: AgentStatus['location']; calendar: AgentStatus['calendar']; last_seen_at: Date | null }>(
    'SELECT location, calendar, last_seen_at FROM agent_status WHERE id = 1',
  );
  const r = rows[0];
  if (!r || !r.last_seen_at) return { connected: false, location: 'unknown', calendar: 'unknown' };
  const connected = now.getTime() - r.last_seen_at.getTime() < staleMinutes * 60_000;
  return { connected, location: r.location, calendar: r.calendar, lastSeen: nowHHMM(r.last_seen_at) };
}
