// Web Push with only Web Crypto: payload encryption (RFC 8291, aes128gcm per RFC 8188) and VAPID
// sender identification (RFC 8292). The VAPID key pair lives in the VAPID_KEY secret as a JWK.
import { fmtTime, localNow } from '../public/lib/dates.js';
import { hasWindow, windowOf } from '../public/lib/schedule.js';
import { withoutLinks } from '../public/lib/links.js';
import { inSeason } from '../public/lib/routines.js';

const enc = new TextEncoder();
export const b64u = {
  encode: bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  decode: s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0)),
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
const hkdf = async (salt, ikm, info, bytes) => new Uint8Array(await crypto.subtle.deriveBits(
  { name: 'HKDF', hash: 'SHA-256', salt, info },
  await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), bytes * 8));

// Raw uncompressed P-256 point (65 bytes) <-> JWK x/y.
const rawFromJwk = jwk => concat(new Uint8Array([4]), b64u.decode(jwk.x), b64u.decode(jwk.y));
const jwkFromRaw = (raw, d) => ({
  kty: 'EC', crv: 'P-256', x: b64u.encode(raw.slice(1, 33)), y: b64u.encode(raw.slice(33, 65)), ...(d ? { d } : {}), ext: true,
});

/**
 * Encrypt a push message for one subscription. `opts.salt` / `opts.serverKey` ({ raw, d }) exist only so
 * the RFC 8291 test vector can be reproduced; normally both are random per message.
 */
