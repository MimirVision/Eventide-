import { effect } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import { briefing, gaps } from '../src/core/briefing.ts';
import { DAY_MS, toDay } from '../src/core/cal.ts';
import { createIcs, draftOf, saveEdit, setHomeZone } from '../src/core/event.ts';
import { Names } from '../src/core/locale.ts';
import { contacts, suggestFriends } from '../src/core/people.ts';
import { parseRule } from '../src/core/rrule.ts';
import { inShort, Store } from '../src/core/store.ts';
import { wallToUtc, zoneFor } from '../src/core/tz.ts';
import { DEMO_FRIENDS, demoCalendars, demoResources } from '../src/data/demo.ts';

const zone = zoneFor('Europe/Oslo')!;
const today = toDay(2026, 12, 22);
const names = new Names('en-GB', false);
const fresh = () => {
  setHomeZone('Europe/Oslo');
  const s = new Store();
  s.zone = zone;
  s.reset(demoCalendars(), demoResources(today, 'Europe/Oslo'));
  return s;
};
const utc = (d: number, h: number, m = 0) => wallToUtc(zone, d * DAY_MS + (h * 60 + m) * 60_000);

describe('store', () => {
  it('indexes a household calendar quickly', () => {
    const t = performance.now();
    const s = fresh();
    for (let d = today - 400; d < today + 400; d++) s.load(d);
    expect(performance.now() - t).toBeLessThan(900);
    expect(s.day(today).map((o) => o.ev.title)).toEqual(['Stand-up', 'Lunch with Maya', 'Design review', 'Concert in the harbour']);
  });
  it('applies an edit, updates only that event, and undoes it', () => {
    const s = fresh();
    s.load(today);
    const o = s.day(today).find((x) => x.ev.title === 'Lunch with Maya')!;
    const d = draftOf(o);
    const undo = s.apply(saveEdit(s.get(o.ev.key)!, o, { ...d, start: d.start + DAY_MS, end: d.end + DAY_MS }, 'all'));
    expect(s.day(today).some((x) => x.ev.title === 'Lunch with Maya')).toBe(false);
    expect(s.day(today + 1).some((x) => x.ev.title === 'Lunch with Maya')).toBe(true);
    s.apply(undo);
    expect(s.day(today).some((x) => x.ev.title === 'Lunch with Maya')).toBe(true);
    expect(s.day(today + 1).some((x) => x.ev.title === 'Lunch with Maya')).toBe(false);
  });
  it('hides calendars and measures how full days are', () => {
    const s = fresh();
    const busy = s.load(today);
    s.hidden.value = new Set(['work', 'home']);
    expect(s.day(today).map((o) => o.ev.title)).toEqual(['Lunch with Maya']);
    expect(s.load(today)).toBeLessThan(busy);
    expect(s.load(today, 'work')).toBeGreaterThan(0);
  });
  it('spans multi-day events over each day, across New Year', () => {
    const s = fresh();
    s.apply([{ calId: 'home', href: '/home/ny.ics', ics: createIcs({ ...draftOf(s.day(today)[0]), title: 'Skiing', allDay: true, start: toDay(2026, 12, 30) * DAY_MS, end: toDay(2027, 1, 3) * DAY_MS, rule: null }).ics }]);
    for (const d of [toDay(2026, 12, 30), toDay(2026, 12, 31), toDay(2027, 1, 1), toDay(2027, 1, 2)]) expect(s.day(d).some((o) => o.ev.title === 'Skiing')).toBe(true);
    expect(s.range(today, today + 20).filter((o) => o.ev.title === 'Skiing')).toHaveLength(1);
  });
});

describe('whatever reads the calendar', () => {
  it('hears of every change, also when it found nothing or a remembered answer', () => {
    const s = fresh();
    s.reset(demoCalendars(), []);
    const empty = toDay(2031, 5, 14);
    const seen = { day: 0, load: 0, hidden: 0, events: 0 };
    s.load(empty);
    const stop = [
      effect(() => void (s.day(empty), seen.day++)),
      effect(() => void (s.load(empty), seen.load++)),
      effect(() => void (s.load(empty, null), seen.hidden++)),
      effect(() => void ([...s.events()].length, seen.events++)),
    ];
    const { uid, ics } = createIcs({ title: 'Eclipse', calId: 'home', allDay: false, tz: 'Europe/Oslo', start: empty * DAY_MS + 600 * 60_000, end: empty * DAY_MS + 660 * 60_000, place: '', geo: null, notes: '', url: '', rule: null, alarms: [], travel: 0 });
    const undo = s.apply([{ calId: 'home', href: `/home/${uid}.ics`, ics }]);
    expect(s.day(empty)).toHaveLength(1);
    expect(seen.day).toBeGreaterThan(1);
    expect(seen.load).toBeGreaterThan(1);
    expect(seen.events).toBeGreaterThan(1);
    const was = { ...seen };
    s.apply(undo);
    expect(s.day(empty)).toHaveLength(0);
    expect(seen.day).toBeGreaterThan(was.day);
    const before = seen.hidden;
    s.hidden.value = new Set(['home']);
    expect(seen.hidden).toBeGreaterThan(before);
    stop.forEach((f) => f());
  });
});

describe('an emptied calendar', () => {
  it('forgets the waves of what was there before', () => {
    const s = fresh();
    expect(s.load(today)).toBeGreaterThan(0);
    const v = s.version.value;
    s.reset([], []);
    expect(s.version.value).toBeGreaterThan(v);
    expect(s.load(today)).toBe(0);
    expect(s.day(today)).toEqual([]);
  });
});

