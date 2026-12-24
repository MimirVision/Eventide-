/** What every part of the server uses: who somebody is, how that is sealed, and how the calendar server and public links are asked. */
export interface Env {
  /** Encrypts the session cookie. Long and random. Changing it signs everybody out. */
  SESSION_SECRET?: string;
  /** Optional. Only these accounts may sign in, separated by commas. */
  ALLOWED_USERS?: string;
  /** Optional. Other CalDAV servers that may be used, as origins separated by commas. */
  CALDAV_SERVERS?: string;
  /** Set to 1 to permit sign-in over plain http from other machines. The password is then readable on the network. */
  ALLOW_HTTP?: string;
  /** Fetches public calendar links. The Node server supplies one that refuses private addresses. */
  fetchPublic?: (url: string, headers: Record<string, string>) => Promise<Response>;
  /** Hands a message to what sends the notifications of one account (bell.ts). Missing where nothing can be kept. */
  bell?: (name: string, message: object) => Promise<unknown>;
  /** Asks for what goes along from device to device with one account (bag.ts). 428: its password has to be tried first. Missing where nothing can be kept. */
  bag?: (name: string, pass: string, proven: boolean, body: string) => Promise<Response>;
  /** Optional. How often calendars are read for notifications, in minutes. */
  CHECK_EVERY?: string;
  /** Optional. Other places notifications may be sent to, as origins separated by commas. The makers of phones and browsers need not be named. */
  PUSH_SERVERS?: string;
  /** Optional. Other services for driving times, as addresses separated by commas. They have to speak like OSRM. */
  ROUTE_SERVERS?: string;
}

export interface Session {
  u: string;
  p: string;
  /** Origin of the server that holds this account's calendars. Apple spreads accounts over many. */
  o: string;
  /** Folder the calendars live in. Nothing outside it can be reached. */
  h: string;
  /** Issued at, ms. */
  t: number;
}

export const APPLE = 'https://caldav.icloud.com';
export const YEAR = 400 * 86_400; // seconds; the most browsers allow
const MAX_FEED = 12_000_000;
/** How long one question to the calendar server may take, and all of them together. The app itself waits 40 seconds: it should hear why, not give up first. */
export const TIMEOUT = 25_000;
export const WHOLE = 34_000;

export class Problem extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// ---------------------------------------------------------------- sealed with the secret

export const enc = new TextEncoder();
export const b64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export function secretOf(env: Env): string {
  const secret = env.SESSION_SECRET ?? '';
  if (secret.length < 24) throw new Problem(500, 'setup', 'The server has no SESSION_SECRET, or it is shorter than 24 characters.');
  return secret;
}
const keyOf = async (env: Env): Promise<CryptoKey> => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(secretOf(env))), 'AES-GCM', false, ['encrypt', 'decrypt']);

/** `about` is part of the seal: what was sealed as one thing cannot be passed off as another. */
export async function lock(data: Uint8Array<ArrayBuffer>, about: string, env: Env): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(about) }, await keyOf(env), data));
  const all = new Uint8Array(12 + ct.length);
  all.set(iv);
  all.set(ct, 12);
  return all;
}
/** Null when it was sealed with another secret, as something else, or not at all. */
export async function unlock(all: Uint8Array<ArrayBuffer>, about: string, env: Env): Promise<Uint8Array<ArrayBuffer> | null> {
  const key = await keyOf(env);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: enc.encode(about) }, key, all.slice(12)));
  } catch {
    return null;
  }
}

