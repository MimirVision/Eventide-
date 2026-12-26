/** The part of the server that watches the calendars while the app is closed, against a stand-in for iCloud and one for Apple's post office. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bell } from '../server/bell.ts';
import type { Box } from '../server/box.ts';
import type { Env, Session } from '../server/common.ts';
import { WISHES, type Signup, type Standing, type Wishes } from '../src/core/notify.ts';
import { device } from './device.ts';
// @ts-expect-error a script of its own
import { event, fakeICloud } from './e2e/fake-icloud.mjs';

const T0 = Date.UTC(2026, 11, 24, 7); // eight in the morning in Oslo
const [main, pod] = [5931, 5932];

interface Got {
  title: string;
  body: string;
  to: string;
  at: number;
  badge?: number;
  call?: { to: string; say: string };
}
let cloud: ReturnType<typeof fakeICloud>;
let post: Server;
let answer = 201;
let clock = T0;
let sent: { path: string; body: Uint8Array<ArrayBuffer>; at: number; headers: Record<string, unknown> }[] = [];
let env: Env;
let alarm: number | null = null;
let bell: Bell;
let box: Map<string, Uint8Array<ArrayBuffer>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let home: Any, family: Any;

const session = (over: Partial<Session> = {}): Session => ({ u: 'ada@example.com', p: 'aaaa-bbbb-cccc-dddd', o: `http://localhost:${pod}`, h: '/1001/calendars/', t: T0, ...over });
const open = () => {
  const b: Box = {
    get: async (k) => box.get(k),
    put: async (k, v) => void box.set(k, v),
    drop: async (k) => void box.delete(k),
    empty: async () => {
      box.clear();
      alarm = null;
    },
    wake: async (at) => void (alarm = at),
  };
  return new Bell(b, env, () => clock);
};

/** Lets time pass, waking it whenever its alarm rings. */
async function until(t: number, step = Infinity): Promise<void> {
  for (let n = 0; alarm !== null && alarm <= t; n++) {
    if (n > 3000) throw new Error('it never rests');
    clock = Math.max(clock, alarm);
    alarm = null;
    await bell.wake();
    if (n >= step) return;
  }
  clock = Math.max(clock, t);
}
async function phone(over: Partial<Signup> = {}, wishes: Partial<Wishes> = {}) {
  const at = (post.address() as AddressInfo).port;
  const id = over.device ?? 'device-one';
  const d = await device(`http://localhost:${at}/${id}`);
  const signup: Signup = { device: id, box: d.box, wishes: { ...WISHES, morning: null, ...wishes }, lang: 'en', tag: 'en-GB', h12: false, tz: 'Europe/Oslo', fahrenheit: false, place: null, off: [], names: {}, told: {}, links: [], born: [], ...over };
  const got = async (): Promise<Got[]> => {
    const out: Got[] = [];
    for (const s of sent.filter((x) => x.path === `/${id}`)) {
      const m = JSON.parse(await d.open(s.body));
      out.push({ title: m.notification.title, body: m.notification.body, to: new URL(m.notification.navigate).pathname + new URL(m.notification.navigate).search, at: s.at, ...(m.call && { call: m.call }), ...(m.app_badge !== undefined && { badge: m.app_badge }) });
    }
    return out;
  };
  const say = (m: object) => bell.tell({ device: id, session: session(), origin: 'https://tide.example', ...m }) as Promise<Any>;
  return { signup, got, say, on: () => say({ do: 'on', ...signup }) as Promise<Standing> };
}
const put = (cal: Any, uid: string, title: string, start: string, end: string, more = '', by?: string) => cloud.save(cal, `${uid}.ics`, event({ uid, title, start, end, more }), by);
const bellAt = (m: string) => `BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:${m}\r\nEND:VALARM\r\n`;
const titles = (l: Got[]) => l.map((x) => x.title);
const at = (h: number, m = 0, day = 24) => Date.UTC(2026, 11, day, h - 1, m); // on the clock in Oslo

