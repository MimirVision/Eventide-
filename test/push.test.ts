/** What a device gets: that it alone can read it, and that it can tell who sent it. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { b64, enc, unb64, type Env } from '../server/common.ts';
import { deliverable, encrypt, mailbox, message, publicKey, send, type Mailbox, type Post, type Stamps } from '../server/push.ts';

const env: Env = { SESSION_SECRET: 'a-secret-that-is-long-enough-for-tests' };
const EC = { name: 'ECDH', namedCurve: 'P-256' };
const post: Post = { title: 'Dentist', body: 'Today 14:00', to: '/?day=2026-12-24', lang: 'en', ttl: 600, tag: 'abc', badge: 2 };
const origin = 'https://tide.example';

/** A device, and how it reads what comes. */
export async function device(endpoint = 'https://web.push.apple.com/abc'): Promise<{ box: Mailbox; open: (sent: Uint8Array<ArrayBuffer>) => Promise<string> }> {
  const pair = (await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const hkdf = async (salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  return {
    box: { endpoint, p256dh: b64(pub), auth: b64(auth) },
    async open(sent) {
      const [salt, size, theirs, rest] = [sent.slice(0, 16), new DataView(sent.buffer).getUint32(16), sent.slice(21, 21 + sent[20]), sent.slice(21 + sent[20])];
      expect([size, theirs.length]).toEqual([4096, 65]);
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, EC, false, []) }, pair.privateKey, 256));
      const ikm = await hkdf(auth, shared, new Uint8Array([...enc.encode('WebPush: info\0'), ...pub, ...theirs]), 32);
      const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
      const out = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12) }, key, rest));
      expect(out.at(-1)).toBe(2);
      return new TextDecoder().decode(out.slice(0, -1));
    },
  };
}
afterEach(() => vi.unstubAllGlobals());

