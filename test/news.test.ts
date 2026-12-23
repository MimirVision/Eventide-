import { beforeAll, describe, expect, it } from 'vitest';
import { toDay } from '../src/core/cal.ts';
import { copyIcs, createIcs, draftOf, occurrences, parseResource, removeOcc, saveEdit, setHomeZone, type Parsed } from '../src/core/event.ts';
import { goal } from '../src/core/goal.ts';
import { difference, KEEP, note, type Entry } from '../src/core/news.ts';
import { parseQuick } from '../src/core/nlp.ts';
import { parseRule } from '../src/core/rrule.ts';
import { Store } from '../src/core/store.ts';
import { zoneFor } from '../src/core/tz.ts';
import type { Calendar, Draft, Occ, Scope } from '../src/core/types.ts';

const zone = zoneFor('Europe/London')!;
beforeAll(() => setHomeZone('Europe/London'));
const NOW = Date.UTC(2026, 11, 1);
const today = toDay(2026, 12, 7);
const at = (d: number, h: number) => Date.UTC(2026, 11, d, h);
const KEY = 'c\n/c/EV.ics';
const base = (o: Partial<Draft> = {}, uid = 'EV') =>
  createIcs({ title: 'Dinner', calId: 'c', allDay: false, start: at(8, 18), end: at(8, 20), tz: 'Europe/London', place: 'Home', geo: null, notes: '', url: '', rule: null, alarms: [], travel: 0, ...o }, NOW, uid).ics;
const weekly = parseRule('FREQ=WEEKLY');
const dates = (p: Parsed, from = toDay(2026, 12, 1), to = toDay(2027, 1, 31)) => occurrences(p, from, to, zone).sort((a, b) => a.start - b.start);
const read = (ics: string) => parseResource('c', '/c/EV.ics', ics);
const edit = (ics: string, patch: Partial<Draft>, scope: Scope = 'all', nth = 0) => {
  const p = read(ics);
  const o = dates(p)[nth];
  return saveEdit(p, o, { ...draftOf(o), ...patch }, scope, NOW + 60_000)[0].ics!;
};
const drop = (ics: string, nth: number, scope: Scope = 'this') => removeOcc(read(ics), dates(read(ics))[nth], scope, NOW)[0].ics!;
const diff = (a: string | null, b: string | null) => difference(KEY, a, b, zone, today);

describe('what is different', () => {
  it('tells a new event and one that has gone', () => {
    const b = base();
    expect(diff(null, b)).toMatchObject({ kind: 'added', uid: 'EV', series: false, now: { title: 'Dinner', day: toDay(2026, 12, 8), startMin: 1080, endMin: 1200, place: 'Home' } });
    expect(diff(b, null)).toMatchObject({ kind: 'deleted', now: { title: 'Dinner' } });
    expect(diff(null, null)).toBe(null);
    expect(diff(b, b)).toBe(null);
  });
  it('names each thing that changed', () => {
    const b = base();
    expect(diff(b, edit(b, { start: at(9, 18), end: at(9, 20) }))).toMatchObject({ kind: 'changed', parts: ['time'], was: { day: toDay(2026, 12, 8) }, now: { day: toDay(2026, 12, 9) } });
    expect(diff(b, edit(b, { title: 'Supper', place: 'The Anchor', notes: 'Bring dessert' }))!.parts).toEqual(['title', 'place', 'notes']);
    expect(diff(b, edit(b, { rule: weekly }))!.parts).toEqual(['repeat']);
  });
  it('is silent about alerts and about how a server writes things', () => {
    const b = base();
    expect(diff(b, edit(b, { alarms: [-15] }))).toBe(null);
    expect(diff(b, b.replace('SEQUENCE:0', 'SEQUENCE:0\r\nX-APPLE-CREATOR-IDENTITY:x').replace(/DTSTAMP:\w+/, 'DTSTAMP:20261203T000000Z'))).toBe(null);
  });
  it('speaks of the next date of a series', () => {
    const b = base({ rule: weekly, start: Date.UTC(2026, 9, 6, 18), end: Date.UTC(2026, 9, 6, 20) });
    expect(diff(null, b)).toMatchObject({ kind: 'added', series: true, now: { day: toDay(2026, 12, 8) } });
  });
  it('tells which single date was moved or left out', () => {
    const b = base({ rule: weekly });
    expect(diff(b, drop(b, 1))).toMatchObject({ kind: 'changed', parts: ['skipped'], series: false, now: { day: toDay(2026, 12, 15) } });
    expect(diff(drop(b, 1), b)).toMatchObject({ kind: 'added', series: false, now: { day: toDay(2026, 12, 15) } });
    expect(diff(b, edit(b, { start: at(22, 19), end: at(22, 21) }, 'this', 2))).toMatchObject({ kind: 'changed', parts: ['time'], series: false, was: { startMin: 1080 }, now: { day: toDay(2026, 12, 22), startMin: 1140 } });
    expect(diff(b, drop(b, 3, 'future'))).toMatchObject({ kind: 'changed', parts: ['repeat'] });
  });
  it('does not trip over what cannot be read', () => {
    expect(diff('nonsense', base())).toMatchObject({ kind: 'added' });
    expect(diff('nonsense', 'BEGIN:VCALENDAR')).toBe(null);
  });
});

