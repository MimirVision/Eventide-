/** Repeating events, changed at random: compared with a plain list of dates, and with the same changes made by two people at once. */
import { beforeAll, describe, expect, it } from 'vitest';
import { DAY_MS, toDay } from '../src/core/cal.ts';
import { createIcs, draftOf, occurrences, parseResource, removeOcc, saveEdit, setHomeZone, type Change, type Parsed } from '../src/core/event.ts';
import { merge3 } from '../src/core/merge.ts';
import { expandRule, parseRule } from '../src/core/rrule.ts';
import { utcToWall, zoneFor } from '../src/core/tz.ts';
import type { Draft, Occ, Scope } from '../src/core/types.ts';

const zone = zoneFor('Europe/Oslo')!;
beforeAll(() => setHomeZone('Europe/Oslo'));
const NOW = Date.UTC(2026, 11, 22);
const FIRST = toDay(2026, 12, 8); // a Tuesday
const MIN = 60_000;

/** The same row of numbers for the same seed. */
const dice = (seed: number) => {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { pick: <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)], odds: (p: number) => next() < p };
};
const read = (cs: Change[]): Parsed[] => cs.filter((c) => c.ics !== null).map((c) => parseResource(c.calId, c.href, c.ics!));
const all = (files: Parsed[], days = 130): Occ[] => files.flatMap((p) => occurrences(p, FIRST - 40, FIRST + days, zone)).sort((a, b) => a.start - b.start);
const swim = (rule: string, allDay: boolean, tz = 'Europe/Oslo'): Draft => {
  const start = FIRST * DAY_MS + (allDay ? 0 : 17 * 60 * MIN);
  return { title: 'Swim', calId: 'c', allDay, tz, start, end: start + (allDay ? DAY_MS : 60 * MIN), place: 'Hall', geo: null, notes: '', url: '', rule: parseRule(rule), alarms: [], travel: 0 };
};

/** One date the way a person thinks of it. `usual`: where it falls when nothing was done about it by itself. */
interface Item {
  usual: [number, number];
  now: [number, number];
  title: string;
  place: string;
  notes: string;
  own: Set<string>;
  series: number;
}
const TEXTS = ['title', 'place', 'notes'] as const;
const say = (x: Pick<Item, 'now' | (typeof TEXTS)[number]>) => `${x.now.map((ms) => new Date(ms).toISOString().slice(0, 16)).join('/')} ${x.title}, ${x.place}, ${x.notes}`;

const RULES = ['WEEKLY', 'WEEKLY;BYDAY=TU,TH', 'WEEKLY;INTERVAL=2;BYDAY=TU,FR', 'DAILY', 'DAILY;INTERVAL=3', 'WEEKLY;COUNT=8', 'WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=15', 'WEEKLY;UNTIL=20270302T225959Z', ''].map((r) => r && `FREQ=${r}`);

