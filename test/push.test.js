import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, vapidAuth, b64u, addMinutes, nowLocal } from '../src/push.js';

// RFC 8291 Appendix A.
test('encrypt reproduces the RFC 8291 example', async () => {
  const out = await encrypt('When I grow up, I want to be a watermelon', {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  }, {
    salt: b64u.decode('DGv6ra1nlYgDCS1FRnbzlw'),
    serverKey: {
      raw: b64u.decode('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'),
      d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    },
  });
  assert.equal(b64u.encode(out),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('VAPID header is a valid ES256 JWT for the endpoint origin', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const h = await vapidAuth('https://web.push.apple.com/abc123', JSON.stringify(jwk), 'https://example.test', 1_000_000_000_000);
  const [, jwt, k] = h.match(/^vapid t=([^,]+), k=(.+)$/);
  const [head, claims, sig] = jwt.split('.');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(b64u.decode(claims))),
    { aud: 'https://web.push.apple.com', exp: 1_000_000_000 + 43200, sub: 'https://example.test' });
  const pub = await crypto.subtle.importKey('raw', b64u.decode(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, b64u.decode(sig), new TextEncoder().encode(`${head}.${claims}`)));
});

test('local reminder time helpers', () => {
  assert.equal(addMinutes('2026-11-04T23:30', 45), '2026-11-05T00:15');
  assert.equal(addMinutes('2026-11-04T08:00', -720), '2026-11-03T20:00');
  assert.equal(nowLocal('America/New_York', new Date('2026-11-04T17:05:00Z')), '2026-11-04T12:05');
});
