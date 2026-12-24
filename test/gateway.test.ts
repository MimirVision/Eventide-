import { afterEach, describe, expect, it, vi } from 'vitest';
import { gateway, hrefIn, publicHost, seal, unseal, type Env } from '../server/gateway.ts';
import { fetchPublic, isPrivate } from '../server/public.ts';

const env: Env = { SESSION_SECRET: 'a-secret-that-is-long-enough-for-tests' };
const session = { u: 'ada@example.com', p: 'aaaa-bbbb-cccc-dddd', o: 'https://p42-caldav.icloud.com', h: '/1001/calendars/', t: Date.now() };
const cookieOf = async (over = {}, e = env) => `__Host-eventide=${await seal({ ...session, ...over }, e)}`;

const ask = (path: string, { method = 'POST', headers = {}, body = '{}', from = 'https://tide.example' }: { method?: string; headers?: Record<string, string>; body?: string; from?: string } = {}) =>
  new Request(`${from}${path}`, { method, headers: { 'x-eventide': '1', ...headers }, body: method === 'GET' ? undefined : body });
const dav = async (path: string, method = 'PROPFIND', headers: Record<string, string> = {}, over = {}) => gateway(ask('/api/dav', { headers: { cookie: await cookieOf(over), 'x-dav-method': method, 'x-dav-path': path, ...headers }, body: '<x/>' }), env);

