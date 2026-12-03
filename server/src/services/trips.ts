// 移動プランの登録・補正・停止、今日はお休み、設定、履歴
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import {
  applyDelayCorrection,
  buildTripSchedule,
  mergeSettings,
  nextBoundary,
  nowHHMM,
  priorityOf,
  serviceDate,
  toMin,
  tripStateAt,
  zonedTimestamp,
  type AgentStatus,
  type AppSettings,
  type DayOffScope,
  type DeepPartial,
  type RouteOption,
  type ScheduledNotification,
  type TripFeedback,
  type TripPlan,
} from '@life-support/shared';
import { withTx } from '../db';
import { HttpError } from '../errors';
import * as repo from '../repo';
import type { Clock, NotificationService } from './notifications';

export interface TripView {
  trip: repo.StoredTrip;
  notifications: repo.StoredNotification[];
}

export interface TripDeps {
  pool: pg.Pool;
  notifications: NotificationService;
  clock: Clock;
  defaultSettings: AppSettings;
}

/** 登録時点ですでにこの時間以上過ぎている通知は送らない */
const PAST_GRACE_MS = 60_000;

export class TripService {
  constructor(private readonly d: TripDeps) {}

  // ---------- 設定 ----------

  getSettings(): Promise<AppSettings> {
    return repo.getSettings(this.d.pool, this.d.defaultSettings);
  }

  async updateSettings(patch: DeepPartial<AppSettings>): Promise<AppSettings> {
    return withTx(this.d.pool, async (c) => {
      const next = mergeSettings(await repo.getSettings(c, this.d.defaultSettings), patch);
      await repo.saveSettings(c, next);
      return next;
    });
  }

  // ---------- 移動プラン ----------

  /** 経路を「今日の移動」として登録し、乗換前・降車前の通知を予約する（詳細設計 2-1） */
  async register(
    route: RouteOption,
    opts: { alightingNotify?: boolean; notifyBeforeMin?: number; replaceOverlapping?: boolean },
  ): Promise<TripView> {
    const now = this.d.clock();
    const today = serviceDate(now);
    const toEnqueue: { id: string; at: Date }[] = [];
    const jobsToCancel: string[] = [];

    const tripId = await withTx(this.d.pool, async (c) => {
      const settings = await repo.getSettings(c, this.d.defaultSettings);
      const dayOff = await repo.getActiveDayOff(c, now);

      // 時間が重なる移動（止めていない・終わっていない）
      const overlapping = (await repo.listTripsByDate(c, today)).filter((t) => {
        const state = t.state === 'stopped' ? 'stopped' : tripStateAt(t, nowHHMM(now));
        if (state === 'stopped' || state === 'finished') return false;
        return toMin(t.legs[0].dep) < toMin(route.arr) && toMin(route.dep) < toMin(t.legs[t.legs.length - 1].arr);
      });
      if (overlapping.length && !opts.replaceOverlapping) {
        throw new HttpError(409, 'overlap', '時間が重なる移動があります。置き換える場合は replaceOverlapping を true にしてください', {
          overlapping: overlapping.map((t) => ({ tripId: t.tripId, from: t.legs[0].from, to: t.destination.station, dep: t.legs[0].dep })),
        });
      }
      for (const t of overlapping) {
        await repo.stopTrip(c, t.tripId, now);
        jobsToCancel.push(...(await repo.cancelPendingForTrip(c, t.tripId, '別の移動に置き換えた')));
      }

      const trip: TripPlan = {
        tripId: `t_${today.replace(/-/g, '')}_${route.dep.replace(':', '')}_${randomUUID().slice(0, 6)}`,
        date: today,
        legs: route.legs,
        transfers: route.transfers,
        destination: route.destination,
        delayMin: 0,
        state: 'scheduled',
        alightingNotify: opts.alightingNotify ?? settings.alightingNotify,
        notifyBeforeMin: opts.notifyBeforeMin ?? settings.notifyBeforeMin,
        registeredAt: now.toISOString(),
        // 「全部お休み」の後に登録した移動は、登録したこと自体を意思表示とみなして通知する（4-3）
        registeredDuringDayOff: dayOff?.scope === 'all',
      };
      await repo.insertTrip(c, trip, zonedTimestamp(today, route.dep), zonedTimestamp(today, route.arr));

      for (const n of buildTripSchedule(trip, settings)) {
        const at = zonedTimestamp(today, n.scheduledAt);
        const past = now.getTime() - at.getTime() > PAST_GRACE_MS;
        await repo.insertNotification(c, {
          id: n.id,
          tripId: trip.tripId,
          kind: n.kind,
          priority: priorityOf(n.kind),
          station: n.station,
          serviceDate: today,
          scheduledAt: at,
          payload: n.rendered,
          status: past ? 'skipped' : 'scheduled',
          skipReason: past ? '登録した時点で予定時刻を過ぎていた' : undefined,
        });
        if (!past) toEnqueue.push({ id: n.id, at });
      }
      return trip.tripId;
    });

    // ジョブはコミット後に作る（失敗しても起動時の reconcile で拾い直す）
    await this.d.notifications.cancelJobs(jobsToCancel);
    await this.d.notifications.enqueue(toEnqueue);
    return this.view(tripId);
  }

