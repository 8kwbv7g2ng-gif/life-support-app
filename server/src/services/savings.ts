// 52週貯金チャレンジ（docs/savings-challenge-design.md）
// - 計算（金額・週番号・集計・節目・予約する通知）は共有パッケージの純粋関数（packages/shared/src/savings.ts）
// - 週次リマインドと未記録フォローは、既存の通知スケジューラに予約する。予約は常に「次の1件ずつ」で、
//   開始・記録・設定変更・送信のたびに作り直す（syncReminders）。IDは週と種類で決まるので重複しない
// - 送信直前の判定（優先度3・静かな時間帯・1日の上限・今日はお休み）は NotificationService.deliver が行う
// - 節目・完走は、記録 API の中で判定してすぐに送る（今日はお休みの対象外）
// - ゲーム層（docs/savings-game-layer-design.md）：キャラ（savings_pets）となでる・アイテム。
//   ステージ・分岐・なかよし度・ポイントは記録から共有の純粋関数（savingsGame.ts）で計算する
import type pg from 'pg';
import {
  PET_DEFAULT_NAME,
  albumEntry,
  amountForWeek,
  applyEquip,
  buildZukan,
  canPat,
  itemAvailability,
  itemById,
  petView,
  pointsEarned,
  recordEffects,
  canRecordWeek,
  firstSavingsDate,
  newMilestones,
  plannedSavingsNotifications,
  priorityOf,
  savingsComplete,
  savingsFollowup,
  savingsMilestone,
  savingsView,
  savingsWeekly,
  serviceDate,
  shiftStartForWeekday,
  summarize,
  type PetState,
  type PetView,
  type RenderedNotification,
  type SavingsChallenge,
  type SavingsEntryStatus,
  type SavingsMilestone,
  type SavingsMode,
  type SavingsStart,
  type SavingsView,
  type Zukan,
} from '@life-support/shared';
import { withTx } from '../db';
import { HttpError } from '../errors';
import * as repo from '../repo';
import * as rs from '../repoSavings';
import type { Clock, DeliveryOutcome, NotificationService } from './notifications';

export interface SavingsDeps {
  pool: pg.Pool;
  notifications: NotificationService;
  clock: Clock;
  log?: (msg: string) => void;
}

export interface SavingsStartInput {
  mode: SavingsMode;
  baseAmount: number;
  weekday: number;
  notifyTime: string;
  start: SavingsStart;
}

export interface EndedChallenge {
  id: string;
  mode: SavingsMode;
  baseAmount: number;
  status: SavingsChallenge['status'];
  startedOn: string;
  endedAt?: string;
  total: number;
  doneWeeks: number;
}

/** GET /api/savings/current */
export interface SavingsCurrent {
  /** 実施中のチャレンジ（なければ null） */
  current: SavingsView | null;
  /** 予約中の通知（次の週次・フォロー） */
  upcoming: { kind: 'savings_weekly' | 'savings_followup'; weekNo: number; at: string }[];
  /** 終わったチャレンジ（新しい順・最大3件） */
  ended: EndedChallenge[];
  /** 実施中のチャレンジのキャラ（ゲーム層） */
  pet: PetView | null;
}

/** 記録の演出（ごはん・進化） */
export type RecordEffects = ReturnType<typeof recordEffects>;

export interface Celebration {
  kind: 'savings_milestone' | 'savings_complete';
  milestone?: SavingsMilestone;
  rendered: RenderedNotification;
  delivery: DeliveryOutcome;
}

const SAVINGS_LOCK = 727003;
/** 送信ジョブ待ちとみなす時間（これを過ぎたものは送信側でも古いとして送らない） */
const DUE_GRACE_MS = 10 * 60_000;

type Jobs = { enqueue: { id: string; at: Date }[]; requeue: { id: string; at: Date; oldJobId?: string }[]; cancel: string[] };
const noJobs = (): Jobs => ({ enqueue: [], requeue: [], cancel: [] });

export class SavingsService {
  constructor(private readonly d: SavingsDeps) {}

  private log(msg: string) {
    (this.d.log ?? console.log)(`[savings] ${msg}`);
  }

  async current(): Promise<SavingsCurrent> {
    const now = this.d.clock();
    const pool = this.d.pool;
    const [c, endedRows] = await Promise.all([rs.getActiveChallenge(pool), rs.listEndedChallenges(pool, 3)]);
    const ended = await Promise.all(
      endedRows.map(async (e) => {
        const s = summarize(e, await rs.listEntries(pool, e.id));
        return { id: e.id, mode: e.mode, baseAmount: e.baseAmount, status: e.status, startedOn: e.startedOn, endedAt: e.endedAt, total: s.total, doneWeeks: s.doneWeeks };
      }),
    );
    if (!c) return { current: null, upcoming: [], ended, pet: null };
    const entries = await rs.listEntries(pool, c.id);
    const today = serviceDate(now);
    const view = savingsView(c, entries, today);
    const pet = (await rs.getPet(pool, c.id)) ?? defaultPet();
    return {
      current: view,
      upcoming: plannedSavingsNotifications(c, entries, now).map((p) => ({ kind: p.kind, weekNo: p.weekNo, at: p.at.toISOString() })),
      ended,
      pet: petView(c, entries, pet, today, view.summary),
    };
  }

