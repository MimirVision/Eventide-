import { beforeAll, describe, expect, it } from 'vitest';
import ICAL from 'ical.js';
import { DAY_MS, toDay, type Day } from '../src/core/cal.ts';
import { calendarLink, again, asLink, createIcs, draftOf, endAt, lastDay, moveRule, newRhythm, occurrences, parseResource, rebase, removeOcc, saveEdit, setHomeZone, untilOn, type Change, type Parsed } from '../src/core/event.ts';
import { firstOn, formatRule, parseRule } from '../src/core/rrule.ts';
import { zoneFor } from '../src/core/tz.ts';
import type { Draft, Occ } from '../src/core/types.ts';

const OSLO = zoneFor('Europe/Oslo')!;
const NOW = Date.UTC(2026, 11, 22, 12);
beforeAll(() => setHomeZone('Europe/Oslo'));

const wall = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const draft = (o: Partial<Draft>): Draft => ({
  title: 'Swim', calId: 'cal', allDay: false, start: wall(2026, 12, 22, 18), end: wall(2026, 12, 22, 19, 30), tz: 'Europe/Oslo',
  place: '', geo: null, notes: '', url: '', rule: null, alarms: [], travel: 0, ...o,
});
const make = (o: Partial<Draft>): Parsed => {
  const { uid, ics } = createIcs(draft(o), NOW);
  return parseResource(o.calId ?? 'cal', `/c/${uid}.ics`, ics);
};
const apply = (cs: Change[]): Parsed[] => cs.filter((c) => c.ics !== null).map((c) => parseResource(c.calId, c.href, c.ics!));
const list = (ps: Parsed | Parsed[], from: Day, to: Day): Occ[] =>
  [ps].flat().flatMap((p) => occurrences(p, from, to, OSLO)).sort((a, b) => a.start - b.start);
const show = (os: Occ[]) => os.map((o) => `${new Date(o.day * DAY_MS).toISOString().slice(5, 10)} ${o.allDay ? 'all-day' : `${String(Math.floor(o.startMin / 60)).padStart(2, '0')}:${String(o.startMin % 60).padStart(2, '0')}`} ${o.ev.title}`);

/** What Mozilla's library thinks a file means, as [start, end] instants. */
function mozilla(ics: string, from: number, to: number): string[] {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const v of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(new ICAL.Timezone(v) as any);
  const evs = root.getAllSubcomponents('vevent').map((c) => new ICAL.Event(c));
  const main = evs.find((e) => !e.isRecurrenceException());
  const ms = (t: any) => (t.isDate ? Date.UTC(t.year, t.month - 1, t.day) : t.toUnixTime() * 1000);
  const out: string[] = [];
  if (!main) return out;
  for (const e of evs) if (e !== main) main.relateException(e as any);
  const add = (d: any) => {
    const s = ms(d.startDate);
    const e = ms(d.endDate);
    if (s >= from && s <= to) out.push(`${s}-${e} ${d.item.summary}`);
  };
  if (!main.isRecurring()) add({ startDate: main.startDate, endDate: main.endDate, item: main });
  else {
    const it = main.iterator();
    for (let t = it.next(), i = 0; t && i < 3000 && ms(t) <= to + 40 * DAY_MS; t = it.next(), i++) add(main.getOccurrenceDetails(t));
  }
  return out.sort();
}
const mine = (ps: Parsed[], from: Day, to: Day) => list(ps, from, to).map((o) => `${o.start}-${o.end} ${o.ev.title}`).sort();