describe('words about the day', () => {
  const say = (d: number, h: number, m = 0) => briefing({ day: d, today, now: utc(today, h, m), store: fresh(), zone, names, wx: null, place: { name: 'Oslo', lat: 59.9, lon: 10.7 } });
  it('reads naturally through the day', () => {
    expect(say(today, 11, 35)).toBe('Three more today. Lunch with Maya is next, in 40 min.');
    expect(say(today, 12, 30)).toBe('Lunch with Maya until 13:15. Then Design review at 13:30.');
    expect(say(today, 16)).toBe('One more today. Concert in the harbour at 19:00. Leave by 18:35.');
    expect(say(today, 22)).toBe('That’s everything for today. Tomorrow starts at 08:30 with Dentist.');
    expect(say(today + 1, 9)).toMatch(/^(Three|Four) things, first at 08:30\./);
  });
  it('knows what is left over from the day before', () => {
    const s = new Store();
    s.zone = zone;
    s.reset(demoCalendars(), []);
    const base = { ...draftOf(fresh().day(today)[0]), calId: 'home', rule: null, alarms: [], travel: 0 };
    const at = (d: number, h: number) => d * DAY_MS + h * 3_600_000;
    const add = (title: string, a: number, b: number) => s.apply([{ calId: 'home', href: `/home/${title}.ics`, ics: createIcs({ ...base, title, start: a, end: b }).ics }]);
    const say2 = (d: number, h: number, m = 0) => briefing({ day: d, today, now: utc(today, h, m), store: s, zone, names, wx: null, place: { name: 'Oslo', lat: 59.9, lon: 10.7 } });
    add('Night shift', at(today + 1, 22), at(today + 2, 6));
    expect(say2(today, 12)).toContain('Tomorrow starts at 22:00 with Night shift.');
    expect(say2(today + 2, 12)).toBe('Night shift until 06:00. Free from 06:00.');
    add('Breakfast', at(today + 2, 9), at(today + 2, 10));
    expect(say2(today + 2, 12)).toBe('Night shift until 06:00. One more, at 09:00. Free from 10:00.');
    add('Fair', at(today, 10), at(today + 3, 15));
    expect(say2(today, 12)).toBe('Fair until Friday. Nothing after that.');
    add('Call', at(today, 14), at(today, 15));
    expect(say2(today, 13, 59)).toContain('Then Call at 14:00.');
    add('Talk', at(today, 14.5), at(today, 16));
    expect(say2(today, 14, 10)).toBe('Call until 15:00. Talk begins before that, at 14:30.');
    expect(say2(today - 1, 12)).toBe('A quiet day.');
  });
  it('says a long title in short', () => {
    for (const [long, short] of [
      ['Lunch with Maya', 'Lunch with Maya'],
      ['☐ Status meeting for the delivery project: risks, progress and what is left', 'Status meeting for the delivery project'],
      ['Interview: senior developer (candidate 3, second round)', 'Interview: senior developer'],
      ['Christmas Eve at Grandma’s, remember the presents and the cream', 'Christmas Eve at Grandma’s'],
      ['Meeting (with everybody who was there the last time and a few more)', 'Meeting'],
      ['Doors 19:30 for the anniversary concert of the choir and the band', 'Doors 19:30 for the anniversary concert…'],
      ['Re: something with a colon early and then a great many words after it', 'Re: something with a colon early and…'],
      ['Donaudampfschifffahrtsgesellschaftskapitänsmütze', 'Donaudampfschifffahrtsgesellschaftskapit…'],
    ]) expect(inShort(long)).toBe(short);
    expect(inShort('')).toBe('Untitled');
  });
  it('never says "in 0 min"', () => {
    expect(briefing({ day: today, today, now: utc(today, 12, 15) - 20_000, store: fresh(), zone, names, wx: null, place: { name: 'Oslo', lat: 59.9, lon: 10.7 } })).toContain('is next, in 1 min.');
  });
  it('finds free time between events', () => {
    const s = fresh();
    expect(gaps(s, today, 8 * 60, 22 * 60)).toEqual([[480, 555], [570, 735], [870, 1115]]);
  });
});

describe('people', () => {
  it('knows who was seen last and who is drifting', () => {
    const s = fresh();
    const c = contacts(s, DEMO_FRIENDS, today, utc(today, 11));
    const maya = c.find((x) => x.name === 'Maya')!;
    expect(maya.next!.ev.title).toBe('Lunch with Maya');
    expect(maya.last).not.toBeNull();
    expect(c[0].drift).toBeGreaterThanOrEqual(c[c.length - 1].drift);
    expect(suggestFriends(s, [], today)).toContain('Jonas');
  });
  it('finds names in other languages, and does not take a birthday for a visit', () => {
    const s = new Store();
    s.zone = zone;
    s.reset(demoCalendars(), []);
    const base = { ...draftOf(fresh().day(today)[0]), calId: 'home', alarms: [], travel: 0 };
    const add = (title: string, d: number, rule = '') => s.apply([{ calId: 'home', href: `/home/${title}${d}.ics`, ics: createIcs({ ...base, title, start: d * DAY_MS + 12 * 3_600_000, end: d * DAY_MS + 13 * 3_600_000, rule: rule ? parseRule(rule) : null }).ics }]);
    for (const d of [today - 3, today - 9]) {
      add('Lunsj med Tor og Ida', d);
      add('Abendessen mit Jürgen', d);
      add('Dîner chez Zoé', d);
      add('Tur med hunden', d);
    }
    add('Bursdag Tor', today - 1);
    expect(suggestFriends(s, [], today).sort()).toEqual(['Ida', 'Jürgen', 'Tor', 'Zoé']);
    expect(contacts(s, [{ name: 'Tor', every: 14 }], today, utc(today, 11))[0].last!.day).toBe(today - 3);
  });
});