describe('the list of changes', () => {
  const b = base();
  const entry = (kind: Entry['kind'], t: number, o: Partial<Entry> = {}): Entry => ({ ...diff(null, b)!, kind, ids: [`${kind}${t}`], at: t, key: KEY, cal: 'Home', own: false, ...o });
  it('tells of several changes before anybody looked as one', () => {
    let l = note([], entry('added', 10), 0);
    l = note(l, entry('changed', 20, { parts: ['time'] }), 0);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ kind: 'added', parts: [], at: 20 });
    const was = { ...entry('added', 0).now, title: 'First' };
    l = note(note([], entry('changed', 10, { parts: ['title'], was }), 0), entry('changed', 20, { parts: ['place'] }), 0);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ parts: ['title', 'place'], was: { title: 'First' } });
  });
  it('starts anew after a look', () => {
    expect(note(note([], entry('added', 10), 0), entry('changed', 20), 15).map((x) => x.kind)).toEqual(['changed', 'added']);
  });
  it('keeps quiet about what came and went between two looks, but can still put it back', () => {
    const l = note(note([], entry('added', 10), 0), entry('deleted', 20, { ics: b }), 0);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ kind: 'deleted', hush: true, ics: b });
  });
  it('does not take the same change twice, from two windows', () => {
    const l = note([], entry('added', 10), 0);
    expect(note(l, entry('added', 10), 0)).toBe(l);
    const m = note(l, entry('changed', 20), 0);
    expect(note(m, entry('changed', 20), 0)).toBe(m);
  });
  it('leaves out what is a month old', () => {
    expect(note(note([], entry('added', 10, { key: 'c\nold' }), 0), entry('added', 11 + KEEP), 0)).toHaveLength(1);
  });
  it('does not let a flood of new things push out what was deleted', () => {
    let l = note([], entry('deleted', 1, { ics: b }), 0);
    for (let i = 0; i < 400; i++) l = note(l, entry('added', 2 + i, { key: `c\n${i}` }), 0);
    expect(l.length).toBeLessThan(160);
    expect(l.at(-1)!.kind).toBe('deleted');
  });
});

describe('a copy for another calendar', () => {
  const full = base({ rule: weekly, notes: 'Secret', url: 'https://example.org', alarms: [-30], geo: [59.9, 10.7] })
    .replace('END:VEVENT', 'ATTENDEE;CN=Ann:mailto:ann@example.org\r\nORGANIZER:mailto:bo@example.org\r\nEND:VEVENT');
  const p = read(full);
  const o = dates(p)[1];
  it('has title, time and place, and nothing else of it', () => {
    const { uid, ics } = copyIcs(p, o, false, null, NOW, 'NEW');
    const [x, ...more] = dates(parseResource('d', '/d/NEW.ics', ics));
    expect(uid).toBe('NEW');
    expect(more).toEqual([]);
    expect(x).toMatchObject({ day: o.day, startMin: o.startMin, endMin: o.endMin, repeats: false });
    expect(x.ev).toMatchObject({ uid: 'NEW', title: 'Dinner', place: 'Home', notes: '', url: '', copyOf: 'EV' });
    expect(ics).not.toMatch(/Secret|example\.org|VALARM/);
  });
  it('says only that the time is taken, if asked to', () => {
    for (const all of [false, true]) {
      const { ics } = copyIcs(p, o, all, 'Busy', NOW, 'NEW');
      expect(ics).not.toMatch(/Dinner|Home|59\.9|Secret|example\.org|VALARM/);
      expect(dates(parseResource('d', '/d/NEW.ics', ics))[0].ev.title).toBe('Busy');
    }
  });
  it('takes a series along with the dates that were moved or left out', () => {
    const q = read(edit(drop(full, 1), { start: at(22, 19), end: at(22, 21), notes: 'More' }, 'this', 1));
    const all = dates(q);
    const { ics } = copyIcs(q, all[0], true, null, NOW, 'NEW');
    const list = dates(parseResource('d', '/d/NEW.ics', ics));
    expect(list.map((x) => x.start)).toEqual(all.map((x) => x.start));
    expect(new Set(list.map((x) => x.ev.uid))).toEqual(new Set(['NEW']));
    expect(ics).not.toMatch(/Secret|More|example\.org|VALARM/);
  });
});

