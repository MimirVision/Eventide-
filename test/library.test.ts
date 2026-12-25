import { describe, expect, it } from 'vitest';
import { adopt, joinIcs, splitIcs } from '../src/core/bundle.ts';
import { DAY_MS, toDay } from '../src/core/cal.ts';
import { parseResource, setHomeZone } from '../src/core/event.ts';
import { find } from '../src/core/find.ts';
import { decodeIcs } from '../src/core/ics.ts';
import { Store } from '../src/core/store.ts';
import { habitFor, offers, often, suggest, suggestPlaces, usualHour, whole } from '../src/core/suggest.ts';
import { wallToUtc, zoneFor } from '../src/core/tz.ts';
import { demoCalendars, demoResources } from '../src/data/demo.ts';

const zone = zoneFor('Europe/London')!;
const today = toDay(2026, 12, 22);
const now = wallToUtc(zone, today * DAY_MS + 11 * 3_600_000);
const fresh = () => {
  setHomeZone('Europe/London');
  const s = new Store();
  s.zone = zone;
  s.reset(demoCalendars(), demoResources(today, 'Europe/London'));
  return s;
};

describe('whole calendar files', () => {
  it('survives a round trip through a backup with every occurrence in place', () => {
    const s = fresh();
    const back = splitIcs(joinIcs(s.resources(), 'Everything'), 'copy');
    expect([back.name, back.skipped, back.resources.length]).toEqual(['Everything', 0, s.size]);
    const t = new Store();
    t.zone = zone;
    t.reset([{ ...demoCalendars()[0], id: 'copy' }], back.resources);
    const list = (x: Store) => x.range(today - 60, today + 120).map((o) => `${o.start}-${o.end} ${o.ev.title}`).sort();
    expect(list(t)).toEqual(list(s));
  });
  it('groups a series with its exceptions, keeps zones, and reads name and colour', () => {
    const ics = ['BEGIN:VCALENDAR', 'X-WR-CALNAME:Rowing', 'X-APPLE-CALENDAR-COLOR:#FF2D55', 'BEGIN:VTIMEZONE', 'TZID:Custom', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0300', 'TZOFFSETTO:+0300', 'END:STANDARD', 'END:VTIMEZONE',
      'BEGIN:VEVENT', 'UID:a', 'DTSTART;TZID=Custom:20261201T100000', 'DTEND;TZID=Custom:20261201T110000', 'RRULE:FREQ=DAILY;COUNT=3', 'SUMMARY:Row', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:a', 'RECURRENCE-ID;TZID=Custom:20261202T100000', 'DTSTART;TZID=Custom:20261202T150000', 'DTEND;TZID=Custom:20261202T160000', 'SUMMARY:Row late', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:b', 'SUMMARY:No date', 'END:VEVENT', 'BEGIN:VTODO', 'UID:c', 'SUMMARY:Task', 'END:VTODO', 'END:VCALENDAR'].join('\n');
    const o = splitIcs(ics, 'f', 'file');
    expect([o.name, o.color, o.resources.length, o.skipped]).toEqual(['Rowing', '#FF2D55', 1, 1]);
    const s = new Store();
    s.zone = zone;
    s.reset([], o.resources);
    expect(s.range(toDay(2026, 12, 1), toDay(2026, 12, 5)).map((x) => `${x.startMin / 60} ${x.ev.title}`)).toEqual(['7 Row', '12 Row late', '7 Row']);
  });
  it('tells events apart that were given the same UID', () => {
    const ev = (day: string, title: string, ...more: string[]) => ['BEGIN:VEVENT', 'UID:1', `DTSTAMP:2026${day}T000000Z`, `DTSTART:202612${day.slice(-2)}T100000Z`, `SUMMARY:${title}`, ...more, 'END:VEVENT'];
    const read = (...evs: string[][]) => splitIcs(['BEGIN:VCALENDAR', ...evs.flat(), 'END:VCALENDAR'].join('\n'), 'f').resources;
    const seen = (r: ReturnType<typeof read>) => {
      const s = new Store();
      s.zone = zone;
      s.reset([], r);
      return s.range(toDay(2026, 12, 1), toDay(2026, 12, 31)).map((x) => `${x.day - toDay(2026, 12, 0)} ${x.ev.title}`);
    };
    const [run, swim, row] = [ev('1201', 'Run', 'RRULE:FREQ=WEEKLY;COUNT=3'), ev('1202', 'Swim'), ev('1203', 'Row')];
    const moved = ['BEGIN:VEVENT', 'UID:1', 'RECURRENCE-ID:20261208T100000Z', 'DTSTART:20261209T100000Z', 'SUMMARY:Run late', 'END:VEVENT'];
    const all = read(run, moved, swim, row);
    expect(all.map((r) => r.href)).toEqual(['/f/1.ics', '/f/1-20261202T100000Z.ics', '/f/1-20261203T100000Z.ics']);
    expect(seen(all)).toEqual(['1 Run', '2 Swim', '3 Row', '9 Run late', '15 Run']);
    // The same names in any order, or a feed would be all new each time it is read.
    expect(read(swim, row).map((r) => r.href)).toEqual(['/f/1.ics', '/f/1-20261203T100000Z.ics']);
    // The same one twice, and an older version of it.
    expect(seen(read(swim, ev('1202', 'Swim')))).toEqual(['2 Swim']);
    expect(seen(read(ev('1204', 'Swim', 'SEQUENCE:2'), swim))).toEqual(['4 Swim']);
  });
  it('does not choke on files that are not calendars', () => {
    for (const junk of ['', 'hello', 'BEGIN:VCALENDAR', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nEND:VCALENDAR', '\u0000\u0001', 'BEGIN:VEVENT\nDTSTART:20260101\nEND:VEVENT']) expect(splitIcs(junk, 'x').resources).toEqual([]);
  });
});

describe('the letters in a calendar file', () => {
  const bytes = (s: string, broken: number[] = []) => Uint8Array.from([...new TextEncoder().encode(s), ...broken]);
  const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  it('are read as UTF-8, with or without a mark in front', () => {
    expect(decodeIcs(bytes('SUMMARY:Blåbærtur 🫐'))).toBe('SUMMARY:Blåbærtur 🫐');
    expect(decodeIcs(Uint8Array.of(0xef, 0xbb, 0xbf, ...bytes('SUMMARY:Tur')))).toBe('SUMMARY:Tur');
  });
  it('are found in older files too', () => {
    expect(decodeIcs(latin('SUMMARY:Første skoledag på Åsen'))).toBe('SUMMARY:Første skoledag på Åsen');
    expect(decodeIcs(latin('SUMMARY:\xcf\xf0\xe8\xe2\xe5\xf2'), 'windows-1251')).toBe('SUMMARY:Привет');
    expect(decodeIcs(latin('SUMMARY:Bl\xe5b\xe6r'), 'UTF-8')).toBe('SUMMARY:Blåbær'); // whatever the server claims
    expect(decodeIcs(latin('SUMMARY:Bl\xe5b\xe6r'), 'no-such-thing')).toBe('SUMMARY:Bl\ufffdb\ufffdr');
    const wide = Uint8Array.of(0xff, 0xfe, ...[...'SUMMARY:Blåbær'].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]));
    expect(decodeIcs(wide)).toBe('SUMMARY:Blåbær');
  });
  it('survive one broken letter among good ones', () => {
    expect(decodeIcs(bytes('SUMMARY:Blåbær', [0xe5]))).toBe('SUMMARY:Blåbær\ufffd');
  });
});

