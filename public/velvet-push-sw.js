/*
 * Velvet's service worker. It shows message alerts while Velvet is closed,
 * and does nothing else.
 *
 * There is deliberately no `fetch` handler and no cache: this worker never
 * sits between the browser and the site, so it can never serve an old copy of
 * a page. Registered only when someone turns on "Browser alerts" in Settings.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/messages';
  event.waitUntil(
    self.registration.showNotification(typeof data.title === 'string' ? data.title : 'Velvet', {
      body: typeof data.body === 'string' ? data.body : 'New message',
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      renotify: Boolean(data.tag),
      icon: '/icon.png',
      badge: '/icon.png',
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data && event.notification.data.url;
  const target = new URL(typeof path === 'string' && path.startsWith('/') ? path : '/messages', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
          return w.focus().then((focused) => (focused && 'navigate' in focused ? focused.navigate(target) : focused));
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