beforeEach(async () => {
  cloud = fakeICloud({ main, pod });
  home = cloud.add({ slug: { 1001: 'home' }, owner: '1001', name: 'Home', color: '#FF2968FF' });
  family = cloud.add({ slug: { 1001: 'fam', 1002: 'x-77' }, owner: '1001', name: 'Family', color: '#34AADCFF' });
  sent = [];
  answer = 201;
  clock = T0;
  alarm = null;
  box = new Map();
  post = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    if (answer < 300) sent.push({ path: req.url!, body: new Uint8Array(Buffer.concat(parts)), at: clock, headers: req.headers });
    res.writeHead(answer).end();
  });
  await new Promise<void>((ok) => post.listen(0, () => ok()));
  const at = `http://localhost:${(post.address() as AddressInfo).port}`;
  env = { SESSION_SECRET: 'a-secret-that-is-long-enough-for-tests', CALDAV_SERVERS: `http://localhost:${main},http://localhost:${pod}`, PUSH_SERVERS: at };
  bell = open();
});
afterEach(() => {
  cloud.close();
  post.closeAllConnections();
  post.close();
});

describe('birthdays from the contacts', () => {
  it('are in the summaries, and ring as whole days do', async () => {
    const born: [string, string][] = [['Kari’s birthday', '1985-12-25'], ['Ola’s birthday', '12-25'], ['Not today', '1990-12-27']];
    const p = await phone({ born }, { morning: 420, evening: 20 * 60, whole: 540 });
    await p.on();
    put(home, 'lunch', 'Lunch', '20261225T120000', '20261225T130000');
    await until(at(12, 0, 25));
    const got = await p.got();
    expect(got.filter((x) => x.title === 'Tomorrow, Friday 25 December').map((x) => x.body.split('\n')[0])).toEqual(['Kari’s birthday, 41, Ola’s birthday']);
    expect(got.filter((x) => x.title === 'Friday 25 December').map((x) => x.body.split('\n').slice(0, 2))).toEqual([['Kari’s birthday, 41, Ola’s birthday', '12:00 Lunch']]);
    expect(got.filter((x) => x.at === at(9, 0, 25)).map((x) => x.title).sort()).toEqual(['Kari’s birthday, 41', 'Ola’s birthday']);
  });
  it('are quiet when their calendar is, and only for the device that has them', async () => {
    const born: [string, string][] = [['Kari’s birthday', '1985-12-25']];
    const [quiet, without] = [await phone({ born, off: ['contacts'] }, { morning: 420, whole: 540 }), await phone({ device: 'device-two' }, { morning: 420, whole: 540 })];
    await quiet.on();
    await without.on();
    await until(at(12, 0, 25));
    for (const p of [quiet, without]) expect((await p.got()).filter((x) => /Kari/.test(x.title + x.body))).toEqual([]);
  });
  it('are only taken when they make sense', async () => {
    const p = await phone({ born: [['A', '1985-13-01'], ['', '1985-12-25'], [3, '1985-12-25'], 'x', null, ['Kari’s birthday', '1985-12-25']] as never }, { whole: 540 });
    await p.on();
    await until(at(12, 0, 25));
    expect((await p.got()).map((x) => x.title)).toEqual(['Kari’s birthday, 41']);
  });
});