describe('suggestions from habit', () => {
  it('offers what usually happens, with its usual time, place and calendar', () => {
    const s = fresh();
    const [h] = suggest(s, 'cli', now);
    expect(h).toMatchObject({ title: 'Climbing', place: 'Rockworks', start: 19 * 60 + 30, length: 120, calId: 'personal' });
    expect(suggest(s, 'maya', now).every((x) => /maya/i.test(x.title))).toBe(true);
    expect(suggest(s, 'zzz', now)).toEqual([]);
    expect(suggest(s, 'climbing', now).some((x) => x.title === 'Climbing')).toBe(false); // nothing left to complete
    expect(habitFor(s, 'climbing')?.place).toBe('Rockworks');
    expect(suggestPlaces(s, 'rock')).toEqual(['Rockworks']);
    expect(whole(s, 'nowhere')).toEqual({ place: 'nowhere', geo: null });
  });
  it('offers, before anything is typed, only what does not come round by itself', () => {
    const s = fresh();
    const list = offers(s, today, now, 20);
    expect(list.length).toBeGreaterThan(3);
    for (const h of list) expect(s.range(today, today + 90).some((o) => o.repeats && o.ev.title === h.title)).toBe(false);
    expect(often(s, now, 8).some((h) => h.title === 'Climbing')).toBe(true);
    expect(suggest(s, '', now)).toEqual([]);
  });
  it('knows the hour of meals in several languages', () => {
    expect(['Breakfast with Ida', 'Lunsj', 'Petit-déjeuner', 'Déjeuner', 'Fika med Eva', 'Abendessen', 'Dîner', 'Biography'].map((x) => usualHour(x))).toEqual([480, 720, 480, 720, 900, 1080, 1140, null]);
    expect([usualHour('Frokost', 'nb-NO'), usualHour('Frokost', 'da-DK')]).toEqual([480, 720]);
  });
});

