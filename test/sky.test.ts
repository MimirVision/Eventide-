import { describe, expect, it } from 'vitest';
import Holidays from 'date-holidays';
import { DAY_MS, isoDate, toDay } from '../src/core/cal.ts';
import { moonEvent, moonPhase, sunAltitude, sunTimes } from '../src/core/astro.ts';
import { holidaysIn, HOLIDAY_COUNTRIES } from '../src/core/holidays.ts';
import { zoneFor } from '../src/core/tz.ts';

const at = (utc: number | null, tz: string) => {
  if (utc === null) return null;
  const w = new Date(utc + zoneFor(tz)!.offset(utc) + 30_000);
  return w.getUTCHours() * 60 + w.getUTCMinutes();
};
const min = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3);

describe('sun', () => {
  // Published almanac values (local time).
  const table: [string, string, number, number, [number, number, number], string, string][] = [
    ['Oslo, winter solstice', 'Europe/Oslo', 59.91, 10.75, [2026, 12, 21], '09:18', '15:12'],
    ['Oslo, summer solstice', 'Europe/Oslo', 59.91, 10.75, [2026, 6, 21], '03:54', '22:44'],
    ['London, equinox', 'Europe/London', 51.51, -0.13, [2026, 3, 20], '06:03', '18:14'],
    ['New York, 4 July', 'America/New_York', 40.71, -74.01, [2026, 7, 4], '05:29', '20:31'],
    ['Sydney, 1 January', 'Australia/Sydney', -33.87, 151.21, [2027, 1, 1], '05:48', '20:09'],
  ];
  for (const [name, tz, lat, lon, [y, m, d], rise, set] of table)
    it(name, () => {
      const s = sunTimes(toDay(y, m, d), lat, lon);
      expect(Math.abs(at(s.rise, tz)! - min(rise))).toBeLessThanOrEqual(2);
      expect(Math.abs(at(s.set, tz)! - min(set))).toBeLessThanOrEqual(2);
    });
  it('knows polar night and midnight sun', () => {
    expect(sunTimes(toDay(2026, 12, 21), 69.65, 18.96)).toMatchObject({ rise: null, polar: 'down', hours: 0 });
    expect(sunTimes(toDay(2026, 6, 21), 69.65, 18.96)).toMatchObject({ rise: null, polar: 'up', hours: 24 });
    expect(sunTimes(toDay(2026, 6, 21), -77.85, 166.67).polar).toBe('down');
  });
  it('has the sun on the horizon at sunrise', () => {
    const s = sunTimes(toDay(2026, 12, 22), 59.91, 10.75);
    expect(sunAltitude(s.rise!, 59.91, 10.75)).toBeCloseTo(-0.833, 1);
    expect(sunAltitude(s.noon, 59.91, 10.75)).toBeGreaterThan(6);
  });
});

describe('moon', () => {
  it('finds published full and new moons to the day (UTC)', () => {
    const full = [[2026, 1, 3], [2026, 3, 3], [2026, 5, 31], [2026, 8, 28], [2026, 11, 24], [2026, 12, 24], [2025, 11, 5]];
    const fresh = [[2026, 2, 17], [2026, 8, 12], [2026, 12, 9], [2025, 9, 21]];
    for (const [y, m, d] of full) expect(`${y}-${m}-${d} ${moonEvent(toDay(y, m, d), 0)}`).toBe(`${y}-${m}-${d} full`);
    for (const [y, m, d] of fresh) expect(`${y}-${m}-${d} ${moonEvent(toDay(y, m, d), 0)}`).toBe(`${y}-${m}-${d} new`);
  });
  it('has exactly one of each phase per lunation', () => {
    const seen: string[] = [];
    for (let d = toDay(2026, 1, 1); d < toDay(2028, 1, 1); d++) {
      const e = moonEvent(d, 0);
      if (e) seen.push(e);
    }
    const order = ['new', 'first', 'full', 'last'];
    for (let i = 1; i < seen.length; i++) expect(order.indexOf(seen[i])).toBe((order.indexOf(seen[i - 1]) + 1) % 4);
    expect(moonPhase(Date.UTC(2026, 11, 24, 1, 28))).toBeCloseTo(0.5, 2);
  });
});

describe('holidays', () => {
  for (const [code] of HOLIDAY_COUNTRIES)
    it(`${code} matches the date-holidays data set`, () => {
      const hd = new Holidays(code);
      // Known and intended differences: regional but near-universal days, and two years where
      // the data set puts Iceland's First Day of Summer a week early.
      const fine = /Victoria Day|Thanksgiving|Summer bank holiday|Veterans Day|(2024|2030)-04-\d\d Sumardagurinn|día sustituto/;
      const all: string[] = [];
      for (let y = 2024; y <= 2036; y++) {
        const theirs = new Set(hd.getHolidays(y).filter((h) => h.type === 'public').map((h) => h.date.slice(0, 10)));
        const mine = [...holidaysIn(code, y)].map(([d, n]) => [isoDate(d), n]);
        const extra = mine.filter(([d]) => !theirs.has(d)).map((x) => `extra ${x.join(' ')}`);
        const dates = new Set(mine.map(([d]) => d));
        const missing = hd.getHolidays(y).filter((h) => h.type === 'public' && !dates.has(h.date.slice(0, 10))).map((h) => `missing ${h.date.slice(0, 10)} ${h.name}`);
        all.push(...[...extra, ...missing].filter((x) => !fine.test(x)));
      }
      expect(all).toEqual([]);
    });
});
void DAY_MS;