/** What the cookie holds. */
const COOKIE = 'eventide-session-1';
export const seal = async (s: Session, env: Env): Promise<string> => b64(await lock(enc.encode(JSON.stringify(s)), COOKIE, env));
export async function unseal(token: string, env: Env): Promise<Session | null> {
  secretOf(env);
  try {
    const pt = await unlock(unb64(token), COOKIE, env);
    const s = pt && (JSON.parse(new TextDecoder().decode(pt)) as Session);
    return s && Date.now() - s.t < YEAR * 1000 ? s : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- talking to the calendar server

/** Where a request may go: Apple's own machines, or servers the owner of this installation listed. */
export function allowed(u: URL, env: Env): boolean {
  if (u.protocol === 'https:' && u.port === '' && /(^|\.)icloud\.com(\.cn)?$/.test(u.hostname)) return true;
  return servers(env).includes(u.origin);
}
const origins = (list?: string) => (list ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => new URL(s).origin);
export const servers = (env: Env) => origins(env.CALDAV_SERVERS);
export const postOffices = (env: Env) => origins(env.PUSH_SERVERS);

export const basic = (u: string, p: string) => 'Basic ' + btoa(Array.from(enc.encode(`${u}:${p}`), (x) => String.fromCharCode(x)).join(''));

export interface Ask {
  method: string;
  headers?: Record<string, string>;
  body?: string;
}

export const timed = (e: unknown) => (e as Error | undefined)?.name === 'TimeoutError';
export function silent(at: URL, late: boolean): Problem {
  const who = /(^|\.)icloud\.com(\.cn)?$/.test(at.hostname) ? 'Apple\'s calendar server' : 'The calendar server';
  return new Problem(504, 'upstream', late ? `${who} did not answer in time. Try again in a minute.` : `Your server could not reach ${who.replace(/^The/, 'the')}. Try again in a minute.`);
}

/** Follows redirects by hand, so the password is never sent anywhere unexpected. `until` is when the app stops waiting. `spend` hears of every request before it is made. */
export async function dav(url: URL, auth: string, ask: Ask, env: Env, until = Date.now() + WHOLE, spend?: () => void): Promise<{ res: Response; url: URL }> {
  let at = url;
  let again = ask.method !== 'PUT' && ask.method !== 'DELETE'; // reading twice does no harm
  for (let hop = 0; hop < 5; hop++) {
    if (!allowed(at, env)) throw new Problem(502, 'upstream', 'The calendar server pointed somewhere unexpected.');
    const left = Math.min(TIMEOUT, until - Date.now());
    if (left <= 0) throw silent(at, true);
    spend?.();
    let res: Response;
    try {
      res = await fetch(at, {
        method: ask.method,
        headers: { 'user-agent': 'Eventide/1.0', accept: '*/*', ...ask.headers, authorization: auth },
        body: ask.body,
        redirect: 'manual',
        signal: AbortSignal.timeout(left),
      });
    } catch (e) {
      if (timed(e) || !again) throw silent(at, timed(e));
      again = false;
      hop--;
      continue;
    }
    if (res.status < 300 || res.status >= 400 || res.status === 304) return { res, url: at };
    const to = res.headers.get('location');
    await res.body?.cancel();
    if (!to || !URL.canParse(to, at)) throw new Problem(502, 'upstream', 'The calendar server pointed somewhere unexpected.');
    at = new URL(to, at);
  }
  throw new Problem(502, 'upstream', 'The calendar server kept redirecting.');
}

// ---------------------------------------------------------------- public links

/** Names that can only mean something inside a private network, and every numeric address, are refused. */
export function publicHost(u: URL): boolean {
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (h.startsWith('[') || /^[\d.]+$/.test(h) || !h.includes('.')) return false;
  return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa|test|invalid|example|onion)$/.test(h);
}

export interface Linked {
  /** Empty when nothing has changed since `etag`. */
  file: Uint8Array<ArrayBuffer> | null;
  charset?: string;
  etag?: string;
}
/** Reads a public calendar link, and never inside the local network. */
export async function readLink(link: string, etag: string, env: Env, spend?: () => void): Promise<Linked> {
  const raw = link.trim().replace(/^webcals?:\/\//i, 'https://');
  let at = URL.canParse(raw) ? new URL(raw) : null;
  if (!at || !publicHost(at)) throw new Problem(400, 'link', 'That is not a link this server can open. It should start with https:// or webcal://.');
  const headers: Record<string, string> = { 'user-agent': 'Eventide/1.0', accept: 'text/calendar, text/plain;q=0.8, */*;q=0.5' };
  if (etag) headers['if-none-match'] = etag.replace(/[\r\n]/g, '');
  const get = env.fetchPublic ?? ((url: string, h: Record<string, string>) => fetch(url, { headers: h, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) }));
  for (let hop = 0; hop < 6; hop++) {
    spend?.();
    let res: Response;
    try {
      res = await get(at.href, headers);
    } catch {
      throw new Problem(502, 'link', 'That link did not answer.');
    }
    const to = res.status > 300 && res.status < 400 && res.status !== 304 ? res.headers.get('location') : null;
    if (to) {
      await res.body?.cancel();
      const next: URL | null = URL.canParse(to, at) ? new URL(to, at) : null;
      if (!next || !publicHost(next)) throw new Problem(400, 'link', 'That link leads somewhere this server will not go.');
      at = next;
      continue;
    }
    if (res.status === 304) return { file: null };
    if (!res.ok) throw new Problem(502, 'link', `That link answered with an error (${res.status}).`);
    const file = await capped(res, MAX_FEED);
    if (!/BEGIN:VCALENDAR/i.test(new TextDecoder().decode(file.subarray(0, 4000)))) throw new Problem(415, 'link', 'There is no calendar at that link. If it is a web page, look for its .ics or "subscribe" link.');
    return { file, charset: /charset="?([\w-]{2,20})/i.exec(res.headers.get('content-type') ?? '')?.[1], etag: res.headers.get('etag') ?? undefined };
  }
  throw new Problem(502, 'link', 'That link kept redirecting.');
}
export async function capped(res: Response, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = res.body?.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      await reader.cancel();
      throw new Problem(413, 'link', 'That calendar is too large.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
