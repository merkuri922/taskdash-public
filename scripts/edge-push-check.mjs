// Real Web Push round trip: headless Edge subscribes on the local app, the worker sends a test push
// through Edge's real push service (WNS), and we check the service worker decrypted it and showed a
// notification. Needs `wrangler dev` on :8787 with VAPID_KEY in .dev.vars. Usage: node scripts/edge-push-check.mjs
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const TOKEN = readFileSync(`${DIR}/.dev.vars`, 'utf8').match(/^API_TOKEN=(.*)$/m)[1].trim();
const PORT = 9333;
const profile = mkdtempSync(join(tmpdir(), 'taskdash-edge-'));
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ver;
for (let i = 0; i < 40 && !ver; i++) { await sleep(500); ver = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.json()).catch(() => null); }

const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let n = 0; const pending = new Map();
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}, sessionId) => new Promise(res => { const id = ++n; pending.set(id, res); ws.send(JSON.stringify({ id, method, params, sessionId })); });

try {
  await send('Browser.grantPermissions', { origin: 'http://localhost:8787', permissions: ['notifications'] });
  const { result: { targetId } } = await send('Target.createTarget', { url: 'http://localhost:8787/' });
  const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
  const evaluate = async expr => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails));
    return r.result?.result?.value;
  };
  await sleep(2000);
  await evaluate(`await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: ${JSON.stringify(TOKEN)} }) });`);
  const sub = await evaluate(`
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const { key } = await (await fetch('/api/push/key')).json();
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...s.toJSON(), label: 'headless-edge' }) });
    return new URL(s.endpoint).host;`);
  console.log('subscribed via', sub);
  const results = await evaluate(`return (await fetch('/api/push/test', { method: 'POST' })).json();`);
  console.log('push service said:', JSON.stringify(results));
  let shown = [];
  for (let i = 0; i < 20 && !shown.length; i++) {
    await sleep(1000);
    shown = await evaluate(`return (await (await navigator.serviceWorker.ready).getNotifications()).map(x => x.title + ' | ' + x.body);`);
  }
  console.log(shown.length ? `notification shown: ${shown.join('; ')}` : 'no notification arrived within 20s');
  await evaluate(`const reg = await navigator.serviceWorker.ready; const s = await reg.pushManager.getSubscription();
    if (s) { await fetch('/api/push/unsubscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: s.endpoint }) }); await s.unsubscribe(); }`);
} finally {
  ws.close();
  edge.kill();
  await sleep(1500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Edge may still hold files */ }
}
