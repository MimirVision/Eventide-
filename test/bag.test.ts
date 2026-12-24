/** What goes along from device to device: how two devices agree, and the part of the server that keeps it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bag } from '../server/bag.ts';
import type { Box } from '../server/box.ts';
import { gateway, seal, type Env } from '../server/gateway.ts';
import { blend, type Heard, type Say, type Thing } from '../src/core/bag.ts';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 24, 7);

describe('two devices that have changed the same thing', () => {
  it('takes what only one of them has changed', () => {
    expect(blend('a', 'a', 'b', true)).toBe('b');
    expect(blend('a', 'b', 'a', false)).toBe('b');
    expect(blend(undefined, { x: 1, y: 2 }, { y: 2, x: 1 }, true)).toEqual({ y: 2, x: 1 });
  });
  it('goes by the newer one where it cannot be both', () => {
    expect(blend('a', 'b', 'c', true)).toBe('b');
    expect(blend('a', 'b', 'c', false)).toBe('c');
    expect(blend(null, 5, null, false)).toBe(5);
  });
  it('keeps what was added to a list on either side, and leaves out what was taken out', () => {
    expect(blend(['Ada', 'Bo'], ['Ada', 'Bo', 'Cy'], ['Bo', 'Di'], true)).toEqual(['Bo', 'Di', 'Cy']);
    expect(blend([], ['Ada'], ['ada', 'Bo'], false)).toEqual(['ada', 'Bo']);
    expect(blend(['a', 'b'], ['b'], ['a'], true)).toEqual([]);
  });
  it('tells sets and people apart by their names, and works out each by itself', () => {
    const work = { id: '1', name: 'Work', cals: ['a'] };
    expect(blend([], [work], [{ id: '2', name: 'work', cals: ['b'] }, { id: '3', name: 'Home', cals: [] }], false)).toEqual([{ id: '2', name: 'work', cals: ['b', 'a'] }, { id: '3', name: 'Home', cals: [] }]);
    // One has given it another calendar, the other has taken one out.
    expect(blend([{ ...work, cals: ['a', 'b'] }], [{ ...work, cals: ['a', 'b', 'c'] }], [{ ...work, cals: ['b'] }], true)).toEqual([{ ...work, cals: ['b', 'c'] }]);
  });
  it('does the same with names and colours by calendar', () => {
    expect(blend({ a: { name: 'A' } }, { a: { name: 'A', color: '#111111' }, b: { name: 'B' } }, { a: { name: 'AA' } }, true)).toEqual({ a: { name: 'AA', color: '#111111' }, b: { name: 'B' } });
    expect(blend({ a: true, b: false }, { a: true }, { a: true, b: false, c: true }, false)).toEqual({ a: true, c: true });
  });
  it('does not take apart what belongs together', () => {
    const [oslo, bergen, home] = [{ name: 'Oslo', lat: 59.91, lon: 10.75 }, { name: 'Bergen', lat: 60.39, lon: 5.32 }, { name: 'Oslo', lat: 59.95, lon: 10.75 }];
    expect(blend(oslo, bergen, home, false, true)).toEqual(home);
    expect(blend(oslo, bergen, home, true, true)).toEqual(bergen);
  });
  it('comes to the same whichever of them asks first', () => {
    const base = { a: 1, b: { x: ['p', 'q'] }, c: [1, 2] };
    const [one, two] = [{ a: 2, b: { x: ['p'] }, c: [1, 2, 3] }, { a: 3, b: { x: ['p', 'q', 'r'], y: 1 }, c: [2] }];
    expect(blend(base, one, two, true)).toEqual({ a: 2, b: { x: ['p', 'r'], y: 1 }, c: [2, 3] });
    expect(blend(base, two, one, false)).toEqual({ a: 2, b: { x: ['p', 'r'], y: 1 }, c: [2, 3] });
  });
});

const store = () => {
  const kept = new Map<string, Uint8Array<ArrayBuffer>>();
  const box: Box & { kept: typeof kept; alarm: number | null; writes: string[] } = {
    kept, alarm: null, writes: [],
    get: async (k) => kept.get(k),
    put: async (k, v) => void (box.writes.push(k), kept.set(k, v)),
    drop: async (k) => void kept.delete(k),
    empty: async () => void (kept.clear(), (box.alarm = null)),
    wake: async (at) => void (box.alarm = at),
  };
  return box;
};

describe('the bag on the server', () => {
  let env: Env;
  let box: ReturnType<typeof store>;
  let bag: Bag;
  let clock = T0;
  let id = '';
  /** No two things are done in the same moment. */
  let n = 0;
  const thing = (k: string, v: unknown, rev = 0, t = clock - n++): Thing => ({ k, v, rev, t });
  const say = async (m: Say, { pass = 'p1', proven = false } = {}) => (await bag.answer(pass, proven, JSON.stringify({ id, ...m })))!;
  const put = (...things: Thing[]) => say({ put: things });
  const names = (h: Heard) => h.things.map((x) => x.k);
  beforeEach(async () => {
    clock = T0;
    n = 0;
    env = { SESSION_SECRET: 'a-secret-that-is-long-enough-for-tests' };
    box = store();
    bag = new Bag(box, env, () => clock);
    id = '';
    id = (await say({ since: 0 }, { proven: true })).id;
  });

  it('wants the password tried before it says anything, and again a day later', async () => {
    box = store();
    bag = new Bag(box, env, () => clock);
    expect(await say({ since: 0 })).toBeNull();
    expect(box.kept.size).toBe(0);
    expect(await say({ since: 0 }, { proven: true })).toMatchObject({ on: true, seq: 0, things: [] });
    clock += DAY - 1;
    expect(await say({ since: 0 })).not.toBeNull();
    expect(await say({ since: 0 }, { pass: 'p2' })).toBeNull();
    clock += 1;
    expect(await say({ since: 0 })).toBeNull();
  });
  it('gives every change a version, and tells what is new since one', async () => {
    const a = await put(thing('set:theme', 'dusk'), thing('link:feed-1', { url: 'https://x.example/a.ics' }));
    expect(a.done).toEqual({ 'set:theme': 1, 'link:feed-1': 2 });
    expect(await say({ since: 0 })).toMatchObject({ seq: 2, things: [{ k: 'set:theme', v: 'dusk', rev: 1, t: T0 }, { k: 'link:feed-1', rev: 2 }] });
    const b = await say({ since: 2, put: [thing('set:theme', 'forest', 1)] });
    expect(b).toMatchObject({ seq: 3, done: { 'set:theme': 3 }, held: [] });
    expect(names(b)).toEqual(['set:theme']);
    expect(names(await say({ since: 3 }))).toEqual([]);
    expect(await say({ get: ['link:feed-1', 'set:none'] })).toMatchObject({ things: [{ k: 'link:feed-1', rev: 2 }] });
  });
  it('changes nothing that somebody else has changed in the meantime', async () => {
    await put(thing('set:theme', 'dusk'));
    expect(await put(thing('set:theme', 'forest'))).toMatchObject({ done: {}, held: [{ k: 'set:theme', v: 'dusk', rev: 1 }] });
    expect(await put(thing('set:theme', 'forest', 7))).toMatchObject({ done: {}, held: [{ v: 'dusk' }] });
    expect(await put(thing('set:theme', 'forest', 1))).toMatchObject({ done: { 'set:theme': 2 }, held: [] });
    // Sent twice, because the answer got lost: it is like that already.
    expect(await put(thing('set:theme', 'forest', 1))).toMatchObject({ done: { 'set:theme': 2 }, held: [] });
    expect(await say({ since: 0 })).toMatchObject({ seq: 2 });
  });
  it('knows a change again that was in already, though the device never heard so', async () => {
    const [mine, theirs] = [T0 - 5000, T0 - 3000];
    await put(thing('set:theme', 'dusk', 0, mine));
    await put(thing('set:theme', 'forest', 1, theirs));
    expect(await put(thing('set:theme', 'dusk', 0, mine))).toMatchObject({ done: {}, held: [{ v: 'forest', rev: 2, by: [mine, theirs] }] });
    // Put in, and deleted by somebody else: sending it once more does not bring it back. Making it again does.
    await put(thing('cal:own-1', { name: 'Cabin' }), thing('/own-1/a.ics', 'A', 0, mine));
    await put(thing('/own-1/a.ics', null, 4, theirs));
    expect(await put(thing('/own-1/a.ics', 'A', 0, mine))).toMatchObject({ done: {}, held: [{ k: '/own-1/a.ics', v: null, rev: 5, by: [mine, theirs] }] });
    expect(await put(thing('/own-1/a.ics', 'A', 0, T0))).toMatchObject({ done: { '/own-1/a.ics': 6 } });
    // It remembers the last few, as they were said, also by a clock that is ahead.
    for (let i = 1; i < 6; i++) await put(thing('/own-1/a.ics', `A${i}`, 5 + i, T0 + i * DAY));
    expect((await say({ get: ['/own-1/a.ics'] })).things).toEqual([{ k: '/own-1/a.ics', v: 'A5', rev: 11, t: T0, by: [2, 3, 4, 5].map((i) => T0 + i * DAY) }]);
  });
  it('can keep that nothing was chosen, and something again after that', async () => {
    await put(thing('set:tz', 'Europe/Oslo'));
    expect(await put(thing('set:tz', null, 1))).toMatchObject({ done: { 'set:tz': 2 } });
    expect(await say({ since: 1 })).toMatchObject({ things: [{ k: 'set:tz', v: null, rev: 2 }] });
    expect(await put(thing('set:tz', 'Asia/Tokyo', 1))).toMatchObject({ done: {}, held: [{ k: 'set:tz', v: null, rev: 2 }] });
    expect(await put(thing('set:tz', 'Asia/Tokyo', 2))).toMatchObject({ done: { 'set:tz': 3 }, held: [] });
  });
  it('believes no clock that is ahead of its own', async () => {
    await put(thing('set:theme', 'dusk', 0, T0 + 9 * DAY), thing('set:sky', 2, 0, T0 - DAY));
    expect((await say({ since: 0 })).things.map((x) => x.t)).toEqual([T0, T0 - DAY]);
  });
  it('keeps events only in a calendar that is there', async () => {
    expect(await put(thing('/own-1/a.ics', 'BEGIN'))).toMatchObject({ done: {}, lost: ['/own-1/a.ics'] });
    const h = await put(thing('cal:own-1', { name: 'Cabin' }), thing('/own-1/a.ics', 'A'), thing('/own-1/b.ics', 'B'));
    expect(h.done).toEqual({ 'cal:own-1': 1, '/own-1/a.ics': 2, '/own-1/b.ics': 3 });
    // Deleted here, changed there.
    expect(await put(thing('/own-1/a.ics', null, 2))).toMatchObject({ done: { '/own-1/a.ics': 4 } });
    expect(await put(thing('/own-1/a.ics', 'A2', 2))).toMatchObject({ held: [{ k: '/own-1/a.ics', v: null, rev: 4 }] });
    expect(await put(thing('/own-1/a.ics', 'A2'))).toMatchObject({ done: { '/own-1/a.ics': 5 } });
    expect(await say({ since: 3 })).toMatchObject({ things: [{ k: '/own-1/a.ics', v: 'A2', rev: 5 }] });
    expect(await put(thing('/own-1/none.ics', null, 9))).toMatchObject({ done: { '/own-1/none.ics': 0 } });
    // The calendar goes, and all in it. A note stays behind.
    await put(thing('cal:own-1', null, 1));
    expect(await say({ since: 0 })).toMatchObject({ things: [{ k: 'cal:own-1', v: null, rev: 6 }] });
    expect(await put(thing('/own-1/b.ics', 'B2', 3))).toMatchObject({ lost: ['/own-1/b.ics'] });
    expect([...box.kept.keys()].sort()).toEqual(['cover', 'page.things']);
    // The same name again: nothing of the old one comes back.
    await put(thing('cal:own-1', { name: 'Cabin' }));
    expect(names(await say({ since: 6 }))).toEqual(['cal:own-1']);
  });
  it('takes nothing that is no thing', async () => {
    const odd = ['', 'theme', 'set:', 'set:a b', '/own-1', '/own-1/x/y', '/1001/calendars/home/a.ics', '/../a.ics', 'cal:../x', 'x'.repeat(2000), 7, null] as string[];
    const h = await put(...odd.map((k) => thing(k, 1)), thing('set:theme', 'dusk'));
    expect([h.lost.length, Object.keys(h.done)]).toEqual([odd.length, ['set:theme']]);
    for (const body of ['', '7', 'null', '{']) await expect(bag.answer('p1', true, body)).rejects.toMatchObject({ status: 400 });
    expect((await say({ since: 0 })).things.length).toBe(1);
  });
  it('can be read by nobody who has only the box, and starts over with another secret', async () => {
    await put(thing('link:feed-1', { url: 'https://secret.example/work.ics' }), thing('cal:own-1', { name: 'Cabin' }), thing('/own-1/a.ics', 'SUMMARY:Surprise'));
    const all = [...box.kept.values()].map((b) => new TextDecoder('latin1').decode(b)).join('') + [...box.kept.keys()].join('');
    expect(all).not.toMatch(/secret|Cabin|Surprise|feed-1/);
    // Moved to another place inside the box, it is no good either.
    const [a, b] = [box.kept.get('page.things')!, box.kept.get('page.own-1')!];
    box.kept.set('page.things', b).set('page.own-1', a);
    bag = new Bag(box, env, () => clock);
    expect(names(await say({ since: 0 }))).toEqual([]);
    box.kept.set('page.things', a).set('page.own-1', b);
    bag = new Bag(box, { SESSION_SECRET: 'another-secret-that-is-long-enough' }, () => clock);
    const h = await say({ since: 5 }, { proven: true });
    expect([h.id === id, h.seq, h.things]).toEqual([false, 0, []]);
    // Without any secret nothing is thrown away.
    bag = new Bag(box, {}, () => clock);
    await expect(say({ since: 0 }, { proven: true })).rejects.toMatchObject({ code: 'setup' });
    expect(box.kept.size).toBeGreaterThan(0);
  });
  it('is written down, and there again after a restart', async () => {
    await put(thing('set:theme', 'dusk'), thing('cal:own-1', { name: 'Cabin' }), thing('/own-1/a.ics', 'A'));
    bag = new Bag(box, env, () => clock);
    expect(names(await say({ since: 0 }))).toEqual(['set:theme', 'cal:own-1', '/own-1/a.ics']);
    // Asking writes nothing.
    box.writes = [];
    await say({ since: 0 });
    expect(box.writes).toEqual([]);
    await put(thing('/own-1/a.ics', 'A2', 3));
    expect(box.writes).toEqual(['cover', 'page.own-1']);
  });
  it('is turned off for everybody, which empties it, and on again', async () => {
    await put(thing('set:theme', 'dusk'), thing('cal:own-1', { name: 'Cabin' }), thing('/own-1/a.ics', 'A'));
    const off = await say({ on: false, since: 3 });
    expect(off).toMatchObject({ on: false, things: [] });
    expect(off.id).not.toBe(id);
    expect([...box.kept.keys()]).toEqual(['cover']);
    // Another device, which does not know yet, puts nothing in.
    expect(await say({ since: 3, put: [thing('set:theme', 'forest', 1)] })).toMatchObject({ on: false, things: [], done: {} });
    const on = await say({ on: true });
    expect(on).toMatchObject({ on: true });
    expect([id, off.id]).not.toContain(on.id);
    // What it knew of the versions before is worth nothing now: it hears everything, and has nothing taken from it.
    expect(await say({ since: 3, put: [thing('set:theme', 'forest', 1)] })).toMatchObject({ id: on.id, done: {}, things: [], seq: 0 });
  });
  it('names the devices that take part: the one that asks, and the others by when they were here', async () => {
    const here = async (id: string, n: string, more: Say = {}) => (await say({ since: 0, me: { id, n }, ...more })).with;
    expect(await here('phone-1234', 'iphone')).toEqual([{ n: 'iphone', at: T0, me: true }]);
    clock += 300_000;
    expect(await here('computer-1', 'windows web')).toEqual([{ n: 'windows web', at: clock, me: true }, { n: 'iphone', at: T0 }]);
    // It is not written down each time, and what is written down lasts.
    const writes = box.writes.length;
    await here('computer-1', 'windows web');
    expect(box.writes.length).toBe(writes);
    bag = new Bag(box, env, () => clock);
    clock += 60_001;
    expect((await here('phone-1234', 'iphone'))!.map((d) => d.n)).toEqual(['iphone', 'windows web']);
    // Whoever does not say who they are is not counted, and hears nothing of the others.
    expect(await say({ since: 0 })).not.toHaveProperty('with');
    for (const id of ['', 'short', 'x'.repeat(61), '../../cover', 7 as unknown as string]) expect(await here(id, 'mac')).toBeUndefined();
    expect((await here('phone-1234', 'x'.repeat(99)))![0].n).toHaveLength(40);
  });
  it('forgets a device that has signed out, or has not been here for two months', async () => {
    const here = async (id: string, n: string) => (await say({ since: 0, me: { id, n } })).with!.map((d) => d.n);
    await here('phone-1234', 'iphone');
    await here('tablet-1234', 'ipad');
    await say({ bye: 'tablet-1234' });
    await say({ bye: 'nobody-knows' });
    expect(await here('computer-1', 'mac web')).toEqual(['mac web', 'iphone']);
    clock += 60 * DAY;
    expect((await bag.answer('p1', true, JSON.stringify({ id, since: 0, me: { id: 'computer-1', n: 'mac web' } })))!.with!.map((d) => d.n)).toEqual(['mac web']);
    // Turned off, nothing is kept of this, either.
    expect((await say({ on: false, me: { id: 'computer-1', n: 'mac web' } })).with).toBeUndefined();
    await say({ on: true });
    expect(await here('phone-1234', 'iphone')).toEqual(['iphone']);
  });
  it('answers in parts when there is much', async () => {
    const big = 'x'.repeat(200_000);
    await put(thing('cal:own-1', { name: 'Cabin' }), ...Array.from({ length: 7 }, (_, i) => thing(`/own-1/${i}.ics`, big + i)));
    const a = await say({ since: 0 });
    expect(a.more).toBe(true);
    const b = await say({ since: a.seq });
    expect(b.more).toBeUndefined();
    expect([...names(a), ...names(b)]).toEqual(['cal:own-1', ...Array.from({ length: 7 }, (_, i) => `/own-1/${i}.ics`)]);
    expect(b.seq).toBe(8);
  });
  it('refuses what does not fit, and is as it was before', async () => {
    await put(thing('cal:own-1', { name: 'Cabin' }));
    const noise = () => Array.from(crypto.getRandomValues(new Uint8Array(60_000)), (x) => x.toString(16).padStart(2, '0')).join('');
    const big = Array.from({ length: 34 }, noise).join('');
    await expect(put(thing('/own-1/a.ics', big))).rejects.toMatchObject({ status: 413 });
    expect(await say({ since: 0 })).toMatchObject({ seq: 1, things: [{ k: 'cal:own-1' }] });
    expect(await put(thing('/own-1/a.ics', 'small'))).toMatchObject({ done: { '/own-1/a.ics': 2 } });
  });
  it('loses nothing when two devices speak at the same moment', async () => {
    await Promise.all(Array.from({ length: 12 }, (_, i) => put(thing(`set:f${i}`, i))));
    const h = await say({ since: 0 });
    expect(h.things.map((x) => [x.k, x.rev])).toEqual(Array.from({ length: 12 }, (_, i) => [`set:f${i}`, i + 1]));
    bag = new Bag(box, env, () => clock);
    expect((await say({ since: 0 })).things.length).toBe(12);
  });
  it('is thrown away when nobody has asked for it for more than a year', async () => {
    await put(thing('set:theme', 'dusk'));
    expect(box.alarm).toBe(T0 + 400 * DAY);
    clock += 300 * DAY;
    await say({ since: 0 }, { proven: true });
    clock = box.alarm!;
    clock -= 100 * DAY;
    await bag.wake();
    expect([box.kept.size > 0, box.alarm]).toEqual([true, T0 + 700 * DAY]);
    clock = box.alarm!;
    await bag.wake();
    expect(box.kept.size).toBe(0);
  });
});

