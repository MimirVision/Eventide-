/**
 * The one part that talks to Apple for the app.
 *
 * Browsers may not call caldav.icloud.com themselves, so this turns a request from the app into a
 * CalDAV request and hands the answer back. It is a plain (Request) => Response function, so the same
 * file runs in Node and as a Cloudflare Worker.
 *
 * It stores nothing itself. The app-specific password travels inside a cookie that is encrypted with
 * SESSION_SECRET, cannot be read by scripts, and is only ever sent back to this server. Only for those who
 * turn notifications on, a copy is handed to bell.ts, which has to ask the calendar server while the app is closed.
 * What is to be the same on every device of an account is kept by bag.ts.
 */
import { answers } from '../src/core/caldav.ts';
import { asking, isBook, versionOf, type Book } from '../src/core/cards.ts';
import { allowed, APPLE, b64, basic, dav, enc, Problem, readLink, seal, secretOf, servers, silent, timed, TIMEOUT, unseal, WHOLE, YEAR, type Env, type Session } from './common.ts';
import { drives } from './drive.ts';
import { publicKey } from './push.ts';
import { parseXml, plain } from './xml.ts';

const METHODS = new Set(['PROPFIND', 'REPORT', 'GET', 'PUT', 'DELETE']);
const MAX_BODY = 2_000_000;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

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

const XML = { 'content-type': 'application/xml; charset=utf-8', depth: '0' };
/** The address inside one property. That is all that is needed here. */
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

const who = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>';
/** Who is this, and on which of Apple's machines are the calendars? */
async function discover(start: URL, auth: string, env: Env): Promise<{ o: string; h: string }> {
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
async function read(req: Request, max = 20_000): Promise<Record<string, unknown>> {
  try {
    const v: unknown = JSON.parse(await limited(req, max));
    if (v && typeof v === 'object') return v as Record<string, unknown>;
  } catch (e) {
    if (e instanceof Problem) throw e;
  }
  throw new Problem(400, 'form', 'That request could not be read.');
}
const fields = async (req: Request): Promise<Record<string, string>> => Object.fromEntries(Object.entries(await read(req)).filter((e): e is [string, string] => typeof e[1] === 'string'));

/** The accounts this installation is for. None: whoever has one. */
const listed = (env: Env) => (env.ALLOWED_USERS ?? '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);

async function login(req: Request, env: Env, secure: boolean, before: Session | null): Promise<Response> {
  secretOf(env); // a server that is not set up says so before it takes a password anywhere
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
  await ring(s, env, { do: 'signed', session: s });
  // Somebody else's calendars from now on: the notifications of the account before must not come here any more.
  if (before && f.device && env.bell && (await bellOf(before, env)) !== (await bellOf(s, env))) await ring(before, env, { do: 'off', device: f.device });
  return json(200, { user, home: s.h }, { 'set-cookie': cookie(secure, await seal(s, env), YEAR) });
}

// ---------------------------------------------------------------- notifications

/** Stands for something without telling what it is. */
async function markOf(what: string, env: Env): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secretOf(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(what))));
}
/** The one who watches this account's calendars. Apple's machines count as one: accounts move between them. */
const bellOf = (s: Session, env: Env) => markOf(`eventide-bell-1\n${servers(env).includes(s.o) ? s.o : APPLE}\n${s.u.toLowerCase()}`, env);
/** In passing: whatever comes of it, the app gets its answer. */
const ring = async (s: Session, env: Env, message: object): Promise<void> => {
  if (env.bell) await env.bell(await bellOf(s, env), message).catch(() => undefined);
};

/** What the app has to say about notifications goes straight to the one who sends them. */
async function talk(req: Request, s: Session, env: Env): Promise<Response> {
  if (!env.bell) throw new Problem(501, 'nobell', 'This server cannot send notifications.');
  const m = await read(req, 200_000);
  if (!['on', 'off', 'look', 'test', 'seen', 'later'].includes(String(m.do))) throw new Problem(400, 'form', 'That request could not be read.');
  const say = { ...m, session: s, origin: new URL(req.url).origin };
  return json(200, await env.bell(await bellOf(s, env), say));
}