  /** 開始。実施中がすでにあれば 409 */
  async start(input: SavingsStartInput): Promise<SavingsCurrent> {
    const now = this.d.clock();
    await this.tx(async (c) => {
      if (await rs.getActiveChallenge(c)) throw alreadyActive();
      const first = firstSavingsDate(serviceDate(now), input.weekday, input.start);
      try {
        const ch = await rs.insertChallenge(c, { ...input, ...first }, now);
        await rs.ensurePet(c, ch.id);
        this.log(`開始 ${ch.id}: ${ch.mode} ${ch.baseAmount}円 第1週 ${ch.startedOn}`);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw alreadyActive();
        throw e;
      }
    });
    return this.current();
  }

  /** 実施中の曜日・通知時刻を変える。予約済みの通知も作り直す */
  async update(id: string, patch: { weekday?: number; notifyTime?: string }): Promise<SavingsCurrent> {
    await this.tx(async (c) => {
      const ch = await this.activeById(c, id);
      const weekday = patch.weekday ?? ch.weekday;
      const startedOn = weekday === ch.weekday ? ch.startedOn : shiftStartForWeekday(ch.startedOn, weekday);
      await rs.updateSchedule(c, ch.id, { weekday, notifyTime: patch.notifyTime ?? ch.notifyTime, startedOn });
    });
    return this.current();
  }

  /** 終了（達成）・中断（やめる）。予約済みの通知は取り消す */
  async end(id: string, status: 'completed' | 'abandoned'): Promise<SavingsCurrent> {
    await this.tx(async (c) => {
      const ch = await this.activeById(c, id);
      await rs.endChallenge(c, ch.id, status, this.d.clock());
      this.log(`${status === 'completed' ? '終了' : '中断'} ${ch.id}`);
    });
    return this.current();
  }

  /** リセット（最初から）：今のチャレンジを中断扱いにして、同じ方式・基本額・曜日・時刻で次の貯金曜日から始め直す */
  async reset(id: string): Promise<SavingsCurrent> {
    const now = this.d.clock();
    await this.tx(async (c) => {
      const ch = await this.activeById(c, id);
      await rs.endChallenge(c, ch.id, 'abandoned', now);
      const first = firstSavingsDate(serviceDate(now), ch.weekday, 'next');
      const next = await rs.insertChallenge(c, { mode: ch.mode, baseAmount: ch.baseAmount, notifyTime: ch.notifyTime, ...first }, now);
      // 新しいたまごから。名前は引き継ぐ
      await rs.ensurePet(c, next.id, (await rs.getPet(c, ch.id))?.name);
      this.log(`リセット ${ch.id} → ${next.id}`);
    });
    return this.current();
  }

  /** 週の記録（済・スキップ・取り消し）。節目・完走に届いたら、その場で通知する */
  async record(
    weekNo: number,
    status: SavingsEntryStatus | 'none',
  ): Promise<SavingsCurrent & { celebrations: Celebration[] } & RecordEffects> {
    const now = this.d.clock();
    let effects: RecordEffects = { feed: null, evolution: null };
    const immediate: { id: string; kind: Celebration['kind']; milestone?: SavingsMilestone; rendered: RenderedNotification }[] = [];
    await this.tx(async (c) => {
      const ch = await rs.getActiveChallenge(c, true);
      if (!ch) throw new HttpError(404, 'no_active_challenge', '実施中のチャレンジがありません');
      if (!canRecordWeek(ch, weekNo, serviceDate(now))) {
        throw new HttpError(400, 'future_week', `第${weekNo}週はまだ記録できません`);
      }
      const before = summarize(ch, await rs.listEntries(c, ch.id));
      if (status === 'none') await rs.deleteEntry(c, ch.id, weekNo);
      else await rs.upsertEntry(c, ch.id, weekNo, status, now);
      const after = summarize(ch, await rs.listEntries(c, ch.id));
      effects = recordEffects(ch, weekNo, status, before, after);
      if (status === 'none') return;
      const petName = (await rs.getPet(c, ch.id))?.name;

      // 完走：第52週を記録したとき（一度だけ）
      let completed = false;
      if (weekNo === 52) {
        const rendered = savingsComplete({ total: after.total });
        const id = `savings:${ch.id}:complete`;
        if (await this.insertOnce(c, id, rendered, now)) {
          immediate.push({ id, kind: 'savings_complete', rendered });
          completed = true;
        }
      }
      // 節目：新しく届いたものだけ（取り消して記録し直しても、同じ節目は二度送らない）
      for (const m of newMilestones(before, after)) {
        const rendered = savingsMilestone({ milestone: m, total: after.total, petName });
        const id = `savings:${ch.id}:milestone:${m}`;
        // 完走と 100% が同時なら、完走の通知にまとめる（読み上げが続けて2回鳴らないように）
        const merged = completed && m === 100;
        if (await this.insertOnce(c, id, rendered, now, merged ? '完走の通知にまとめた' : undefined)) {
          if (!merged) immediate.push({ id, kind: 'savings_milestone', milestone: m, rendered });
        }
      }
    });

    const celebrations: Celebration[] = [];
    for (const it of immediate) {
      const delivery = await this.d.notifications.deliver(it.id);
      celebrations.push({ kind: it.kind, milestone: it.milestone, rendered: it.rendered, delivery });
    }
    return { ...(await this.current()), celebrations, ...effects };
  }

