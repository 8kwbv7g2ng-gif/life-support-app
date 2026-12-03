// Web Push 送信のモック。
// 本番はサーバーが web-push（VAPID）で送る。モックでは、通知が許可されていれば
// Service Worker の showNotification で端末に直接表示し、許可がなければ画面内のお知らせに出す。
import type { PushSender } from '../interfaces';
import type { RenderedNotification } from '@life-support/shared';

type Listener = (n: RenderedNotification) => void;
const listeners = new Set<Listener>();

/** 画面内トースト用（通知が許可されていない環境でも動きを確認できるように） */
export function onMockPush(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const mockPush: PushSender = {
  async register() {
    // 本番: POST /api/push/subscriptions
  },
  async sendNow(n) {
    listeners.forEach((fn) => fn(n));
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return { delivered: false, reason: '通知が許可されていないため、画面内にだけ表示しました' };
    }
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) {
        await reg.showNotification(n.title, { body: n.body, icon: '/icon.svg', data: { url: n.url, kind: n.kind } });
      } else {
        new Notification(n.title, { body: n.body });
      }
      return { delivered: true };
    } catch (e) {
      return { delivered: false, reason: String(e) };
    }
  },
};
