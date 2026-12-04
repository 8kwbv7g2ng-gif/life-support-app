// 通知の予約と送信（docs/architecture.md 3-1）
// - 予約：通知の行を保存し、予定時刻に実行されるジョブを作る（ジョブIDを行に記録）
// - 後ろ倒し：古いジョブを取り消し、新しい時刻でジョブを作り直す
// - 送信：ジョブが動いたら、送信直前に共通ルール（共有パッケージの decideSend）で判定して Web Push を送る
import type pg from 'pg';
import {
  decideSend,
  nowHHMM,
  priorityOf,
  serviceDate,
  testNotification,
  type AppSettings,
  type RenderedNotification,
} from '@life-support/shared';
import type { Queryable } from '../db';
import * as repo from '../repo';
import { reminderObsoleteReason } from '../repoSavings';
import type { JobQueue } from './queue';
import { toPayload, type PushGateway } from './push';

export type Clock = () => Date;

export interface NotificationDeps {
  pool: pg.Pool;
  queue: JobQueue;
  push: PushGateway;
  clock: Clock;
  defaultSettings: AppSettings;
  log?: (msg: string) => void;
}

export type DeliveryOutcome =
  | { status: 'sent'; delivered: number }
  | { status: 'skipped' | 'cancelled' | 'failed'; reason: string }
  | { status: 'ignored'; reason: string };

/** 予定時刻を過ぎてからこの時間を超えた通知は、古くなったとみなして送らない（4-2 と同じ考え方） */
const STALE_AFTER_MS = 10 * 60_000;

export class NotificationService {
  constructor(private readonly d: NotificationDeps) {}

  private log(msg: string) {
    (this.d.log ?? console.log)(`[notify] ${msg}`);
  }

  /** 保存済みの通知（status=scheduled）に対してジョブを作る。トランザクションのコミット後に呼ぶ */
  async enqueue(ids: { id: string; at: Date }[]): Promise<void> {
    for (const { id, at } of ids) {
      const jobId = await this.d.queue.enqueue(id, at);
      await repo.setNotificationJob(this.d.pool, id, jobId);
    }
  }

  /** 予約時刻を変えたあと、古いジョブを取り消して作り直す */
  async requeue(items: { id: string; at: Date; oldJobId?: string }[]): Promise<void> {
    for (const it of items) {
      if (it.oldJobId) await this.d.queue.cancel(it.oldJobId);
    }
    await this.enqueue(items);
  }

  async cancelJobs(jobIds: string[]): Promise<void> {
    for (const j of jobIds) await this.d.queue.cancel(j);
  }

  /** 起動時：ジョブが作られていない予約（作成直後に落ちた場合など）を拾い直す */
  async reconcile(): Promise<number> {
    const pending = await repo.listScheduledWithoutJob(this.d.pool);
    await this.enqueue(pending.map((n) => ({ id: n.id, at: new Date(n.scheduledAtIso) })));
    return pending.length;
  }

  /** ジョブが動いたときの処理。jobId が行の job_id と違えば、後ろ倒し前の古いジョブなので何もしない */
  async deliver(notificationId: string, jobId?: string): Promise<DeliveryOutcome> {
    const pool = this.d.pool;
    const now = this.d.clock();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const n = await repo.getNotification(client, notificationId, true);
      if (!n) return await done(client, { status: 'ignored', reason: '通知が見つからない' });
      if (n.status !== 'scheduled') return await done(client, { status: 'ignored', reason: `すでに ${n.status}` });
      if (jobId && n.jobId && jobId !== n.jobId) return await done(client, { status: 'ignored', reason: '古いジョブ（後ろ倒し済み）' });
      if (new Date(n.scheduledAtIso).getTime() > now.getTime() + 30_000) {
        return await done(client, { status: 'ignored', reason: '予定時刻より前' });
      }

      const finish = async (status: 'skipped' | 'cancelled' | 'failed', reason: string, delayMin?: number) => {
        await repo.finishNotification(client, n.id, status, now, { reason, delayMin });
        this.log(`${n.id} ${status}: ${reason}`);
        return done(client, { status, reason });
      };

      if (now.getTime() - new Date(n.scheduledAtIso).getTime() > STALE_AFTER_MS) {
        return await finish('skipped', '予定時刻を過ぎて内容が古くなった');
      }

      const trip = n.tripId ? await repo.getTrip(client, n.tripId) : null;
      if (trip?.state === 'stopped') return await finish('cancelled', '通知を止めた移動');

      if (n.kind === 'savings_weekly' || n.kind === 'savings_followup') {
        const obsolete = await reminderObsoleteReason(client, n.id);
        if (obsolete) return await finish('cancelled', obsolete);
      }

      const settings = await repo.getSettings(client, this.d.defaultSettings);
      const dayOff = await repo.getActiveDayOff(client, now);
      const sentCount = await repo.countSentPriority23(client, serviceDate(now));
      const decision = decideSend(n.kind, {
        now: nowHHMM(now),
        settings,
        sentCountPriority23: sentCount,
        dayOff: dayOff ?? undefined,
        tripRegisteredAfterDayOff: trip?.registeredDuringDayOff,
      });
      if (!decision.send) return await finish('skipped', decision.reason, trip?.delayMin);

      const delivered = await this.pushToAll(client, n.rendered, n.id);
      if (delivered === 0) {
        return await finish('failed', this.d.push.enabled ? '届けられる購読がない' : 'VAPID 鍵が設定されていない', trip?.delayMin);
      }
      await repo.finishNotification(client, n.id, 'sent', now, { delayMin: trip?.delayMin });
      this.log(`${n.id} sent to ${delivered}`);
      return await done(client, { status: 'sent', delivered });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /** テスト通知：すぐに送る。1日の上限には数えない（priority 0） */
  async sendTest(sample: RenderedNotification): Promise<{ id: string; delivered: number }> {
    const now = this.d.clock();
    const rendered = sample.title.startsWith('［テスト］') ? sample : testNotification('test', sample);
    const id = `test:${now.getTime()}:${Math.random().toString(36).slice(2, 8)}`;
    await repo.insertNotification(this.d.pool, {
      id,
      kind: 'test',
      priority: priorityOf('test'),
      serviceDate: serviceDate(now),
      scheduledAt: now,
      payload: rendered,
    });
    const delivered = await this.pushToAll(this.d.pool, rendered, id);
    await repo.finishNotification(this.d.pool, id, delivered ? 'sent' : 'failed', now, {
      reason: delivered ? undefined : '届けられる購読がない',
    });
    return { id, delivered };
  }

  private async pushToAll(q: Queryable, n: RenderedNotification, tag: string): Promise<number> {
    const subs = await repo.listSubscriptions(q);
    let delivered = 0;
    for (const s of subs) {
      const r = await this.d.push.send(s, toPayload(n, tag));
      if (r.ok) {
        delivered++;
        await repo.markSubscriptionResult(q, s.endpoint, true);
      } else if (r.gone) {
        await repo.deleteSubscription(q, s.endpoint);
        this.log(`購読を削除しました（無効）: ${s.endpoint.slice(0, 40)}…`);
      } else {
        await repo.markSubscriptionResult(q, s.endpoint, false);
        this.log(`送信に失敗しました: ${r.error}`);
      }
    }
    return delivered;
  }
}

async function done(client: pg.PoolClient, outcome: DeliveryOutcome): Promise<DeliveryOutcome> {
  await client.query('COMMIT');
  return outcome;
}
