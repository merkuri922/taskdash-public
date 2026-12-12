import { OAuthProvider, OAuthError, AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider';
import * as tasks from './tasks.js';
import * as routines from './routines.js';
import { handleMcp } from './mcp.js';
import * as push from './push.js';
import * as critters from './critters.js';
import * as leftovers from './leftovers.js';
import * as countdown from './countdown.js';
import { getSettings, saveSettings, withSettings } from './settings.js';

const COOKIE = 'td_token';
const SCOPE = 'tasks';

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });
const err = (status, message) => json({ error: message }, status);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

function sameToken(given, env) {
  const real = env.API_TOKEN || '';
  if (!given || !real || given.length !== real.length) return false;
  let diff = 0;
  for (let i = 0; i < real.length; i++) diff |= given.charCodeAt(i) ^ real.charCodeAt(i);
  return diff === 0;
}

// One-way fingerprint of the current access token. Each connector grant records the fingerprint it
// was approved under; changing API_TOKEN makes every existing grant stale, so all connectors must
// re-approve with the new token.
async function keyFingerprint(env) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`taskdash-grant:${env.API_TOKEN || ''}`));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function authed(req, env) {
  const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const cookie = (req.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  return sameToken(bearer || (cookie && decodeURIComponent(cookie.slice(COOKIE.length + 1))), env);
}

// ---------- REST API (web app + Shortcuts), token auth ----------
async function api(req, env, path) {
  const method = req.method;
  const body = ['POST', 'PATCH', 'PUT'].includes(method) ? await req.json().catch(() => ({})) : {};

  if (path === '/api/login' && method === 'POST') {
    if (!sameToken(body.token, env)) return err(401, 'wrong token');
    const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
    return json({ ok: true }, 200, {
      'set-cookie': `${COOKIE}=${encodeURIComponent(body.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`,
    });
  }
  if (!authed(req, env)) return err(401, 'not logged in');
  if (path === '/api/logout' && method === 'POST') {
    return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0` });
  }

  if (path === '/api/dashboard' && method === 'GET') {
    return json({ ...await tasks.dashboard(env), critter: await critters.summary(env), meal: await leftovers.meal(env), countdown: await countdown.state(env), settings: env.SETTINGS });
  }
  // The server's own time zone (wrangler.toml TZ) comes along so the Settings page can show what blank means.
  if (path === '/api/settings' && method === 'GET') return json({ ...await getSettings(env), default_time_zone: env.TZ_DEFAULT });
  if (path === '/api/settings' && method === 'PATCH') return json({ ...await saveSettings(env, body), default_time_zone: env.TZ_DEFAULT });
  if (path === '/api/critter' && method === 'GET') return json(await critters.details(env));
  if (path === '/api/critter' && method === 'PATCH') return json(await critters.rename(env, body.name));
  // Siri / Shortcuts capture: always lands in the inbox.
  if (path === '/api/capture' && method === 'POST') return json(await tasks.createTask(env, body, 'inbox'), 201);
  if (path === '/api/parse' && method === 'POST') return json(tasks.parseQuickAdd(String(body.text || ''), tasks.today(env), env.SETTINGS));

  if (path === '/api/tasks') {
    if (method === 'GET') {
      const sp = new URL(req.url).searchParams;
      return json(await tasks.listTasks(env, { status: sp.get('status') || 'active', query: sp.get('q'), tag: sp.get('tag') }));
    }
    if (method === 'POST') return json(await tasks.createTask(env, body, 'active'), 201);
  }

  // Reminder notifications (Web Push).
  if (path === '/api/push/key' && method === 'GET') {
    if (!env.VAPID_KEY) return err(503, 'reminders are not set up on the server');
    return json({ key: push.publicKey(env) });
  }
  if (path === '/api/push/subscribe' && method === 'POST') {
    await push.subscribe(env, body, await keyFingerprint(env));
    return json({ ok: true });
  }
  if (path === '/api/push/unsubscribe' && method === 'POST') { await push.unsubscribe(env, String(body.endpoint || '')); return json({ ok: true }); }
  if (path === '/api/push/test' && method === 'POST') {
    return json(await push.broadcast(env, { title: 'TaskDash reminders are on', body: 'This is what a reminder looks like.', tag: 'test' }, await keyFingerprint(env)));
  }

  // Routines (README "Routines").
  if (path === '/api/routines' && method === 'GET') return json(await routines.listRoutines(env));
  if (path === '/api/routines' && method === 'POST') return json(await routines.createRoutine(env, body), 201);
  let m = path.match(/^\/api\/routines\/(\d+)(?:\/(order))?$/);
  if (m) {
    const id = +m[1], action = m[2];
    if (!action && method === 'GET') return json(await routines.routineWithItems(env, id));
    if (!action && method === 'PATCH') return json(await routines.updateRoutine(env, id, body));
    if (!action && method === 'DELETE') { await routines.deleteRoutine(env, id); return json({ ok: true }); }
    if (action === 'order' && method === 'PUT') return json(await routines.reorder(env, id, body.ids));
  }

  m = path.match(/^\/api\/tasks\/(\d+)(?:\/(complete|tap|snooze|remind-later|untick|give))?$/);
  if (m) {
    const id = +m[1], action = m[2];
    if (!action && method === 'GET') return json(await tasks.getTask(env, id));
    if (!action && method === 'PATCH') return json(await tasks.updateTask(env, id, body));
    if (!action && method === 'DELETE') { await tasks.deleteTask(env, id); return json({ ok: true }); }
    if (action === 'complete' && method === 'POST') return json(await tasks.completeTask(env, id, body));
    // NFC tag scan (Shortcuts): at most once a day, with a ready-made notification message.
    if (action === 'tap' && method === 'POST') return json(await tasks.tapTask(env, id));
    if (action === 'snooze' && method === 'POST') return json(await tasks.snoozeTask(env, id, body.until));
    if (action === 'give' && method === 'POST') return json(await tasks.givePart(env, id, body.amount));
    if (action === 'untick' && method === 'POST') return json(await tasks.undoToday(env, id));
    if (action === 'remind-later' && method === 'POST') return json(await tasks.remindLater(env, id, body.minutes));
  }

  // Leftovers (public/leftovers-help.html).
  if (path === '/api/leftovers' && method === 'GET') return json(await leftovers.list(env));
  if (path === '/api/leftovers' && method === 'POST') return json(await leftovers.add(env, body), 201);
  if (path === '/api/countdown' && method === 'GET') return json(await countdown.state(env));
  if (path === '/api/countdown' && method === 'POST') return json(await countdown.set(env, body.on));
  if (path === '/api/meal/dismiss' && method === 'POST') return json(await leftovers.dismiss(env, body.kind));
  m = path.match(/^\/api\/leftovers\/(\d+)(?:\/(gone|restore))?$/);
  if (m) {
    const id = +m[1], action = m[2];
    if (!action && method === 'PATCH') return json(await leftovers.update(env, id, body));
    if (!action && method === 'DELETE') return json(await leftovers.remove(env, id));
    if (action === 'gone' && method === 'POST') return json(await leftovers.gone(env, id));
    if (action === 'restore' && method === 'POST') return json(await leftovers.restore(env, id));
  }

  m = path.match(/^\/api\/completions\/(\d+)\/undo$/);
  if (m && method === 'POST') return json(await tasks.undoCompletion(env, +m[1]));

  return err(404, 'not found');
}

// ---------- OAuth sign-in + consent for Claude connectors ----------
function page(title, inner) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><link rel="stylesheet" href="/style.css?v=6"></head>
<body><main><div class="login">${inner}</div></main></body></html>`;
}

async function consentPage(env, oauthReq, message = '') {
  const oauth = env.OAUTH_PROVIDER;
  const d = await oauth.describeConsent(oauthReq);
  const consent = await oauth.beginConsent(oauthReq);
  consent.headers.set('Content-Type', 'text/html; charset=utf-8');
  const origin = d.clientDomain
    ? `Published by <strong>${esc(d.clientDomain)}</strong>.`
    : 'This app registered itself, so its name isn’t verified.';
  const html = page('Connect to TaskDash', `
    <h1>Connect ${esc(d.clientName)}?</h1>
    <p>It will be able to read and change your tasks. ${origin}
       Access goes to <strong>${esc(d.redirectHost)}</strong>.</p>
    ${d.redirectIsLoopback ? '<p><strong>This sends access to an app on this computer.</strong> Continue only if you just started connecting from it (for example Claude Code).</p>' : ''}
    <form method="post" class="edit">
      <input type="hidden" name="handle" value="${esc(consent.handle)}">
      <label class="f">TaskDash access token<input type="password" name="token" autocomplete="current-password" autofocus></label>
      <div class="actions">
        <button class="btn primary" name="decision" value="approve">Allow</button>
        <button class="btn" name="decision" value="deny" formnovalidate>Deny</button>
      </div>
      <div class="error">${esc(message)}</div>
    </form>`);
  return new Response(html, { headers: consent.headers });
}

async function authorize(req, env) {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (req.method === 'GET') return consentPage(env, await oauth.parseAuthRequest(req));
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

    const form = await req.formData();
    const handle = String(form.get('handle') || '');
    if (form.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(req, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    if (!sameToken(String(form.get('token') || ''), env)) {
      // The handle is single-use, so a wrong token means starting the connection again.
      return new Response(page('Wrong token', `<h1>That token didn’t work</h1>
        <p>Go back to Claude and start connecting again.</p>`), { status: 401, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    const approved = await oauth.approveConsent(req, handle, { scope: [SCOPE] });
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: 'owner',
      metadata: {},
      scope: approved.request.scope,
      props: { userId: 'owner', keyFp: await keyFingerprint(env) },
    });
    approved.headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
    if (e instanceof AuthorizationError || e instanceof CimdFetchError) {
      const msg = e instanceof AuthorizationError ? e.description : 'This app could not be verified.';
      return new Response(page('Connection problem', `<h1>Couldn’t connect</h1><p>${esc(msg)}</p><p>Start connecting again from Claude.</p>`),
        { status: 400, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    throw e;
  }
}

// Everything that isn't the OAuth-protected /mcp endpoint.
const defaultHandler = {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (path === '/authorize') return authorize(req, env);
    if (path.startsWith('/api/')) {
      try {
        return await api(req, env, path);
      } catch (e) {
        if (e instanceof tasks.HttpError) return err(e.status, e.message);
        return err(500, e.message);
      }
    }
    return env.ASSETS.fetch(req);
  },
};

const mcpHandler = {
  async fetch(req, env, ctx) {
    if (ctx.props?.keyFp !== await keyFingerprint(env)) {
      // Access token from before a key change: cancel its grant and make the client sign in again.
      const [userId, grantId] = (ctx.auth?.token || '').split(':');
      if (userId && grantId) await env.OAUTH_PROVIDER.revokeGrant(grantId, userId).catch(() => {});
      const origin = new URL(req.url).origin;
      return new Response(JSON.stringify({ error: 'invalid_token', error_description: 'TaskDash access token changed; reconnect.' }), {
        status: 401,
        headers: {
          'content-type': 'application/json',
          'www-authenticate': `Bearer realm="OAuth", error="invalid_token", error_description="TaskDash access token changed; reconnect", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"`,
        },
      });
    }
    try {
      return await handleMcp(req, env);
    } catch (e) {
      return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: e.message } }, { status: 500 });
    }
  },
};

// The provider is built per origin so the resource URL matches both localhost and the deployed host.
const providers = new Map();
function provider(origin) {
  if (!providers.has(origin)) {
    providers.set(origin, new OAuthProvider({
      apiRoute: '/mcp',
      apiHandler: mcpHandler,
      defaultHandler,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/oauth/token',
      clientRegistrationEndpoint: '/oauth/register',
      clientIdMetadataDocumentEnabled: true,
      scopesSupported: [SCOPE, 'offline_access'],
      requiredScopes: [SCOPE],
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
      accessTokenTTL: 3600,
      refreshTokenTTL: 365 * 86400,
      // Refuse to refresh grants approved under an old access token; invalid_grant also revokes them.
      tokenExchangeCallback: async ({ props, env }) => {
        if (props?.keyFp !== await keyFingerprint(env)) {
          throw new OAuthError('invalid_grant', { description: 'TaskDash access token changed; reconnect.' });
        }
      },
    }));
  }
  return providers.get(origin);
}

export default {
  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    // Only the API and the connector read settings; the OAuth endpoints and assets don't need them.
    const e = path.startsWith('/api/') || path.startsWith('/mcp') ? await withSettings(env) : env;
    return provider(new URL(req.url).origin).fetch(req, e, ctx);
  },
  // Cron (every minute): move window tasks past windows that closed, keep the Christmas sign item in step,
  // and push reminders that came due.
  async scheduled(controller, rawEnv, ctx) {
    const env = await withSettings(rawEnv);
    const at = new Date(controller.scheduledTime);
    ctx.waitUntil((async () => {
      const moved = await tasks.rollWindows(env, at);
      if (moved.length) console.log('windows lapsed', JSON.stringify(moved));
      await leftovers.ensureTasks(env);
      const xmas = await countdown.sync(env, at);
      if (xmas) console.log('christmas countdown', JSON.stringify(xmas));
      if (!env.VAPID_KEY) return;
      const sent = await push.sendDueReminders(env, await keyFingerprint(env), at, () => tasks.pressingCount(env));
      if (sent.length) console.log('reminders', JSON.stringify(sent));
    })());
  },
};
