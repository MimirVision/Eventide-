/** A believable sample calendar for a household, laid out around today's date. */
import { addMonths, DAY_MS, dow, fromDay, toDay, type Day } from '../core/cal.ts';
import type { Base, Point } from '../core/drive.ts';
import { createIcs } from '../core/event.ts';
import { difference, type Entry } from '../core/news.ts';
import { parseRule } from '../core/rrule.ts';
import { seeded } from '../core/waves.ts';
import type { Friend } from '../core/people.ts';
import { resKey } from '../core/types.ts';
import type { Zone } from '../core/tz.ts';
import type { Calendar, Draft, Resource } from '../core/types.ts';
import { placeForZone } from '../core/weather.ts';
import { tr } from '../core/words.ts';

export const demoCalendars = (): Calendar[] => [
  { id: 'home', name: tr`Home`, color: '#2fb58f', source: 'local', readOnly: false, shared: true, owner: 'Nora', order: 0 },
  { id: 'personal', name: tr`Personal`, color: '#ffb02e', source: 'local', readOnly: false, shared: false, order: 1 },
  { id: 'work', name: tr`Work`, color: '#3f9bf2', source: 'local', readOnly: false, shared: false, order: 2 },
  { id: 'birthdays', name: tr`Birthdays`, color: '#f2679b', source: 'local', readOnly: false, shared: false, order: 3 },
];

export const DEMO_FRIENDS: Friend[] = [
  { name: 'Maya', every: 21 },
  { name: 'Theo', every: 30 },
  { name: 'Jonas', every: 14 },
  { name: 'Nina', every: 45 },
  { name: 'Priya', every: 60 },
  { name: 'Sam', every: 30 },
];

export const DEMO_FAMILY = ['Ella'];
/** Somewhere in the largest city around, so many degrees to the north and to the east of its middle. */
const spot = (tz: string, north: number, east: number): Point => {
  const { lat, lon } = placeForZone(tz);
  return [+(lat + north).toFixed(4), +(lon + east).toFixed(4)];
};
export const demoHome = (tz: string): Base => ({ place: tr`Park Road 1`, at: spot(tz, 0.021, -0.034) });

type Extra = Partial<Omit<Draft, 'rule'>> & { rule?: string };