describe('occurrences', () => {
  it('uses the first of two repeated hours, as the standard asks', () => {
    const { ics } = createIcs(draft({ tz: 'America/New_York', start: wall(2026, 11, 1, 1, 15), end: wall(2026, 11, 1, 1, 45) }), NOW);
    expect(occurrences(parseResource('c', '/a.ics', ics), toDay(2026, 10, 31), toDay(2026, 11, 2), OSLO)[0].start).toBe(Date.UTC(2026, 10, 1, 5, 15));
  });
  it('matches ical.js for series in different zones across clock changes', () => {
    const zones = ['Europe/Oslo', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney', 'UTC'];
    const rules = ['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO,WE,FR', 'FREQ=WEEKLY;INTERVAL=2', 'FREQ=MONTHLY;BYDAY=1FR', 'FREQ=MONTHLY;BYMONTHDAY=2,31', 'FREQ=YEARLY', 'FREQ=DAILY;UNTIL=20270401T000000Z', 'FREQ=WEEKLY;COUNT=9'];
    for (const tz of zones)
      for (const rule of rules)
        for (const h of [0, 4, 9, 14, 23]) { // hours that never repeat when clocks change
          const start = wall(2026, 10, 2, h, 15); // a Friday
          const { ics } = createIcs(draft({ tz, start, end: start + 95 * 60_000, rule: parseRule(rule) }), NOW);
          const p = parseResource('cal', '/x.ics', ics);
          const from = toDay(2026, 9, 1);
          const to = toDay(2027, 11, 30);
          const a = mine([p], from, to).filter((s) => +s.split('-')[0] <= to * DAY_MS);
          const b = mozilla(ics, from * DAY_MS, to * DAY_MS);
          // Start times must agree exactly; ends may differ only inside a clock change.
          const starts = (x: string[]) => x.map((s) => +s.split('-')[0]);
          const [x, y] = [starts(a), starts(b)];
          const i = x.findIndex((v, k) => v !== y[k]);
          expect({ tz, rule, h, count: x.length, firstDifference: i < 0 ? null : [x[i], y[i]] }).toEqual({ tz, rule, h, count: y.length, firstDifference: null });
        }
  });
  it('places all-day, multi-day and midnight-ending events on the right days', () => {
    const trip = make({ title: 'Cabin', allDay: true, start: wall(2026, 12, 27), end: wall(2026, 12, 31) });
    const o = list(trip, toDay(2026, 12, 29), toDay(2026, 12, 29))[0];
    expect([o.day, o.endDay]).toEqual([toDay(2026, 12, 27), toDay(2026, 12, 30)]);
    const late = make({ start: wall(2026, 12, 24, 22), end: wall(2026, 12, 25, 0) });
    const l = list(late, toDay(2026, 12, 24), toDay(2026, 12, 25));
    expect(l).toHaveLength(1);
    expect([l[0].endDay, l[0].endMin]).toEqual([toDay(2026, 12, 24), 1440]);
    expect(list(late, toDay(2026, 12, 25), toDay(2026, 12, 25))).toHaveLength(0);
  });
  it('shows an all-day event on its own date in every time zone', () => {
    const p = make({ allDay: true, start: wall(2026, 12, 24), end: wall(2026, 12, 25) });
    for (const z of ['Pacific/Auckland', 'America/Los_Angeles', 'Europe/Oslo'])
      expect(occurrences(p, toDay(2026, 12, 20), toDay(2026, 12, 28), zoneFor(z)!).map((o) => o.day)).toEqual([toDay(2026, 12, 24)]);
  });
  it('reads a file the way Apple writes it', () => {
    const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Apple Inc.//iOS 26.1//EN\r\nCALSCALE:GREGORIAN\r\nBEGIN:VEVENT\r\nCREATED:20261201T101500Z\r\nDTEND;TZID=Europe/Oslo:20261222T210000\r\nDTSTAMP:20261201T101501Z\r\nDTSTART;TZID=Europe/Oslo:20261222T190000\r\nLAST-MODIFIED:20261201T101500Z\r\nLOCATION:Harbour Hall\\nQuay 4\\, Oslo\r\nSEQUENCE:0\r\nSUMMARY:Concert\r\nTRANSP:OPAQUE\r\nUID:ABC-1\r\nX-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-ADDRESS="Quay 4, Oslo";X-APPLE-RAD\r\n IUS=70.5;X-TITLE=Harbour Hall:geo:59.907500,10.730000\r\nX-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT25M\r\nX-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nTRIGGER:-PT1H\r\nUID:A1\r\nX-WR-ALARMUID:A1\r\nEND:VALARM\r\nBEGIN:VALARM\r\nACTION:NONE\r\nTRIGGER;VALUE=DATE-TIME:19760401T005545Z\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
    const p = parseResource('cal', '/abc.ics', ics);
    const [o] = list(p, toDay(2026, 12, 22), toDay(2026, 12, 22));
    expect(o.ev).toMatchObject({ title: 'Concert', place: 'Harbour Hall\nQuay 4, Oslo', geo: [59.9075, 10.73], travel: 25 });
    expect(o.ev.alarms).toEqual([{ min: -60, related: undefined }]);
    // Editing only the title must leave everything Apple stored in place.
    const [c] = saveEdit(p, o, { ...draftOf(o), title: 'Concert, moved seats' }, 'all', NOW);
    for (const s of ['X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC', 'ACTION:NONE', 'X-APPLE-RADIUS=70.5', 'X-WR-ALARMUID:A1', 'SEQUENCE:1']) expect(c.ics!.replace(/\r\n /g, '')).toContain(s);
  });
});

describe('changed by somebody else in the meantime', () => {
  const from = toDay(2026, 12, 1);
  const to = toDay(2027, 2, 28);
  const by = (p: Parsed, o: Occ, x: Partial<Draft>, scope: 'this' | 'future' | 'all' = 'all') => apply(saveEdit(p, o, { ...draftOf(o), ...x }, scope, NOW))[0];
  it('finds a single event again after it was moved or renamed', () => {
    const p = make({});
    const [o] = list(p, from, to);
    expect(show([again(by(p, o, { title: 'Dive', start: wall(2026, 12, 24, 9), end: wall(2026, 12, 24, 10) }), o, OSLO)!])).toEqual(['12-24 09:00 Dive']);
  });
  it('finds one of a series again', () => {
    const p = make({ rule: parseRule('FREQ=WEEKLY') });
    const o = list(p, from, to)[2];
    const now = (q: Parsed) => {
      const x = again(q, o, OSLO);
      return x && show([x])[0];
    };
    expect(now(p)).toBe('01-05 18:00 Swim');
    expect(now(by(p, o, { title: 'Gala' }, 'this'))).toBe('01-05 18:00 Gala');
    expect(now(by(p, o, { start: wall(2027, 1, 7, 8), end: wall(2027, 1, 7, 9) }, 'this'))).toBe('01-07 08:00 Swim');
    // The whole series an hour later: this one is still the one of that day.
    expect(now(by(p, o, { start: wall(2027, 1, 5, 19), end: wall(2027, 1, 5, 20, 30) }))).toBe('01-05 19:00 Swim');
    // Another one taken out leaves it alone; this one taken out, or the end of the series before it, does not.
    expect(now(apply(removeOcc(p, list(p, from, to)[1], 'this', NOW))[0])).toBe('01-05 18:00 Swim');
    expect(now(apply(removeOcc(p, o, 'this', NOW))[0])).toBeNull();
    expect(now(apply(removeOcc(p, list(p, from, to)[1], 'future', NOW))[0])).toBeNull();
    // No longer a series: only its one day is left.
    expect(now(by(p, list(p, from, to)[0], { rule: null }))).toBeNull();
  });
  it('knows a single event that has become a series', () => {
    const p = make({});
    const [o] = list(p, from, to);
    const x = again(by(p, o, { rule: parseRule('FREQ=DAILY') }), o, OSLO)!;
    expect([show([x])[0], x.repeats]).toEqual(['12-22 18:00 Swim', true]);
  });
  it('writes only what was changed here', () => {
    const p = make({ place: 'Old pool' });
    const [o] = list(p, from, to);
    const mine = { ...draftOf(o), start: wall(2026, 12, 22, 17), end: wall(2026, 12, 22, 18, 30) };
    const theirs = by(p, o, { title: 'Swim with Ola', place: 'New pool', alarms: [-10] });
    const cur = again(theirs, o, OSLO)!;
    const out = rebase(mine, draftOf(o), draftOf(cur));
    expect([out.title, out.place, out.alarms, new Date(out.start).toISOString()]).toEqual(['Swim with Ola', 'New pool', [-10], '2026-12-22T17:00:00.000Z']);
    expect(show(list(apply(saveEdit(theirs, cur, out, 'all', NOW)), from, to))).toEqual(['12-22 17:00 Swim with Ola']);
    // Both changed the same thing: the one saved last stays.
    expect(rebase({ ...mine, title: 'Mine' }, draftOf(o), draftOf(cur)).title).toBe('Mine');
  });
});

describe('editing a weekly series', () => {
  const series = () => make({ title: 'Choir', start: wall(2026, 12, 1, 18), end: wall(2026, 12, 1, 20), rule: parseRule('FREQ=WEEKLY;BYDAY=TU') });
  const from = toDay(2026, 12, 1);
  const to = toDay(2026, 12, 31);
  const agree = (ps: Parsed[], cs: Change[]) =>
    expect(mine(ps, from, to + 60)).toEqual(cs.filter((c) => c.ics).flatMap((c) => mozilla(c.ics!, from * DAY_MS, (to + 61) * DAY_MS - 1)).sort());

  it('changes only this one', () => {
    const p = series();
    const o = list(p, from, to)[2];
    const cs = saveEdit(p, o, { ...draftOf(o), start: wall(2026, 12, 16, 17), end: wall(2026, 12, 16, 19), title: 'Choir, extra' }, 'this', NOW);
    const ps = apply(cs);
    expect(show(list(ps, from, to))).toEqual(['12-01 18:00 Choir', '12-08 18:00 Choir', '12-16 17:00 Choir, extra', '12-22 18:00 Choir', '12-29 18:00 Choir']);
    agree(ps, cs);
    // Edit that exception again: still one exception, not two.
    const again = list(ps, from, to)[2];
    const cs2 = saveEdit(ps[0], again, { ...draftOf(again), title: 'Choir, final' }, 'this', NOW);
    expect(show(list(apply(cs2), from, to))[2]).toBe('12-16 17:00 Choir, final');
    expect(cs2[0].ics!.match(/RECURRENCE-ID/g)).toHaveLength(1);
  });
  it('changes this and all later ones', () => {
    const p = series();
    const o = list(p, from, to)[2];
    const cs = saveEdit(p, o, { ...draftOf(o), start: wall(2026, 12, 17, 19), end: wall(2026, 12, 17, 21) }, 'future', NOW, 'NEW-UID');
    const ps = apply(cs);
    expect(cs).toHaveLength(2);
    expect(show(list(ps, from, to))).toEqual(['12-01 18:00 Choir', '12-08 18:00 Choir', '12-17 19:00 Choir', '12-24 19:00 Choir', '12-31 19:00 Choir']);
    agree(ps, cs);
  });
  it('changes the whole series, moving exceptions and skipped dates along', () => {
    let p = series();
    p = apply(removeOcc(p, list(p, from, to)[1], 'this', NOW))[0];
    const third = list(p, from, to)[1];
    p = apply(saveEdit(p, third, { ...draftOf(third), title: 'Choir, guests' }, 'this', NOW))[0];
    expect(show(list(p, from, to))).toEqual(['12-01 18:00 Choir', '12-15 18:00 Choir, guests', '12-22 18:00 Choir', '12-29 18:00 Choir']);
    const o = list(p, from, to)[2];
    const cs = saveEdit(p, o, { ...draftOf(o), start: wall(2026, 12, 23, 17, 30), end: wall(2026, 12, 23, 19, 30), title: 'Choir practice' }, 'all', NOW);
    const ps = apply(cs);
    // The skipped week stays skipped; the exception keeps its own title and comes along otherwise.
    expect(show(list(ps, from, to))).toEqual(['12-02 17:30 Choir practice', '12-16 17:30 Choir, guests', '12-23 17:30 Choir practice', '12-30 17:30 Choir practice']);
    agree(ps, cs);
  });
  it('changes all of them from a date that was changed by itself', () => {
    let p = series();
    const o = list(p, from, to)[1];
    p = apply(saveEdit(p, o, { ...draftOf(o), title: 'Concert', end: wall(2026, 12, 8, 23), notes: 'Black clothes' }, 'this', NOW))[0];
    const concert = list(p, from, to)[1];
    // It says that it repeats, like its neighbours.
    expect(draftOf(concert).rule?.freq).toBe('WEEKLY');
    const cs = saveEdit(p, concert, { ...draftOf(concert), place: 'Church', start: wall(2026, 12, 8, 19), end: wall(2026, 12, 9) }, 'all', NOW);
    const ps = apply(cs);
    const os = list(ps, from, to);
    expect(show(os)).toEqual(['12-01 19:00 Choir', '12-08 19:00 Concert', '12-15 19:00 Choir', '12-22 19:00 Choir', '12-29 19:00 Choir']);
    // The place is everybody's now; what was special about the concert is not.
    expect(os.map((x) => [x.ev.place, x.ev.notes, (x.end - x.start) / 3600_000])).toEqual([['Church', '', 2], ['Church', 'Black clothes', 5], ['Church', '', 2], ['Church', '', 2], ['Church', '', 2]]);
    agree(ps, cs);
  });
  it('keeps what was deleted or changed later on when this and all later ones are changed', () => {
    let p = series();
    p = apply(removeOcc(p, list(p, from, to)[3], 'this', NOW))[0]; // 22 Dec
    const o = list(p, from, to + 20).find((x) => x.day === toDay(2026, 12, 29))!;
    p = apply(saveEdit(p, o, { ...draftOf(o), title: 'Party' }, 'this', NOW))[0];
    const cs = saveEdit(p, list(p, from, to)[1], { ...draftOf(list(p, from, to)[1]), start: wall(2026, 12, 9, 18), end: wall(2026, 12, 9, 20), place: 'Hall' }, 'future', NOW, 'NEW');
    const ps = apply(cs);
    expect(show(list(ps, from, to + 7))).toEqual(['12-01 18:00 Choir', '12-09 18:00 Choir', '12-16 18:00 Choir', '12-30 18:00 Party', '01-06 18:00 Choir']);
    agree(ps, cs);
  });
  it('is left with the one it was asked of when it stops repeating', () => {
    let p = series();
    const o = list(p, from, to)[2];
    p = apply(saveEdit(p, o, { ...draftOf(o), title: 'Last one' }, 'this', NOW))[0];
    const last = list(p, from, to)[2];
    const stop = (scope: 'all' | 'future') => show(list(apply(saveEdit(p, last, { ...draftOf(last), rule: null }, scope, NOW)), from, to + 60));
    expect(stop('all')).toEqual(['12-15 18:00 Last one']);
    expect(stop('future')).toEqual(['12-01 18:00 Choir', '12-08 18:00 Choir', '12-15 18:00 Last one']);
  });
  it('has as many dates as before when it is moved beyond its end', () => {
    const p = make({ start: wall(2026, 12, 25, 18), end: wall(2026, 12, 25, 19), rule: parseRule('FREQ=MONTHLY;UNTIL=20270630T215959Z') });
    const o = list(p, from, to)[0];
    const cs = saveEdit(p, o, { ...draftOf(o), start: wall(2027, 1, 4, 18), end: wall(2027, 1, 4, 19) }, 'all', NOW);
    expect(list(apply(cs), from, to + 400).map((x) => new Date(x.start).toISOString().slice(0, 10))).toEqual(['01', '02', '03', '04', '05', '06', '07'].map((m) => `2027-${m}-04`));
  });
  it('takes the file away with the last of its dates', () => {
    let p = make({ start: wall(2026, 12, 1, 18), end: wall(2026, 12, 1, 19), rule: parseRule('FREQ=WEEKLY;COUNT=3') });
    p = apply(removeOcc(p, list(p, from, to)[1], 'this', NOW))[0];
    p = apply(removeOcc(p, list(p, from, to)[0], 'this', NOW))[0];
    expect(show(list(p, from, to))).toEqual(['12-15 18:00 Swim']);
    expect(removeOcc(p, list(p, from, to)[0], 'this', NOW)[0].ics).toBeNull();
  });
  it('knows a series that is a plain list of dates', () => {
    const p = parseResource('cal', '/c/x.ics', ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:x', 'DTSTART:20261201T080000Z', 'DTEND:20261201T090000Z', 'RDATE:20261204T080000Z,20261210T080000Z', 'SUMMARY:Maths', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
    const os = list(p, from, to);
    expect(os.map((o) => o.repeats)).toEqual([true, true, true]);
    expect(show(list(apply(removeOcc(p, os[1], 'this', NOW)), from, to))).toEqual(['12-01 09:00 Maths', '12-10 09:00 Maths']);
    expect(show(list(apply(removeOcc(p, os[1], 'future', NOW)), from, to))).toEqual(['12-01 09:00 Maths']);
    const later = (scope: 'this' | 'future' | 'all') => show(list(apply(saveEdit(p, os[1], { ...draftOf(os[1]), start: draftOf(os[1]).start + 3600_000, end: draftOf(os[1]).end + 3600_000 }, scope, NOW)), from, to));
    expect(later('this')).toEqual(['12-01 09:00 Maths', '12-04 10:00 Maths', '12-10 09:00 Maths']);
    expect(later('future')).toEqual(['12-01 09:00 Maths', '12-04 10:00 Maths', '12-10 10:00 Maths']);
    expect(later('all')).toEqual(['12-01 10:00 Maths', '12-04 10:00 Maths', '12-10 10:00 Maths']);
  });
  it('takes only the one that was meant when somebody was invited to a few dates of a series', () => {
    const one = (d: string) => ['BEGIN:VEVENT', 'UID:x', `RECURRENCE-ID:202612${d}T080000Z`, `DTSTART:202612${d}T080000Z`, `DTEND:202612${d}T090000Z`, `SUMMARY:Board ${d}`, 'END:VEVENT'];
    const p = parseResource('cal', '/c/x.ics', ['BEGIN:VCALENDAR', ...one('04'), ...one('11'), 'END:VCALENDAR'].join('\r\n'));
    const os = list(p, from, to);
    expect(show(list(apply(removeOcc(p, os[0], 'all', NOW)), from, to))).toEqual(['12-11 09:00 Board 11']);
    const moved = apply(saveEdit(p, os[0], { ...draftOf(os[0]), calId: 'family' }, 'all', NOW));
    expect(moved.map((x) => [x.calId, show(list(x, from, to))])).toEqual([['family', ['12-04 09:00 Board 04']], ['cal', ['12-11 09:00 Board 11']]]);
  });
  it('deletes one, the rest, or everything', () => {
    const p = series();
    const os = list(p, from, to);
    expect(show(list(apply(removeOcc(p, os[1], 'this', NOW)), from, to))).toHaveLength(4);
    expect(show(list(apply(removeOcc(p, os[2], 'future', NOW)), from, to + 60))).toEqual(['12-01 18:00 Choir', '12-08 18:00 Choir']);
    expect(removeOcc(p, os[2], 'all', NOW)[0].ics).toBeNull();
    expect(removeOcc(p, os[0], 'future', NOW)[0].ics).toBeNull();
  });
  it('keeps the total when a counted series is split', () => {
    const p = make({ start: wall(2026, 12, 1, 18), end: wall(2026, 12, 1, 19), rule: parseRule('FREQ=WEEKLY;COUNT=6') });
    const o = list(p, from, to)[2];
    const ps = apply(saveEdit(p, o, { ...draftOf(o), title: 'Late swim' }, 'future', NOW));
    expect(show(list(ps, from, to + 200)).map((s) => s.slice(12))).toEqual(['Swim', 'Swim', 'Late swim', 'Late swim', 'Late swim', 'Late swim']);
  });
  it('moves an event to another calendar', () => {
    const p = make({});
    const o = list(p, from, to)[0];
    const cs = saveEdit(p, o, { ...draftOf(o), calId: 'family' }, 'all', NOW);
    // The copy comes first, under an id of its own, so nothing is lost if only half of it goes through.
    expect(cs.map((c) => [c.calId, c.ics === null])).toEqual([['family', false], ['cal', true]]);
    expect(apply(cs)[0].master!.uid).not.toBe(p.master!.uid);
    expect(cs[0].href).toContain(apply(cs)[0].master!.uid);
    const s = series();
    const so = list(s, from, to)[1];
    const cs2 = saveEdit(s, so, { ...draftOf(so), calId: 'family' }, 'this', NOW);
    expect(show(list(apply(cs2), from, to))).toHaveLength(5);
    expect(apply(cs2).find((x) => x.calId === 'family')!.master!.rule).toBeNull();
  });
  it('moves a whole series with its exceptions', () => {
    const s = series();
    const o = list(s, from, to)[1];
    const [edited] = apply(saveEdit(s, o, { ...draftOf(o), title: 'Choir, early' }, 'this', NOW));
    const cs = saveEdit(edited, list(edited, from, to)[0], { ...draftOf(list(edited, from, to)[0]), calId: 'family' }, 'all', NOW);
    const [there] = apply(cs);
    expect(show(list(there, from, to))).toEqual(show(list(edited, from, to)));
    expect(new Set([there.master!.uid, ...there.overrides.map((x) => x.uid)]).size).toBe(1);
  });
  it('gives an end to events that came without one, since Apple refuses them otherwise', () => {
    const bare = (when: string) => parseResource('cal', '/c/x.ics', `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTAMP:20261201T000000Z\r\n${when}\r\nRRULE:FREQ=WEEKLY\r\nSUMMARY:Bare\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`);
    const day = bare('DTSTART;VALUE=DATE:20261224');
    expect(removeOcc(day, list(day, from, to + 30)[1], 'this', NOW)[0].ics).toContain('DTEND;VALUE=DATE:20261225');
    const timed = bare('DTSTART:20261224T100000Z');
    expect(removeOcc(timed, list(timed, from, to + 30)[1], 'this', NOW)[0].ics).toContain('DTEND:20261224T100000Z');
  });
  it('switches between timed and all-day', () => {
    const p = series();
    const o = list(p, from, to)[1];
    const cs = saveEdit(p, o, { ...draftOf(o), allDay: true, start: wall(2026, 12, 8), end: wall(2026, 12, 9) }, 'all', NOW);
    expect(show(list(apply(cs), from, toDay(2026, 12, 16)))).toEqual(['12-01 all-day Choir', '12-08 all-day Choir', '12-15 all-day Choir']);
    agree(apply(cs), cs);
  });
  it('writes the end of a repeat in the same form as its start, and never before it', () => {
    const until = (o: Partial<Draft>) => /UNTIL=([\dTZ]+)/.exec(createIcs(draft(o), NOW).ics)?.[1];
    const last = toDay(2027, 6, 17);
    expect([untilOn(last, true, OSLO), untilOn(last, false, OSLO)]).toEqual(['20270617', '20270617T215959Z']);
    for (const s of ['20270617', '20270617T215959Z', '20270617T100000']) expect(lastDay(s, OSLO)).toBe(last);
    // "All day" was switched on or off after the end had been chosen.
    expect(until({ rule: parseRule('FREQ=WEEKLY;UNTIL=20270617') })).toBe('20270617T215959Z');
    expect(until({ rule: parseRule('FREQ=WEEKLY;UNTIL=20270617T215959Z'), allDay: true, start: wall(2026, 12, 22), end: wall(2026, 12, 23) })).toBe('20270617');
    expect(until({ rule: parseRule('FREQ=WEEKLY;UNTIL=20261201T215959Z') })).toBe('20261222T225959Z');
  });
  it('does not lose the last of a series that ended at the very minute of its last start', () => {
    const p = make({ start: wall(2026, 12, 1, 18), end: wall(2026, 12, 1, 19), rule: parseRule('FREQ=WEEKLY;UNTIL=20261222T170000Z') });
    const o = list(p, from, to)[0];
    const cs = saveEdit(p, o, { ...draftOf(o), start: wall(2026, 12, 1, 20), end: wall(2026, 12, 1, 21) }, 'all', NOW);
    expect(list(apply(cs), from, to + 60)).toHaveLength(4);
    agree(apply(cs), cs);
  });
  it('finds the first day that fits a rule', () => {
    const on = (rule: string, d: Day) => new Date(firstOn(parseRule(rule)!, d) * DAY_MS).toISOString().slice(0, 10);
    const wed = toDay(2026, 12, 23);
    expect(on('FREQ=WEEKLY;BYDAY=MO,FR', wed)).toBe('2026-12-25');
    expect(on('FREQ=WEEKLY;INTERVAL=2;BYDAY=WE', wed)).toBe('2026-12-23');
    expect(on('FREQ=MONTHLY;BYDAY=1TU', wed)).toBe('2027-01-05');
    expect(on('FREQ=MONTHLY;BYDAY=5FR', wed)).toBe('2027-01-29');
    expect(on('FREQ=MONTHLY;BYMONTHDAY=31', wed)).toBe('2026-12-31');
    expect(on('FREQ=YEARLY;BYMONTH=6;BYMONTHDAY=12', wed)).toBe('2027-06-12');
    expect(on('FREQ=DAILY;INTERVAL=3', wed)).toBe('2026-12-23');
  });
  it('moves "the fourth Tuesday" along with the day', () => {
    const moved = (rule: string, a: Day, b: Day) => formatRule(moveRule(parseRule(rule)!, a, b)).replace(/^FREQ=/, '');
    const tue22 = toDay(2026, 12, 22);
    expect(moved('FREQ=MONTHLY;BYDAY=4TU', tue22, toDay(2027, 1, 8))).toBe('MONTHLY;BYDAY=2FR');
    expect(moved('FREQ=MONTHLY;BYDAY=4TU', tue22, toDay(2026, 12, 29))).toBe('MONTHLY;BYDAY=-1TU'); // not every month has a fifth
    expect(moved('FREQ=MONTHLY;BYDAY=-1TU', toDay(2026, 12, 29), toDay(2027, 1, 29))).toBe('MONTHLY;BYDAY=-1FR');
    expect(moved('FREQ=MONTHLY;BYDAY=-1TU', toDay(2026, 12, 29), toDay(2027, 1, 5))).toBe('MONTHLY;BYDAY=1TU');
    expect(moved('FREQ=WEEKLY;BYDAY=TU,TH', tue22, toDay(2026, 12, 23))).toBe('WEEKLY;BYDAY=WE,FR');
    expect(moved('FREQ=MONTHLY;BYMONTHDAY=22', tue22, toDay(2027, 1, 5))).toBe('MONTHLY;BYMONTHDAY=5');
    expect(moved('FREQ=MONTHLY;BYDAY=4TU', tue22, tue22)).toBe('MONTHLY;BYDAY=4TU');
  });
  it('keeps one date in every month when a monthly series is moved', () => {
    const moved = (rule: string, a: Day, b: Day, nth = 0, scope: 'all' | 'future' = 'all') => {
      const p = make({ start: a * DAY_MS + 18 * 3_600_000, end: a * DAY_MS + 19 * 3_600_000, rule: parseRule(rule) });
      const o = list(p, a, a + 400)[nth];
      const cs = saveEdit(p, o, { ...draftOf(o), start: b * DAY_MS + 18 * 3_600_000, end: b * DAY_MS + 19 * 3_600_000 }, scope, NOW);
      agree(apply(cs), cs);
      return list(apply(cs), a - 40, a + 220).map((x) => new Date(x.day * DAY_MS).toISOString().slice(5, 10)).join(' ');
    };
    // The rent, a day before the first. Not every month has a 31st.
    expect(moved('FREQ=MONTHLY', toDay(2027, 1, 1), toDay(2026, 12, 31))).toBe('12-31 01-31 02-28 03-31 04-30 05-31 06-30 07-31');
    expect(moved('FREQ=MONTHLY;BYMONTHDAY=1', toDay(2027, 1, 1), toDay(2027, 2, 28), 2, 'future')).toBe('01-01 02-01 02-28 03-31 04-30 05-31 06-30 07-31');
    // The second Wednesday can come before the second Tuesday.
    expect(moved('FREQ=MONTHLY;BYDAY=2TU', toDay(2027, 9, 14), toDay(2027, 10, 13), 1)).toBe('09-08 10-13 11-10 12-08 01-12 02-09 03-08 04-12');
  });
  it('keeps the date on which another rhythm was chosen', () => {
    const p = make({ start: wall(2026, 12, 1, 18), end: wall(2026, 12, 1, 19), rule: parseRule('FREQ=WEEKLY') });
    const o = list(p, toDay(2026, 12, 22), toDay(2026, 12, 22))[0];
    const days = (rule: string, scope: 'all' | 'future', d: Partial<Draft> = {}) => {
      const cs = saveEdit(p, o, { ...draftOf(o), ...d, rule: parseRule(rule) }, scope, NOW);
      agree(apply(cs), cs);
      return list(apply(cs), toDay(2026, 11, 1), toDay(2027, 9, 1)).slice(0, 5).map((x) => new Date(x.day * DAY_MS).toISOString().slice(5, 10)).join(' ');
    };
    expect(days('FREQ=WEEKLY;INTERVAL=2', 'all')).toBe('12-08 12-22 01-05 01-19 02-02');
    expect(days('FREQ=WEEKLY;INTERVAL=2', 'future')).toBe('12-01 12-08 12-15 12-22 01-05');
    expect(days('FREQ=MONTHLY', 'all')).toBe('12-22 01-22 02-22 03-22 04-22');
    expect(days('FREQ=DAILY;INTERVAL=4', 'all')).toBe('12-02 12-06 12-10 12-14 12-18');
    expect(days('FREQ=MONTHLY', 'all', { start: wall(2026, 12, 23, 18), end: wall(2026, 12, 23, 19) })).toBe('12-23 01-23 02-23 03-23 04-23');
    // Mondays, said on a Tuesday: all of them, from the first one on.
    expect(days('FREQ=WEEKLY;BYDAY=MO', 'all')).toBe('12-07 12-14 12-21 12-28 01-04');
    // Two times, counted from here, since counted from the first one it would be over by now.
    expect(days('FREQ=DAILY;COUNT=2', 'all')).toBe('12-22 12-23');
  });
  it('knows another rhythm from the same one on another day or in other words', () => {
    const [o] = list(make({ rule: parseRule('FREQ=WEEKLY') }), toDay(2026, 12, 29), toDay(2026, 12, 29));
    const is = (rule: string | null, by = 0) => newRhythm(o, { ...draftOf(o), rule: rule && parseRule(rule), start: o.start + by * DAY_MS } as Draft);
    expect([is('FREQ=WEEKLY'), is('FREQ=WEEKLY', 2), is('FREQ=WEEKLY;BYDAY=TU'), is('FREQ=WEEKLY;BYDAY=TH', 2), is('FREQ=WEEKLY;COUNT=4')]).toEqual([false, false, false, false, false]);
    expect([is(null), is('FREQ=DAILY'), is('FREQ=WEEKLY;BYDAY=TU', 2), is('FREQ=WEEKLY;BYDAY=TU,TH'), is('FREQ=WEEKLY;INTERVAL=2')]).toEqual([true, true, true, true, true]);
  });
  it('says the last day on which there can be one', () => {
    const p = make({ start: wall(2026, 12, 1, 18), end: wall(2026, 12, 1, 19), rule: parseRule('FREQ=WEEKLY') });
    const [o] = list(p, toDay(2026, 12, 22), toDay(2026, 12, 22));
    const [first] = apply(removeOcc(p, o, 'future', NOW));
    expect(first.master!.rule!.until).toBe('20261221T225959Z');
    // Written by others: a second before the next one, or the start of the last one.
    const six = 18 * 3_600_000;
    expect([lastDay('20261222T165959Z', OSLO, six), lastDay('20261222T170000Z', OSLO, six), lastDay('20261222', OSLO, six)]).toEqual([21, 22, 22].map((d) => toDay(2026, 12, d)));
    // An extra date in the evening, after the usual one of that day.
    const { ics } = createIcs(draft({ start: wall(2026, 12, 1, 10), end: wall(2026, 12, 1, 11), rule: parseRule('FREQ=WEEKLY') }), NOW);
    const extra = parseResource('cal', '/c/x.ics', ics.replace('RRULE:FREQ=WEEKLY', 'RDATE;TZID=Europe/Oslo:20261215T200000\r\n$&'));
    const late = list(extra, toDay(2026, 12, 15), toDay(2026, 12, 15)).at(-1)!;
    expect(show(list(apply(removeOcc(extra, late, 'future', NOW)), toDay(2026, 12, 1), toDay(2027, 1, 1)))).toEqual(['12-01 10:00 Swim', '12-08 10:00 Swim', '12-15 10:00 Swim']);
  });
  it('moves the last day along', () => {
    const p = make({ start: wall(2026, 12, 1, 18), end: wall(2026, 12, 1, 19), rule: parseRule('FREQ=WEEKLY;UNTIL=20270305T225959Z') });
    const [o] = list(p, toDay(2026, 12, 22), toDay(2026, 12, 22));
    const moved = (by: number, scope: 'all' | 'future') => apply(saveEdit(p, o, { ...draftOf(o), start: draftOf(o).start + by * DAY_MS, end: draftOf(o).end + by * DAY_MS }, scope, NOW)).at(-1)!;
    expect([moved(2, 'all'), moved(-3, 'future'), moved(30, 'all')].map((x) => x.master!.rule!.until)).toEqual(['20270307T225959Z', '20270302T225959Z', '20270404T215959Z']);
    expect([p, moved(2, 'all'), moved(30, 'all')].map((x) => list(x, 20000, 22000).length)).toEqual([14, 14, 14]);
  });
  it('hands on to the others only what was changed', () => {
    const p = make({ start: wall(2026, 12, 1, 18), end: wall(2026, 12, 1, 19), rule: parseRule('FREQ=WEEKLY') });
    const at = (x: Parsed, d: number) => list(x, toDay(2026, 12, d), toDay(2026, 12, d))[0];
    const to = (o: Occ, d: number, h: number) => ({ ...draftOf(o), start: wall(2026, 12, d, h), end: wall(2026, 12, d, h + 1) });
    const [own] = apply(saveEdit(p, at(p, 22), to(at(p, 22), 23, 11), 'this', NOW));
    const after = (d: number, h: number) => show(list(apply(saveEdit(own, at(own, 23), to(at(own, 23), d, h), 'all', NOW)), toDay(2026, 12, 14), toDay(2027, 1, 3)));
    // On a Wednesday at eleven, for once. An hour later: the others stay on their Tuesdays. A day later: they keep their time.
    expect(after(23, 12)).toEqual(['12-15 12:00 Swim', '12-23 12:00 Swim', '12-29 12:00 Swim']);
    expect(after(24, 11)).toEqual(['12-17 18:00 Swim', '12-24 11:00 Swim', '12-31 18:00 Swim']);
    // What it says there: still one of every Tuesday.
    expect(formatRule(draftOf(at(own, 23)).rule!)).toBe('FREQ=WEEKLY;BYDAY=TU');
  });
  it('moves every other week along when it falls on two days', () => {
    const p = make({ start: wall(2026, 12, 7, 18), end: wall(2026, 12, 7, 19), rule: parseRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR') });
    const o = list(p, from, to)[0];
    const cs = saveEdit(p, o, { ...draftOf(o), start: wall(2026, 12, 10, 18), end: wall(2026, 12, 10, 19) }, 'all', NOW);
    // Monday and the Friday after it, three days later: a Thursday and the Monday after it.
    expect(show(list(p, from, to)).map((s) => s.slice(0, 5))).toEqual(['12-07', '12-11', '12-21', '12-25']);
    expect(show(list(apply(cs), from, to)).map((s) => s.slice(0, 5))).toEqual(['12-10', '12-14', '12-24', '12-28']);
    agree(apply(cs), cs);
  });
  it('leaves times that nobody touched the way they were written', () => {
    const file = (...l: string[]) => parseResource('cal', '/c/x.ics', ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:x', ...l, 'SUMMARY:Flight', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
    const lines = (p: Parsed, d: Partial<Draft>) => saveEdit(p, list(p, from, to)[0], { ...draftOf(list(p, from, to)[0]), ...d }, 'all', NOW)[0].ics!.split('\r\n').filter((l) => /^(DTSTART|DTEND|DURATION)/.test(l) && !/:19|:20(?!26)/.test(l));
    const flight = file('DTSTART;TZID=Europe/Oslo:20261210T100000', 'DTEND;TZID=America/New_York:20261210T130000');
    expect(lines(flight, { title: 'Flight home' })).toEqual(['DTSTART;TZID=Europe/Oslo:20261210T100000', 'DTEND;TZID=America/New_York:20261210T130000']);
    // An hour later it still lands on the clock over there.
    expect(lines(flight, { start: wall(2026, 12, 10, 11), end: wall(2026, 12, 10, 20) })).toEqual(['DTSTART;TZID=Europe/Oslo:20261210T110000', 'DTEND;TZID=America/New_York:20261210T140000']);
    // Eight in the morning, wherever one is.
    const pills = file('DTSTART:20261210T080000', 'DURATION:PT15M');
    expect(lines(pills, { notes: 'With water' })).toEqual(['DTSTART:20261210T080000', 'DURATION:PT15M']);
    expect(lines(pills, { start: wall(2026, 12, 10, 9), end: wall(2026, 12, 10, 9, 15) })).toEqual(['DTSTART:20261210T090000', 'DTEND:20261210T091500']);
  });
  it('reads quotes in the names of guests', () => {
    const p = parseResource('cal', '/c/x.ics', "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:20261224T100000Z\r\nATTENDEE;CN=\"Berg, Anna ^'Annie^'\":mailto:a@example.com\r\nSUMMARY:Tea\r\nEND:VEVENT\r\nEND:VCALENDAR");
    expect(p.master!.people[0].name).toBe('Berg, Anna "Annie"');
  });
  it('keeps an evening series at the same clock time through summer', () => {
    const p = make({ start: wall(2027, 3, 21, 19), end: wall(2027, 3, 21, 20), rule: parseRule('FREQ=WEEKLY') });
    const os = list(p, toDay(2027, 3, 20), toDay(2027, 4, 6));
    expect(os.map((o) => o.startMin)).toEqual([1140, 1140, 1140]);
    expect(os[1].start - os[0].start).toBe(7 * DAY_MS - 3600_000);
  });
});

it('knows an address on the web without its beginning', () => {
  for (const s of ['example.com', 'www.example.com/a?b=1', 'tickets.example.co.uk/e/123#x', 'blåbær.no', 'example.com:8080/a']) expect(asLink(` ${s} `)).toBe(`https://${s}`);
  for (const s of ['', 'https://example.com', 'http://example.com', 'mailto:a@example.com', 'a@example.com', 'webcal://example.com/a.ics', 'Room 4.12', '3.5', 'see example.com', 'message:%3Cabc@x.com%3E', 'gate B.']) expect(asLink(s)).toBe(s);
});

describe('an end that is typed', () => {
  const start = wall(2026, 12, 22, 20);
  const at = (min: number, was: number, from = start) => new Date(endAt(min, from, was)).toISOString().slice(5, 16).replace('T', ' ');
  const same = wall(2026, 12, 22, 21);
  it('stays on its day while it is after the start', () => {
    expect(at(22 * 60 + 30, same)).toBe('12-22 22:30');
    expect(at(20 * 60 + 1, same)).toBe('12-22 20:01');
  });
  it('goes past midnight when it is earlier than the start, or the same', () => {
    expect(at(150, same)).toBe('12-23 02:30');
    expect(at(0, same)).toBe('12-23 00:00');
    expect(at(20 * 60, same)).toBe('12-23 20:00');
  });
  it('comes back from there', () => {
    // Typing 22:30 goes by way of 02:30; what counts is where the end was before.
    expect(at(22 * 60 + 30, wall(2026, 12, 23, 2, 30))).toBe('12-22 22:30');
    expect(at(23 * 60, wall(2026, 12, 23, 1))).toBe('12-22 23:00');
    expect(at(120, wall(2026, 12, 23, 1))).toBe('12-23 02:00');
  });
  it('leaves the last day of something long alone', () => {
    expect(at(17 * 60, wall(2026, 12, 24, 9))).toBe('12-24 17:00');
    expect(at(6 * 60, wall(2026, 12, 24, 9))).toBe('12-24 06:00');
  });
  it('is never before the start', () => {
    for (let from = 0; from < 1440; from += 95)
      for (let was = 15; was < 4000; was += 185)
        for (let min = 0; min < 1440; min += 55) {
          const a = wall(2026, 12, 22) + from * 60_000;
          const e = endAt(min, a, a + was * 60_000);
          if (e <= a || (e / 60_000) % 1440 !== min) throw new Error(`${from} ${was} ${min}`);
        }
  });
});

describe('links to calendars', () => {
  it('takes the page Outlook offers for the file beside it, and leaves other pages alone', () => {
    expect(calendarLink(' https://outlook.office365.com/owa/calendar/a@b.example/c/calendar.html ')).toBe('https://outlook.office365.com/owa/calendar/a@b.example/c/calendar.ics');
    expect(calendarLink('outlook.live.com/owa/calendar/a/b/cid-1/index.html')).toBe('https://outlook.live.com/owa/calendar/a/b/cid-1/index.ics');
    expect(calendarLink('https://club.example/calendar.html')).toBe('https://club.example/calendar.html');
    expect(calendarLink('https://outlook.office365.com.club.example/calendar.html')).toBe('https://outlook.office365.com.club.example/calendar.html');
    expect(calendarLink('webcal://club.example/plan.ics')).toBe('webcal://club.example/plan.ics');
  });
});