  // ---------- キャラ（ゲーム層） ----------

  /** なでる（1日1回・4:00区切り）。今日なでていれば 409 */
  async pat(): Promise<SavingsCurrent> {
    const today = serviceDate(this.d.clock());
    await this.tx(async (c) => {
      const { ch, pet } = await this.activePet(c);
      if (!canPat(pet.lastPattedOn, today)) throw new HttpError(409, 'already_patted', '今日はもうなでました。また明日なでてください');
      await rs.recordPat(c, ch.id, today);
    });
    return this.current();
  }

  async rename(name: string): Promise<SavingsCurrent> {
    await this.tx(async (c) => {
      const { ch } = await this.activePet(c);
      await rs.renamePet(c, ch.id, name);
    });
    return this.current();
  }

  /** アイテムを手に入れる（ポイント交換。限定アイテムは節目に届けば 0P） */
  async buy(itemId: string): Promise<SavingsCurrent> {
    const now = this.d.clock();
    const item = itemById(itemId);
    if (!item) throw new HttpError(404, 'not_found', 'そのアイテムはありません');
    await this.tx(async (c) => {
      const { ch, pet } = await this.activePet(c);
      const entries = await rs.listEntries(c, ch.id);
      const balance = pointsEarned(ch, entries) - pet.items.reduce((sum, i) => sum + i.price, 0);
      const avail = itemAvailability(item, { milestones: summarize(ch, entries).milestones, owned: pet.items, balance });
      if (avail === 'owned') throw new HttpError(409, 'already_owned', `${item.name}はもう持っています`);
      if (avail === 'locked') throw new HttpError(400, 'locked', `${item.name}は節目（${item.milestone}%）に届くと手に入ります`);
      if (avail === 'short') throw new HttpError(400, 'not_enough_points', `ポイントが足りません（あと${item.price - balance}P）`);
      await rs.insertPetItem(c, ch.id, item.id, item.price, now);
    });
    return this.current();
  }

  /** 着ける・置く／外す・しまう。帽子・アクセサリーは同じ種類を1つだけ */
  async equip(itemId: string, equipped: boolean): Promise<SavingsCurrent> {
    await this.tx(async (c) => {
      const { ch, pet } = await this.activePet(c);
      if (!pet.items.some((i) => i.itemId === itemId)) throw new HttpError(404, 'not_owned', 'そのアイテムは持っていません');
      await rs.setPetItemsEquipped(c, ch.id, applyEquip(pet.items, itemId, equipped));
    });
    return this.current();
  }

  /** ずかん：卒業したフォーム、手に入れたアイテム（チャレンジをまたいで）、卒業アルバム */
  async zukan(): Promise<Zukan> {
    const pool = this.d.pool;
    const challenges = await rs.listAllChallenges(pool);
    const albums = await Promise.all(
      challenges.map(async (ch) => albumEntry(ch, await rs.listEntries(pool, ch.id), (await rs.getPet(pool, ch.id)) ?? defaultPet())),
    );
    return buildZukan(albums, await rs.listAllItemIds(pool));
  }

  private async activePet(c: pg.PoolClient): Promise<{ ch: SavingsChallenge; pet: PetState }> {
    const ch = await rs.getActiveChallenge(c, true);
    if (!ch) throw new HttpError(404, 'no_active_challenge', '実施中のチャレンジがありません');
    await rs.ensurePet(c, ch.id);
    return { ch, pet: (await rs.getPet(c, ch.id, true))! };
  }