  async view(tripId: string): Promise<TripView> {
    const trip = await repo.getTrip(this.d.pool, tripId);
    if (!trip) throw new HttpError(404, 'trip_not_found', '移動が見つかりません');
    return { trip: this.withState(trip), notifications: await repo.listNotificationsByTrip(this.d.pool, tripId) };
  }

  async today(): Promise<TripView[]> {
    const trips = await repo.listTripsByDate(this.d.pool, serviceDate(this.d.clock()));
    return this.attach(trips);
  }

  async stop(tripId: string): Promise<TripView> {
    const jobs = await withTx(this.d.pool, async (c) => {
      const trip = await repo.getTrip(c, tripId, true);
      if (!trip) throw new HttpError(404, 'trip_not_found', '移動が見つかりません');
      await repo.stopTrip(c, tripId, this.d.clock());
      return repo.cancelPendingForTrip(c, tripId, 'ユーザーが通知を止めた');
    });
    await this.d.notifications.cancelJobs(jobs);
    return this.view(tripId);
  }

  async feedback(tripId: string, fb: TripFeedback): Promise<TripView> {
    if (!(await repo.setTripFeedback(this.d.pool, tripId, fb))) throw new HttpError(404, 'trip_not_found', '移動が見つかりません');
    return this.view(tripId);
  }

  /** 相方エージェントの遅れ報告を反映する。予約は後ろ倒しだけで、早めない（詳細設計 2-2） */
  async correct(tripId: string, delayMin: number, byLocation: boolean) {
    const now = this.d.clock();
    const requeue: { id: string; at: Date; oldJobId?: string }[] = [];
    const enqueue: { id: string; at: Date }[] = [];

    const result = await withTx(this.d.pool, async (c) => {
      const trip = await repo.getTrip(c, tripId, true);
      if (!trip) throw new HttpError(404, 'trip_not_found', '移動が見つかりません');
      const state = trip.state === 'stopped' ? 'stopped' : tripStateAt(trip, nowHHMM(now));
      if (state === 'stopped' || state === 'finished') {
        throw new HttpError(409, 'trip_ended', 'この移動は終わっているか、通知を止めています');
      }
      const settings = await repo.getSettings(c, this.d.defaultSettings);
      const stored = await repo.listNotificationsByTrip(c, tripId);
      const schedule: ScheduledNotification[] = stored.map((n) => ({ ...n, sentAt: n.status === 'scheduled' ? undefined : n.sentAt ?? n.scheduledAt }));
      const r = applyDelayCorrection(trip, schedule, delayMin, settings, nowHHMM(now));
      if (!r.applied) {
        await repo.touchTripCorrection(c, tripId, now, byLocation);
        return r;
      }
      await repo.updateTripDelay(c, tripId, r.delayMin, now, byLocation);
      for (const p of r.postponed) {
        const at = zonedTimestamp(trip.date, p.to);
        await repo.rescheduleNotification(c, p.id, at, p.rendered);
        requeue.push({ id: p.id, at, oldJobId: stored.find((n) => n.id === p.id)?.jobId });
      }
      for (const n of r.added) {
        await repo.insertNotification(c, {
          id: n.id,
          tripId,
          kind: n.kind,
          priority: priorityOf(n.kind),
          station: n.station,
          serviceDate: trip.date,
          scheduledAt: now,
          payload: n.rendered,
        });
        enqueue.push({ id: n.id, at: now });
      }
      return r;
    });

    await this.d.notifications.requeue(requeue);
    await this.d.notifications.enqueue(enqueue);
    return {
      applied: result.applied,
      delayMin: result.delayMin,
      postponed: result.postponed.map(({ id, from, to }) => ({ id, from, to })),
      added: result.added.map((n) => ({ id: n.id, kind: n.kind })),
      view: await this.view(tripId),
    };
  }

