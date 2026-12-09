/* HACCP phone alerts (stage 5). Shows a push sent by HTOS, even when the app is closed,
 * and opens the right HACCP page when it is tapped. Holds no data of its own. */
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {title: 'HTOS HACCP', body: event.data ? event.data.text() : ''}; }
  const title = String(data.title || 'HTOS HACCP').slice(0, 120);
  event.waitUntil(self.registration.showNotification(title, {
    body: String(data.body || '').slice(0, 300),
    tag: String(data.tag || 'htos-haccp').slice(0, 200),
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: {url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/kitchen'},
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/kitchen', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const open = windows.find(w => w.url.startsWith(self.registration.scope));
    // An open HTOS window is only brought forward, never reloaded, so nothing typed in it is lost.
    if (open) { await open.focus(); open.postMessage({type: 'HTOS_OPEN', url}); return; }
    await self.clients.openWindow(url);
  })());
});
