import { afterEach, describe, expect, it, vi } from 'vitest';
import { toDay } from '../src/core/cal.ts';
import { apart, before, minutes, roughly, starts, type Base, type Point } from '../src/core/drive.ts';
import { createIcs } from '../src/core/event.ts';
import { Store } from '../src/core/store.ts';
import type { Draft } from '../src/core/types.ts';
import { zoneFor } from '../src/core/tz.ts';
import { gateway, seal, type Env } from '../server/gateway.ts';

const HOME: Base = { place: 'Fjordgata 1', at: [59.9, 10.7] };
const WORK: Base = { place: 'Kontorveien 2', at: [59.95, 10.9] };
const HALL: Point = [59.92, 10.8];
const TUE = toDay(2027, 3, 9);
const at = (h: number, m = 0) => h * 60 + m;

describe('from where', () => {
  it('sets out from home in the evening, and from work in the middle of a working day', () => {
    const from = (day: number, min: number, off = false) => starts(HALL, day, min, { home: HOME, work: WORK, off }).map((s) => s.from);
    expect(from(TUE, at(18))).toEqual(['home', 'work']);
    expect(from(TUE, at(8))).toEqual(['home', 'work']);
    expect(from(TUE, at(13))).toEqual(['work', 'home']);
    expect(from(TUE, at(13), true)).toEqual(['home', 'work']);
    expect(from(TUE + 4, at(13))).toEqual(['home', 'work']);
    expect(starts(HALL, TUE, at(13), { home: HOME, work: null }).map((s) => s.from)).toEqual(['home']);
    expect(starts(HALL, TUE, at(13), { home: null, work: null })).toEqual([]);
  });
  it('knows when hardly anybody sets out from work', () => {
    const odd = (day: number, min: number, off = false) => starts(HALL, day, min, { home: HOME, work: WORK, off }).find((s) => s.from === 'work')!.odd;
    expect([at(8), at(9), at(13), at(18), at(19), at(19, 30)].map((m) => odd(TUE, m))).toEqual([true, false, false, false, false, true]);
    expect([odd(TUE + 4, at(13)), odd(TUE, at(13), true)]).toEqual([true, true]);
    expect(starts(HALL, TUE + 4, at(8), { home: HOME, work: null })[0].odd).toBeUndefined();
  });
  it('has nothing to say about what is next door, or on the other side of the earth', () => {
    expect(starts([59.901, 10.701], TUE, at(19), { home: HOME, work: null })).toEqual([]);
    expect(starts([40.7, -74], TUE, at(19), { home: HOME, work: null })).toEqual([]);
    // Somebody who works at home sets out from one place.
    expect(starts(HALL, TUE, at(19), { home: HOME, work: { place: 'x', at: [59.9001, 10.7001] } }).map((s) => s.from)).toEqual(['home']);
  });

  const zone = zoneFor('Europe/Oslo')!;
  const day = (...list: (Partial<Draft> & { from: number; to: number })[]) => {
    const s = new Store();
    s.setZone(zone);
    s.reset(
      [{ id: 'a', name: 'A', color: '#888', source: 'local', readOnly: false, shared: false, order: 0 }],
      list.map(({ from, to, ...x }, i) => {
        const t = TUE * 86_400_000;
        const d: Draft = { title: `T${i}`, calId: 'a', allDay: false, tz: zone.id, start: t + from * 60_000, end: t + to * 60_000, place: '', geo: null, notes: '', url: '', rule: null, alarms: [], travel: 0, ...x };
        return { calId: 'a', href: `/a/${i}.ics`, ics: createIcs(d, 0, `t${i}`).ics };
      }),
    );
    return s;
  };
  it('may come from what has just ended', () => {
    const pool: Point = [59.93, 10.76];
    const s = day({ from: at(16), to: at(17), place: 'Badet\nBadeveien 3, Oslo', geo: pool }, { from: at(17), to: at(17, 30), title: 'Call' }, { from: at(10), to: at(11), place: 'Far back', geo: pool });
    const o = before(s, TUE, at(18));
    expect(o?.ev.title).toBe('T0');
    expect(starts(HALL, TUE, at(18), { home: HOME, work: WORK }, o)).toMatchObject([{ from: 'home' }, { from: 'before', at: pool, name: 'Badet' }, { from: 'work' }]);
    expect(before(s, TUE, at(16, 30))).toBeNull();
    expect(before(s, TUE, at(20))).toBeNull();
    expect(before(s, TUE, at(18), o!.ev.key)).toBeNull();
    expect(before(s, TUE + 1, at(18))).toBeNull();
  });
});

describe('how long', () => {
  it('is said in fives, and never too short', () => {
    expect([119, 120, 299, 300, 301, 1510, 3600, 8 * 3600].map((s) => minutes(s))).toEqual([null, 5, 5, 5, 10, 30, 60, 480]);
    expect(minutes(undefined)).toBeNull();
    expect(minutes(-1)).toBeNull();
    expect(minutes(8 * 3600 + 1)).toBeNull();
  });
  it('is about right on the sphere', () => {
    expect(apart([59.91, 10.75], [60.39, 5.32])).toBeGreaterThan(300_000);
    expect(apart([59.91, 10.75], [60.39, 5.32])).toBeLessThan(310_000);
    expect(apart(HALL, HALL)).toBe(0);
    expect(minutes(roughly([59.91, 10.75], [59.95, 10.85]))).toBe(20);
  });
});

