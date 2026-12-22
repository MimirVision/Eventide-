import { describe, expect, it } from 'vitest';
import { briefing, gaps } from '../src/core/briefing.ts';
import { DAY_MS, toDay } from '../src/core/cal.ts';
import { createIcs, draftOf, saveEdit, setHomeZone } from '../src/core/event.ts';
import { Names } from '../src/core/locale.ts';
import { contacts, suggestFriends } from '../src/core/people.ts';
import { Store } from '../src/core/store.ts';
import { wallToUtc, zoneFor } from '../src/core/tz.ts';
import { DEMO_CALENDARS, DEMO_FRIENDS, demoResources } from '../src/data/demo.ts';

const zone = zoneFor('Europe/Oslo')!;
const today = toDay(2026, 12, 22);
const names = new Names('en-GB', false);
const fresh = () => {
  setHomeZone('Europe/Oslo');
  const s = new Store();
  s.zone = zone;
  s.reset(DEMO_CALENDARS, demoResources(today, 'Europe/Oslo'));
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

describe('words about the day', () => {
  const say = (d: number, h: number, m = 0) => briefing({ day: d, today, now: utc(today, h, m), store: fresh(), zone, names, wx: null, place: { name: 'Oslo', lat: 59.9, lon: 10.7 } });
  it('reads naturally through the day', () => {
    expect(say(today, 11, 35)).toBe('Three more today. Lunch with Maya is next, in 40 min.');
    expect(say(today, 12, 30)).toBe('Lunch with Maya until 13:15. Then Design review at 13:30.');
    expect(say(today, 16)).toBe('One more today. Concert in the harbour at 19:00. Leave by 18:35.');
    expect(say(today, 22)).toBe('That’s everything for today. Tomorrow starts at 08:30 with Dentist.');
    expect(say(today + 1, 9)).toMatch(/^(Three|Four) things, first at 08:30\./);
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
});