/** A row of changes to one series; what comes out that a person would not expect. */
function row(seed: number): string {
  const { pick, odds } = dice(seed);
  const rule = pick(RULES);
  const allDay = odds(0.2);
  const tz = allDay ? 'Europe/Oslo' : pick(['Europe/Oslo', 'America/New_York', 'UTC']);
  const d0 = swim(rule || 'FREQ=WEEKLY', allDay, tz);
  let { ics } = createIcs(d0, NOW, 'A');
  const more = [2, 7, 16, 21, 30];
  if (!rule) {
    // Some apps write a list of dates instead of a rule.
    const on = (n: number) => new Date(d0.start + n * DAY_MS).toISOString().replace(/[-:]/g, '').slice(0, allDay ? 8 : 15);
    ics = ics.replace(/(?<=BEGIN:VEVENT[^]*)RRULE.*/, `RDATE${allDay ? ';VALUE=DATE' : tz === 'UTC' ? '' : `;TZID=${tz}`}:${more.map((n) => on(n) + (!allDay && tz === 'UTC' ? 'Z' : '')).join()}`);
  }
  let files = [parseResource('c', '/a.ics', ics)];
  const r = parseRule(rule);
  const endless = !!r && !r.count && !r.until;
  const days = r ? expandRule({ ...r, until: undefined, count: r.count ?? (r.until ? 13 : 60) }, FIRST, FIRST, Infinity) : [FIRST, ...more.map((n) => FIRST + n)];
  let items = days.map((d): Item => {
    const at: [number, number] = [d0.start + (d - FIRST) * DAY_MS, d0.end + (d - FIRST) * DAY_MS];
    return { usual: at, now: [...at], title: 'Swim', place: 'Hall', notes: '', own: new Set(), series: 0 };
  });
  const usually = [{ title: 'Swim', place: 'Hall', notes: '' }];
  const wall = (o: Occ): [number, number] => (o.allDay ? [o.start, o.end] : [utcToWall(zoneFor(tz)!, o.start), utcToWall(zoneFor(tz)!, o.end)]);
  const seen = () => all(files).map((o) => ({ o, text: say({ now: wall(o), title: o.ev.title, place: o.ev.place, notes: o.ev.notes }) }));
  const log = [`${seed}: ${rule || 'a list'}${allDay ? ', all day' : `, ${tz}`}`];

  for (let k = 1; k <= 4 && items.length; k++) {
    // Two that look the same cannot be told apart here.
    const clear = items.filter((x) => x.now[0] < (FIRST + 100) * DAY_MS && items.filter((y) => say(y) === say(x)).length === 1).sort((a, b) => a.now[0] - b.now[0]).slice(0, 12);
    if (!clear.length) break;
    const it = pick(clear);
    const what = pick(['title', 'place', 'notes', 'time', 'length', 'delete'] as const);
    const asked: Scope = pick(['this', 'this', 'future', 'all']);
    log.push(`${what} of ${say(it)} (${asked})`);
    const hit = seen().find((x) => x.text === say(it));
    if (!hit) return `${log.join('\n')}\nis not there`;
    const p = files.find((f) => f.key === hit.o.ev.key)!;
    // From the first one on is all of them.
    const scope = asked === 'future' && !items.some((x) => x.series === it.series && x.usual[0] < it.usual[0]) ? 'all' : asked;
    const meant = items.filter((x) => x.series === it.series && (scope === 'all' || (scope === 'future' ? x.usual[0] >= it.usual[0] : x === it)));
    let changes: Change[];
    if (what === 'delete') {
      changes = removeOcc(p, hit.o, asked, NOW);
      items = items.filter((x) => !meant.includes(x));
    } else {
      const d = draftOf(hit.o);
      const by = what === 'time' ? pick([-3, -1, 0, 1, 5]) * DAY_MS + (allDay ? 0 : pick([15, -60, 180]) * MIN) : 0;
      const longer = what === 'length' ? (allDay ? DAY_MS : 45 * MIN) : 0;
      if (what === 'title' || what === 'place' || what === 'notes') d[what] = `${what} ${k}`;
      d.start += by;
      d.end += by + longer;
      changes = saveEdit(p, hit.o, d, asked, NOW, `B${k}`);
      if (scope === 'future') usually.push({ ...usually[it.series] });
      const series = scope === 'future' ? usually.length - 1 : it.series;
      for (const f of TEXTS)
        if (f === what) {
          if (scope === 'this') it.own.add(f);
          else {
            it.own.delete(f);
            usually[series][f] = d[f];
          }
          for (const x of meant) if (x === it || !x.own.has(f)) x[f] = d[f];
        }
      if (by || longer) {
        const [from, to] = [d.start, d.end];
        if (scope === 'this') it.own.add('time');
        else {
          // The day, the time, or both: whichever was changed goes for the others, too.
          const [now, was, usual] = [from, it.now[0], it.usual[0]].map((ms) => ({ day: Math.floor(ms / DAY_MS), time: ms % DAY_MS }));
          const move = ((now.day === was.day ? usual : now).day - usual.day) * DAY_MS + (now.time === was.time ? usual : now).time - usual.time;
          for (const x of meant) x.usual = [x.usual[0] + move, x.usual[0] + move + (longer ? to - from : x.usual[1] - x.usual[0])];
        }
        for (const x of meant) if (x === it || !x.own.has('time')) x.now = x === it ? [from, to] : [...x.usual];
      }
      for (const x of meant) x.series = series;
      // What says the same as all the others is not special any more.
      for (const x of items) {
        for (const f of TEXTS) if (x[f] === usually[x.series][f]) x.own.delete(f);
        if (x.now.join() === x.usual.join()) x.own.delete('time');
      }
    }
    files = [...files.filter((f) => !changes.some((c) => `${c.calId}\n${c.href}` === f.key)), ...read(changes)];
    // A rule without an end goes on beyond the list.
    const far = endless ? FIRST * DAY_MS + 40 * DAY_MS : Infinity;
    const want = items.filter((x) => x.now[0] < far).map(say).sort();
    const got = seen().filter((x) => wall(x.o)[0] < far).map((x) => x.text).sort();
    if (want.join('\n') !== got.join('\n')) return `${log.join('\n')}\nexpected\n  ${want.join('\n  ')}\ngot\n  ${got.join('\n  ')}`;
    if (files.some((f) => !all([f]).length && !all([f], 4000).length)) return `${log.join('\n')}\nleaves an empty file behind`;
  }
  return '';
}