describe('before something begins', () => {
  it('rings as the event says, or as usual when it says nothing', async () => {
    put(home, 'dentist', 'Dentist', '20261224T140000', '20261224T150000', `LOCATION:Mill Street 12\\nOslo\r\n${bellAt('-PT1H')}`);
    put(family, 'dinner', 'Dinner', '20261224T180000', '20261224T200000');
    put(home, 'quiet', 'Quiet', '20261224T160000', '20261224T170000', 'BEGIN:VALARM\r\nACTION:NONE\r\nTRIGGER;VALUE=DATE-TIME:19760401T005545Z\r\nEND:VALARM\r\n');
    put(home, 'whole', 'Christmas Eve', '20261224', '20261225');
    const p = await phone();
    expect(await p.on()).toMatchObject({ on: true, checked: null, reading: true });
    await until(at(23));
    const got = await p.got();
    expect(got.map((g) => [g.title, g.at])).toEqual([['Dentist', at(13)], ['Dinner', at(17, 45)]]);
    expect(got[0].body).toBe('Today 14:00 – 15:00\nMill Street 12');
    expect(got[0].to).toBe(`/?event=${encodeURIComponent('ic:/1001/calendars/home/\n/1001/calendars/home/dentist.ics')}&day=2026-12-24&at=${at(14).toString(36)}`.replace(/%20/g, '+'));
    expect(got[0].badge).toBeUndefined();
  });
  it('has the call that it is, and never an address for a place', async () => {
    const join = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_a%40thread.v2/0?context=%7b%7d';
    put(home, 'teams', 'Status', '20261224T100000', '20261224T110000', `LOCATION:Microsoft Teams Meeting\r\nDESCRIPTION:Hi\\n\\nJoin the meeting now<${join}>\\nMeeting options<https://teams.microsoft.com/meetingOptions/?a=1>\r\n`);
    put(home, 'zoom', 'Interview', '20261224T120000', '20261224T130000', 'LOCATION:https://us02web.zoom.us/j/123?pwd=abc\r\n');
    put(home, 'lunch', 'Lunch', '20261224T140000', '20261224T150000', 'LOCATION:Café\r\n');
    const p = await phone({ lang: 'nb', tag: 'nb-NO' });
    await p.on();
    await until(at(23));
    expect((await p.got()).map((g) => [g.title, g.body, g.call])).toEqual([
      ['Status', 'I dag 10:00 – 11:00\nMicrosoft Teams Meeting', { to: join, say: 'Bli med i møtet' }],
      ['Interview', 'I dag 12:00 – 13:00\nVideomøte', { to: 'https://us02web.zoom.us/j/123?pwd=abc', say: 'Bli med i møtet' }],
      ['Lunch', 'I dag 14:00 – 15:00\nCafé', undefined],
    ]);
  });
  it('says so on the next days as well, with each date of a series on its own', async () => {
    put(home, 'gym', 'Gym', '20261222T070000', '20261222T080000', `RRULE:FREQ=DAILY\r\nEXDATE;TZID=Europe/Oslo:20261226T070000\r\n${bellAt('-PT10M')}`);
    const p = await phone();
    await p.on();
    await until(at(12, 0, 28));
    expect((await p.got()).map((g) => g.at)).toEqual([at(6, 50, 25), at(6, 50, 27), at(6, 50, 28)]);
    expect((await p.got())[0].body).toBe('Today 07:00 – 08:00');
  });
  it('knows alerts that are long before, and those of whole days', async () => {
    put(home, 'trip', 'Trip', '20270102T100000', '20270102T120000', bellAt('-P1W'));
    put(home, 'bday', 'Birthday', '20261227', '20261228', bellAt('-PT15H'));
    put(home, 'none', 'Holiday', '20261226', '20261227');
    const p = await phone({}, { whole: 9 * 60 });
    await p.on();
    await until(at(23, 0, 27));
    expect((await p.got()).map((g) => [g.title, g.at, g.body])).toEqual([
      ['Trip', at(10, 0, 26), 'Sat 2 Jan, 10:00 – 12:00'],
      ['Holiday', at(9, 0, 26), 'Today'],
      ['Birthday', at(9, 0, 26), 'Tomorrow'],
    ].sort((a, b) => Number(a[1]) - Number(b[1])));
  });
  it('tells when to leave', async () => {
    put(home, 'x', 'Concert', '20261224T190000', '20261224T210000', 'LOCATION:Harbour Hall\r\nX-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT25M\r\n');
    const p = await phone();
    await p.on();
    await until(at(23));
    expect((await p.got()).map((g) => [g.title, g.at, g.body])).toEqual([
      ['Concert', at(18, 20), 'Today 19:00 – 21:00\nLeave by 18:35.\nHarbour Hall'],
      ['Time to leave: Concert', at(18, 35), 'Today 19:00 – 21:00\nHarbour Hall, 25 min away'],
    ]);
  });
  it('leaves out what is cancelled, declined, done, or in a calendar that is to be quiet', async () => {
    const me = (stat: string) => `ORGANIZER;CN=Ben:mailto:ben@example.com\r\nATTENDEE;PARTSTAT=${stat}:mailto:ada@example.com\r\n`;
    put(home, 'a', 'Cancelled', '20261224T120000', '20261224T130000', 'STATUS:CANCELLED\r\n');
    put(home, 'b', 'Declined', '20261224T120000', '20261224T130000', me('DECLINED'));
    put(home, 'c', 'Going', '20261224T120000', '20261224T130000', me('ACCEPTED'));
    put(home, 'd', '☑ Done', '20261224T120000', '20261224T130000');
    put(family, 'e', 'Theirs', '20261224T120000', '20261224T130000');
    const p = await phone({ off: ['ic:/1001/calendars/fam/'] });
    await p.on();
    await until(at(23));
    expect(titles(await p.got())).toEqual(['Going']);
  });
  it('rings once for the same thing in two calendars, with the alert that one of them has', async () => {
    put(home, 'a', 'Dinner', '20261224T180000', '20261224T200000', bellAt('-PT2H'));
    put(family, 'b', 'Dinner', '20261224T180000', '20261224T200000');
    const p = await phone();
    await p.on();
    await until(at(23));
    expect((await p.got()).map((g) => g.at)).toEqual([at(16)]);
  });
  it('does not ring for what was over or due before it was asked to', async () => {
    put(home, 'a', 'Breakfast', '20261224T070000', '20261224T073000');
    put(home, 'b', 'Now', '20261224T080500', '20261224T090000');
    const p = await phone();
    await p.on();
    await until(at(23));
    expect(await p.got()).toEqual([]);
  });
  it('writes as each device is set', async () => {
    put(home, 'a', 'Middag', '20261225T180000', '20261225T200000', bellAt('-P1D'));
    const [a, b] = [await phone(), await phone({ device: 'device-two', lang: 'nb', tag: 'nb-NO' }), await phone()];
    await a.on();
    await b.on();
    await until(at(23));
    expect((await a.got())[0].body).toBe('Tomorrow 18:00 – 20:00');
    expect((await b.got())[0].body).toBe('I morgen 18:00 – 20:00');
  });
});

