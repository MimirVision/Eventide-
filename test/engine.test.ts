import { describe, expect, it } from 'vitest';
import ICAL from 'ical.js';
import rr from 'rrule';
import tzFixture from './fixtures/tz.json';
import { addMonths, dow, fromDay, isoTime, isoWeek, parseIsoTime, toDay, weekNumber } from '../src/core/cal.ts';
import { escapeText, formatDuration, parseDuration, parseICS, serialize, unescapeText } from '../src/core/ics.ts';
import { expandRule, formatRule, parseRule, WD } from '../src/core/rrule.ts';
import { vtimezone, wallToUtc, zoneFor } from '../src/core/tz.ts';

const DAY = 86_400_000;
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pickOne = <T,>(a: T[]): T => a[int(0, a.length - 1)];

describe('civil dates', () => {
  it('matches Date.UTC for every day from 1890 to 2210', () => {
    for (let t = Date.UTC(1890, 0, 1); t < Date.UTC(2210, 0, 1); t += DAY) {
      const d = new Date(t);
      const n = t / DAY;
      const got = fromDay(n);
      if (got.y !== d.getUTCFullYear() || got.m !== d.getUTCMonth() + 1 || got.d !== d.getUTCDate() || dow(n) !== (d.getUTCDay() + 6) % 7 || toDay(got.y, got.m, got.d) !== n)
        throw new Error(`mismatch at ${d.toISOString()}`);
    }
  });
  it('numbers weeks as people do where they start on another day', () => {
    // Monday: the ISO way. Sunday and Saturday: week 1 has 1 January in it.
    expect([toDay(2026, 12, 21), toDay(2026, 12, 27), toDay(2027, 1, 1)].map((d) => weekNumber(d, 0))).toEqual([52, 52, 53]);
    expect([toDay(2026, 12, 20), toDay(2026, 12, 26), toDay(2026, 12, 27), toDay(2027, 1, 2), toDay(2027, 1, 3)].map((d) => weekNumber(d, 6))).toEqual([52, 52, 1, 1, 2]);
    expect([toDay(2026, 12, 19), toDay(2026, 12, 25), toDay(2026, 12, 26), toDay(2027, 1, 1), toDay(2027, 1, 2)].map((d) => weekNumber(d, 5))).toEqual([52, 52, 1, 1, 2]);
  });
  it('knows awkward ISO weeks and clamps month ends', () => {
    expect(isoWeek(toDay(2026, 12, 31))).toEqual({ year: 2026, week: 53 });
    expect(isoWeek(toDay(2027, 1, 3))).toEqual({ year: 2026, week: 53 });
    expect(isoWeek(toDay(2024, 12, 30))).toEqual({ year: 2025, week: 1 });
    expect(fromDay(addMonths(toDay(2027, 1, 31), 1))).toEqual({ y: 2027, m: 2, d: 28 });
    expect(fromDay(addMonths(toDay(2028, 2, 29), 12))).toEqual({ y: 2029, m: 2, d: 28 });
  });
});

it('writes and reads the time of a time field', () => {
  expect([0, 5, 570, 1439].map(isoTime)).toEqual(['00:00', '00:05', '09:30', '23:59']);
  expect(['00:00', '09:30', '23:59:30', '', '9:30'].map(parseIsoTime)).toEqual([0, 570, 1439, null, null]);
});

