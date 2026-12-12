// End-to-end check of the OAuth + MCP flow against a running server, acting like an MCP client.
// Usage: node scripts/mcp-e2e.mjs [baseUrl] [tokenFile]   (defaults: http://localhost:8787, .dev.vars)
// Key-rotation check: run with --save <file>, rotate the key, then `node scripts/mcp-stale-check.mjs <file>`.
// Not part of `npm test` because it needs a live server. Leaves no tasks behind.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const flag = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv.splice(i, 2)[1] : null; };
const saveFile = flag('--save');
const BASE = process.argv[2] || 'http://localhost:8787';
const tokenFile = process.argv[3] || '.dev.vars';
const raw = readFileSync(tokenFile, 'utf8');
const TOKEN = (raw.match(/^API_TOKEN=(.*)$/m)?.[1] ?? raw).trim();
const REDIRECT = 'http://localhost:9999/callback';
const b64url = buf => Buffer.from(buf).toString('base64url');
const step = (msg) => console.log('✓', msg);

// 1. Unauthenticated MCP call is challenged and points at resource metadata.
let r = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
assert.equal(r.status, 401);
const challenge = r.headers.get('www-authenticate') || '';
assert.match(challenge, /resource_metadata=/);
step(`unauthenticated /mcp → 401 (${challenge.slice(0, 60)}…)`);

// 2. Discovery.
const prmUrl = challenge.match(/resource_metadata="([^"]+)"/)[1];
const prm = await (await fetch(prmUrl)).json();
const asMeta = await (await fetch(`${prm.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json();
assert.ok(asMeta.registration_endpoint && asMeta.token_endpoint && asMeta.authorization_endpoint);
step(`discovery: resource ${prm.resource}, scopes ${JSON.stringify(prm.scopes_supported)}`);

// 3. Dynamic client registration.
const client = await (await fetch(asMeta.registration_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ client_name: 'E2E test client', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
})).json();
assert.ok(client.client_id, JSON.stringify(client));
step('registered client');

// 4. Authorize: GET consent page, then POST with the token.
async function authorize(token) {
  const verifier = b64url(randomBytes(32));
  const challengeS256 = b64url(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT,
    code_challenge: challengeS256, code_challenge_method: 'S256', state: 'st8', scope: 'tasks', resource: prm.resource });
  const page = await fetch(`${asMeta.authorization_endpoint}?${q}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /E2E test client/);
  const handle = html.match(/name="handle" value="([^"]+)"/)[1];
  const cookies = page.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const post = await fetch(asMeta.authorization_endpoint, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookies, origin: new URL(asMeta.authorization_endpoint).origin },
    body: new URLSearchParams({ handle, token, decision: 'approve' }),
  });
  return { post, verifier };
}

const bad = await authorize('definitely-not-the-token');
assert.equal(bad.post.status, 401);
step('wrong token on consent page → refused');

const { post, verifier } = await authorize(TOKEN);
assert.equal(post.status, 302, await post.text());
const loc = new URL(post.headers.get('location'));
assert.equal(loc.searchParams.get('state'), 'st8');
const code = loc.searchParams.get('code');
assert.ok(code);
step('consent approved → redirected with code');

// 5. Token exchange, then refresh.
let tok = await (await fetch(asMeta.token_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier, resource: prm.resource }),
})).json();
assert.ok(tok.access_token && tok.refresh_token, JSON.stringify(tok));
tok = await (await fetch(asMeta.token_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: client.client_id }),
})).json();
assert.ok(tok.access_token, JSON.stringify(tok));
step(`tokens issued (scope "${tok.scope}"), refresh works`);

// 6. MCP calls.
let n = 0;
async function rpc(method, params) {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${tok.access_token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(!body.error, JSON.stringify(body.error));
  return body.result;
}
const call = async (name, args) => {
  const res = await rpc('tools/call', { name, arguments: args });
  return { text: res.content[0].text, isError: !!res.isError };
};

const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '0' } });
assert.equal(init.protocolVersion, '2025-06-18');
const note = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok.access_token}` }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
assert.equal(note.status, 202);
const { tools } = await rpc('tools/list', {});
step(`initialize + tools/list: ${tools.map(t => t.name).join(', ')}`);

const added = JSON.parse((await call('add_task', { text: 'E2E chore every 3-9 days #low 5m', notes: 'from test' })).text);
assert.equal(added.repeat, 'flex');
assert.deepEqual(added.tags, ['low_energy']);
step(`add_task → #${added.id} ${added.title}`);

let dash = (await call('get_dashboard', { tag: 'low_energy' })).text;
assert.match(dash, new RegExp(`#${added.id} E2E chore`));
step('get_dashboard shows it');

const done = JSON.parse((await call('complete_task', { id: added.id, note: 'done by Robin' })).text);
assert.ok(done.completion_id);
assert.ok(done.task.show_from);
dash = (await call('get_dashboard', {})).text;
assert.match(dash, /Coming up this week:[\s\S]*E2E chore/);
step('complete_task resets the chore (now in "coming up")');

const hist = JSON.parse((await call('list_completions', { task_id: added.id })).text);
assert.equal(hist[0].note, 'done by Robin');
const undone = JSON.parse((await call('undo_completion', { completion_id: done.completion_id })).text);
assert.equal(undone.last_done, undefined);
step('list_completions + undo_completion');

const upd = JSON.parse((await call('update_task', { id: added.id, status: 'archived' })).text);
assert.equal(upd.status, 'archived');
const badArg = await call('update_task', { id: added.id, deadline: 'next tuesday' });
assert.ok(badArg.isError);
const missing = await call('get_task', { id: 999999 });
assert.ok(missing.isError);
step('update_task archives; bad input and missing ids come back as tool errors');

await call('delete_task', { id: added.id });

const lo = (await call('add_leftover', { text: 'E2E lasagna last night' })).text;
assert.match(lo, /^Added #\d+ E2E lasagna \(1 day old \(\w{3}\)\)\. \+2 XP\./);
const loId = +lo.match(/#(\d+)/)[1];
assert.match((await call('list_leftovers', {})).text, new RegExp(`#${loId} E2E lasagna — 1 day old`));
assert.match((await call('leftover_gone', { id: loId })).text, /^E2E lasagna is off the list\. \+2 XP\./);
assert.equal(JSON.parse((await call('restore_leftover', { id: loId })).text).status, 'in');
assert.equal(JSON.parse((await call('update_leftover', { id: loId, name: 'E2E lasagne' })).text).name, 'E2E lasagne');
assert.ok((await call('add_leftover', { text: 'fri' })).isError, 'no name');
assert.match((await call('remove_leftover', { id: loId })).text, /Removed "E2E lasagne"/);
step('leftover tools: add, list, gone, restore, update, remove');

// Christmas countdown: check, switch off and back on, then leave it as it was.
const xmasWasOn = /is on/.test((await call('christmas_countdown', {})).text);
assert.match((await call('christmas_countdown', { on: false })).text, /^Christmas countdown is off\./);
assert.match((await call('christmas_countdown', { on: true })).text, /^Christmas countdown is on/);
await call('christmas_countdown', { on: xmasWasOn });
step('christmas_countdown: check, off, on');
step('cleaned up');
if (saveFile) {
  writeFileSync(saveFile, JSON.stringify({ ...tok, client_id: client.client_id, token_endpoint: asMeta.token_endpoint }));
  step(`saved connector credentials to ${saveFile} for --check-stale`);
}
console.log('\nAll MCP/OAuth checks passed.');
