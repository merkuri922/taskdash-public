// Network-first for the app shell so updates show up immediately; cached copy only when offline.
// API calls are never cached: the dashboard should always be freshly ranked.
const CACHE = 'taskdash-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request)),
  );
});

// ---------- reminders (Web Push) ----------
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data?.text() }; }
  e.waitUntil((async () => {
    await clearNotifications(); // window reminders whose window has since closed
    if (typeof d.badge === 'number') await setBadge(d.badge);
    await self.registration.showNotification(d.title || 'TaskDash', {
      body: d.body || '',
      tag: d.tag,
      renotify: !!d.tag,
      data: { id: d.id, expires: d.expires, kind: d.kind },
      icon: '/icons/icon-192.png',
      // Buttons show on Windows/Android; iPhone shows just the notification (tap opens the task).
      actions: d.id ? [{ action: 'done', title: 'Done' }, { action: 'later', title: 'In 1 hour' }] : [],
    });
  })());
});

// Notifications we closed ourselves, by task id → when. A plain "click" on one of these right after we close
// it isn't the owner tapping it (seen on iPhone: ticking a task off opened its edit page), so it's ignored.
const closedByUs = new Map();
const CLOSE_GRACE_MS = 10_000;

// Close expired window reminders, plus the given task's own reminder (after it's ticked off in the app).
async function clearNotifications(taskId) {
  try {
    for (const n of await self.registration.getNotifications()) {
      if ((n.data?.expires && n.data.expires < Date.now()) || (taskId && n.data?.id === taskId)) {
        if (n.data?.id) closedByUs.set(n.data.id, Date.now());
        n.close();
      }
    }
  } catch { /* getNotifications unsupported */ }
}
self.addEventListener('message', e => {
  if (e.data?.type === 'clear') e.waitUntil(clearNotifications(e.data.taskId));
});

// App-icon badge (iPhone home-screen app, installed app on Windows): number of pressing tasks.
async function setBadge(n) {
  try { n > 0 ? await self.navigator.setAppBadge(n) : await self.navigator.clearAppBadge(); } catch { /* unsupported */ }
}
async function refreshBadge() {
  try {
    const res = await fetch('/api/dashboard', { credentials: 'same-origin' });
    if (res.ok) await setBadge((await res.json()).pressing);
  } catch { /* offline */ }
}

async function openApp(path) {
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const url = new URL(path, self.location.origin).href;
  for (const w of wins) {
    if (new URL(w.url).origin === self.location.origin) {
      await w.focus().catch(() => {});
      return w.navigate(url).catch(() => {});
    }
  }
  return self.clients.openWindow(url);
}

async function act(path, body) {
  const res = await fetch(path, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
  });
  return res.ok;
}

self.addEventListener('notificationclick', e => {
  const id = e.notification.data?.id;
  e.notification.close();
  const closedAt = id && closedByUs.get(id);
  if (!e.action && closedAt && Date.now() - closedAt < CLOSE_GRACE_MS) return;
  e.waitUntil((async () => {
    if (id && e.action === 'done' && await act(`/api/tasks/${id}/complete`)) return refreshBadge();
    if (id && e.action === 'later' && await act(`/api/tasks/${id}/remind-later`, { minutes: 60 })) return;
    // Plain tap, or the quick action failed (e.g. signed out): the start page with the task's tap menu up
    // (✓ Done / snooze), not its edit page.
    return openApp(id ? `/?open=${id}` : '/');
  })());
});
