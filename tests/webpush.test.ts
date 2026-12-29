import { createECDH, createPublicKey, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import ece from 'http_ece';
import { b64url, generateVapidKeys, sendPush, unb64url } from '../worker/webpush';

describe('web push', () => {
  it('encrypts a payload the browser can read and signs a valid vapid token', async () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const keys = await generateVapidKeys();
    let sent: { body: Uint8Array; headers: Record<string, string> } | null = null;
    vi.stubGlobal('fetch', async (_url: string, init: { body: Uint8Array; headers: Record<string, string> }) => {
      sent = init;
      return new Response(null, { status: 201 });
    });
    const status = await sendPush(
      { endpoint: 'https://push.example.com/abc', p256dh: b64url(ua.getPublicKey()), auth: b64url(auth) },
      '{"title":"Tanaka"}',
      { subject: 'https://vault.example', ...keys },
      { ttl: 60, urgency: 'normal' },
    );
    vi.unstubAllGlobals();
    expect(status).toBe(201);
    const plain = ece.decrypt(Buffer.from(sent!.body), { version: 'aes128gcm', privateKey: ua, authSecret: Buffer.from(auth) });
    expect(plain.toString()).toBe('{"title":"Tanaka"}');

    const m = sent!.headers.authorization.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!;
    expect(m[4]).toBe(keys.publicKey);
    const pub = unb64url(keys.publicKey);
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33)) }, format: 'jwk' });
    const ok = verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(unb64url(m[3])));
    expect(ok).toBe(true);
    expect(JSON.parse(Buffer.from(unb64url(m[2])).toString()).aud).toBe('https://push.example.com');
  });
});