  /**
   * 予約の作り直し（定期実行・送信後にも呼ぶ）。次の週次とフォローを予約し、要らなくなった予約は取り消す。
   * 予約したもの・取り消したものの件数を返す
   */
  async tick(): Promise<{ scheduled: number; cancelled: number }> {
    let counts = { scheduled: 0, cancelled: 0 };
    await this.tx(async () => undefined, (j) => {
      counts = { scheduled: j.enqueue.length + j.requeue.length, cancelled: j.cancel.length };
    });
    return counts;
  }

  // ---------- 内部 ----------

  /**
   * トランザクションで fn を実行し、同じトランザクションの中で予約を作り直す。
   * ジョブ（pg-boss）の作成・取り消しはコミットの後に行う
   */
  private async tx(fn: (c: pg.PoolClient) => Promise<void>, onJobs?: (j: Jobs) => void): Promise<void> {
    const jobs = await withTx(this.d.pool, async (c) => {
      await c.query('SELECT pg_advisory_xact_lock($1)', [SAVINGS_LOCK]);
      await fn(c);
      return this.syncReminders(c);
    });
    onJobs?.(jobs);
    await this.d.notifications.cancelJobs(jobs.cancel);
    await this.d.notifications.enqueue(jobs.enqueue);
    await this.d.notifications.requeue(jobs.requeue);
  }

  private async syncReminders(c: pg.PoolClient): Promise<Jobs> {
    const now = this.d.clock();
    const jobs = noJobs();
    const ch = await rs.getActiveChallenge(c);
    const planned = ch ? plannedSavingsNotifications(ch, await rs.listEntries(c, ch.id), now) : [];
    const plannedIds = new Set(planned.map((p) => p.id));

    for (const row of await rs.listScheduledReminders(c)) {
      if (plannedIds.has(row.id)) continue;
      // 予定時刻を過ぎたばかりでジョブ待ちのもの（送信の直前）は触らない。要らなければ送信直前の確認で取り消される
      const late = now.getTime() - row.scheduledAt.getTime();
      if (ch && row.id.startsWith(`savings:${ch.id}:`) && late >= 0 && late <= DUE_GRACE_MS) continue;
      await rs.cancelReminder(c, row.id, ch ? '記録済み、または予定が変わった' : 'チャレンジが実施中ではない');
      if (row.jobId) jobs.cancel.push(row.jobId);
    }
    if (!ch) return jobs;

    for (const p of planned) {
      const amount = amountForWeek(ch.mode, ch.baseAmount, p.weekNo);
      const payload = p.kind === 'savings_weekly' ? savingsWeekly({ weekNo: p.weekNo, amount }) : savingsFollowup({ weekNo: p.weekNo, amount });
      const day = serviceDate(p.at);
      const row = await rs.getReminder(c, p.id);
      if (!row) {
        await repo.insertNotification(c, {
          id: p.id, kind: p.kind, priority: priorityOf(p.kind), serviceDate: day, scheduledAt: p.at, payload,
        });
        jobs.enqueue.push({ id: p.id, at: p.at });
      } else if (row.status === 'scheduled') {
        if (row.scheduledAt.getTime() === p.at.getTime()) continue;
        await rs.rescheduleReminder(c, p.id, p.at, day, payload);
        jobs.requeue.push({ id: p.id, at: p.at, oldJobId: row.jobId ?? undefined });
      } else if (row.status === 'cancelled') {
        // 記録を取り消して、またフォローが要るようになった
        await rs.reviveNotification(c, p.id, p.at, day, payload);
        jobs.enqueue.push({ id: p.id, at: p.at });
      }
      // sent / skipped / failed：送信を試みた通知は作り直さない（同じ週・種類を二度送らない）
    }
    return jobs;
  }

  private async insertOnce(c: pg.PoolClient, id: string, rendered: RenderedNotification, now: Date, skipReason?: string): Promise<boolean> {
    return repo.insertNotificationIfAbsent(c, {
      id,
      kind: rendered.kind,
      priority: priorityOf(rendered.kind),
      serviceDate: serviceDate(now),
      scheduledAt: now,
      payload: rendered,
      ...(skipReason ? { status: 'skipped' as const, skipReason } : {}),
    });
  }

  private async activeById(c: pg.PoolClient, id: string): Promise<SavingsChallenge> {
    const ch = await rs.getChallenge(c, id, true);
    if (!ch) throw new HttpError(404, 'not_found', 'チャレンジが見つかりません');
    if (ch.status !== 'active') throw new HttpError(409, 'not_active', 'このチャレンジはもう終わっています');
    return ch;
  }
}

function defaultPet(): PetState {
  return { name: PET_DEFAULT_NAME, patCount: 0, lastPattedOn: null, items: [] };
}

function alreadyActive() {
  return new HttpError(409, 'already_active', '実施中のチャレンジがあります。終了・中断してから始めてください');
}
