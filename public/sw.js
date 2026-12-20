// 同路 Service Worker（最小 stub）
// 仅用于让 PushManager.subscribe 能成功注册；真正的推送事件由后端发送时再扩展。
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data?.json() ?? {}; } catch { /* ignore */ }
  const title = payload.title ?? '同路提醒';
  const body = payload.body ?? '你的行动快开始了，准备一下吧。';
  event.waitUntil(self.registration.showNotification(title, { body, badge: '/favicon.svg', icon: '/favicon.svg', data: payload.data }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/';
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((clients) => {
    for (const c of clients) { if ('focus' in c) { c.focus(); c.navigate?.(url); return; } }
    return self.clients.openWindow(url);
  }));
});