// ---------------------------------------------------------------- what goes along from device to device

/** An Apple Account has several addresses to sign in with, but only one folder. Elsewhere several people may share one. */
const bagOf = (s: Session, env: Env) => markOf(`eventide-bag-1\n${servers(env).includes(s.o) ? `${s.o}\n${s.u.toLowerCase()}` : APPLE}\n${s.h}`, env);

const keysOf = (s: Session, env: Env) => Promise.all([bagOf(s, env), markOf(`eventide-pass-1\n${s.p}`, env)]);
/** This device takes no part any more. In passing: the others only see it for a while longer if that does not work. */
async function leave(s: Session, env: Env, device: string): Promise<void> {
  if (env.bag) await env.bag(...(await keysOf(s, env)), false, JSON.stringify({ bye: device })).then((r) => r.body?.cancel()).catch(() => undefined);
}
/**
 * The cookie alone is not enough for this: it goes on being valid when its password was taken back at Apple's. So once a day the
 * calendar server is asked whether the password is still good.
 */
async function bag(req: Request, s: Session, env: Env): Promise<Response> {
  if (!env.bag) throw new Problem(501, 'nobag', 'This server cannot keep anything.');
  const body = await limited(req, MAX_BODY);
  const [name, pass] = await keysOf(s, env);
  let r = await env.bag(name, pass, false, body);
  if (r.status === 428) {
    const until = Date.now() + TIMEOUT;
    const good = (at: URL) => ask(at, basic(s.u, s.p), 'current-user-principal', who, env, until);
    await good(new URL(s.h, s.o))
      // Should it not want to say so about the folder, it is asked as when somebody signs in, which is known to work.
      .catch((e) => {
        if (e instanceof Problem && e.code === 'refused') return good(new URL('/', servers(env).includes(s.o) ? s.o : APPLE));
        throw e;
      })
      .catch((e) => {
        throw e instanceof Problem && e.code === 'denied' ? new Problem(401, 'signin', 'The calendar server no longer accepts this password.') : e;
      });
    r = await env.bag(name, pass, true, body);
  }
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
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
  const edit = method === 'PUT' || method === 'DELETE';
  // What somebody does here themselves is no news to them, and its alert should be known at once.
  const told = edit ? ring(s, env, { do: 'mine', href: u.pathname, ics: body ?? null }) : null;
  const { res, url } = await dav(u, auth, { method, headers, body }, env).catch(async (e) => {
    if (edit) await told!.then(() => ring(s, env, { do: 'again', href: u.pathname }));
    throw e;
  });
  if (edit) await told!.then(() => (res.ok ? undefined : ring(s, env, { do: 'again', href: u.pathname })));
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

/** Reads a public calendar link. Handed on as it is: the app finds out how it is written. */
async function feed(req: Request, env: Env): Promise<Response> {
  const f = await fields(req);
  const { file, charset, etag } = await readLink(f.url ?? '', f.etag ?? '', env);
  if (!file) return new Response(null, { status: 304, headers: { 'cache-control': 'no-store' } });
  const h: Record<string, string> = { 'content-type': `text/calendar${charset ? `; charset=${charset}` : ''}`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  if (etag) h['x-feed-etag'] = etag;
  return new Response(file, { headers: h });
}

/**
 * The contacts of this account, for the birthdays in them. The app asks for them only when somebody wants that. First it hears where
 * the address books are, then it asks each for its cards. They are passed on as they come: nothing of them is read or kept here.
 */
async function contacts(req: Request, s: Session, env: Env): Promise<Response> {
  const f = await read(req, 400_000);
  const until = Date.now() + WHOLE;
  const get = async (url: URL, body: string, depth = '0', method = 'PROPFIND') => {
    const r = await dav(url, basic(s.u, s.p), { method, headers: { ...XML, depth }, body }, env, until);
    // Not a word that would sign anybody out: the calendars may be read all the same.
    if (r.res.status === 401 || r.res.status === 403) throw new Problem(502, 'contacts', 'This sign-in may not read your contacts.');
    return r;
  };
  if (typeof f.book === 'string') {
    const book = URL.canParse(f.book) ? new URL(f.book) : null;
    if (!book || !allowed(book, env)) throw new Problem(403, 'path', 'That address is outside your contacts.');
    const some = Array.isArray(f.some) ? f.some.filter((h): h is string => typeof h === 'string') : [];
    const { res } = await (f.list === true ? get(book, asking.list, '1') : get(book, some.length ? asking.some(some) : asking.born, '1', 'REPORT'));
    return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  }
  const step = async (url: URL, body: string, prop: string) => {
    const { res, url: at } = await get(url, body);
    const href = res.status < 300 ? hrefIn(await res.text(), prop) : null;
    if (!href) throw new Problem(502, 'contacts', `No contacts were found for this account (${res.status}).`);
    return new URL(href, at);
  };
  const start = servers(env).includes(s.o) ? new URL('/.well-known/carddav', s.o) : new URL(`https://contacts.icloud.com${s.o.endsWith('.cn') ? '.cn' : ''}/`);
  const { res, url } = await get(await step(await step(start, who, 'current-user-principal'), asking.home, 'addressbook-home-set'), asking.books, '1');
  const books = answers(parseXml(await res.text()))?.items.filter(isBook) ?? [];
  return json(200, { books: books.map((b): Book => ({ at: new URL(b.href, url).href, version: versionOf(b) })) });
}

export async function gateway(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const secure = url.protocol === 'https:';
  try {
    fromApp(req);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    if (!secure && !local && env.ALLOW_HTTP !== '1') throw new Problem(403, 'insecure', 'Open the app over https. Over plain http the password could be read on the network.');
    const route = `${req.method} ${url.pathname}`;
    const token = readCookie(req, cookieName(secure));
    if (route === 'POST /api/login') return await login(req, env, secure, token && env.bell ? await unseal(token, env).catch(() => null) : null);
    const s = token && (route !== 'POST /api/logout' || env.bell || env.bag) ? await unseal(token, env) : null;
    if (route === 'POST /api/logout') {
      const { device } = await fields(req).catch(() => ({ device: '' }));
      if (s && device) await Promise.all([ring(s, env, { do: 'off', device }), leave(s, env, device)]);
      return json(200, {}, { 'set-cookie': cookie(secure, '', 0) });
    }
    if (route === 'GET /api/me') {
      secretOf(env); // says so at once when the server is not set up
      // Whoever finds the address could connect an account of their own. The owner hears of that, in the app.
      const open = !local && !listed(env).length;
      if (!s) return json(200, { user: null, servers: servers(env), open });
      // Someone who keeps using the app stays signed in.
      const renew: Record<string, string> = Date.now() - s.t > 30 * 86_400_000 ? { 'set-cookie': cookie(secure, await seal({ ...s, t: Date.now() }, env), YEAR) } : {};
      const bell = env.bell ? await publicKey(env).catch(() => undefined) : undefined;
      return json(200, { user: s.u, home: s.h, server: servers(env).includes(s.o) ? s.o : undefined, servers: servers(env), open, bell, bag: !!env.bag }, renew);
    }
    if (!s) throw new Problem(401, 'signin', 'Sign in again to keep syncing.');
    if (route === 'POST /api/dav') return await passDav(req, s, env, secure);
    if (route === 'POST /api/feed') return await feed(req, env);
    if (route === 'POST /api/contacts') return await contacts(req, s, env);
    if (route === 'POST /api/drive') return json(200, await drives(await read(req), env));
    if (route === 'POST /api/bell') return await talk(req, s, env);
    if (route === 'POST /api/bag') return await bag(req, s, env);
    throw new Problem(404, 'none', 'There is nothing at this address.');
  } catch (e) {
    if (e instanceof Problem) return json(e.status, { error: e.code, message: e.message });
    return json(500, { error: 'server', message: 'Something went wrong on the server.' });
  }
}

export { publicHost, seal, unseal, type Env } from './common.ts';