describe('the same thing in two calendars', () => {
  const cal = (id: string, order: number, readOnly = false): Calendar => ({ id, name: id, color: '#123456', source: 'local', readOnly, shared: false, order }) as Calendar;
  const make = (cals: Calendar[], res: [string, string, string][]) => {
    const s = new Store();
    s.zone = zone;
    s.reset(cals, res.map(([calId, uid, ics]) => ({ calId, href: `/${calId}/${uid}.ics`, ics })));
    return s;
  };
  const day = toDay(2026, 12, 8);
  const cals = [cal('a', 0, true), cal('b', 1), cal('c', 2)];
  const names = (l: Occ[]) => l.map((o) => o.ev.calId);
  it('is shown once, in the calendar where it can be edited', () => {
    const s = make(cals, [['a', '1', base({}, '1')], ['b', '2', base({ title: 'dinner ' }, '2')], ['c', '3', base({ start: at(8, 19) }, '3')]]);
    expect(names(s.day(day))).toEqual(['b', 'c']);
    expect(names(s.twins(s.day(day)[0]))).toEqual(['a']);
    expect(names(s.day(day, 'a'))).toEqual(['a']);
    s.hidden.value = new Set(['b']);
    expect(names(s.day(day))).toEqual(['a', 'c']);
    s.hidden.value = new Set();
    s.once.value = false;
    s.version.value++;
    expect(s.day(day)).toHaveLength(3);
    expect(s.twins(s.day(day)[0])).toEqual([]);
  });
  it('knows a copy by where it came from, whatever it says', () => {
    const from = base({}, '1');
    const p = parseResource('c', '/c/1.ics', from);
    const s = make(cals, [['c', '1', from], ['b', '2', copyIcs(p, dates(p)[0], false, 'Busy', NOW, '2').ics]]);
    expect(names(s.day(day))).toEqual(['c']);
    expect(s.occurrence(s.twins(s.day(day)[0])[0].id, day)?.ev.title).toBe('Busy');
    // Moved away from it, it stands alone.
    const t = make(cals, [['c', '1', base({ start: at(8, 17) }, '1')], ['b', '2', copyIcs(p, dates(p)[0], false, 'Busy', NOW, '2').ics]]);
    expect(names(t.day(day)).sort()).toEqual(['b', 'c']);
  });
  it('is not mistaken for two of the same name in one calendar', () => {
    const s = make(cals, [['b', '1', base({}, '1')], ['b', '2', base({}, '2')]]);
    expect(s.day(day)).toHaveLength(2);
  });
});

describe('a search that is a date', () => {
  const at = (q: string, locale = 'nb-NO') => goal(q, parseQuick(q, { today, now: 600, locale, region: locale.slice(3), dayFirst: true, h12: false, calendars: [] }), today, [locale, 'en']);
  it.each([
    ['12 mars', toDay(2027, 3, 12), false],
    ['12.3.2028', toDay(2028, 3, 12), false],
    ['12 march 2027', toDay(2027, 3, 12), false],
    ['i morgen', today + 1, false],
    ['tomorrow', today + 1, false],
    ['neste fredag', toDay(2026, 12, 18), false],
    ['juni', toDay(2027, 6, 1), true],
    ['desember', toDay(2026, 12, 1), true],
    ['june 2028', toDay(2028, 6, 1), true],
    ['jun', toDay(2027, 6, 1), true],
  ])('%s', (q, day, month) => expect(at(q)).toEqual({ day, month }));
  it.each(['dinner', 'dinner friday', 'friday 18:00', 'every friday', 'ma', 'ju', 'may be'])('not %s', (q) => expect(at(q)).toBe(null));
});
