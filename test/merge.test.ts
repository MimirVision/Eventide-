import { beforeAll, describe, expect, it } from 'vitest';
import { DAY_MS, toDay } from '../src/core/cal.ts';
import { createIcs, draftOf, occurrences, parseResource, removeOcc, saveEdit, setHomeZone, type Parsed } from '../src/core/event.ts';
import { merge3, sameEvent } from '../src/core/merge.ts';
import { parseRule } from '../src/core/rrule.ts';
import { zoneFor } from '../src/core/tz.ts';
import type { Draft, Scope } from '../src/core/types.ts';

const zone = zoneFor('Europe/London')!;
beforeAll(() => setHomeZone('Europe/London'));
const NOW = Date.UTC(2026, 11, 1);
const at = (d: number, h: number) => Date.UTC(2026, 11, d, h);
const base = (o: Partial<Draft> = {}) =>
  createIcs({ title: 'Dinner', calId: 'c', allDay: false, start: at(8, 18), end: at(8, 20), tz: 'Europe/London', place: 'Home', geo: null, notes: '', url: '', rule: null, alarms: [-30], travel: 0, ...o }, NOW, 'EV').ics;
const [from, to] = [toDay(2026, 12, 1), toDay(2027, 1, 15)];
const dates = (p: Parsed) => occurrences(p, from, to, zone).sort((a, b) => a.start - b.start);
const seen = (ics: string) => dates(parseResource('c', '/c/EV.ics', ics));
const edit = (ics: string, patch: Partial<Draft>, scope: Scope = 'all', nth = 0, later = 1) => {
  const p = parseResource('c', '/c/EV.ics', ics);
  const o = dates(p)[nth];
  const c = saveEdit(p, o, { ...draftOf(o), ...patch }, scope, NOW + later * 60_000);
  return c[0].ics!;
};
const drop = (ics: string, nth: number) => {
  const p = parseResource('c', '/c/EV.ics', ics);
  return removeOcc(p, dates(p)[nth], 'this', NOW)[0].ics!;
};

