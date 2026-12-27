/* TaskFlow UMKM — Web Push & Background Notification Service Worker Handler
 * Imported automatically by Workbox-generated sw.js (via workbox.importScripts).
 * Handles incoming VAPID Web Push messages when browser/PWA is closed, plus notification taps.
 */

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Pengingat TaskFlow UMKM',
    body: 'Ada jadwal atau tenggat tugas yang perlu diperiksa.',
    route: 'calendar',
    entityId: null,
    tag: 'taskflow-push',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: parsed.title || payload.title,
          body: parsed.body || payload.body,
          route: parsed.route || payload.route,
          entityId: parsed.entityId ?? null,
          tag: parsed.tag || payload.tag,
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {
        // Use fallback payload
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.svg',
      badge: '/icons/icon-192.svg',
      tag: payload.tag,
      renotify: true,
      vibrate: [180, 80, 180],
      data: {
        route: payload.route,
        entityId: payload.entityId,
        url: `/?route=${encodeURIComponent(payload.route || 'calendar')}`,
      },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const route = data.route || 'calendar';
  const entityId = data.entityId || null;
  const targetUrl = data.url || `/?route=${encodeURIComponent(route)}`;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            client.postMessage({
              type: 'TF_NOTIFICATION_CLICK',
              route,
              entityId,
            });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      }),
  );
});
