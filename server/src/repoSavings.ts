// 52週貯金チャレンジのデータアクセス（savings_challenges / savings_entries と、貯金の通知）
import {
  parseSavingsNotificationId,
  type OwnedItem,
  type PetState,
  type SavingsChallenge,
  type SavingsChallengeStatus,
  type SavingsEntry,
  type SavingsEntryStatus,
  type SavingsMode,
} from '@life-support/shared';
import type { Queryable } from './db';

interface ChallengeRow {
  id: string;
  mode: SavingsMode;
  base_amount: number;
  weekday: number;
  notify_time: string;
  started_on: string;
  status: SavingsChallengeStatus;
  created_at: Date;
  ended_at: Date | null;
}

function toChallenge(r: ChallengeRow): SavingsChallenge {
  return {
    id: String(r.id),
    mode: r.mode,
    baseAmount: r.base_amount,
    weekday: r.weekday,
    notifyTime: r.notify_time,
    startedOn: r.started_on,
    status: r.status,
    createdAt: r.created_at.toISOString(),
    endedAt: r.ended_at?.toISOString(),
  };
}

export async function getActiveChallenge(q: Queryable, forUpdate = false): Promise<SavingsChallenge | null> {
  const { rows } = await q.query<ChallengeRow>(
    `SELECT * FROM savings_challenges WHERE status = 'active'${forUpdate ? ' FOR UPDATE' : ''}`,
  );
  return rows[0] ? toChallenge(rows[0]) : null;
}

export async function getChallenge(q: Queryable, id: string, forUpdate = false): Promise<SavingsChallenge | null> {
  if (!/^\d+$/.test(id)) return null;
  const { rows } = await q.query<ChallengeRow>(
    `SELECT * FROM savings_challenges WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [id],
  );
  return rows[0] ? toChallenge(rows[0]) : null;
}

/** 終わったチャレンジ（新しい順） */
export async function listEndedChallenges(q: Queryable, limit = 5): Promise<SavingsChallenge[]> {
  const { rows } = await q.query<ChallengeRow>(
    `SELECT * FROM savings_challenges WHERE status <> 'active' ORDER BY ended_at DESC NULLS LAST, id DESC LIMIT $1`,
    [limit],
  );
  return rows.map(toChallenge);
}

export interface NewChallenge {
  mode: SavingsMode;
  baseAmount: number;
  weekday: number;
  notifyTime: string;
  startedOn: string;
}

/** 実施中がすでにあれば、一意制約違反（23505）になる */
export async function insertChallenge(q: Queryable, c: NewChallenge, at: Date): Promise<SavingsChallenge> {
  const { rows } = await q.query<ChallengeRow>(
    `INSERT INTO savings_challenges (mode, base_amount, weekday, notify_time, started_on, created_at)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [c.mode, c.baseAmount, c.weekday, c.notifyTime, c.startedOn, at],
  );
  return toChallenge(rows[0]);
}

export async function updateSchedule(
  q: Queryable,
  id: string,
  s: { weekday: number; notifyTime: string; startedOn: string },
): Promise<void> {
  await q.query(
    'UPDATE savings_challenges SET weekday = $2, notify_time = $3, started_on = $4 WHERE id = $1',
    [id, s.weekday, s.notifyTime, s.startedOn],
  );
}

export async function endChallenge(q: Queryable, id: string, status: Exclude<SavingsChallengeStatus, 'active'>, at: Date): Promise<void> {
  await q.query('UPDATE savings_challenges SET status = $2, ended_at = $3 WHERE id = $1', [id, status, at]);
}

// ---------- 記録 ----------

export async function listEntries(q: Queryable, challengeId: string): Promise<SavingsEntry[]> {
  const { rows } = await q.query<{ week_no: number; status: SavingsEntryStatus; recorded_at: Date }>(
    'SELECT week_no, status, recorded_at FROM savings_entries WHERE challenge_id = $1 ORDER BY week_no',
    [challengeId],
  );
  return rows.map((r) => ({ weekNo: r.week_no, status: r.status, recordedAt: r.recorded_at.toISOString() }));
}