describe('what others do', () => {
  it('is told once, for shared calendars', async () => {
    put(family, 'old', 'School play', '20261228T170000', '20261228T180000');
    const p = await phone();
    await p.on();
    await until(at(9));
    expect(await p.got()).toEqual([]); // what was there already is no news
    put(family, 'new', 'Dinner at Ola’s', '20270102T180000', '20270102T210000', '', '1002');
    put(home, 'own', 'Not shared', '20270102T180000', '20270102T210000');
    await until(at(9, 6));
    put(family, 'old', 'School play', '20261228T180000', '20261228T190000', '', '1002');
    await until(at(9, 12));
    cloud.drop(family, 'new.ics');
    await until(at(12));
    expect(await p.got()).toMatchObject([
      { title: 'Dinner at Ola’s', body: 'New. Sat 2 Jan, 18:00 – 21:00\nFamily', badge: 1 },
      { title: 'School play', body: 'Moved from 17:00. Mon 28 Dec, 18:00 – 19:00\nFamily', badge: 2 },
      { title: 'Dinner at Ola’s', body: 'Deleted. Sat 2 Jan, 18:00 – 21:00\nFamily', badge: 3, to: '/?news' },
    ]);
    await p.say({ do: 'seen' });
    put(family, 'more', 'Ski trip', '20270103', '20270105', '', '1002');
    await until(at(13));
    expect((await p.got()).at(-1)).toMatchObject({ title: 'Ski trip', body: 'New. Sun 3 Jan – Mon 4 Jan\nFamily', badge: 1 });
  });
  it('says who, when the calendar server knows', async () => {
    cloud.tricks.who = 'says';
    const p = await phone();
    await p.on();
    await until(at(9));
    put(family, 'a', 'Dinner', '20270102T180000', '20270102T210000', '', '1002');
    put(family, 'b', 'By me, elsewhere', '20270102T180000', '20270102T210000', '', '1001');
    await until(at(10));
    expect((await p.got()).map((g) => g.body)).toEqual(['New. Sat 2 Jan, 18:00 – 21:00\nFamily, Ben Berg']);
  });
  it('is told all the same when that question is not liked', async () => {
    cloud.tricks.who = 'refuses';
    const p = await phone();
    await p.on();
    await until(at(9));
    put(family, 'a', 'Dinner', '20270102T180000', '20270102T210000', '', '1002');
    await until(at(9, 10));
    put(family, 'b', 'Lunch', '20270102T120000', '20270102T130000', '', '1002');
    await until(at(10));
    expect(titles(await p.got())).toEqual(['Dinner', 'Lunch']);
    expect(cloud.seen.filter((x: Any) => /updated-by/.test(x.body))).toHaveLength(1); // not asked again and again
  });
  it('is one message when it is much', async () => {
    const p = await phone();
    await p.on();
    await until(at(9));
    for (let i = 1; i <= 7; i++) put(family, `n${i}`, `Thing ${i}`, `202701${String(i + 10)}T180000`, `202701${String(i + 10)}T190000`, '', '1002');
    await until(at(10));
    expect(await p.got()).toMatchObject([{ title: '7 changes in your calendars', body: 'Thing 1\nThing 2\nThing 3\nThing 4\nThing 5\nand 2 more', to: '/?news', badge: 7 }]);
  });
  it('leaves out what somebody did in the app, and moves its alert at once', async () => {
    put(family, 'a', 'Dinner', '20261224T180000', '20261224T200000', '', '1002');
    const p = await phone();
    await p.on();
    await until(at(9));
    const ics = event({ uid: 'a', title: 'Dinner', start: '20261224T100000', end: '20261224T110000' });
    await p.say({ do: 'mine', href: '/1001/calendars/fam/a.ics', ics });
    cloud.save(family, 'a.ics', ics, '1001');
    await p.say({ do: 'mine', href: '/1001/calendars/fam/b.ics', ics: event({ uid: 'b', title: 'Lunch', start: '20261224T093000', end: '20261224T100000' }) });
    await until(at(9, 1), 1); // before the calendar was read again
    expect((await p.say({ do: 'look' })).next).toEqual({ title: 'Lunch', at: at(9, 15) });
    cloud.save(family, 'b.ics', event({ uid: 'b', title: 'Lunch', start: '20261224T093000', end: '20261224T100000' }), '1001');
    await until(at(23));
    expect((await p.got()).map((g) => [g.title, g.at])).toEqual([['Lunch', at(9, 15)], ['Dinner', at(9, 45)]]);
  });
  it('forgets an edit that went wrong', async () => {
    put(home, 'a', 'Dinner', '20261224T180000', '20261224T200000');
    const p = await phone();
    await p.on();
    await until(at(9));
    await p.say({ do: 'mine', href: '/1001/calendars/home/a.ics', ics: null });
    await until(at(9, 1), 1);
    await p.say({ do: 'again', href: '/1001/calendars/home/a.ics' });
    await until(at(23));
    expect((await p.got()).map((g) => [g.title, g.at])).toEqual([['Dinner', at(17, 45)]]);
  });
  it('tells of invitations, in any calendar', async () => {
    const p = await phone();
    await p.on();
    await until(at(9));
    put(home, 'i', 'Board meeting', '20270104T100000', '20270104T110000', 'ORGANIZER;CN=Kim Dahl:mailto:kim@example.com\r\nATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:ada@example.com\r\n');
    await until(at(10));
    expect(await p.got()).toMatchObject([{ title: 'Board meeting', body: 'Invitation from Kim Dahl. Mon 4 Jan, 10:00 – 11:00\nHome' }]);
  });
  it('knows a thing that moved to another calendar from one that was deleted', async () => {
    const bills = cloud.add({ slug: { 1001: 'more', 1002: 'x-78' }, owner: '1001', name: 'More', color: '#34AADCFF' });
    put(family, 'a', 'Dinner', '20270102T180000', '20270102T210000');
    const p = await phone();
    await p.on();
    await until(at(9));
    cloud.drop(family, 'a.ics');
    put(bills, 'a', 'Dinner', '20270102T180000', '20270102T210000', '', '1002');
    await until(at(10));
    expect((await p.got()).map((g) => g.body)).toEqual(['New. Sat 2 Jan, 18:00 – 21:00\nMore']);
  });
  it('can be left out altogether', async () => {
    const p = await phone({ device: 'device-two' }, { news: false });
    const q = await phone({ told: { 'ic:/1001/calendars/fam/': false, 'ic:/1001/calendars/home/': true } });
    await p.on();
    await q.on();
    await until(at(9));
    put(family, 'a', 'Shared', '20270102T180000', '20270102T210000', '', '1002');
    put(home, 'b', 'Own', '20270102T180000', '20270102T210000');
    await until(at(10));
    expect([titles(await p.got()), titles(await q.got())]).toEqual([[], ['Own']]);
  });
});