/** Answers every outgoing request and remembers it. */
function upstream(answer: (url: URL, init: RequestInit) => Response) {
  const calls: { url: URL; init: RequestInit & { headers: Record<string, string> } }[] = [];
  vi.stubGlobal('fetch', async (url: URL | string, init: RequestInit & { headers: Record<string, string> }) => {
    calls.push({ url: new URL(url), init });
    return answer(new URL(url), init);
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const PRINCIPAL = '<multistatus xmlns="DAV:"><response><href>/principal/</href><propstat><prop><current-user-principal><href>/1001/principal/</href></current-user-principal></prop></propstat></response></multistatus>';
const HOME = '<ms:multistatus xmlns:ms="DAV:"><ms:response><ms:href>/principal/</ms:href><ms:propstat><ms:prop><C:calendar-home-set xmlns:C="urn:ietf:params:xml:ns:caldav"><ms:href>https://p42-caldav.icloud.com:443/1001/calendars/</ms:href></C:calendar-home-set></ms:prop></ms:propstat></ms:response></ms:multistatus>';

describe('signing in', () => {
  it('finds the account on the machine Apple keeps it on, and seals the password', async () => {
    const calls = upstream((u) => new Response(u.pathname === '/' ? PRINCIPAL : HOME, { status: 207 }));
    const r = await gateway(ask('/api/login', { body: JSON.stringify({ user: ' ada@example.com ', password: 'AAAA bbbb cccc dddd' }) }), env);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ user: 'ada@example.com', home: '/1001/calendars/' });
    const c = r.headers.get('set-cookie')!;
    expect(c).toMatch(/^__Host-eventide=[\w-]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/);
    expect(c).not.toContain('bbbb');
    const s = await unseal(c.split(/[=;]/)[1], env);
    expect(s).toMatchObject({ u: 'ada@example.com', p: 'aaaa-bbbb-cccc-dddd', o: 'https://p42-caldav.icloud.com', h: '/1001/calendars/' });
    expect(calls.map((x) => x.url.href)).toEqual(['https://caldav.icloud.com/', 'https://caldav.icloud.com/1001/principal/']);
    expect(calls.every((x) => x.init.redirect === 'manual' && x.init.headers.depth === '0')).toBe(true);
  });
  it('says what is wrong with a normal Apple password', async () => {
    upstream(() => new Response('', { status: 401 }));
    const r = await gateway(ask('/api/login', { body: JSON.stringify({ user: 'ada@example.com', password: 'hunter2' }) }), env);
    expect(r.status).toBe(401);
    expect((await r.json()).message).toMatch(/app-specific/);
    expect(r.headers.get('set-cookie')).toBeNull();
  });
  it('never sends the password to a place Apple did not own', async () => {
    const calls = upstream(() => new Response('', { status: 302, headers: { location: 'https://icloud.com.evil.example/' } }));
    const r = await gateway(ask('/api/login', { body: JSON.stringify({ user: 'a@b.c', password: 'x' }) }), env);
    expect(r.status).toBe(502);
    expect(calls.length).toBe(1);
  });
  it('says that it is not set up before the password goes anywhere', async () => {
    const calls = upstream(() => new Response(PRINCIPAL, { status: 207 }));
    for (const SESSION_SECRET of [undefined, '', 'short']) {
      const r = await gateway(ask('/api/login', { body: JSON.stringify({ user: 'ada@example.com', password: 'aaaa-bbbb-cccc-dddd' }) }), { SESSION_SECRET });
      expect([r.status, (await r.json()).message]).toEqual([500, expect.stringContaining('SESSION_SECRET')]);
    }
    expect(calls.length).toBe(0);
  });
  it('tells an Apple that is silent from an Apple that cannot be reached', async () => {
    const login = async () => {
      const r = await gateway(ask('/api/login', { body: JSON.stringify({ user: 'ada@example.com', password: 'aaaa-bbbb-cccc-dddd' }) }), env);
      return [r.status, (await r.json()).message];
    };
    let calls = upstream(() => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    expect(await login()).toEqual([504, 'Apple\'s calendar server did not answer in time. Try again in a minute.']);
    expect(calls.length).toBe(1);
    calls = upstream(() => {
      throw new TypeError('fetch failed');
    });
    expect(await login()).toEqual([504, 'Your server could not reach Apple\'s calendar server. Try again in a minute.']);
    expect(calls.length).toBe(2); // once more, as lines do drop
    let n = 0;
    upstream((u) => {
      if (!n++) throw new TypeError('fetch failed');
      return new Response(u.pathname === '/' ? PRINCIPAL : HOME, { status: 207 });
    });
    expect((await login())[0]).toBe(200);
  });
  it('is done before the app gives up waiting, however many steps are slow', async () => {
    vi.useFakeTimers();
    try {
      const waits: number[] = [];
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (waits.push(ms), new AbortController().signal));
      upstream((u) => {
        const left = waits.at(-1)!;
        vi.advanceTimersByTime(Math.min(left, 20_000)); // every step takes 20 seconds
        if (left < 20_000) throw new DOMException('timed out', 'TimeoutError');
        return new Response(u.pathname === '/' ? '<x/>' : HOME, { status: 207 });
      });
      const r = await gateway(ask('/api/login', { body: JSON.stringify({ user: 'ada@example.com', password: 'aaaa-bbbb-cccc-dddd' }) }), env);
      expect(r.status).toBe(504);
      expect(waits[0]).toBe(25_000);
      expect(waits[1]).toBeLessThanOrEqual(14_000);
      expect(waits.length).toBe(2);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
  it('refuses other servers unless the owner listed them, and people the owner did not', async () => {
    const calls = upstream(() => new Response('', { status: 500 }));
    const login = (o: object, e: Env = env) => gateway(ask('/api/login', { body: JSON.stringify({ user: 'ada@example.com', password: 'x', ...o }) }), e);
    for (const server of ['http://127.0.0.1:5232', 'https://evil.example', 'http://caldav.icloud.com', 'https://caldav.icloud.com:8443', 'file:///etc/passwd', 'nonsense']) expect((await login({ server })).status).toBe(400);
    expect((await login({}, { ...env, ALLOWED_USERS: 'ben@example.com' })).status).toBe(403);
    expect(calls.length).toBe(0);
    await login({ server: 'http://127.0.0.1:5232' }, { ...env, CALDAV_SERVERS: 'http://127.0.0.1:5232' });
    expect(calls[0].url.origin).toBe('http://127.0.0.1:5232');
  });
  it('needs https, except on the same computer', async () => {
    upstream(() => new Response('', { status: 401 }));
    const body = JSON.stringify({ user: 'a@b.c', password: 'x' });
    expect((await gateway(ask('/api/login', { body, from: 'http://192.168.1.20:8787' }), env)).status).toBe(403);
    expect((await gateway(ask('/api/login', { body, from: 'http://192.168.1.20:8787' }), { ...env, ALLOW_HTTP: '1' })).status).toBe(401);
    expect((await gateway(ask('/api/login', { body, from: 'http://localhost:8787' }), env)).status).toBe(401);
  });
  it('does nothing without a proper secret', async () => {
    for (const SESSION_SECRET of [undefined, '', 'short']) expect((await gateway(ask('/api/me', { method: 'GET' }), { SESSION_SECRET })).status).toBe(500);
  });
});

describe('who may call', () => {
  it('only pages of the app itself', async () => {
    const me = (headers: Record<string, string>) => gateway(new Request('https://tide.example/api/me', { headers }), env).then((r) => r.status);
    expect(await me({ 'x-eventide': '1' })).toBe(200);
    expect(await me({})).toBe(403);
    expect(await me({ 'x-eventide': '1', origin: 'https://evil.example' })).toBe(403);
    expect(await me({ 'x-eventide': '1', origin: 'null' })).toBe(403);
    expect(await me({ 'x-eventide': '1', 'sec-fetch-site': 'cross-site' })).toBe(403);
    expect(await me({ 'x-eventide': '1', 'sec-fetch-site': 'same-site' })).toBe(403);
    expect(await me({ 'x-eventide': '1', 'sec-fetch-site': 'same-origin', origin: 'https://tide.example' })).toBe(200);
  });
  it('a cookie that was changed, is too old or came from another installation is worth nothing', async () => {
    const c = await cookieOf();
    const flip = c.slice(0, -3) + (c.at(-3) === 'A' ? 'B' : 'A') + c.slice(-2);
    const old = await cookieOf({ t: Date.now() - 401 * 86_400_000 });
    const other = await cookieOf({}, { SESSION_SECRET: 'another-secret-that-is-long-enough!!' });
    for (const cookie of [flip, old, other, '__Host-eventide=', '__Host-eventide=%%%']) expect((await gateway(ask('/api/dav', { headers: { cookie } }), env)).status).toBe(401);
  });
  it('renews the sign-in of someone who keeps coming back', async () => {
    const r = await gateway(ask('/api/me', { method: 'GET', headers: { cookie: await cookieOf({ t: Date.now() - 40 * 86_400_000 }) } }), env);
    expect((await r.json()).user).toBe('ada@example.com');
    const s = await unseal(r.headers.get('set-cookie')!.split(/[=;]/)[1], env);
    expect(Date.now() - s!.t).toBeLessThan(5000);
  });
});

describe('passing requests on', () => {
  it('only inside the calendar folder', async () => {
    const calls = upstream(() => new Response('<ok/>', { status: 207 }));
    for (const p of ['/', '/1001/', '/1001/principal/', '/1002/calendars/x/', '//evil.example/1001/calendars/', 'https://evil.example/1001/calendars/', '/1001/calendars/../principal/', '/1001/calendars/%2e%2e/principal/', '/1001/calendars/..%2f..%2f1002/', '/1001/calendars/a%5c..%5cb', '/1001/calendars/home/?export', '', 'x']) expect((await dav(p)).status, p).toBe(403);
    expect(calls.length).toBe(0);
    expect((await dav('/1001/calendars/')).status).toBe(207);
    expect((await dav('/1001/calendars/home/a%2Fb.ics', 'PUT')).status).toBe(207);
    expect(calls.map((c) => c.url.href)).toEqual(['https://p42-caldav.icloud.com/1001/calendars/', 'https://p42-caldav.icloud.com/1001/calendars/home/a%2Fb.ics']);
  });
  it('only the five kinds of request the app uses, and never a whole calendar', async () => {
    const calls = upstream(() => new Response(null, { status: 204 }));
    for (const m of ['MKCALENDAR', 'PROPPATCH', 'MOVE', 'HEAD', 'POST', '', 'PUT\r\nX: y'.slice(0, 3) + 'X']) expect((await dav('/1001/calendars/home/a.ics', m)).status, m).toBe(405);
    expect((await dav('/1001/calendars/home/', 'DELETE')).status).toBe(403);
    expect((await dav('/1001/calendars/', 'DELETE')).status).toBe(403);
    expect((await dav('/1001/calendars/home/', 'GET')).status).toBe(403);
    expect(calls.length).toBe(0);
    expect((await dav('/1001/calendars/home/a.ics', 'DELETE', { 'if-match': '"1"' })).status).toBe(204);
    expect(calls[0].init.headers).toMatchObject({ 'if-match': '"1"' });
  });
  it('reads a single event, with its version number where nobody on the way rewrites it', async () => {
    const calls = upstream(() => new Response('BEGIN:VCALENDAR', { headers: { etag: '"9"', 'content-type': 'text/calendar' } }));
    const r = await dav('/1001/calendars/home/a.ics', 'GET');
    expect([r.status, r.headers.get('x-dav-etag'), await r.text()]).toEqual([200, '"9"', 'BEGIN:VCALENDAR']);
    expect([calls[0].init.method, calls[0].init.body]).toEqual(['GET', undefined]);
  });
  it('asks once more when a line drops, but never sends an edit twice by itself', async () => {
    for (const [method, times] of [['PROPFIND', 2], ['GET', 2], ['PUT', 1], ['DELETE', 1]] as const) {
      const calls = upstream(() => {
        throw new TypeError('fetch failed');
      });
      expect((await dav('/1001/calendars/home/a.ics', method)).status).toBe(504);
      expect(calls.length, method).toBe(times);
    }
  });
  it('adds the password itself and hands nothing private back', async () => {
    const calls = upstream(() => new Response('<ok/>', { status: 207, headers: { etag: '"9"', 'set-cookie': 'X-APPLE=1', 'x-apple-user-partition': '42', 'content-type': 'text/xml' } }));
    const r = await dav('/1001/calendars/home/', 'REPORT', { depth: '1', authorization: 'Basic nope', 'content-type': 'application/xml; charset=utf-8', 'x-forwarded-for': '1.2.3.4' });
    expect(calls[0].init.headers.authorization).toBe(`Basic ${Buffer.from('ada@example.com:aaaa-bbbb-cccc-dddd').toString('base64')}`);
    expect(Object.keys(calls[0].init.headers).sort()).toEqual(['accept', 'authorization', 'content-type', 'depth', 'user-agent']);
    expect([...r.headers.keys()].sort()).toEqual(['cache-control', 'content-type', 'etag', 'x-content-type-options', 'x-dav-etag']);
  });
  it('turns a refused password into a request to sign in, and follows an account that moved', async () => {
    upstream(() => new Response('', { status: 401, headers: { 'www-authenticate': 'Basic' } }));
    const r = await dav('/1001/calendars/');
    expect([r.status, (await r.json()).error, r.headers.get('www-authenticate')]).toEqual([401, 'signin', null]);
    upstream((u) => (u.hostname.startsWith('p42') ? new Response('', { status: 301, headers: { location: 'https://p50-caldav.icloud.com/1001/calendars/' } }) : new Response('<ok/>', { status: 207 })));
    const m = await dav('/1001/calendars/');
    expect(m.status).toBe(207);
    expect(await unseal(m.headers.get('set-cookie')!.split(/[=;]/)[1], env)).toMatchObject({ o: 'https://p50-caldav.icloud.com' });
  });
  it('explains when Apple cannot be reached', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); });
    expect((await dav('/1001/calendars/')).status).toBe(504);
  });
});

