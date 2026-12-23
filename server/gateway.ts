/**
 * The one part that talks to Apple.
 *
 * Browsers may not call caldav.icloud.com themselves, so this turns a request from the app into a
 * CalDAV request and hands the answer back. It is a plain (Request) => Response function, so the same
 * file runs in Node and as a Cloudflare Worker.
 *
 * It stores nothing. The app-specific password travels inside a cookie that is encrypted with
 * SESSION_SECRET, cannot be read by scripts, and is only ever sent back to this server.
 */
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
}

interface Session {
  u: string;
  p: string;
  /** Origin of the server that holds this account's calendars. Apple spreads accounts over many. */
  o: string;
  /** Folder the calendars live in. Nothing outside it can be reached. */
  h: string;
  /** Issued at, ms. */
  t: number;
}

const APPLE = 'https://caldav.icloud.com';
const METHODS = new Set(['PROPFIND', 'REPORT', 'GET', 'PUT', 'DELETE']);
const YEAR = 400 * 86_400; // seconds; the most browsers allow
const MAX_BODY = 2_000_000;
const MAX_FEED = 12_000_000;
/** How long one question to the calendar server may take, and all of them together. The app itself waits 40 seconds: it should hear why, not give up first. */
const TIMEOUT = 25_000;
const WHOLE = 34_000;

class Problem extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

// ---------------------------------------------------------------- the sealed cookie

const enc = new TextEncoder();
const AAD = enc.encode('eventide-session-1');
const b64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function keyOf(env: Env): Promise<CryptoKey> {
  const secret = env.SESSION_SECRET ?? '';
  if (secret.length < 24) throw new Problem(500, 'setup', 'The server has no SESSION_SECRET, or it is shorter than 24 characters.');
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(secret)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(s: Session, env: Env): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, await keyOf(env), enc.encode(JSON.stringify(s))));
  const all = new Uint8Array(12 + ct.length);
  all.set(iv);
  all.set(ct, 12);
  return b64(all);
}
export async function unseal(token: string, env: Env): Promise<Session | null> {
  const key = await keyOf(env);
  try {
    const all = unb64(token);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: AAD }, key, all.slice(12));
    const s = JSON.parse(new TextDecoder().decode(pt)) as Session;
    return Date.now() - s.t < YEAR * 1000 ? s : null;
  } catch {
    return null;
  }
}

