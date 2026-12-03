// Web Push の送信口（サーバー接続時）。
// - register: ブラウザで作った購読をサーバーへ登録する（以後、通知はサーバーから Web Push で届く）
// - sendNow: テスト通知をサーバー経由で送る（上限に数えない）
import type { PushSender } from './interfaces';
import { api } from './api';

export const apiPush: PushSender = {
  async register(subscription) {
    if (!subscription) return;
    await api.subscribe(subscription);
  },
  async sendNow(n) {
    try {
      const r = await api.testPush({ title: n.title, body: n.body, url: n.url, kind: n.kind });
      return r.delivered > 0
        ? { delivered: true }
        : { delivered: false, reason: 'サーバーから届けられる購読がありません（通知の許可と登録を確認してください）' };
    } catch (e) {
      return { delivered: false, reason: `サーバーに送れませんでした（${String(e)}）` };
    }
  },
};

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * 通知の許可を得たあとに呼ぶ。Service Worker で購読を作り、サーバーへ登録する。
 * iPhone ではホーム画面に追加したアプリでないと購読できない。
 */
export async function subscribeToPush(): Promise<{ ok: boolean; reason?: string }> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, reason: 'この環境では Web Push を使えません（iPhone はホーム画面に追加してから開いてください）' };
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await api.vapidPublicKey();
    const existing = await reg.pushManager.getSubscription();
    const sub =
      existing ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }));
    const json = sub.toJSON();
    await apiPush.register({ endpoint: json.endpoint!, keys: { p256dh: json.keys!.p256dh, auth: json.keys!.auth } });
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: String(e) };
  }
}
