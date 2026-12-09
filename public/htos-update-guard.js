/* Runs in the waiting worker. Never touches business storage or the network.
 * Normal (automatic) updates only activate when every open HTOS window has
 * confirmed it is idle (`expected` windows). "Update now" sends `force`, which
 * activates at once and then reloads every other HTOS window and installed app,
 * including older releases that cannot answer, so nobody has to close tabs.
 * The windows that can answer have already had a countdown to save their work.
 */
let reloadOthersFor = '';
const inScope = client => client.url.startsWith(self.registration.scope);
self.addEventListener('message', event => {
  if (event.data?.type !== 'HTOS_SAFE_ACTIVATE' || !event.source?.id) return;
  const source = event.source;
  const force = event.data.force === true;
  const expected = Number.isInteger(event.data.expected) && event.data.expected > 0 ? event.data.expected : 1;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const scoped = windows.filter(inScope);
    if (!scoped.some(client => client.id === source.id) || (!force && scoped.length !== expected)) {
      source.postMessage({type: 'HTOS_UPDATE_HELD', token: event.data.token});
      return;
    }
    if (scoped.length > 1) reloadOthersFor = source.id;
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  const keep = reloadOthersFor;
  reloadOthersFor = '';
  if (!keep) return;
  event.waitUntil((async () => {
    await self.clients.claim();
    const windows = await self.clients.matchAll({type: 'window'});
    await Promise.all(windows.filter(client => client.id !== keep && inScope(client) && typeof client.navigate === 'function').map(client => {
      // HTOS uses #/ routes: a changed query forces a real page load, not a hash jump.
      const url = new URL(client.url);
      url.searchParams.set('htos-reload', String(Date.now()));
      return client.navigate(url.href).catch(() => undefined);
    }));
  })());
});