describe('the day ahead', () => {
  it('comes in the morning, and in the evening for the next day', async () => {
    put(home, 'w', 'Christmas Day', '20261225', '20261226');
    put(home, 'a', 'Breakfast', '20261225T090000', '20261225T100000', 'LOCATION:Hotel\r\n');
    put(home, 'b', 'Walk', '20261225T130000', '20261225T140000');
    const p = await phone({}, { usual: null, morning: 7 * 60, evening: 20 * 60 });
    await p.on();
    await until(at(12, 0, 26));
    expect((await p.got()).map((g) => [g.at, g.title, g.body, g.to])).toEqual([
      [at(20), 'Tomorrow, Friday 25 December', 'Christmas Day\n09:00 Breakfast, Hotel\n13:00 Walk', '/?day=2026-12-25'],
      [at(7, 0, 25), 'Friday 25 December', 'Christmas Day\n09:00 Breakfast, Hotel\n13:00 Walk', '/?day=2026-12-25'],
      [at(20, 0, 25), 'Tomorrow, Saturday 26 December', 'Nothing planned yet.', '/?day=2026-12-26'],
      [at(7, 0, 26), 'Saturday 26 December', 'Nothing planned today.', '/?day=2026-12-26'],
    ]);
  });
});

describe('a calendar server with habits', () => {
  it('that sends events one by one only', async () => {
    cloud.tricks.alone = true;
    for (let i = 0; i < 90; i++) put(home, `e${i}`, `Thing ${i}`, `20270${1 + (i % 9)}10T100000`, `20270${1 + (i % 9)}10T110000`);
    put(home, 'soon', 'Soon', '20261224T100000', '20261224T110000');
    put(family, 'past', 'Past', '20250101T100000', '20250101T110000');
    const p = await phone();
    await p.on();
    await until(at(8, 1));
    expect(await p.say({ do: 'look' })).toMatchObject({ checked: expect.any(Number), next: { title: 'Soon', at: at(9, 45) } });
    expect((await p.say({ do: 'look' })).reading).toBeUndefined();
    const gets = () => cloud.seen.filter((x: Any) => x.method === 'GET').length;
    expect(gets()).toBe(92);
    put(family, 'n', 'New', '20270102T180000', '20270102T210000', '', '1002');
    await until(at(9));
    expect(gets()).toBe(93);
    expect(titles(await p.got())).toEqual(['New']);
  });
  it('that forgets where we were', async () => {
    put(family, 'a', 'Dinner', '20270102T180000', '20270102T210000');
    const p = await phone();
    await p.on();
    await until(at(9));
    family.oldest = 1e9;
    put(family, 'b', 'Lunch', '20270102T120000', '20270102T130000', '', '1002');
    put(family, 'far', 'Far away', '20290102T120000', '20290102T130000', '', '1002');
    await until(at(10));
    expect(titles(await p.got())).toEqual(['Lunch']);
  });
  it('that stumbles', async () => {
    put(home, 'a', 'Dinner', '20261224T180000', '20261224T200000');
    cloud.tricks.fail = [{ method: 'PROPFIND', status: 503, times: 2 }, { method: 'REPORT', status: 500, times: 1 }];
    const p = await phone();
    await p.on();
    await until(at(23));
    expect(titles(await p.got())).toEqual(['Dinner']);
  });
  it('that does not know the password any more', async () => {
    put(home, 'a', 'Dinner', '20261225T180000', '20261225T200000');
    const p = await phone();
    await p.on();
    await until(at(9));
    cloud.people['ada@example.com'].pass = 'new';
    await until(at(23));
    expect(await p.got()).toMatchObject([{ title: 'Sign in again', to: '/' }]);
    expect(await p.say({ do: 'look' })).toMatchObject({ on: true, trouble: 'signin' });
    const asked = cloud.seen.length;
    await until(at(20, 0, 25));
    expect(cloud.seen.length - asked).toBeLessThan(8);
    expect(titles(await p.got())).toEqual(['Sign in again', 'Dinner']); // from the copy it has
    await p.say({ do: 'signed', session: session({ p: 'new', t: T0 + 1 }) });
    await until(at(21, 0, 25));
    expect((await p.say({ do: 'look' })).trouble).toBeUndefined();
  });
  it('is asked seldom', async () => {
    const p = await phone();
    await p.on();
    await until(at(9));
    const n = cloud.seen.length;
    await until(at(9, 0, 25));
    expect(cloud.seen.length - n).toBeLessThan(260); // once each time, and less at night
  });
});

