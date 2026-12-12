// Prints a new VAPID key pair (P-256 JWK, one line) for the VAPID_KEY secret. Changing it means every
// device re-subscribes the next time the app opens. Usage:
//   node scripts/vapid-key.mjs | wrangler secret put VAPID_KEY
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
process.stdout.write(JSON.stringify({ kty, crv, x, y, d }));