describe('the same event changed in two places', () => {
  it('keeps both changes when they touch different things', () => {
    const b = base();
    const r = merge3(b, edit(b, { title: 'Dinner with Mum' }), edit(b, { start: at(8, 19), end: at(8, 21), notes: 'Bring dessert' }, 'all', 0, 2));
    const [o] = seen(r.ics);
    expect([o.ev.title, o.startMin, o.endMin, o.ev.notes, r.clash]).toEqual(['Dinner with Mum', 19 * 60, 21 * 60, 'Bring dessert', []]);
  });
  it('lets the change made here win when both touched the same thing, and says so', () => {
    const b = base();
    const r = merge3(b, edit(b, { start: at(9, 18), end: at(9, 20) }), edit(b, { start: at(8, 17), end: at(8, 18), place: 'The Anchor' }));
    const [o] = seen(r.ics);
    expect([o.day, o.startMin, o.endMin, o.ev.place, r.clash]).toEqual([toDay(2026, 12, 9), 18 * 60, 20 * 60, 'The Anchor', ['time']]);
  });
  it('never mixes one start with the other end', () => {
    const b = base();
    const [o] = seen(merge3(b, edit(b, { start: at(8, 12), end: at(8, 13) }), edit(b, { end: at(8, 23) })).ics);
    expect([o.startMin, o.endMin]).toEqual([12 * 60, 13 * 60]);
  });
  it('keeps dates both people took out of a series', () => {
    const b = base({ rule: parseRule('FREQ=WEEKLY;COUNT=5') });
    const r = merge3(b, drop(b, 1), drop(b, 3));
    expect(seen(r.ics).map((o) => (o.day - from - 7) / 7)).toEqual([0, 2, 4]);
    expect(r.clash).toEqual([]);
  });
  it('keeps single dates that each of them changed', () => {
    const b = base({ rule: parseRule('FREQ=WEEKLY;COUNT=4') });
    const r = merge3(b, edit(b, { title: 'Dinner out' }, 'this', 1), edit(b, { place: 'Nina’s' }, 'this', 2));
    expect(seen(r.ics).map((o) => `${o.ev.title} ${o.ev.place}`)).toEqual(['Dinner Home', 'Dinner out Home', 'Dinner Nina’s', 'Dinner Home']);
  });
  it('keeps a date deleted here while the series is moved there', () => {
    const b = base({ rule: parseRule('FREQ=WEEKLY;COUNT=4') });
    const later = edit(b, { start: at(8, 19), end: at(8, 21) });
    for (const r of [merge3(b, drop(b, 1), later), merge3(b, later, drop(b, 1))]) {
      expect(seen(r.ics).map((o) => [(o.day - from - 7) / 7, o.startMin / 60])).toEqual([[0, 19], [2, 19], [3, 19]]);
      expect(r.clash).toEqual([]);
    }
  });
  it('shows a date changed here once when the series is moved there', () => {
    const b = base({ rule: parseRule('FREQ=WEEKLY;COUNT=4') });
    const later = edit(b, { start: at(8, 19), end: at(8, 21) });
    const special = edit(b, { title: 'Dinner out' }, 'this', 1);
    for (const r of [merge3(b, special, later), merge3(b, later, special)]) expect(seen(r.ics).map((o) => `${o.startMin / 60} ${o.ev.title}`)).toEqual(['19 Dinner', '19 Dinner out', '19 Dinner', '19 Dinner']);
  });
  it('gives a date that was changed by itself what was changed for all', () => {
    const b = edit(base({ rule: parseRule('FREQ=WEEKLY;COUNT=3') }), { title: 'Dinner out' }, 'this', 1);
    const r = merge3(b, edit(b, { notes: 'Table for six' }, 'this', 1), edit(b, { place: 'Nina’s' }, 'all'));
    expect(seen(r.ics).map((o) => `${o.ev.title}, ${o.ev.place}, ${o.ev.notes}`)).toEqual(['Dinner, Nina’s, ', 'Dinner out, Nina’s, Table for six', 'Dinner, Nina’s, ']);
    expect(r.clash).toEqual([]);
  });
  it('knows the same times when they are written in another way', () => {
    const b = base();
    const other = b.replace(/DTEND.*/, 'DURATION:PT2H');
    expect(sameEvent(b, other)).toBe(true);
    expect(sameEvent(b, b.replace(/DTEND.*/, 'DURATION:PT3H'))).toBe(false);
  });
  it('merges alerts as a set, not one by one', () => {
    const b = base();
    const alarms = (ics: string) => seen(ics)[0].ev.alarms.map((a) => a.min);
    expect(alarms(merge3(b, edit(b, { alarms: [-60] }), edit(b, { title: 'Supper' })).ics)).toEqual([-60]);
    expect(alarms(merge3(b, edit(b, { title: 'Supper' }), edit(b, { alarms: [-5, -10] })).ics).sort()).toEqual([-10, -5]);
    expect(merge3(b, edit(b, { alarms: [-60] }), edit(b, { alarms: [-5] })).clash).toEqual(['alerts']);
  });
  it('raises the sequence number, so servers accept the result', () => {
    const b = base();
    const s = (ics: string) => Number(/SEQUENCE:(\d+)/.exec(ics)![1]);
    const [m, t] = [edit(b, { title: 'A' }), edit(edit(b, { notes: '1' }), { notes: '2' })];
    expect(s(merge3(b, m, t).ics)).toBeGreaterThan(Math.max(s(m), s(t)));
  });
  it('copes when the starting point is not known', () => {
    const b = base();
    const r = merge3(null, edit(b, { title: 'Mine' }), edit(b, { title: 'Theirs', place: 'There' }));
    expect(seen(r.ics)[0].ev.title).toBe('Mine');
    expect(r.clash).toContain('title');
  });
  it('recognises its own upload after the server reformatted it', () => {
    const b = base();
    const back = b.replace('PRODID:-//Eventide//Calendar 1.0//EN', 'PRODID:-//Apple Inc.//iOS//EN').replace(/DTSTAMP:.*/, 'DTSTAMP:20300101T000000Z').replace(/\r\n/g, '\n');
    expect(sameEvent(b, back)).toBe(true);
    const marked = back.replace('SUMMARY:', 'X-APPLE-CREATOR-IDENTITY:com.apple.mobilecal\nX-APPLE-CREATOR-TEAM-IDENTITY:0000000000\nTRANSP:OPAQUE\nSUMMARY;LANGUAGE=en:');
    expect(marked).not.toBe(back);
    expect(sameEvent(b, marked)).toBe(true);
    // Whatever a person can see is a change.
    for (const c of [{ title: 'Other' }, { travel: 20 }, { alarms: [-10] }, { place: 'There' }, { notes: 'n' }, { url: 'https://a.example' }, { end: at(8, 21) }, { rule: parseRule('FREQ=WEEKLY') }]) expect(sameEvent(b, edit(b, c)), JSON.stringify(c)).toBe(false);
  });
  it('always writes files that read back to what it meant', () => {
    // Every pair of small edits must give a valid event, with each side's lone change present.
    const b = base({ rule: parseRule('FREQ=WEEKLY;COUNT=5') });
    const patches: Partial<Draft>[] = [{ title: 'T' }, { place: 'P' }, { notes: 'N; with, signs\nand lines' }, { url: 'https://example.com/a' }, { alarms: [] }, { travel: 15 }, { start: at(8, 10), end: at(8, 11) }, { rule: parseRule('FREQ=WEEKLY;COUNT=3') }];
    for (const [i, x] of patches.entries())
      for (const [j, y] of patches.entries()) {
        if (i === j) continue;
        const r = merge3(b, edit(b, x), edit(b, y, 'all', 0, 9));
        const d = { ...draftOf(seen(r.ics)[0]) } as unknown as Record<string, unknown>;
        for (const p of [x, y]) for (const [k, v] of Object.entries(p)) if (k !== 'rule') expect([k, d[k]]).toEqual([k, v]);
        expect(seen(r.ics)).toHaveLength(x.rule || y.rule ? 3 : 5);
        expect(r.clash).toEqual([]);
      }
  });
});
void DAY_MS;