describe('asking the services', () => {
  const env: Env = { SESSION_SECRET: 'a-secret-that-is-long-enough-for-tests' };
  const session = { u: 'ada@example.com', p: 'aaaa-bbbb-cccc-dddd', o: 'https://p42-caldav.icloud.com', h: '/1001/calendars/', t: Date.now() };
  const ask = async (body: unknown, e = env, cookie = true) =>
    gateway(new Request('https://tide.example/api/drive', { method: 'POST', headers: { 'x-eventide': '1', ...(cookie && { cookie: `__Host-eventide=${await seal(session, e)}` }) }, body: JSON.stringify(body) }), e);
  /** As OSRM writes it, with one leg from each point to the next. */
  const route = (secs: number[], distance = 12) => ({
    code: 'Ok',
    routes: [{ legs: secs.map((duration) => ({ steps: [], weight: duration, distance: duration * 15, summary: '', duration })), weight_name: 'routability', weight: 1, distance: 1, duration: secs.reduce((a, b) => a + b, 0) }],
    waypoints: [...secs, 0].map(() => ({ hint: 'x', distance, name: '', location: [10, 59] })),
  });
  function services(answer: (u: URL) => Response | Promise<Response>) {
    const calls: { url: URL; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url: new URL(url), init });
      return answer(new URL(url));
    });
    return calls;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('asks once for all, tells nothing but the places, and reads the ways there', async () => {
    const calls = services(() => Response.json(route([600.4, 610, 1200, 1210, 90])));
    const r = await ask({ from: [HOME.at, WORK.at, [59.93, 10.76]], to: HALL });
    expect(await r.json()).toEqual({ secs: [600, 1200, 90] });
    expect(calls.length).toBe(1);
    expect(calls[0].url.href).toBe('https://routing.openstreetmap.de/routed-car/route/v1/driving/10.70000,59.90000;10.80000,59.92000;10.90000,59.95000;10.80000,59.92000;10.76000,59.93000;10.80000,59.92000?overview=false&continue_straight=false');
    expect(calls[0].init.headers).toEqual({ 'user-agent': 'Eventide/1.0', accept: 'application/json' });
    expect(calls[0].init.body).toBeUndefined();
  });
  it('turns to the other service when the first is down, slow or talks nonsense', async () => {
    for (const bad of [() => new Response('<html>', { status: 502 }), () => Response.json({ message: 'no' }), () => Response.json({ code: 'Ok', routes: [] }), () => Promise.reject(new Error('gone'))]) {
      const calls = services((u) => (/osrm/.test(u.host) ? Response.json(route([700])) : bad()));
      expect(await (await ask({ from: [HOME.at], to: HALL })).json()).toEqual({ secs: [700] });
      expect(calls.map((c) => c.url.host)).toEqual(['routing.openstreetmap.de', 'router.project-osrm.org']);
    }
    services(() => new Response('', { status: 503 }));
    const r = await ask({ from: [HOME.at], to: HALL });
    expect(r.status).toBe(502);
    expect(await r.json()).toMatchObject({ error: 'drive' });
  });
  it('says so when no road leads there, and still finds the way from the likeliest place', async () => {
    services(() => Response.json({ code: 'NoRoute', message: 'Impossible route between points' }, { status: 400 }));
    expect(await (await ask({ from: [HOME.at], to: HALL })).json()).toEqual({ secs: [-1] });
    const calls = services((u) => (u.pathname.split(';').length > 2 ? Response.json({ code: 'NoRoute' }, { status: 400 }) : Response.json(route([800]))));
    expect(await (await ask({ from: [HOME.at, WORK.at], to: HALL })).json()).toEqual({ secs: [800, null] });
    expect(calls.length).toBe(2);
    services(() => Response.json(route([800], 4000)));
    expect(await (await ask({ from: [HOME.at], to: HALL })).json()).toEqual({ secs: [-1] });
  });
  it('only for those who are signed in, only for places on earth, and where it is told to', async () => {
    const calls = services(() => Response.json(route([300])));
    expect((await ask({ from: [HOME.at], to: HALL }, env, false)).status).toBe(401);
    for (const m of [{}, { from: [], to: HALL }, { from: [HOME.at], to: [91, 0] }, { from: [HOME.at], to: 'x' }, { from: [[1, 2, 3]], to: HALL }, { from: Array(4).fill(HOME.at), to: HALL }, { from: [[NaN, 1]], to: HALL }])
      expect((await ask(m)).status).toBe(400);
    expect(calls.length).toBe(0);
    await ask({ from: [HOME.at], to: HALL }, { ...env, ROUTE_SERVERS: 'http://roads.example:5000/, http://other.example' });
    expect(calls[0].url.href).toMatch(/^http:\/\/roads\.example:5000\/route\/v1\/driving\//);
  });
});