describe('asking for it', () => {
  afterEach(() => void vi.unstubAllGlobals());
  const session = { u: 'ada@example.com', p: 'aaaa-bbbb-cccc-dddd', o: 'https://p42-caldav.icloud.com', h: '/1001/calendars/', t: Date.now() };
  const calls: string[] = [];
  let status = 207;
  const bags = new Map<string, Bag>();
  const env: Env = {
    SESSION_SECRET: 'a-secret-that-is-long-enough-for-tests',
    bag: async (name, pass, proven, body) => {
      if (!bags.has(name)) bags.set(name, new Bag(store(), env));
      const heard = await bags.get(name)!.answer(pass, proven, body);
      return heard ? Response.json(heard) : new Response(null, { status: 428 });
    },
  };
  const ask = async (over: object = {}, body: Say = { since: 0 }, e = env, headers: Record<string, string> = {}) =>
    gateway(new Request('https://tide.example/api/bag', { method: 'POST', headers: { 'x-eventide': '1', cookie: `__Host-eventide=${await seal({ ...session, ...over }, e)}`, ...headers }, body: JSON.stringify(body) }), e);
  beforeEach(() => {
    calls.length = 0;
    status = 207;
    bags.clear();
    vi.stubGlobal('fetch', async (url: URL) => {
      calls.push(url.href);
      return new Response('<multistatus xmlns="DAV:"/>', { status });
    });
  });

  it('is one bag for an account, by whichever address and on whichever machine', async () => {
    const a = (await (await ask()).json()) as Heard;
    await ask({}, { id: a.id, put: [{ k: 'set:theme', v: 'dusk', rev: 0, t: 1 }] });
    expect(await (await ask({ u: 'ADA@icloud.example', o: 'https://p07-caldav.icloud.com' })).json()).toMatchObject({ id: a.id, things: [{ v: 'dusk' }] });
    expect(await (await ask({ h: '/1002/calendars/' })).json()).toMatchObject({ things: [] });
    expect(bags.size).toBe(2);
    // On a server of one's own, two people may have the same folder.
    const own = { ...env, CALDAV_SERVERS: 'https://dav.example' };
    await ask({ o: 'https://dav.example' }, { since: 0 }, own);
    await ask({ o: 'https://dav.example', u: 'bo' }, { since: 0 }, own);
    expect(bags.size).toBe(4);
    expect([...bags.keys()].join()).not.toMatch(/1001|ada/i);
  });
  it('asks the calendar server once whether the password is still good, and hears a no', async () => {
    await ask();
    await ask();
    expect(calls).toEqual(['https://p42-caldav.icloud.com/1001/calendars/']);
    status = 401;
    const r = await ask({ p: 'zzzz-zzzz-zzzz-zzzz' });
    expect([r.status, ((await r.json()) as { error: string }).error]).toEqual([401, 'signin']);
    status = 503;
    expect((await ask({ p: 'yyyy-yyyy-yyyy-yyyy' })).status).toBe(503);
    // The one that is known to be good goes on.
    expect((await ask()).status).toBe(200);
  });
  it('asks as when somebody signs in, should the calendar server not want to say so about the folder', async () => {
    const answers = (folder: number, root: number) => {
      calls.length = 0;
      vi.stubGlobal('fetch', async (url: URL) => (calls.push(url.href), new Response('<multistatus xmlns="DAV:"/>', { status: url.pathname === '/' ? root : folder })));
    };
    answers(403, 207);
    expect((await ask()).status).toBe(200);
    expect(calls).toEqual(['https://p42-caldav.icloud.com/1001/calendars/', 'https://caldav.icloud.com/']);
    answers(403, 401);
    expect((await ask({ p: 'zzzz-zzzz-zzzz-zzzz' })).status).toBe(401);
    answers(403, 403);
    expect((await ask({ p: 'yyyy-yyyy-yyyy-yyyy' })).status).toBe(403);
    answers(400, 401);
    expect((await ask({ p: 'xxxx-xxxx-xxxx-xxxx' })).status).toBe(200);
    expect(calls).toHaveLength(1);
  });
  it('hears of a sign-out, and never keeps anybody from it', async () => {
    const cookie = `__Host-eventide=${await seal(session, env)}`;
    const out = (device: string, e = env) => gateway(new Request('https://tide.example/api/logout', { method: 'POST', headers: { 'x-eventide': '1', cookie }, body: JSON.stringify({ device }) }), e);
    const here = async (id: string) => ((await (await ask({}, { since: 0, me: { id, n: id } })).json()) as Heard).with!.map((d) => d.n).sort();
    await here('phone-1234');
    expect(await here('computer-1')).toEqual(['computer-1', 'phone-1234']);
    expect((await out('phone-1234')).status).toBe(200);
    expect(await here('computer-1')).toEqual(['computer-1']);
    const broken: Env = { ...env, bag: () => Promise.reject(new Error('no')) };
    const r = await out('computer-1', broken);
    expect([r.status, r.headers.get('set-cookie')]).toEqual([200, expect.stringContaining('Max-Age=0')]);
  });
  it('answers only the app, somebody who has signed in, and a server that can keep things', async () => {
    expect((await ask({}, {}, env, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await ask({}, {}, env, { cookie: '' })).status).toBe(401);
    const { bag: _, ...bare } = env;
    expect((await ask({}, {}, bare)).status).toBe(501);
    expect(calls).toEqual([]);
    const me = async (e: Env) => (await (await gateway(new Request('https://tide.example/api/me', { headers: { 'x-eventide': '1' } }), e)).json()) as object;
    expect(await me(env)).not.toHaveProperty('bag');
  });
});
