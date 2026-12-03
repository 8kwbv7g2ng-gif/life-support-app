// 通知の予約に使うジョブキュー。本番は pg-boss、テストは記録だけする FakeJobQueue。
import { PgBoss } from 'pg-boss';

export const SEND_QUEUE = 'send-notification';

export interface SendJobData {
  notificationId: string;
}

export interface JobQueue {
  /** runAt に通知を送るジョブを作り、ジョブIDを返す */
  enqueue(notificationId: string, runAt: Date): Promise<string>;
  cancel(jobId: string): Promise<void>;
}

export class PgBossQueue implements JobQueue {
  constructor(private readonly boss: PgBoss) {}

  static async start(connectionString: string): Promise<PgBossQueue> {
    const boss = new PgBoss({ connectionString, schema: 'pgboss' });
    boss.on('error', (e) => console.error('[pg-boss]', e));
    await boss.start();
    await boss.createQueue(SEND_QUEUE, { retryLimit: 2, retryDelay: 10 }).catch(() => undefined);
    return new PgBossQueue(boss);
  }

  async enqueue(notificationId: string, runAt: Date): Promise<string> {
    const id = await this.boss.send(SEND_QUEUE, { notificationId } satisfies SendJobData, { startAfter: runAt });
    if (!id) throw new Error(`ジョブを作れませんでした: ${notificationId}`);
    return id;
  }

  async cancel(jobId: string): Promise<void> {
    await this.boss.cancel(SEND_QUEUE, jobId).catch(() => undefined); // 実行済みのジョブは取り消せなくてよい
  }

  /** 予定時刻になったジョブを受け取って handler を呼ぶ（1件ずつ順番に。上限の数え間違いを防ぐ） */
  async work(pollSeconds: number, handler: (data: SendJobData, jobId: string) => Promise<void>): Promise<void> {
    await this.boss.work<SendJobData>(SEND_QUEUE, { pollingIntervalSeconds: pollSeconds, batchSize: 1 }, async (jobs) => {
      for (const job of jobs) await handler(job.data, job.id);
    });
  }

  async stop(): Promise<void> {
    await this.boss.stop({ graceful: true, timeout: 5000 });
  }
}

export class FakeJobQueue implements JobQueue {
  jobs = new Map<string, { notificationId: string; runAt: Date; cancelled: boolean }>();
  private seq = 0;
  async enqueue(notificationId: string, runAt: Date): Promise<string> {
    const id = `job-${++this.seq}`;
    this.jobs.set(id, { notificationId, runAt, cancelled: false });
    return id;
  }
  async cancel(jobId: string): Promise<void> {
    const j = this.jobs.get(jobId);
    if (j) j.cancelled = true;
  }
  active() {
    return [...this.jobs.entries()].filter(([, j]) => !j.cancelled).map(([id, j]) => ({ id, ...j }));
  }
}
