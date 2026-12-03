import type { ScheduledNotification } from '@life-support/shared';

/** まだ送る予定の通知か（サーバーの状態があればそれを使う） */
export function isPending(n: ScheduledNotification): boolean {
  return n.status ? n.status === 'scheduled' : !n.sentAt;
}
