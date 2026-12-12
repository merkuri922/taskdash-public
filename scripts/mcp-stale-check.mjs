// After a key change, confirm a connector approved under the old key is refused and revoked.
// Usage: node scripts/mcp-e2e.mjs --save conn.json ; rotate the key ; node scripts/mcp-stale-check.mjs conn.json [baseUrl]
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const old = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const BASE = process.argv[3] || 'http://localhost:8787';

const r = await fetch(`${BASE}/mcp`, {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${old.access_token}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});
assert.equal(r.status, 401);
assert.match(r.headers.get('www-authenticate') || '', /invalid_token/);
console.log('✓ old access token refused after key change');

const t = await fetch(old.token_endpoint, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: old.refresh_token, client_id: old.client_id }),
});
const body = await t.json();
assert.equal(body.error, 'invalid_grant', JSON.stringify(body));
console.log('✓ old refresh token refused (grant revoked)');
