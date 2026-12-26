/**
 * Sends a notification to one device: encrypted so that only that device can read it (RFC 8291), signed so that
 * the maker of the phone knows which server it comes from (RFC 8292).
 */
import { b64, enc, postOffices, Problem, secretOf, unb64, type Env } from './common.ts';

/** Where one device wants its notifications, as its browser gives it. */
export interface Mailbox {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface Post {
  title: string;
  body: string;
  /** What a tap opens, inside the app. */
  to: string;
  lang: string;
  /** The number on the app's icon. */
  badge?: number;
  /** A later one about the same thing takes the place of one that has not arrived yet. */
  tag?: string;
  /** The call it is about, and what the button for it says. */
  call?: { to: string; say: string };
  /** How long it is worth delivering, in seconds. */
  ttl: number;
}
/** Signatures in use, by address of the post office. Apple does not want a new one for every message. */
export type Stamps = Record<string, { t: string; until: number }>;

const joined = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
async function hkdf(salt: Uint8Array<ArrayBuffer>, secret: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// ---------------------------------------------------------------- whose server it is

const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
/** A private key for P-256, up to the number itself. */
const PKCS8 = Uint8Array.from('3041020100301306072a8648ce3d020106082a8648ce3d030107042730250201010420'.match(/../g)!, (x) => parseInt(x, 16));

interface Keys {
  sign: CryptoKey;
  open: string;
}
let known: { secret: string; keys: Promise<Keys> } | null = null;
/** The key pair of this installation. It follows from the secret, so there is nothing to set up and nothing to lose. */
function keys(env: Env): Promise<Keys> {
  const secret = secretOf(env);
  if (known?.secret !== secret) known = { secret, keys: make(secret) };
  return known.keys;
}
async function make(secret: string): Promise<Keys> {
  const bits = await hkdf(new Uint8Array(0), enc.encode(secret), enc.encode('eventide-push-1'), 48);
  const number = (bits.reduce((n, b) => (n << 8n) | BigInt(b), 0n) % (ORDER - 1n)) + 1n;
  const raw = Uint8Array.from(number.toString(16).padStart(64, '0').match(/../g)!, (x) => parseInt(x, 16));
  const sign = await crypto.subtle.importKey('pkcs8', joined(PKCS8, raw), { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const { x, y } = (await crypto.subtle.exportKey('jwk', sign)) as { x: string; y: string };
  return { sign, open: b64(joined(new Uint8Array([4]), unb64(x), unb64(y))) };
}
/** What a device is shown when it signs up, so that nobody else can send to it. */
export const publicKey = async (env: Env): Promise<string> => (await keys(env)).open;

const HOUR = 3_600_000;
async function stamp(office: string, from: string, now: number, stamps: Stamps, env: Env): Promise<string> {
  const { sign, open } = await keys(env);
  const have = stamps[office];
  let t = have && have.until > now ? have.t : '';
  if (!t) {
    const part = (o: object) => b64(enc.encode(JSON.stringify(o)));
    const said = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: office, exp: Math.floor((now + 12 * HOUR) / 1000), sub: from.startsWith('https:') ? from : 'https://localhost' })}`;
    t = `${said}.${b64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, sign, enc.encode(said))))}`;
    stamps[office] = { t, until: now + 11 * HOUR };
  }
  return `vapid t=${t}, k=${open}`;
}

// ---------------------------------------------------------------- for one device only

/** `salt` and `own` are only given to check it against the example in the standard. */
export async function encrypt(data: Uint8Array<ArrayBuffer>, box: Mailbox, salt = crypto.getRandomValues(new Uint8Array(16)), own?: CryptoKeyPair): Promise<Uint8Array<ArrayBuffer>> {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = own ?? ((await crypto.subtle.generateKey(curve, true, ['deriveBits'])) as CryptoKeyPair);
  const device = unb64(box.p256dh);
  const mine = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const theirs = await crypto.subtle.importKey('raw', device, curve, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, pair.privateKey, 256));
  const secret = await hkdf(unb64(box.auth), shared, joined(enc.encode('WebPush: info\0'), device, mine), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, secret, enc.encode('Content-Encoding: nonce\0'), 12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, joined(data, new Uint8Array([2]))));
  return joined(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, sealed);
}

// ---------------------------------------------------------------- sending

/** The makers of phones and browsers, and what the owner of this installation added. The address comes from the app: it must not lead anywhere else. */
export function deliverable(endpoint: string, env: Env): boolean {
  if (!URL.canParse(endpoint) || endpoint.length > 2000) return false;
  const u = new URL(endpoint);
  if (postOffices(env).includes(u.origin)) return true;
  return u.protocol === 'https:' && !u.port && !u.username && /(?:^|\.)(?:push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(u.hostname);
}

/** No more than this fits in one message, encryption and all taken off. */
const ROOM = 3900;
/** iPhones from iOS 18.4 on show it by themselves, without starting anything. Others leave it to the service worker. */
export function message(p: Post, origin: string): Uint8Array<ArrayBuffer> {
  const say = (body: string) =>
    enc.encode(JSON.stringify({
      web_push: 8030,
      notification: { title: p.title.slice(0, 200) || 'Eventide', body, navigate: new URL(p.to, origin).href, lang: p.lang, dir: 'auto', ...(p.tag && { tag: p.tag }), silent: false },
      ...(p.badge !== undefined && { app_badge: p.badge }),
      // For the service worker: a computer shows a button, an iPhone has none.
      ...(p.call && p.call.to.length < 1500 && { call: p.call }),
      mutable: false,
    }));
  let body = p.body;
  let out = say(body);
  while (out.length > ROOM && body) {
    body = `${[...body].slice(0, Math.floor([...body].length * 0.8) - 1).join('').trimEnd()}…`;
    out = say(body.length > 1 ? body : (body = ''));
  }
  return out;
}

/** `gone`: that device does not want any more. `later`: worth another try. */
export type Fate = 'sent' | 'gone' | 'later' | 'refused';
export async function send(box: Mailbox, p: Post, origin: string, stamps: Stamps, env: Env, now = Date.now()): Promise<Fate> {
  if (!deliverable(box.endpoint, env)) return 'refused';
  const headers: Record<string, string> = {
    authorization: await stamp(new URL(box.endpoint).origin, origin, now, stamps, env),
    'content-encoding': 'aes128gcm',
    'content-type': 'application/octet-stream',
    ttl: String(Math.max(0, Math.round(p.ttl))),
    urgency: 'high',
  };
  if (p.tag) headers.topic = p.tag;
  let res: Response;
  try {
    res = await fetch(box.endpoint, { method: 'POST', headers, body: await encrypt(message(p, origin), box), redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  } catch {
    return 'later';
  }
  await res.body?.cancel();
  if (res.status >= 200 && res.status < 300) return 'sent';
  if (res.status === 404 || res.status === 410) return 'gone';
  if (res.status === 401 || res.status === 403) delete stamps[new URL(box.endpoint).origin]; // a new signature may please it
  return res.status === 429 || res.status >= 500 ? 'later' : 'refused';
}

/** Whether these are keys at all. */
export function mailbox(v: unknown, env: Env): Mailbox {
  const m = (v ?? {}) as Partial<Mailbox>;
  const good = (s: unknown, bytes: number) => {
    try {
      return typeof s === 'string' && unb64(s).length === bytes;
    } catch {
      return false;
    }
  };
  if (typeof m.endpoint !== 'string' || !deliverable(m.endpoint, env) || !good(m.p256dh, 65) || !good(m.auth, 16)) throw new Problem(400, 'mailbox', 'This server cannot send notifications to this device.');
  return { endpoint: m.endpoint, p256dh: m.p256dh!, auth: m.auth! };
}