export async function upsertEntry(q: Queryable, challengeId: string, weekNo: number, status: SavingsEntryStatus, at: Date): Promise<void> {
  await q.query(
    `INSERT INTO savings_entries (challenge_id, week_no, status, recorded_at) VALUES ($1,$2,$3,$4)
     ON CONFLICT (challenge_id, week_no) DO UPDATE SET status = EXCLUDED.status, recorded_at = EXCLUDED.recorded_at`,
    [challengeId, weekNo, status, at],
  );
}

export async function deleteEntry(q: Queryable, challengeId: string, weekNo: number): Promise<void> {
  await q.query('DELETE FROM savings_entries WHERE challenge_id = $1 AND week_no = $2', [challengeId, weekNo]);
}

export async function getEntry(q: Queryable, challengeId: string, weekNo: number): Promise<SavingsEntryStatus | null> {
  const { rows } = await q.query<{ status: SavingsEntryStatus }>(
    'SELECT status FROM savings_entries WHERE challenge_id = $1 AND week_no = $2',
    [challengeId, weekNo],
  );
  return rows[0]?.status ?? null;
}

// ---------- 貯金の通知（週次・フォロー） ----------

export interface SavingsReminderRow {
  id: string;
  status: string;
  scheduledAt: Date;
  jobId: string | null;
}

/** 予約中（未送信）の週次・フォロー */
export async function listScheduledReminders(q: Queryable): Promise<SavingsReminderRow[]> {
  const { rows } = await q.query<{ id: string; status: string; scheduled_at: Date; job_id: string | null }>(
    `SELECT id, status, scheduled_at, job_id FROM notifications
     WHERE kind IN ('savings_weekly', 'savings_followup') AND status = 'scheduled' FOR UPDATE`,
  );
  return rows.map((r) => ({ id: r.id, status: r.status, scheduledAt: r.scheduled_at, jobId: r.job_id }));
}

export async function getReminder(q: Queryable, id: string): Promise<SavingsReminderRow | null> {
  const { rows } = await q.query<{ id: string; status: string; scheduled_at: Date; job_id: string | null }>(
    'SELECT id, status, scheduled_at, job_id FROM notifications WHERE id = $1 FOR UPDATE',
    [id],
  );
  const r = rows[0];
  return r ? { id: r.id, status: r.status, scheduledAt: r.scheduled_at, jobId: r.job_id } : null;
}

/** 取り消した予約を、もう一度予約に戻す（記録の取り消しで、またフォローが要るようになったとき） */
export async function reviveNotification(q: Queryable, id: string, at: Date, serviceDate: string, payload: unknown): Promise<void> {
  await q.query(
    `UPDATE notifications SET status = 'scheduled', scheduled_at = $2, service_date = $3, payload = $4,
       skip_reason = NULL, sent_at = NULL, job_id = NULL WHERE id = $1 AND status = 'cancelled'`,
    [id, at, serviceDate, payload],
  );
}

/** 予約時刻を変える（曜日・時刻の変更）。1日の上限は送る日で数えるので、日付も合わせて変える */
export async function rescheduleReminder(q: Queryable, id: string, at: Date, serviceDate: string, payload: unknown): Promise<void> {
  await q.query(
    `UPDATE notifications SET scheduled_at = $2, service_date = $3, payload = $4 WHERE id = $1 AND status = 'scheduled'`,
    [id, at, serviceDate, payload],
  );
}

/**
 * 送信直前の確認：週次・フォローが今も必要か。要らなければ理由を返す
 * （チャレンジが終わった・その週を記録済み。予約を取り消し損ねても送らないための保険）
 */