describe('time zones', () => {
  it('agrees with Python zoneinfo, including skipped and repeated hours', () => {
    const wrong = (tzFixture as [string, string, number, number][]).filter(([z, , wall, utc]) => wallToUtc(zoneFor(z)!, wall) !== utc);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
  it('understands Outlook names, prefixed names and private VTIMEZONEs', () => {
    expect(zoneFor('W. Europe Standard Time')!.id).toBe('Europe/Berlin');
    expect(zoneFor('tzone://Microsoft/Utc')!.id).toBe('UTC');
    expect(zoneFor('Iran Standard Time')!.id).toBe('Asia/Tehran');
    expect(zoneFor('/citadel.org/20210210_1/Europe/Oslo')!.id).toBe('Europe/Oslo');
    const custom = vtimezone('Europe/Oslo', 2026)!;
    const z = zoneFor('My Odd Zone', custom)!;
    const real = zoneFor('Europe/Oslo')!;
    for (let t = Date.UTC(2015, 0, 1); t < Date.UTC(2035, 0, 1); t += 7 * 3600_000 * 5) expect(z.offset(t)).toBe(real.offset(t));
  });
  it('writes VTIMEZONEs that ical.js reads the same way', () => {
    for (const id of ['Europe/Oslo', 'America/New_York', 'Australia/Sydney', 'Asia/Kolkata', 'Europe/London', 'Pacific/Auckland']) {
      const comp = new ICAL.Component(ICAL.parse(serialize({ name: 'VCALENDAR', props: [], comps: [vtimezone(id, 2026)!] })));
      const zone = new ICAL.Timezone(comp.getFirstSubcomponent('vtimezone')!);
      const mine = zoneFor(id)!;
      for (let i = 0; i < 400; i++) {
        const wall = Date.UTC(int(2010, 2034), int(0, 11), int(1, 28), int(4, 22), 0);
        const w = new Date(wall);
        const t = new ICAL.Time({ year: w.getUTCFullYear(), month: w.getUTCMonth() + 1, day: w.getUTCDate(), hour: w.getUTCHours(), minute: 0, second: 0, isDate: false }, zone);
        expect(`${id} ${w.toISOString()} ${zone.utcOffset(t) * 1000}`).toBe(`${id} ${w.toISOString()} ${mine.offset(wallToUtc(mine, wall))}`);
      }
    }
  });
});

describe('iCalendar text', () => {
  const nasty = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:a1',
    'SUMMARY:Dinner\\, then a walk\\; bring keys\\nand Åse’s 🌊 lamp that is really quite long so the line must fold somewhere sensible',
    'X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-ADDRESS="Quay 4, Pier; 2";X-APPLE-RADIUS=70;X-TITLE="The: Harbour":geo:59.9075,10.7300',
    'ATTENDEE;CN="Berg, Nora";PARTSTAT=ACCEPTED;ROLE=REQ-PARTICIPANT:mailto:nora@example.com',
    'BEGIN:VALARM', 'TRIGGER:-PT15M', 'ACTION:DISPLAY', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
  it('round-trips without losing anything', () => {
    const tree = parseICS(nasty);
    const again = parseICS(serialize(tree[0]));
    expect(again).toEqual(tree);
    const loc = tree[0].comps[0].props.find((p) => p.name === 'X-APPLE-STRUCTURED-LOCATION')!;
    expect(loc.params['X-ADDRESS']).toEqual(['Quay 4, Pier; 2']);
    expect(loc.value).toBe('geo:59.9075,10.7300');
  });
  it('writes lines of at most 75 octets that ical.js reads back identically', () => {
    const out = serialize(parseICS(nasty)[0]);
    for (const l of out.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    const ev = new ICAL.Component(ICAL.parse(out)).getFirstSubcomponent('vevent')!;
    expect(ev.getFirstPropertyValue('summary')).toBe(unescapeText(parseICS(nasty)[0].comps[0].props[1].value));
  });
  it('escapes text and formats durations both ways', () => {
    for (const s of ['a,b;c\\d\ne', '\\n literal', 'plain']) expect(unescapeText(escapeText(s))).toBe(s);
    for (const n of [0, 5, 15, 60, 90, 1440, 1500, 10080, -30, -1440, -2 * 1440 - 61]) expect(parseDuration(formatDuration(n))).toBe(n);
    expect(parseDuration('P1W')).toBe(10080);
  });
});

describe('recurrence', () => {
  const lib = (rule: string, start: number, count: number): number[] => {
    const o = rr.RRule.parseString(rule);
    const r = new rr.RRule({ ...o, dtstart: new Date(start * DAY) });
    const out: number[] = [];
    r.all((d, i) => (i < count && d.getUTCFullYear() < 2200 ? (out.push(d.getTime() / DAY), true) : false));
    return out;
  };
  const mozilla = (rule: string, start: number, count: number): number[] => {
    const s = fromDay(start);
    const it = ICAL.Recur.fromString(rule).iterator(new (ICAL.Time as any)({ year: s.y, month: s.m, day: s.d, isDate: true }));
    const out: number[] = [];
    for (let t = it.next(); t && out.length < count && t.year < 2200; t = it.next()) out.push(toDay(t.year, t.month, t.day));
    return out;
  };
  const randomRule = () => {
    const freq = pickOne(['DAILY', 'WEEKLY', 'WEEKLY', 'MONTHLY', 'MONTHLY', 'YEARLY', 'YEARLY']);
    const p = [`FREQ=${freq}`];
    if (rnd() < 0.5) p.push(`INTERVAL=${int(2, 5)}`);
    const days = () => [...new Set(Array.from({ length: int(1, 3) }, () => pickOne(WD)))];
    if (freq === 'DAILY' && rnd() < 0.3) p.push(`BYDAY=${days()}`);
    if (freq === 'WEEKLY' && rnd() < 0.8) p.push(`BYDAY=${days()}`);
    if (freq === 'WEEKLY' && rnd() < 0.3) p.push(`WKST=SU`);
    if (freq === 'MONTHLY') {
      const k = int(0, 4);
      if (k === 1) p.push(`BYMONTHDAY=${pickOne(['1', '15', '31', '-1', '10,20', '29,30,31'])}`);
      if (k === 2) p.push(`BYDAY=${pickOne(['1MO', '2TU', '-1FR', '3WE,-1WE', '5SU'])}`);
      if (k === 3) p.push(`BYDAY=MO,TU,WE,TH,FR`, `BYSETPOS=${pickOne(['1', '-1', '2'])}`);
      if (k === 4) p.push(`BYDAY=FR`, `BYMONTHDAY=13`);
    }
    if (freq === 'YEARLY') {
      const k = int(0, 3);
      if (k === 1) p.push(`BYMONTH=${int(1, 12)}`, `BYDAY=${pickOne(['1SU', '-1SU', '4TH', '2MO'])}`);
      if (k === 2) p.push(`BYMONTH=${int(1, 12)}`, `BYMONTHDAY=${int(1, 28)}`);
      if (k === 3) p.push(`BYMONTH=${int(1, 6)},${int(7, 12)}`);
    }
    return p.join(';');
  };

  it('matches rrule.js and ical.js on 3000 random rules', { timeout: 30_000 }, () => {
    const bad: string[] = [];
    let compared = 0;
    for (let i = 0; i < 3000; i++) {
      const rule = randomRule();
      const from = toDay(int(2005, 2026), int(1, 12), int(1, 28));
      const start = lib(rule, from, 1)[0];
      if (start === undefined) continue;
      const a = lib(rule, start, 22);
      const b = mozilla(rule, start, 22);
      if (!a.length) continue;
      const mine = expandRule(parseRule(rule)!, start, start, a[a.length - 1]);
      compared++;
      // Two references: accept agreement with either, report only when both disagree.
      const s = mine.join();
      if (s !== a.join() && s !== b.slice(0, a.length).join()) bad.push(`${rule} from ${fromDay(start).y}-${fromDay(start).m}-${fromDay(start).d}`);
    }
    expect(compared).toBeGreaterThan(2500);
    expect(bad).toEqual([]);
  });
  it('gives the same answer when jumping straight to a far window', () => {
    for (let i = 0; i < 1500; i++) {
      const rule = randomRule();
      const start = lib(rule, toDay(int(1995, 2010), int(1, 12), int(1, 28)), 1)[0];
      if (start === undefined) continue;
      const r = parseRule(rule)!;
      const from = toDay(int(2020, 2030), int(1, 12), 1);
      const to = from + 400;
      const all = expandRule(r, start, start, to).filter((d) => d >= from);
      expect([rule, start, ...expandRule(r, start, from, to)].join()).toBe([rule, start, ...all].join());
    }
  });
  it('honours COUNT and keeps rules intact through formatting', () => {
    const r = parseRule('FREQ=WEEKLY;COUNT=10;BYDAY=MO,TH')!;
    const start = toDay(2026, 12, 21);
    expect(expandRule(r, start, start, start + 4000)).toHaveLength(10);
    expect(expandRule(r, start, start + 14, start + 4000)).toHaveLength(6);
    for (let i = 0; i < 300; i++) {
      const s = randomRule();
      expect(parseRule(formatRule(parseRule(s)!))).toEqual(parseRule(s));
    }
  });
  it('skips fast enough for a daily series from decades ago', () => {
    const r = parseRule('FREQ=DAILY')!;
    const t = performance.now();
    for (let i = 0; i < 1000; i++) expandRule(r, 0, 20000, 20030);
    expect(performance.now() - t).toBeLessThan(200);
  });
});