  /** 相方エージェントが見張るべき移動（出発監視・乗車中） */
  async active(): Promise<TripView[]> {
    const views = await this.today();
    return views.filter((v) => v.trip.state === 'watching' || v.trip.state === 'riding');
  }

  async history(days: number) {
    const now = this.d.clock();
    const from = serviceDate(new Date(now.getTime() - days * 86400_000));
    const views = await this.attach(await repo.listTripsSince(this.d.pool, from));
    const rated = views.filter((v) => v.trip.feedback);
    const off = rated.filter((v) => v.trip.feedback!.value === 'off').length;
    return {
      from,
      trips: views.map((v) => ({
        tripId: v.trip.tripId,
        date: v.trip.date,
        summary: `${v.trip.legs[0].from} → ${v.trip.destination.station}`,
        state: v.trip.state,
        delayMin: v.trip.delayMin,
        feedback: v.trip.feedback,
        notifications: v.notifications.map((n) => ({
          kind: n.kind,
          station: n.station,
          scheduledAt: n.scheduledAt,
          sentAt: n.sentAt,
          status: n.status,
          skipReason: n.skipReason,
        })),
      })),
      // MVP の目標と並べて表示するための集計（画面設計 S6）
      stats: { ratedTrips: rated.length, offRate: rated.length ? off / rated.length : null, targetOffRate: 0.05 },
    };
  }

  private async attach(trips: repo.StoredTrip[]): Promise<TripView[]> {
    const notes = await repo.listNotificationsByTrips(this.d.pool, trips.map((t) => t.tripId));
    return trips.map((t) => ({ trip: this.withState(t), notifications: notes.filter((n) => n.tripId === t.tripId) }));
  }

  /** 状態は時刻表と遅れから求める（止めた移動だけは保存した状態を使う） */
  private withState(t: repo.StoredTrip): repo.StoredTrip {
    if (t.state === 'stopped') return t;
    const now = this.d.clock();
    if (t.date !== serviceDate(now)) return { ...t, state: 'finished' };
    return { ...t, state: tripStateAt(t, nowHHMM(now)) };
  }

  // ---------- 今日はお休み（4-3） ----------

  async getDayOff() {
    return repo.getActiveDayOff(this.d.pool, this.d.clock());
  }

  /**
   * 状態はサーバーで持つ。Web でもエージェントでも同じ状態になる。期限は翌 4:00。
   * 予約は取り消さず、送信直前の判定（decideSend）で止める。解除すれば、まだ時刻が来ていない予約はそのまま送られる。
   */
  async setDayOff(scope: DayOffScope | null, source: 'web' | 'agent') {
    const now = this.d.clock();
    const today = serviceDate(now);
    if (scope === null) await repo.clearDayOff(this.d.pool, today);
    else await repo.setDayOff(this.d.pool, today, scope, nextBoundary(now), source);
    return this.getDayOff();
  }

  async summary() {
    const now = this.d.clock();
    const settings = await this.getSettings();
    return {
      serviceDate: serviceDate(now),
      now: nowHHMM(now),
      sentCountPriority23: await repo.countSentPriority23(this.d.pool, serviceDate(now)),
      dailyCap: settings.dailyCapPriority23,
      dayOff: await this.getDayOff(),
    };
  }

  // ---------- 相方エージェント ----------

  async heartbeat(s: Pick<AgentStatus, 'location' | 'calendar'>) {
    await repo.upsertAgentStatus(this.d.pool, s, this.d.clock());
    return repo.getAgentStatus(this.d.pool, this.d.clock());
  }

  agentStatus() {
    return repo.getAgentStatus(this.d.pool, this.d.clock());
  }
}