describe('the box', () => {
  it('goes on after a restart', async () => {
    put(home, 'a', 'Dinner', '20261224T180000', '20261224T200000');
    const p = await phone();
    await p.on();
    await until(at(12));
    bell = open();
    await until(at(23));
    expect(titles(await p.got())).toEqual(['Dinner']);
  });
  it('shows nothing of what is in it', async () => {
    put(home, 'a', 'Dinner', '20261224T180000', '20261224T200000');
    const p = await phone();
    await p.on();
    await until(at(9));
    const all = [...box.values()].map((v) => Buffer.from(v).toString('latin1')).join();
    expect(box.size).toBeGreaterThan(1);
    expect(all).not.toMatch(/Dinner|ada|aaaa-bbbb|localhost/);
  });
  it('is emptied when nobody wants notifications any more', async () => {
    const [a, b] = [await phone(), await phone({ device: 'device-two' })];
    await a.on();
    await b.on();
    await until(at(9));
    expect(await a.say({ do: 'off' })).toEqual({ on: false, checked: null });
    expect(box.size).toBeGreaterThan(0);
    expect(await b.say({ do: 'look' })).toMatchObject({ on: true });
    await b.say({ do: 'off' });
    expect([box.size, alarm]).toEqual([0, null]);
    expect(await b.say({ do: 'look' })).toEqual({ on: false, checked: null });
  });
  it('is emptied when the devices are gone', async () => {
    put(home, 'a', 'Dinner', '20261224T180000', '20261224T200000');
    const p = await phone();
    await p.on();
    await until(at(9));
    answer = 410;
    await until(at(23));
    expect([box.size, alarm]).toEqual([0, null]);
  });
  it('is emptied when the secret is another one', async () => {
    const p = await phone();
    await p.on();
    await until(at(9));
    env = { ...env, SESSION_SECRET: 'another-secret-that-is-long-enough' };
    bell = open();
    await until(at(10));
    expect([box.size, alarm]).toEqual([0, null]);
  });
  it('makes nothing for those who never turned them on', async () => {
    const p = await phone();
    for (const m of [{ do: 'mine', href: '/x', ics: null }, { do: 'signed' }, { do: 'look' }, { do: 'seen' }, { do: 'off' }]) await p.say(m);
    expect([box.size, alarm]).toEqual([0, null]);
  });
});