/** The __Host- prefix makes the browser refuse the cookie from any other site or over http. */
const cookieName = (secure: boolean) => (secure ? '__Host-eventide' : 'eventide');
const cookie = (secure: boolean, value: string, age: number) => `${cookieName(secure)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
function readCookie(req: Request, name: string): string {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

// ---------------------------------------------------------------- talking to the calendar server

/** Where a request may go: Apple's own machines, or servers the owner of this installation listed. */
function allowed(u: URL, env: Env): boolean {
  if (u.protocol === 'https:' && u.port === '' && /(^|\.)icloud\.com(\.cn)?$/.test(u.hostname)) return true;
  return servers(env).includes(u.origin);
}
const servers = (env: Env) => (env.CALDAV_SERVERS ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => new URL(s).origin);

const basic = (u: string, p: string) => 'Basic ' + btoa(Array.from(enc.encode(`${u}:${p}`), (x) => String.fromCharCode(x)).join(''));

interface Ask {
  method: string;
  headers?: Record<string, string>;
  body?: string;
}

const timed = (e: unknown) => (e as Error | undefined)?.name === 'TimeoutError';
function silent(at: URL, late: boolean): Problem {
  const who = /(^|\.)icloud\.com(\.cn)?$/.test(at.hostname) ? 'Apple\'s calendar server' : 'The calendar server';
  return new Problem(504, 'upstream', late ? `${who} did not answer in time. Try again in a minute.` : `Your server could not reach ${who.replace(/^The/, 'the')}. Try again in a minute.`);
}

/** Follows redirects by hand, so the password is never sent anywhere unexpected. `until` is when the app stops waiting. */
async function dav(url: URL, auth: string, ask: Ask, env: Env, until = Date.now() + WHOLE): Promise<{ res: Response; url: URL }> {
  let at = url;
  let again = ask.method !== 'PUT' && ask.method !== 'DELETE'; // reading twice does no harm
  for (let hop = 0; hop < 5; hop++) {
    if (!allowed(at, env)) throw new Problem(502, 'upstream', 'The calendar server pointed somewhere unexpected.');
    const left = Math.min(TIMEOUT, until - Date.now());
    if (left <= 0) throw silent(at, true);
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

const XML = { 'content-type': 'application/xml; charset=utf-8', depth: '0' };
const plain = (s: string) => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[\da-f]+);/gi, (_, e: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e.toLowerCase()] ?? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))));

/** The address inside one property. Workers have no XML parser, and this is all that is needed here. */
export function hrefIn(xml: string, prop: string): string | null {
  const m = new RegExp(`<(?:[\\w.-]+:)?${prop}(?:\\s[^>]*)?>\\s*<(?:[\\w.-]+:)?href(?:\\s[^>]*)?>\\s*([^<]+?)\\s*</`, 'i').exec(xml);
  return m ? plain(m[1]) : null;
}

async function ask(url: URL, auth: string, prop: string, body: string, env: Env, until: number): Promise<{ href: string | null; url: URL; status: number }> {
  const r = await dav(url, auth, { method: 'PROPFIND', headers: XML, body }, env, until);
  if (r.res.status === 401) throw new Problem(401, 'denied', 'denied');
  if (r.res.status === 403) throw new Problem(403, 'refused', 'The calendar server refused this account.');
  if (r.res.status === 429 || r.res.status >= 500) throw new Problem(503, 'busy', 'The calendar server is busy. Wait a minute and try again.');
  const text = await r.res.text().catch((e) => {
    throw silent(r.url, timed(e));
  });
  return { href: r.res.status < 300 ? hrefIn(text, prop) : null, url: r.url, status: r.res.status };
}

/** Who is this, and on which of Apple's machines are the calendars? */
async function discover(start: URL, auth: string, env: Env): Promise<{ o: string; h: string }> {
  const who = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>';
  const where = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>';
  const until = Date.now() + WHOLE; // for all the steps together
  let me = await ask(start, auth, 'current-user-principal', who, env, until);
  if (!me.href) me = await ask(new URL('/.well-known/caldav', start), auth, 'current-user-principal', who, env, until);
  if (!me.href) throw new Problem(502, 'upstream', `No calendar account was found at that address (${me.status}).`);
  const principal = new URL(me.href, me.url);
  const home = await ask(principal, auth, 'calendar-home-set', where, env, until);
  if (!home.href) throw new Problem(502, 'upstream', `This account has no calendars that apps may read (${home.status}).`);
  const h = new URL(home.href, home.url);
  if (!allowed(h, env)) throw new Problem(502, 'upstream', 'The calendar server pointed somewhere unexpected.');
  return { o: h.origin, h: h.pathname.endsWith('/') ? h.pathname : `${h.pathname}/` };
}

// ---------------------------------------------------------------- requests from the app

/** Only this app's own pages may use the server: other sites cannot send this header without permission. */
function fromApp(req: Request): void {
  const site = req.headers.get('sec-fetch-site');
  const origin = req.headers.get('origin');
  const same = !origin || (URL.canParse(origin) && new URL(origin).host === new URL(req.url).host);
  if (req.headers.get('x-eventide') !== '1' || (site && site !== 'same-origin') || !same) throw new Problem(403, 'origin', 'That request did not come from the app.');
}

async function limited(req: Request, max: number): Promise<string> {
  if (Number(req.headers.get('content-length') ?? 0) > max) throw new Problem(413, 'large', 'That is too large to send.');
  const text = await req.text();
  if (text.length > max) throw new Problem(413, 'large', 'That is too large to send.');
  return text;
}
async function fields(req: Request): Promise<Record<string, string>> {
  try {
    const v: unknown = JSON.parse(await limited(req, 20_000));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch (e) {
    if (e instanceof Problem) throw e;
  }
  throw new Problem(400, 'form', 'That request could not be read.');
}

/** The accounts this installation is for. None: whoever has one. */
const listed = (env: Env) => (env.ALLOWED_USERS ?? '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);

async function login(req: Request, env: Env, secure: boolean): Promise<Response> {
  await keyOf(env); // a server that is not set up says so before it takes a password anywhere
  const f = await fields(req);
  const user = (f.user ?? '').trim();
  let password = (f.password ?? '').trim();
  if (!user || !password || user.length > 200 || password.length > 200 || /[\r\n:]/.test(user)) throw new Problem(400, 'form', 'Fill in both the email address and the password.');
  const only = listed(env);
  if (only.length && !only.includes(user.toLowerCase())) throw new Problem(403, 'user', 'This installation only accepts the accounts its owner listed.');
  const start = f.server && f.server !== APPLE ? (URL.canParse(f.server) ? new URL(f.server) : null) : new URL(`${APPLE}/`);
  if (!start || !allowed(start, env)) throw new Problem(400, 'server', 'That calendar server is not allowed here.');
  const apple = /icloud\.com/.test(start.hostname);
  // Apple shows the password in groups of four; people paste it with spaces or without dashes.
  if (apple && /^[a-z]{16}$/i.test(password.replace(/[\s-]/g, ''))) password = password.replace(/[\s-]/g, '').toLowerCase().replace(/(.{4})(?=.)/g, '$1-');
  let found: { o: string; h: string };
  try {
    found = await discover(start, basic(user, password), env);
  } catch (e) {
    if (e instanceof Problem && e.code === 'denied')
      throw new Problem(401, 'denied', !apple ? 'The name or password was not accepted.' : /^([a-z]{4}-){3}[a-z]{4}$/.test(password) ? 'Apple did not accept that. Check the email address, or make a new app-specific password.' : 'Apple did not accept that. It has to be an app-specific password, which looks like xxxx-xxxx-xxxx-xxxx.');
    throw e;
  }
  const s: Session = { u: user, p: password, ...found, t: Date.now() };
  return json(200, { user, home: s.h }, { 'set-cookie': cookie(secure, await seal(s, env), YEAR) });
}

async function passDav(req: Request, s: Session, env: Env, secure: boolean): Promise<Response> {
  const method = (req.headers.get('x-dav-method') ?? '').toUpperCase();
  if (!METHODS.has(method)) throw new Problem(405, 'method', 'That is not something this server passes on.');
  const path = req.headers.get('x-dav-path') ?? '';
  const inside = (p: string) => p.startsWith(s.h) && !/%5c|\\/i.test(p) && !p.replace(/%2f/gi, '/').replace(/%2e/gi, '.').split('/').some((x) => x === '.' || x === '..');
  const u = URL.canParse(path, s.o) ? new URL(path, s.o) : null;
  if (!path.startsWith('/') || !u || u.origin !== s.o || !inside(u.pathname) || u.search || (u.pathname === s.h && method !== 'PROPFIND')) throw new Problem(403, 'path', 'That address is outside your calendars.');
  if (method === 'DELETE' && u.pathname.endsWith('/')) throw new Problem(403, 'path', 'Whole calendars cannot be deleted from here.');
  if (method === 'GET' && u.pathname.endsWith('/')) throw new Problem(403, 'path', 'Only single events can be read this way.');
  const headers: Record<string, string> = {};
  for (const h of ['depth', 'if-match', 'if-none-match', 'content-type']) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  if (headers['content-type'] && !/^(application\/xml|text\/calendar)\b/i.test(headers['content-type'])) headers['content-type'] = method === 'PUT' ? 'text/calendar; charset=utf-8' : 'application/xml; charset=utf-8';
  const body = method === 'DELETE' || method === 'GET' ? undefined : await limited(req, MAX_BODY);
  const auth = basic(s.u, s.p);
  const { res, url } = await dav(u, auth, { method, headers, body }, env);
  if (res.status === 401) {
    await res.body?.cancel();
    throw new Problem(401, 'signin', 'The calendar server no longer accepts this password.');
  }
  const out = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-type': res.headers.get('content-type') ?? 'text/plain' });
  for (const h of ['etag', 'location', 'retry-after']) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  // On the way to the phone, whoever compresses an answer may rewrite its version number. This one arrives as it was.
  const version = res.headers.get('etag');
  if (version) out.set('x-dav-etag', version);
  // Apple moved this account to another machine: remember the new one.
  if (url.origin !== s.o && allowed(url, env)) out.append('set-cookie', cookie(secure, await seal({ ...s, o: url.origin, t: Date.now() }, env), YEAR));
  return new Response(res.status === 204 || res.status === 304 ? null : res.body, { status: res.status, headers: out });
}

/** Reads a public calendar link. Only for people who are signed in, and never inside the local network. */
async function feed(req: Request, env: Env): Promise<Response> {
  const f = await fields(req);
  const raw = (f.url ?? '').trim().replace(/^webcals?:\/\//i, 'https://');
  let at = URL.canParse(raw) ? new URL(raw) : null;
  if (!at || !publicHost(at)) throw new Problem(400, 'link', 'That is not a link this server can open. It should start with https:// or webcal://.');
  const headers: Record<string, string> = { 'user-agent': 'Eventide/1.0', accept: 'text/calendar, text/plain;q=0.8, */*;q=0.5' };
  if (f.etag) headers['if-none-match'] = f.etag.replace(/[\r\n]/g, '');
  const get = env.fetchPublic ?? ((url: string, h: Record<string, string>) => fetch(url, { headers: h, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) }));
  for (let hop = 0; hop < 6; hop++) {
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
    if (res.status === 304) return new Response(null, { status: 304, headers: { 'cache-control': 'no-store' } });
    if (!res.ok) throw new Problem(502, 'link', `That link answered with an error (${res.status}).`);
    // Handed on as it is: the app finds out how it is written.
    const file = await capped(res, MAX_FEED);
    if (!/BEGIN:VCALENDAR/i.test(new TextDecoder().decode(file.subarray(0, 4000)))) throw new Problem(415, 'link', 'There is no calendar at that link. If it is a web page, look for its .ics or "subscribe" link.');
    const written = /charset="?([\w-]{2,20})/i.exec(res.headers.get('content-type') ?? '')?.[1];
    const h: Record<string, string> = { 'content-type': `text/calendar${written ? `; charset=${written}` : ''}`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    const tag = res.headers.get('etag');
    if (tag) h['x-feed-etag'] = tag;
    return new Response(file, { headers: h });
  }
  throw new Problem(502, 'link', 'That link kept redirecting.');
}
async function capped(res: Response, max: number): Promise<Uint8Array<ArrayBuffer>> {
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

/** Names that can only mean something inside a private network, and every numeric address, are refused. */
export function publicHost(u: URL): boolean {
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (h.startsWith('[') || /^[\d.]+$/.test(h) || !h.includes('.')) return false;
  return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa|test|invalid|example|onion)$/.test(h);
}

export async function gateway(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const secure = url.protocol === 'https:';
  try {
    fromApp(req);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    if (!secure && !local && env.ALLOW_HTTP !== '1') throw new Problem(403, 'insecure', 'Open the app over https. Over plain http the password could be read on the network.');
    const route = `${req.method} ${url.pathname}`;
    if (route === 'POST /api/login') return await login(req, env, secure);
    if (route === 'POST /api/logout') return json(200, {}, { 'set-cookie': cookie(secure, '', 0) });
    const token = readCookie(req, cookieName(secure));
    const s = token ? await unseal(token, env) : null;
    if (route === 'GET /api/me') {
      if (!s) await keyOf(env); // says so at once when the server is not set up
      // Whoever finds the address could connect an account of their own. The owner hears of that, in the app.
      const open = !local && !listed(env).length;
      if (!s) return json(200, { user: null, servers: servers(env), open });
      // Someone who keeps using the app stays signed in.
      const renew: Record<string, string> = Date.now() - s.t > 30 * 86_400_000 ? { 'set-cookie': cookie(secure, await seal({ ...s, t: Date.now() }, env), YEAR) } : {};
      return json(200, { user: s.u, home: s.h, server: servers(env).includes(s.o) ? s.o : undefined, servers: servers(env), open }, renew);
    }
    if (!s) throw new Problem(401, 'signin', 'Sign in again to keep syncing.');
    if (route === 'POST /api/dav') return await passDav(req, s, env, secure);
    if (route === 'POST /api/feed') return await feed(req, env);
    throw new Problem(404, 'none', 'There is nothing at this address.');
  } catch (e) {
    if (e instanceof Problem) return json(e.status, { error: e.code, message: e.message });
    return json(500, { error: 'server', message: 'Something went wrong on the server.' });
  }
}