describe('a message', () => {
  it('is sealed as the standard shows it', async () => {
    const pub = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
    const [x, y] = [b64(unb64(pub).slice(1, 33)), b64(unb64(pub).slice(33))];
    const own = {
      privateKey: await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, EC, true, ['deriveBits']),
      publicKey: await crypto.subtle.importKey('raw', unb64(pub), EC, true, []),
    };
    const box = { endpoint: 'https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
    const sent = await encrypt(enc.encode('When I grow up, I want to be a watermelon'), box, unb64('DGv6ra1nlYgDCS1FRnbzlw'), own);
    expect(b64(sent)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
  it('is one that iPhones show by themselves', () => {
    const m = JSON.parse(new TextDecoder().decode(message(post, origin)));
    expect(m).toEqual({ web_push: 8030, notification: { title: 'Dentist', body: 'Today 14:00', navigate: 'https://tide.example/?day=2026-12-24', lang: 'en', dir: 'auto', tag: 'abc', silent: false }, app_badge: 2, mutable: false });
  });
  it('is cut to what fits', () => {
    const long = message({ ...post, body: 'æ👩‍👩‍👧 '.repeat(3000) }, origin);
    expect(long.length).toBeLessThanOrEqual(3900);
    const m = JSON.parse(new TextDecoder().decode(long));
    expect(m.notification.body.length).toBeGreaterThan(500);
    expect(m.notification.body).toMatch(/…$/);
    expect(new TextDecoder().decode(long)).not.toMatch(/\\ud[89a-f]/i);
  });
});

describe('sending', () => {
  const catcher = (status = 201) => {
    const calls: { url: string; init: RequestInit & { headers: Record<string, string> } }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
      calls.push({ url, init });
      return new Response(null, { status });
    });
    return calls;
  };
  it('reaches the device, and nobody else can read it', async () => {
    const calls = catcher();
    const d = await device();
    const stamps: Stamps = {};
    expect(await send(d.box, post, origin, stamps, env)).toBe('sent');
    const { url, init } = calls[0];
    expect(url).toBe(d.box.endpoint);
    expect(init.headers).toMatchObject({ 'content-encoding': 'aes128gcm', ttl: '600', urgency: 'high', topic: 'abc' });
    expect(JSON.parse(await d.open(init.body as Uint8Array<ArrayBuffer>)).notification.title).toBe('Dentist');
    const other = await device();
    await expect(other.open(init.body as Uint8Array<ArrayBuffer>)).rejects.toThrow();
  });
  it('is signed with the key the device was shown', async () => {
    const calls = catcher();
    const d = await device();
    const stamps: Stamps = {};
    const now = Date.UTC(2026, 11, 24, 12);
    await send(d.box, post, origin, stamps, env, now);
    const [, t, k] = /^vapid t=([^,]+), k=(\S+)$/.exec(calls[0].init.headers.authorization)!;
    expect(k).toBe(await publicKey(env));
    const [head, claims, sig] = t.split('.');
    expect(JSON.parse(new TextDecoder().decode(unb64(head)))).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(new TextDecoder().decode(unb64(claims)))).toEqual({ aud: 'https://web.push.apple.com', exp: now / 1000 + 43_200, sub: origin });
    const key = await crypto.subtle.importKey('raw', unb64(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64(sig), enc.encode(`${head}.${claims}`))).toBe(true);
    // The same signature for the rest of the day, then a new one.
    await send(d.box, post, origin, stamps, env, now + 10 * 3_600_000);
    await send(d.box, post, origin, stamps, env, now + 12 * 3_600_000);
    const tokens = calls.map((c) => c.init.headers.authorization);
    expect([tokens[0] === tokens[1], tokens[1] === tokens[2]]).toEqual([true, false]);
  });
  it('knows what the answer means', async () => {
    const d = await device();
    const fates: string[] = [];
    for (const status of [200, 404, 410, 429, 500, 403, 413]) {
      catcher(status);
      fates.push(await send(d.box, post, origin, {}, env));
    }
    expect(fates).toEqual(['sent', 'gone', 'gone', 'later', 'later', 'refused', 'refused']);
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('no route')));
    expect(await send(d.box, post, origin, {}, env)).toBe('later');
  });
  it('goes only to the makers of phones and browsers', async () => {
    const calls = catcher();
    const ok = ['https://web.push.apple.com/x', 'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://db5p.notify.windows.com/w/?token=x'];
    const no = ['http://web.push.apple.com/x', 'https://push.apple.com.evil.example/x', 'https://evilpush.apple.com/', 'https://me@web.push.apple.com/x', 'https://web.push.apple.com:8443/x', 'https://10.0.0.1/x', 'nonsense', ''];
    expect(ok.map((x) => deliverable(x, env))).toEqual(ok.map(() => true));
    expect(no.map((x) => deliverable(x, env))).toEqual(no.map(() => false));
    expect(deliverable('http://localhost:7000/x', { ...env, PUSH_SERVERS: 'http://localhost:7000' })).toBe(true);
    const d = await device('https://evil.example/x');
    expect(await send(d.box, post, origin, {}, env)).toBe('refused');
    expect(calls).toHaveLength(0);
    expect(() => mailbox(d.box, env)).toThrow();
    const fine = (await device()).box;
    expect(mailbox({ ...fine, more: 1 }, env)).toEqual(fine);
    for (const bad of [null, {}, { ...fine, auth: 'x' }, { ...fine, p256dh: '***' }, { ...fine, endpoint: 3 }]) expect(() => mailbox(bad, env)).toThrow();
  });
  it('has the same key each time, and another for another secret', async () => {
    const a = await publicKey(env);
    expect(unb64(a)).toHaveLength(65);
    expect(unb64(a)[0]).toBe(4);
    const b = await publicKey({ SESSION_SECRET: 'another-secret-that-is-long-enough' });
    expect(b).not.toBe(a);
    expect(await publicKey(env)).toBe(a);
  });
});
