// Web Push の送信。サーバー側の送信口（web-push + VAPID）。
// テストでは FakePushGateway に差し替える。
import type { Agent } from 'node:https';
import { sendNotification, setVapidDetails, WebPushError } from 'web-push';
import type { RenderedNotification } from '@life-support/shared';
import type { Subscription } from '../repo';

/** Service Worker（web/public/sw.js）が受け取る payload */
export interface PushPayload {
  title: string;
  body: string;
  url: string;
  kind: RenderedNotification['kind'];
  tag?: string;
  /** 通知上のボタン（対応する端末だけ表示。iPhone は表示しないので、同じ操作を画面にも置く） */
  actions?: string[];
}

export type PushResult = { ok: true } | { ok: false; gone: boolean; error: string };

export interface PushGateway {
  readonly enabled: boolean;
  send(sub: Subscription, payload: PushPayload): Promise<PushResult>;
}

export function toPayload(n: RenderedNotification, tag?: string): PushPayload {
  return { title: n.title, body: n.body, url: n.url, kind: n.kind, tag, ...(n.actions.length ? { actions: n.actions } : {}) };
}

export class WebPushGateway implements PushGateway {
  readonly enabled = true;
  /** agent: 独自の CA を信頼させたいとき（テストの偽 push サービスなど）だけ渡す */
  constructor(
    vapid: { publicKey: string; privateKey: string; subject: string },
    private readonly agent?: Agent,
  ) {
    setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
  }
  async send(sub: Subscription, payload: PushPayload): Promise<PushResult> {
    try {
      // TTL: 古くなった通知は届けても意味がないため短めにする（乗換の数分前に届かなければ不要）
      await sendNotification(sub, JSON.stringify(payload), { TTL: 300, urgency: 'high', agent: this.agent });
      return { ok: true };
    } catch (e) {
      if (e instanceof WebPushError) {
        // 404/410: 購読が無効になった（アプリ削除・許可の取り消しなど）
        return { ok: false, gone: e.statusCode === 404 || e.statusCode === 410, error: `${e.statusCode} ${e.body}` };
      }
      return { ok: false, gone: false, error: String(e) };
    }
  }
}

/** VAPID 鍵がないときの送信口。何も送らず、失敗として記録する */
export class DisabledPushGateway implements PushGateway {
  readonly enabled = false;
  async send(): Promise<PushResult> {
    return { ok: false, gone: false, error: 'VAPID 鍵が設定されていません' };
  }
}

/** テスト用 */
export class FakePushGateway implements PushGateway {
  readonly enabled = true;
  sent: { endpoint: string; payload: PushPayload }[] = [];
  goneEndpoints = new Set<string>();
  async send(sub: Subscription, payload: PushPayload): Promise<PushResult> {
    if (this.goneEndpoints.has(sub.endpoint)) return { ok: false, gone: true, error: '410 Gone' };
    this.sent.push({ endpoint: sub.endpoint, payload });
    return { ok: true };
  }
}