export function demoResources(today: Day, tz: string): Resource[] {
  const out: Resource[] = [];
  let n = 0;
  const put = (calId: string, title: string, day: Day, from: number | null, to: number | null, x: Extra = {}) => {
    const allDay = from === null;
    const draft: Draft = {
      title, calId, allDay, tz,
      start: day * DAY_MS + (from ?? 0) * 60_000,
      end: allDay ? (day + (to ?? 1)) * DAY_MS : day * DAY_MS + to! * 60_000,
      place: '', geo: null, notes: '', url: '', alarms: [], travel: 0, ...x,
      rule: x.rule ? parseRule(x.rule) : null,
    };
    const uid = `sample-${++n}`;
    out.push({ calId, href: `/${calId}/${uid}.ics`, ics: createIcs(draft, 0, uid).ics });
  };
  const h = (hh: number, mm = 0) => hh * 60 + mm;
  const week = today - dow(today);
  const back = week - 7 * 60;
  // Weekly evenings go on weekdays the hand-written days below leave open.
  const [choir, climb] = [1, 3, 6, 7, 8].map((i) => dow(today + i)).filter((w) => w < 5);
  const WDS = ['MO', 'TU', 'WE', 'TH', 'FR'];

  // --- things that repeat
  put('work', tr`Stand-up`, back, h(9, 15), h(9, 30), { rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH', url: 'https://meet.example.com/stand-up' });
  put('work', tr`Planning`, back, h(10), h(11, 30), { rule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', place: tr`Room 4` });
  put('work', tr`Design review`, back + 1, h(13, 30), h(14, 30), { rule: 'FREQ=WEEKLY;BYDAY=TU', notes: tr`Bring the two layouts we disagreed about.\nBoard: https://example.com/board` });
  put('work', tr`One-to-one with Priya`, back + 3, h(14), h(14, 45), { rule: 'FREQ=WEEKLY;INTERVAL=3;BYDAY=TH' });
  put('work', tr`Focus time`, back + 2, h(9, 30), h(12), { rule: 'FREQ=WEEKLY;BYDAY=WE' });
  put('home', tr`Choir`, back + choir, h(18, 30), h(20, 30), { rule: `FREQ=WEEKLY;BYDAY=${WDS[choir]}`, place: tr`St Mark’s Hall`, travel: 15, alarms: [-30] });
  put('home', tr`Swimming, Ella`, back + climb, h(16, 30), h(17, 30), { rule: `FREQ=WEEKLY;BYDAY=${WDS[climb]}`, place: tr`Eastbank Pool`, travel: 20 });
  put('home', tr`Dinner at Mum and Dad’s`, back + 6, h(17), h(20), { rule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU' });
  put('home', tr`☐ Bins out`, back + 3, null, 1, { rule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TH' });
  put('home', tr`Groceries`, back + 5, h(11), h(12), { rule: 'FREQ=WEEKLY;BYDAY=SA' });
  put('personal', tr`Run with Jonas`, back + 5, h(8, 30), h(9, 30), { rule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=SA' });
  put('personal', tr`Climbing`, back + climb, h(19, 30), h(21, 30), { rule: `FREQ=WEEKLY;BYDAY=${WDS[climb]}`, place: tr`Rockworks`, travel: 25 });
  const { y, m } = fromDay(today);
  const firstMon = (k: number) => { const f = toDay(y, m + k, 1); return f + ((7 - dow(f)) % 7); };
  put('personal', tr`Book club`, firstMon(-13), h(19), h(21), { rule: 'FREQ=MONTHLY;BYDAY=1MO', place: tr`Nina’s`, geo: spot(tz, 0.05, 0.06) });
  put('home', tr`☐ Pay the rent`, toDay(y, m - 13, 27), null, 1, { rule: 'FREQ=MONTHLY;BYMONTHDAY=27' });

  // --- birthdays, spread through the year relative to now
  for (const [name, off, born] of [['Maya', 9, 1990], ['Theo', 47, 1988], [tr`Mum`, 96, 1957], ['Ella', 171, 2018], ['Jonas', 233, 1991], [tr`Dad`, 300, 1955]] as const) {
    const d = fromDay(today + off);
    put('birthdays', tr`${name}’s birthday`, toDay(born, d.m, Math.min(d.d, 28)), null, 1, { rule: 'FREQ=YEARLY' });
  }

  // --- this week and the next few, written by hand so they read like a life
  const at = (off: number) => today + off;
  const free = (off: number) => { let d = at(off); while (dow(d) > 4) d++; return d; };
  put('personal', tr`Lunch with Maya`, at(0), h(12, 15), h(13, 15), { place: tr`Corner Café`, geo: spot(tz, 0.004, 0.011) });
  put('home', tr`Concert in the harbour`, at(0), h(19), h(21, 30), { place: tr`Harbour Hall, Quay 4`, travel: 25, alarms: [-60], notes: tr`Tickets are in Nora’s mail. Doors at 18:30.` });
  put('personal', tr`Dentist`, free(1), h(8, 30), h(9, 15), { place: tr`Dr Lindsay, Mill Street 12`, alarms: [-1440, -60], travel: 15 });
  put('personal', tr`☐ Return the parcel`, at(1), null, 1);
  put('home', tr`Parents’ evening`, free(2), h(18), h(19), { place: tr`Hillside School`, travel: 10 });
  put('personal', tr`Call Theo`, at(4), h(14), h(14, 30));
  put('home', tr`Film night`, at(4), h(19, 30), h(22));
  put('home', tr`Cabin`, at(5), null, 4, { place: tr`Lake house`, notes: tr`Bring: lamp oil, skis, the good knife.` });
  put('home', tr`Drive up`, at(5), h(10), h(13), { travel: 0 });
  put('personal', tr`☐ Book train tickets`, at(2), null, 1);
  put('home', tr`Board games with the Parkers`, at(8), h(18), h(22));
  put('work', tr`Workshop: onboarding`, free(9), h(9), h(15), { place: tr`Studio B`, geo: spot(tz, -0.02, 0.07) });
  put('work', tr`Client call, Marlow`, free(10), h(11), h(12), { url: 'https://meet.example.com/marlow' });
  put('personal', tr`Haircut`, free(13), h(16, 30), h(17, 15));
  put('work', tr`Quarterly numbers`, free(14), h(13), h(15));
  put('home', tr`Dinner with Theo and Nina`, at(17), h(18, 30), h(22), { place: tr`Trattoria Uno`, travel: 20 });
  put('work', tr`Trip to Porto`, free(20), null, 3, { notes: tr`Hotel is booked. Train 08:05.` });
  put('home', tr`Ella’s recital`, at(26), h(15), h(16, 30), { place: tr`Music school`, geo: spot(tz, 0.062, 0.041) });
  put('personal', tr`Coffee with Jonas`, at(31), h(10), h(11));
  put('home', tr`Winter break`, addMonths(today, 2) - dow(addMonths(today, 2)), null, 7);
  put('home', tr`Lisbon`, addMonths(today, 4), null, 6, { place: tr`Lisbon`, notes: tr`Flights 06:45 out, 21:10 home.` });

  // --- recent past, so people and "looking back" have something to say
  put('personal', tr`Lunch with Theo`, at(-23), h(12), h(13));
  put('personal', tr`Coffee with Nina`, at(-61), h(15), h(16));
  put('personal', tr`Dinner with Maya`, at(-12), h(19), h(21, 30));
  put('personal', tr`Walk with Sam`, at(-88), h(17), h(18, 30));
  const y1 = toDay(y - 1, m, Math.min(fromDay(today).d, 28));
  put('home', tr`Moved into the new flat`, y1, null, 1, { notes: tr`Pizza on the floor.` });
  put('personal', tr`Dinner with Theo`, y1, h(19), h(22), { place: tr`Trattoria Uno` });
  put('home', tr`First snow walk`, toDay(y - 2, m, Math.min(fromDay(today).d, 28)), h(11), h(14));

  // --- a year of ordinary one-offs, denser in some months than others
  const WORK = [tr`Budget review`, tr`Client call`, tr`Interview`, tr`Roadmap`, tr`Team lunch`, tr`Press check`, tr`Retrospective`, tr`Supplier visit`, tr`Training`];
  const LIFE = [tr`Coffee with Maya`, tr`Physio`, tr`Yoga`, tr`Lunch with Nina`, tr`Library`, tr`Football with Jonas`, tr`Drinks with Priya`, tr`Bike service`, tr`Vet`];
  const HOME = [tr`Brunch`, tr`Playground`, tr`Museum`, tr`Garden`, tr`Dinner with the Parkers`, tr`Market`, tr`Cinema`, tr`Hike`, tr`Paint the hall`];
  for (let d = today - 400; d < today + 200; d++) {
    if (d > today - 3 && d < today + 12) continue;
    const mon = fromDay(d).m;
    const tide = 0.55 + 0.45 * Math.sin((d - today) / 23) * Math.cos((d + 40) / 61);
    const quiet = mon === 7 ? 0.35 : 1;
    const w = dow(d);
    const r = seeded(d, 21);
    const pick = (a: string[], s: number) => a[Math.floor(seeded(d, s) * a.length)];
    if (w < 5 && r < 0.5 * tide * quiet) {
      const s = h(10 + Math.floor(seeded(d, 22) * 6), seeded(d, 23) > 0.5 ? 30 : 0);
      put('work', pick(WORK, 24), d, s, s + [30, 60, 60, 90, 120][Math.floor(seeded(d, 25) * 5)]);
    }
    if (w < 5 && seeded(d, 26) < 0.2 * tide) put('personal', pick(LIFE, 27), d, h(17, 30), h(18, 30));
    if (w >= 5 && seeded(d, 28) < 0.75 * tide) {
      const s = h(11 + Math.floor(seeded(d, 29) * 5));
      put('home', pick(HOME, 30), d, s, s + 120 + Math.floor(seeded(d, 31) * 3) * 30);
    }
  }
  return out;
}

/** What Nora has been up to, and something deleted by mistake. */
export function demoNews(res: Resource[], today: Day, zone: Zone, now: number): Entry[] {
  const H = 3_600_000;
  const out: Entry[] = [];
  const say = (kind: Entry['kind'], r: Resource | undefined, ago: number, x: Partial<Entry> = {}) => {
    const key = r && resKey(r.calId, r.href);
    const d = key && difference(key, null, r.ics, zone, today);
    if (d) out.push({ ...d, kind, ids: [`sample-${out.length}`], at: now - ago * H, key, cal: demoCalendars().find((c) => c.id === r.calId)!.name, own: false, ...x });
  };
  const titled = (t: string) => res.find((r) => r.ics.includes(`SUMMARY:${t}`));
  const lost = (calId: string, title: string, day: Day, from: number, to: number, place = ''): Resource => {
    const uid = `lost-${title.length}`;
    const draft: Draft = { title, calId, allDay: false, tz: zone.id, start: day * DAY_MS + from * 60_000, end: day * DAY_MS + to * 60_000, place, geo: null, notes: '', url: '', rule: null, alarms: [], travel: 0 };
    return { calId, href: `/${calId}/${uid}.ics`, ics: createIcs(draft, 0, uid).ics };
  };
  say('added', titled(tr`Film night`), 3);
  say('changed', titled(tr`Parents’ evening`), 21, { parts: ['time'] });
  const moved = out.at(-1);
  if (moved?.kind === 'changed') moved.was = { ...moved.now, startMin: moved.now.startMin - 60, endMin: moved.now.endMin - 60 };
  const market = lost('home', tr`Flea market`, today + 3, 17 * 60, 19 * 60, tr`Old Square`);
  say('deleted', market, 26, { ics: market.ics, left: null });
  const yoga = lost('personal', tr`Yoga`, today + 6, 18 * 60, 19 * 60);
  say('deleted', yoga, 50, { ics: yoga.ics, left: null, own: true });
  return out;
}