describe('search', () => {
  it('needs every word, ignores accents, and splits past from coming', () => {
    const s = fresh();
    const f = find(s, 'cafe corner', today, now);
    expect(f.ahead[0].ev.title).toBe('Lunch with Maya');
    expect(find(s, 'cafe nowhere', today, now).ahead).toEqual([]);
    expect(find(s, '  ', today, now)).toEqual({ ahead: [], past: [], pattern: null });
  });
  it('sees the rhythm in what it finds', () => {
    const p = find(fresh(), 'climb', today, now).pattern!;
    expect([p.title, p.gap]).toEqual(['Climbing', 7]);
    expect(p.year).toBeGreaterThan(48);
    expect(p.next!.start).toBeGreaterThan(now);
    expect(p.last!.end).toBeLessThanOrEqual(now);
  });
  it('leaves hidden calendars out', () => {
    const s = fresh();
    s.hidden.value = new Set(['personal']);
    expect(find(s, 'climbing', today, now).ahead).toEqual([]);
  });
});

describe('an event from a file, for a calendar there is', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', 'METHOD:REQUEST',
    'BEGIN:VEVENT', 'UID:mail-1', 'DTSTAMP:20261201T000000Z', 'DTSTART;TZID=Europe/Oslo:20261224T100000', 'DTEND;TZID=Europe/Oslo:20261224T110000', 'RRULE:FREQ=WEEKLY;COUNT=4',
    'SUMMARY:Tour of the harbour', 'LOCATION:Pier 4', 'ORGANIZER;CN=Kim:mailto:kim@example.com', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:ada@example.com',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT30M', 'END:VALARM', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:mail-1', 'RECURRENCE-ID;TZID=Europe/Oslo:20261231T100000', 'DTSTART;TZID=Europe/Oslo:20261231T120000', 'DTEND;TZID=Europe/Oslo:20261231T130000', 'SUMMARY:Tour, later',
    'ORGANIZER;CN=Kim:mailto:kim@example.com', 'ATTENDEE:mailto:ada@example.com', 'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const [r] = splitIcs(ics, 'f', 'file').resources;

  it('leaves the guests behind, or a server would write to them', () => {
    const own = adopt(r.ics);
    expect(own).not.toMatch(/ORGANIZER|ATTENDEE|METHOD/);
    expect(own).toMatch(/LOCATION:Pier 4/);
    expect(own).toMatch(/TRIGGER:-PT30M/);
  });
  it('stays the same event, with all that belongs to it', () => {
    expect(adopt(r.ics).match(/UID:.*/g)).toEqual(['UID:mail-1', 'UID:mail-1']);
    const { master, overrides } = parseResource('c', 'x.ics', adopt(r.ics));
    expect([master!.title, overrides[0].title]).toEqual(['Tour of the harbour', 'Tour, later']);
  });
  it('can be told apart where the other one is there already', () => {
    expect(adopt(r.ics, 'own-7').match(/UID:.*/g)).toEqual(['UID:own-7', 'UID:own-7']);
  });
  it('and leaves alone what it cannot read', () => {
    expect(adopt('hello')).toBe('hello');
  });
});