describe('sending', () => {
  it('tries again when the post office is busy, as long as it makes sense', async () => {
    put(home, 'a', 'Dinner', '20261224T100000', '20261224T120000');
    put(home, 'b', 'Lunch', '20261224T140000', '20261224T150000');
    const p = await phone();
    await p.on();
    await until(at(9, 40));
    answer = 503;
    await until(at(9, 50));
    answer = 201;
    await until(at(10, 5));
    expect((await p.got()).map((g) => g.title)).toEqual(['Dinner']);
    await until(at(13, 40));
    answer = 503;
    await until(at(15));
    answer = 201;
    await until(at(18));
    expect(titles(await p.got())).toEqual(['Dinner']);
  });
  it('can be tried out, and shows what comes next', async () => {
    put(home, 'a', 'Dinner', '20261224T180000', '20261224T200000');
    const p = await phone();
    expect(await p.say({ do: 'test' })).toEqual({ on: false, checked: null });
    await p.on();
    await until(at(9));
    expect(await p.say({ do: 'test' })).toEqual({ fate: 'sent' });
    expect(await p.got()).toMatchObject([{ title: 'Notifications work', body: 'This is how it looks. Next up: Dinner, Thu 24 Dec 17:45.' }]);
  });
  it('says at once what comes next when the wishes change', async () => {
    put(home, 'a', 'Dinner', '20261224T180000', '20261224T200000');
    const p = await phone();
    await p.on();
    await until(at(9));
    p.signup.wishes.usual = 60;
    expect(await p.on()).toMatchObject({ next: { title: 'Dinner', at: at(17) } });
    p.signup.wishes.usual = null;
    expect((await p.on()).next).toBeUndefined();
  });
  it('counts on from what the app says is still unseen', async () => {
    const p = await phone();
    await p.on();
    await until(at(9));
    await p.say({ do: 'seen', badge: 4 });
    put(family, 'a', 'Dinner', '20270102T180000', '20270102T200000', '', '1002');
    await until(at(10));
    expect((await p.got()).map((g) => g.badge)).toEqual([5]);
    await p.say({ do: 'seen', badge: 'many' });
    put(family, 'b', 'Lunch', '20270103T120000', '20270103T130000', '', '1002');
    await until(at(11));
    expect((await p.got()).at(-1)!.badge).toBe(1);
  });
  it('calls a calendar what this device calls it', async () => {
    const p = await phone({ names: { 'ic:/1001/calendars/fam/': 'Us two' } });
    await p.on();
    await until(at(9));
    put(family, 'a', 'Dinner', '20270102T180000', '20270102T200000', '', '1002');
    await until(at(10));
    expect((await p.got())[0].body).toBe('New. Sat 2 Jan, 18:00 – 20:00\nUs two');
  });
  it('reminds once more when asked to', async () => {
    const p = await phone();
    await p.on();
    await until(at(9));
    await p.say({ do: 'later', at: at(9, 10), title: 'Dinner', body: 'Today', to: '/?event=x&day=2026-12-24' });
    await p.say({ do: 'later', at: at(9, 10), title: 'Elsewhere', body: '', to: 'https://evil.example' });
    await until(at(12));
    expect((await p.got()).map((g) => [g.title, g.at])).toEqual([['Dinner', at(9, 10)]]);
  });
  it('takes no nonsense from outside', async () => {
    const p = await phone();
    const bad = async (over: object) => bell.tell({ ...p.signup, session: session(), origin: 'https://tide.example', do: 'on', ...over });
    await expect(bad({ device: 'x' })).rejects.toThrow();
    await expect(bad({ box: { ...p.signup.box, endpoint: 'https://evil.example/' } })).rejects.toThrow();
    expect(box.size).toBe(0);
    await bad({ wishes: { usual: 'x', morning: 99999 }, tag: 'no such', tz: 'Mars', lang: 'xx', off: 'x', told: 3, links: [{ id: 'a', url: 'http://localhost/x' }, null, 3] });
    await until(at(9));
    expect(await p.say({ do: 'look' })).toMatchObject({ on: true, checked: expect.any(Number) });
  });
});