export async function encrypt(plaintext, { p256dh, auth }, opts = {}) {
  const uaPublic = b64u.decode(p256dh);
  const authSecret = b64u.decode(auth);
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));

  let asPrivate, asPublic;
  if (opts.serverKey) {
    asPublic = opts.serverKey.raw;
    asPrivate = await crypto.subtle.importKey('jwk', jwkFromRaw(asPublic, opts.serverKey.d), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPrivate, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const data = typeof plaintext === 'string' ? enc.encode(plaintext) : plaintext;
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // Single record: plaintext + 0x02 delimiter (last record), no padding.
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(data, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, ct);
}

/** VAPID Authorization header for a push endpoint. */
export async function vapidAuth(endpoint, jwkJson, subject, now = Date.now()) {
  const jwk = typeof jwkJson === 'string' ? JSON.parse(jwkJson) : jwkJson;
  const key = await crypto.subtle.importKey('jwk', { ...jwk, key_ops: ['sign'] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = obj => b64u.encode(enc.encode(JSON.stringify(obj)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject,
  })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${b64u.encode(sig)}, k=${b64u.encode(rawFromJwk(jwk))}`;
}

export const publicKey = env => b64u.encode(rawFromJwk(JSON.parse(env.VAPID_KEY)));

/** Send one message; returns the push service's HTTP status. */
export async function sendPush(env, sub, message, { ttl = 4 * 3600, urgency = 'high' } = {}) {
  const headers = {
    authorization: await vapidAuth(sub.endpoint, env.VAPID_KEY, env.PUSH_SUBJECT),
    'content-encoding': 'aes128gcm',
    'content-type': 'application/octet-stream',
    ttl: String(ttl),
    urgency,
  };
  // Same topic replaces an undelivered earlier message for the same task.
  if (message.tag) headers.topic = message.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  const res = await fetch(sub.endpoint, { method: 'POST', headers, body: await encrypt(JSON.stringify(message), sub) });
  return { status: res.status, detail: res.ok ? '' : (await res.text().catch(() => '')).slice(0, 200) };
}

// ---------- subscriptions ----------
// Each subscription records the access-token fingerprint it was registered under, so changing the
// token also stops pushes to any device registered with the old one (it re-registers after signing in).

export async function subscribe(env, body, keyFp) {
  const { endpoint, keys = {} } = body;
  if (!/^https:\/\//.test(endpoint || '') || !keys.p256dh || !keys.auth) throw new Error('bad subscription');
  await env.DB.prepare(`INSERT INTO push_subs (endpoint, p256dh, auth, label, key_fp, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, key_fp = excluded.key_fp`)
    .bind(endpoint, keys.p256dh, keys.auth, String(body.label || '').slice(0, 80), keyFp, new Date().toISOString()).run();
}

export const unsubscribe = (env, endpoint) => env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(endpoint).run();

/** Send to every current device; drops subscriptions that are gone or from an old access token. */
export async function broadcast(env, message, keyFp) {
  const { results: subs } = await env.DB.prepare('SELECT * FROM push_subs').all();
  const out = [];
  for (const sub of subs) {
    if (sub.key_fp !== keyFp) { await unsubscribe(env, sub.endpoint); continue; }
    try {
      const r = await sendPush(env, sub, message);
      if (r.status === 404 || r.status === 410) await unsubscribe(env, sub.endpoint);
      out.push({ device: sub.label, ...r });
    } catch (e) {
      out.push({ device: sub.label, status: 0, detail: e.message });
    }
  }
  return out;
}

// ---------- reminders (cron, every minute) ----------
const naive = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16));
export const addMinutes = (local, n) => new Date(naive(local) + n * 60000).toISOString().slice(0, 16);
export const nowLocal = (tz, at) => {
  const n = localNow(tz, at);
  return `${n.date}T${String(n.hour).padStart(2, '0')}:${String(n.minute).padStart(2, '0')}`;
};
const STALE_MINUTES = 12 * 60; // a reminder missed by more than this (e.g. set in the past) is skipped

/**
 * Fire every reminder whose time has come and hasn't been sent for its current remind_at.
 * `badgeCount` (optional, async) gives the app-icon badge number; it's only called when something is sent.
 */
export async function sendDueReminders(env, keyFp, at = new Date(), badgeCount) {
  const now = nowLocal(env.TZ, at);
  const { results } = await env.DB.prepare(`SELECT id, title, notes, status, snooze_until, remind_at, repeat, due_on,
      window_start, window_end, routine_id, check_at, months FROM tasks
    WHERE remind_at IS NOT NULL AND remind_at <= ? AND status IN ('active', 'inbox')
      AND (reminded IS NULL OR reminded <> remind_at)`).bind(now).all();
  // Window tasks opening at the same moment share one notification ("heat · clothes · watch").
  const groups = new Map();
  for (const t of results) {
    // Mark first so a slow or failing push service can't cause repeats every minute.
    await env.DB.prepare('UPDATE tasks SET reminded = remind_at WHERE id = ?').bind(t.id).run();
    if (t.remind_at < addMinutes(now, -STALE_MINUTES)) continue;
    if (t.snooze_until && t.snooze_until > now) continue; // a date or a local time; see rank.js
    if (!inSeason(t, now.slice(0, 10))) continue;
    const opening = t.repeat === 'fixed' && hasWindow(t) && t.remind_at === `${t.due_on}T${t.window_start}`;
    // Routine items still open at their check time share one "not ticked off yet" notification.
    const check = t.routine_id && t.check_at && t.remind_at.slice(11) === t.check_at;
    const key = opening ? `window-${t.remind_at}` : check ? `check-${t.remind_at}` : `task-${t.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...t, end: opening ? windowOf(t, t.due_on).end : null });
  }
  const sent = [];
  const badge = groups.size && badgeCount ? await badgeCount().catch(() => undefined) : undefined;
  for (const [tag, ts] of groups) {
    const msg = { ...reminderMessage(ts, tag, now, at), badge };
    sent.push({ ids: ts.map(t => t.id), results: await broadcast(env, msg, keyFp) });
  }
  return sent;
}

/** One notification for a task, or for several window tasks opening together. */
export function reminderMessage(ts, tag, now, at = new Date()) {
  if (tag.startsWith('check-')) {
    if (ts.length === 1) return { title: ts[0].title, body: 'Not ticked off yet', id: ts[0].id, tag: `task-${ts[0].id}` };
    return { title: 'Not ticked off yet', body: ts.map(t => t.title).join(' · '), tag };
  }
  const ends = ts.map(t => t.end).filter(Boolean).sort();
  const last = ends[ends.length - 1];
  // Absolute expiry so the device can clear it after the window closes (it has no idea of our time zone).
  const expires = last ? at.getTime() + (naive(last) - naive(now)) : undefined;
  const until = last && ends[0].slice(11) === last.slice(11) ? `Until ${fmtTime(last.slice(11))}` : null;
  if (ts.length === 1) {
    const t = ts[0];
    const body = withoutLinks((t.notes || '').split('\n')[0]).slice(0, 120) || until || (t.status === 'inbox' ? 'Inbox item' : 'Reminder');
    return { title: t.title, body, id: t.id, tag: `task-${t.id}`, expires };
  }
  return { title: until ? `Now · ${until.toLowerCase()}` : 'Now', body: ts.map(t => t.title).join(' · '), tag, expires };
}