/** Two people change the same series without knowing of each other; compared with one change after the other. */
function pair(seed: number): string | null {
  const { pick, odds } = dice(seed * 7);
  const day = (n: number) => FIRST + n * 7;
  const change = (ics: string, what: string, scope: Scope, on: number, val: number): string | null => {
    const p = parseResource('c', '/a.ics', ics);
    const o = all([p]).find((x) => x.day === day(on) || Math.floor(x.rid / DAY_MS) === day(on));
    if (!o) return null;
    const d = draftOf(o);
    if (what === 'time') (d.start += val * 15 * MIN), (d.end += val * 15 * MIN);
    if (what === 'day') (d.start += DAY_MS), (d.end += DAY_MS);
    if (what === 'length') d.end += 30 * MIN;
    if (what === 'title' || what === 'place' || what === 'notes') d[what] = `${what} ${val}`;
    return (what === 'delete' ? removeOcc(p, o, scope, NOW) : saveEdit(p, o, d, scope, NOW))[0].ics;
  };
  let base = createIcs(swim(pick(['FREQ=WEEKLY', 'FREQ=DAILY;COUNT=30', 'FREQ=WEEKLY;BYDAY=TU,TH']), false), NOW, 'A').ics;
  if (odds(0.4)) base = change(base, pick(['title', 'time', 'delete']), 'this', 2, 3) ?? base;
  // Different things, or the order would matter.
  const [a, b] = pick([[['title', 'notes'], ['time', 'day', 'place']], [['delete'], ['title', 'time', 'delete']], [['title'], ['length', 'place']]] as const);
  const step = (list: readonly string[], val: number) => {
    const what = pick(list);
    return [what, what === 'delete' ? 'this' : pick(['this', 'all'] as const), pick([1, 2, 3]), val] as const;
  };
  const [x, y] = [step(a, 1), step(b, 2)];
  const [mine, theirs] = [change(base, ...x), change(base, ...y)];
  const [one, other] = [mine && change(mine, ...y), theirs && change(theirs, ...x)];
  const show = (ics: string) => all([parseResource('c', '/a.ics', ics)], 60).map((o) => say({ now: [o.start, o.end], title: o.ev.title, place: o.ev.place, notes: o.ev.notes })).join('\n');
  if (!mine || !theirs || !one || !other || show(one) !== show(other)) return null;
  const bad = [merge3(base, mine, theirs).ics, merge3(base, theirs, mine).ics].find((ics) => show(ics) !== show(one));
  return bad ? `${seed}: ${x.join(' ')} against ${y.join(' ')}\nexpected\n${show(one)}\ngot\n${show(bad)}` : '';
}

describe('a series', () => {
  it('has the dates a person expects after any row of changes', () => {
    for (let seed = 1; seed <= 200; seed++) expect(row(seed)).toBe('');
  }, 60_000);
  it('comes out the same whether two people change it one after the other or at once', () => {
    const out = Array.from({ length: 400 }, (_, i) => pair(i + 1)).filter((x) => x !== null);
    expect(out.length).toBeGreaterThan(200);
    expect(out.filter(Boolean).slice(0, 2)).toEqual([]);
  }, 60_000);
});
