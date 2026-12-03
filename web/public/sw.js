/* 生活サポート Service Worker
 * - サーバーからの Web Push を受け取って通知を表示する
 * - 通知タップで、通知の種類に応じた画面を開く（画面設計 4章「通知をタップしたときに開く画面」）
 * 位置取得や通知の予約はここでは行わない（iPhone の PWA ではできないため。docs/architecture.md 0章）
 */
const SHELL_CACHE = 'shell-v2';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// ナビゲーションはネット優先、失敗したらキャッシュのシェルを返す（SPA）
self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match('/index.html')));
  }
});

// payload 例: { "title": "...", "body": "...", "url": "/trip/t_1", "kind": "transfer_before", "tag": "t_1:新宿" }
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: event.data && event.data.text() }; }
  const title = data.title || '生活サポート';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag,
      icon: '/icon-192.png',
      data: { url: data.url || '/', kind: data.kind, actions: data.actions || [] },
      // 通知上のボタン（Android / PC。iPhone は表示しないので、同じ操作を開いた画面にも置いている）
      actions: (data.actions || []).slice(0, 2).map((a, i) => ({ action: 'a' + i, title: a })),
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  let url = d.url || '/';
  // ボタンを押したときは、押したボタンの名前を画面へ渡す（例: /lunch?action=今日はいらない）
  const i = event.action ? Number(event.action.slice(1)) : -1;
  if (i >= 0 && d.actions && d.actions[i]) url += (url.includes('?') ? '&' : '?') + 'action=' + encodeURIComponent(d.actions[i]);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ('focus' in w) {
          w.navigate(url);
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