export async function reminderObsoleteReason(q: Queryable, notificationId: string): Promise<string | null> {
  const m = parseSavingsNotificationId(notificationId);
  if (!m) return null;
  const c = await getChallenge(q, m.challengeId);
  if (!c || c.status !== 'active') return 'チャレンジが実施中ではない';
  if (await getEntry(q, m.challengeId, m.weekNo)) return 'その週は記録済み';
  return null;
}

export async function cancelReminder(q: Queryable, id: string, reason: string): Promise<void> {
  await q.query(`UPDATE notifications SET status = 'cancelled', skip_reason = $2 WHERE id = $1 AND status = 'scheduled'`, [id, reason]);
}

// ---------- キャラ（ゲーム層） ----------

export async function getPet(q: Queryable, challengeId: string, forUpdate = false): Promise<PetState | null> {
  const { rows } = await q.query<{ name: string; pat_count: number; last_patted_on: string | null }>(
    `SELECT name, pat_count, last_patted_on FROM savings_pets WHERE challenge_id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [challengeId],
  );
  const r = rows[0];
  if (!r) return null;
  return { name: r.name, patCount: r.pat_count, lastPattedOn: r.last_patted_on, items: await listPetItems(q, challengeId) };
}

/** キャラがいなければ作る（マイグレーション前のチャレンジや、作り損ねた場合の保険） */
export async function ensurePet(q: Queryable, challengeId: string, name?: string): Promise<void> {
  await q.query(
    `INSERT INTO savings_pets (challenge_id, name) VALUES ($1, COALESCE($2, 'こがねまる')) ON CONFLICT (challenge_id) DO NOTHING`,
    [challengeId, name ?? null],
  );
}

export async function renamePet(q: Queryable, challengeId: string, name: string): Promise<void> {
  await q.query('UPDATE savings_pets SET name = $2 WHERE challenge_id = $1', [challengeId, name]);
}

export async function recordPat(q: Queryable, challengeId: string, day: string): Promise<void> {
  await q.query(
    'UPDATE savings_pets SET pat_count = pat_count + 1, last_patted_on = $2 WHERE challenge_id = $1',
    [challengeId, day],
  );
}

export async function listPetItems(q: Queryable, challengeId: string): Promise<OwnedItem[]> {
  const { rows } = await q.query<{ item_id: string; price: number; equipped: boolean; acquired_at: Date }>(
    'SELECT item_id, price, equipped, acquired_at FROM savings_pet_items WHERE challenge_id = $1 ORDER BY acquired_at, item_id',
    [challengeId],
  );
  return rows.map((r) => ({ itemId: r.item_id, price: r.price, equipped: r.equipped, acquiredAt: r.acquired_at.toISOString() }));
}

export async function insertPetItem(q: Queryable, challengeId: string, itemId: string, price: number, at: Date): Promise<void> {
  await q.query(
    'INSERT INTO savings_pet_items (challenge_id, item_id, price, acquired_at) VALUES ($1,$2,$3,$4)',
    [challengeId, itemId, price, at],
  );
}

export async function setPetItemsEquipped(q: Queryable, challengeId: string, items: OwnedItem[]): Promise<void> {
  for (const i of items) {
    await q.query('UPDATE savings_pet_items SET equipped = $3 WHERE challenge_id = $1 AND item_id = $2', [challengeId, i.itemId, i.equipped]);
  }
}

/** これまでのすべてのチャレンジ（ずかん用。新しい順） */
export async function listAllChallenges(q: Queryable): Promise<SavingsChallenge[]> {
  const { rows } = await q.query<ChallengeRow>('SELECT * FROM savings_challenges ORDER BY id DESC');
  return rows.map(toChallenge);
}

/** これまでに手に入れたアイテムの ID（チャレンジをまたいで） */
export async function listAllItemIds(q: Queryable): Promise<string[]> {
  const { rows } = await q.query<{ item_id: string }>('SELECT DISTINCT item_id FROM savings_pet_items ORDER BY item_id');
  return rows.map((r) => r.item_id);
}