describe('contacts', () => {
  const ms = (inner: string) => `<multistatus xmlns="DAV:" xmlns:v="urn:ietf:params:xml:ns:carddav">${inner}</multistatus>`;
  const prop = (href: string, p: string) => `<response><href>${href}</href><propstat><prop>${p}</prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
  const BOOKS = 'https://p42-contacts.icloud.com/1001/carddavhome/';
  const apple = (u: URL) =>
    new Response(
      u.pathname === '/' ? PRINCIPAL
        : u.pathname === '/1001/principal/' ? ms(prop('/1001/principal/', '<v:addressbook-home-set><href>https://p42-contacts.icloud.com:443/1001/carddavhome/</href></v:addressbook-home-set>'))
          : u.pathname === '/1001/carddavhome/' ? ms(prop('/1001/carddavhome/', '<resourcetype><collection/></resourcetype>') + prop('/1001/carddavhome/card/', '<resourcetype><collection/><v:addressbook/></resourcetype><sync-token>st</sync-token><getctag xmlns="http://calendarserver.org/ns/"> c7 </getctag>'))
            : 'cards',
      { status: 207 },
    );
  const contacts = async (body: object, over = {}, e = env) => gateway(ask('/api/contacts', { headers: { cookie: await cookieOf(over, e) }, body: JSON.stringify(body) }), e);
  it('are looked for on the machine Apple keeps them on', async () => {
    const calls = upstream(apple);
    const r = await contacts({});
    expect([r.status, await r.json()]).toEqual([200, { books: [{ at: `${BOOKS}card/`, version: 'c7' }] }]);
    expect(calls.map((c) => `${c.init.method} ${c.url.href} ${c.init.headers.depth}`)).toEqual(['PROPFIND https://contacts.icloud.com/ 0', 'PROPFIND https://contacts.icloud.com/1001/principal/ 0', `PROPFIND ${BOOKS} 1`]);
    calls.length = 0;
    await contacts({}, { o: 'https://p201-caldav.icloud.com.cn' });
    expect(calls[0].url.href).toBe('https://contacts.icloud.com.cn/');
  });
  it('are asked for birthdays, and handed on as they come', async () => {
    const calls = upstream(apple);
    const r = await contacts({ book: `${BOOKS}card/` });
    expect([r.status, await r.text()]).toEqual([207, 'cards']);
    await contacts({ book: `${BOOKS}card/`, list: true });
    await contacts({ book: `${BOOKS}card/`, some: ['/1001/carddavhome/card/a.vcf', 7] });
    expect(calls.map((c) => [c.init.method, /<[dv]:([\w-]+)/.exec(String(c.init.body))?.[1]])).toEqual([['REPORT', 'addressbook-query'], ['PROPFIND', 'propfind'], ['REPORT', 'addressbook-multiget']]);
    expect(String(calls[0].init.body)).toMatch(/prop-filter name="BDAY"/);
    // A picture or a phone number is nobody's business here.
    for (const c of [calls[0], calls[2]]) expect([...String(c.init.body).matchAll(/<v:prop name="(\w+)"/g)].map((m) => m[1])).toEqual(['VERSION', 'FN', 'N', 'NICKNAME', 'ORG', 'BDAY']);
  });
  it('are only read at Apple, and only by whoever is signed in', async () => {
    const calls = upstream(apple);
    for (const book of ['https://evil.example/card/', 'http://p42-contacts.icloud.com/card/', '/1001/card/', '']) expect((await contacts({ book })).status, book).toBe(403);
    expect((await gateway(ask('/api/contacts'), env)).status).toBe(401);
    expect(calls.length).toBe(0);
  });
  it('that may not be read sign nobody out', async () => {
    upstream(() => new Response('', { status: 401 }));
    for (const b of [{}, { book: `${BOOKS}card/` }]) {
      const r = await contacts(b);
      expect([r.status, (await r.json()).error, r.headers.get('set-cookie')]).toEqual([502, 'contacts', null]);
    }
    upstream(() => new Response(ms(''), { status: 207 }));
    expect((await (await contacts({})).json()).message).toBe('No contacts were found for this account (207).');
  });
});

describe('notifications', () => {
  /** Whom the gateway talks to, and what it says. */
  const withBell = () => {
    const heard: { who: string; m: Record<string, unknown> }[] = [];
    return { heard, env: { ...env, bell: async (who: string, m: object) => (heard.push({ who, m: m as Record<string, unknown> }), { on: true, checked: null }) } as Env };
  };
  const post = async (path: string, body: object, e: Env, cookie = '') => gateway(ask(path, { headers: { cookie }, body: JSON.stringify(body) }), e);
  it('are offered by servers that can send them', async () => {
    const me = async (e: Env) => (await gateway(ask('/api/me', { method: 'GET', headers: { cookie: await cookieOf() } }), e)).json();
    expect((await me(withBell().env)).bell).toMatch(/^B[\w-]{86}$/);
    expect((await me(env)).bell).toBeUndefined();
    expect((await post('/api/bell', { do: 'look' }, env, await cookieOf())).status).toBe(501);
  });
  it('go to the one who watches the account, whose name says nothing', async () => {
    const { heard, env: e } = withBell();
    expect((await post('/api/bell', { do: 'look', device: 'd', session: 'made up', origin: 'https://evil.example' }, e)).status).toBe(401);
    expect(heard).toEqual([]);
    const r = await post('/api/bell', { do: 'look', device: 'd', session: 'made up', origin: 'https://evil.example' }, e, await cookieOf());
    expect(await r.json()).toEqual({ on: true, checked: null });
    await post('/api/bell', { do: 'later', device: 'd' }, e, await cookieOf({ u: 'ADA@example.com', o: 'https://p77-caldav.icloud.com' }));
    await post('/api/bell', { do: 'look' }, e, await cookieOf({ u: 'ben@example.com' }));
    expect(heard[0].m).toMatchObject({ do: 'look', device: 'd', session: { u: 'ada@example.com' }, origin: 'https://tide.example' });
    expect(heard[1].who).toBe(heard[0].who);
    expect(heard[2].who).not.toBe(heard[0].who);
    expect(heard[0].who).toMatch(/^[\w-]{43}$/);
    for (const m of ['signed', 'mine', '', 'constructor']) expect((await post('/api/bell', { do: m }, e, await cookieOf())).status).toBe(400);
    expect(heard.length).toBe(3);
  });
  it('hear of a new password, and stop for the account that was here before', async () => {
    const { heard, env: e } = withBell();
    upstream((u) => new Response(u.pathname === '/' ? PRINCIPAL : HOME, { status: 207 }));
    const login = (user: string, cookie: string) => post('/api/login', { user, password: 'aaaa-bbbb-cccc-dddd', device: 'phone' }, e, cookie);
    await login('ada@example.com', '');
    await login('ada@example.com', await cookieOf());
    expect(heard.map((h) => h.m.do)).toEqual(['signed', 'signed']);
    await login('ben@example.com', await cookieOf());
    expect(heard.slice(2).map((h) => [h.m.do, h.m.device, h.who === heard[0].who])).toEqual([['signed', undefined, false], ['off', 'phone', true]]);
  });
  it('end with signing out, for that device', async () => {
    const { heard, env: e } = withBell();
    const r = await post('/api/logout', { device: 'phone' }, e, await cookieOf());
    expect([r.status, r.headers.get('set-cookie')]).toEqual([200, expect.stringContaining('Max-Age=0')]);
    expect(heard.map((h) => h.m)).toEqual([{ do: 'off', device: 'phone' }]);
    expect((await post('/api/logout', {}, e, await cookieOf())).status).toBe(200);
    expect((await post('/api/logout', { device: 'phone' }, e)).status).toBe(200);
    expect(heard.length).toBe(1);
  });
  it('are no reason to fail when the one who sends them does', async () => {
    const e = { ...env, bell: async () => { throw new Error('no'); } } as unknown as Env;
    upstream((u) => new Response(u.pathname === '/' ? PRINCIPAL : HOME, { status: 207 }));
    expect((await post('/api/login', { user: 'ada@example.com', password: 'aaaa-bbbb-cccc-dddd' }, e)).status).toBe(200);
    expect((await post('/api/logout', { device: 'phone' }, e, await cookieOf())).status).toBe(200);
  });
});

describe('public calendar links', () => {
  const feed = async (url: string, e: Env = env, signed = true) => gateway(ask('/api/feed', { headers: signed ? { cookie: await cookieOf() } : {}, body: JSON.stringify({ url }) }), e);
  const ics = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';
  it('are read for people who are signed in', async () => {
    const got: string[] = [];
    const e: Env = { ...env, fetchPublic: async (u) => (got.push(u), new Response(ics, { headers: { etag: '"1"' } })) };
    const r = await feed('webcal://calendars.icloud.com/holidays/no.ics', e);
    expect([r.status, r.headers.get('x-feed-etag'), await r.text()]).toEqual([200, '"1"', ics]);
    expect(got).toEqual(['https://calendars.icloud.com/holidays/no.ics']);
    expect((await feed('https://x.example.com/a.ics', e, false)).status).toBe(401);
  });
  it('are handed on letter by letter, whatever alphabet they are in', async () => {
    const old = Uint8Array.from('BEGIN:VCALENDAR\r\nX-WR-CALNAME:Skolerute \xc5s\r\nEND:VCALENDAR\r\n', (c) => c.charCodeAt(0));
    const r = await feed('https://x.example.com/a.ics', { ...env, fetchPublic: async () => new Response(old, { headers: { 'content-type': 'text/calendar; charset=ISO-8859-1; x="\u00e5"' } }) });
    expect(r.headers.get('content-type')).toBe('text/calendar; charset=ISO-8859-1');
    expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([...old]);
  });
  it('never lead into the local network', async () => {
    const e: Env = { ...env, fetchPublic: async () => new Response('', { status: 302, headers: { location: 'http://169.254.169.254/latest/' } }) };
    expect((await feed('https://ok.example.com/a.ics', e)).status).toBe(400);
    for (const u of ['http://localhost/a', 'http://127.0.0.1/a', 'http://2130706433/a', 'http://0x7f.1/a', 'http://[::1]/a', 'http://nas.local/a', 'http://router/a', 'http://user:pw@example.com/a', 'ftp://example.com/a', 'file:///etc/passwd', '']) expect((await feed(u, { ...env, fetchPublic: async () => new Response(ics) })).status, u).toBe(400);
  });
  it('must hold a calendar', async () => {
    expect((await feed('https://ok.example.com/', { ...env, fetchPublic: async () => new Response('<html>') })).status).toBe(415);
    expect((await feed('https://ok.example.com/', { ...env, fetchPublic: async () => new Response('gone', { status: 404 }) })).status).toBe(502);
  });
  it('knows private addresses, also behind a public name', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::']) expect(isPrivate(ip), ip).toBe(true);
    for (const ip of ['17.253.144.10', '172.15.0.1', '172.32.0.1', '100.63.0.1', '2a01:b740:a42::1', '2620:149:af0::10']) expect(isPrivate(ip), ip).toBe(false);
    await expect(fetchPublic('http://localhost:1/', {})).rejects.toThrow();
    expect(publicHost(new URL('https://example.com'))).toBe(true);
  });
});

it('reads addresses out of answers, however they are spelled', () => {
  expect(hrefIn('<D:current-user-principal><D:href>/a&amp;b/</D:href></D:current-user-principal>', 'current-user-principal')).toBe('/a&b/');
  expect(hrefIn('<current-user-principal xmlns="DAV:">\n <href xmlns="DAV:"> /1/ </href>\n</current-user-principal>', 'current-user-principal')).toBe('/1/');
  expect(hrefIn('<current-user-principal><unauthenticated/></current-user-principal>', 'current-user-principal')).toBeNull();
});
