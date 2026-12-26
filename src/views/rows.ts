/** What a day shows, in order. Shared by every view so they never disagree. */
import { dow, fromDay, type Day } from '../core/cal.ts';
import { holidayOn } from '../core/holidays.ts';
import { placeLine } from '../core/notes.ts';
import * as people from '../core/people.ts';
import { plainTitle, todoState } from '../core/store.ts';
import type { Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { holidayCountry, names, now, store, today, weekStart } from '../state.ts';

export interface Row {
  key: string;
  kind: 'holiday' | 'birthday' | 'allday' | 'todo' | 'event';
  text: string;
  time: string;
  occ?: Occ;
  done?: boolean;
  /** Started before today and is still open. */
  late?: boolean;
  /** Position inside a longer stay: [2, 4] is day two of four. */
  part?: [number, number];
}

export const colorOf = (o: Occ): string => store.calendar(o.ev.calId)?.color ?? '#888';
/** The same for a style, with a second colour when it is in another calendar too. */
export const tint = (o: Occ): string => {
  const [other] = store.twins(o);
  return `--c:${colorOf(o)}${other ? `;--c2:${colorOf(other)}` : ''}`;
};

/** Where it happens, on one line. */
export function whereOf(o: Occ, brief = false): string {
  const line = placeLine(o.ev.place);
  return brief ? line.split(',')[0] : line;
}
/** Somewhere a map can find. */
export const onMap = (place: string): boolean => !/https?:\/\//i.test(place) && !/^(?:(?:microsoft|ms) teams|teams|zoom|google meet|webex|skype|face ?time|online|remote|(?:video|phone|tele)?\s?call|(?:on )?(?:the )?phone|telefon|telephone)(?![\p{L}\d])/iu.test(place.trim());

/** What it is called where no cake stands beside it. */
export const called = (r: Row): string => (r.kind === 'birthday' ? people.titled(store, r.occ!) : r.text);
export const isBirthday = (o: Occ) => people.isBirthday(store, o);
export const ageOf = (o: Occ) => people.ageOf(store, o);

/** Open to-dos from the last two weeks, carried to today. Repeating ones only briefly: they come round again. */
export function carried(): Occ[] {
  const t = today.value;
  const seen = new Set<string>(store.day(t).filter((o) => todoState(o.ev.title)).map((o) => o.ev.key));
  const out: Occ[] = [];
  for (let d = t - 1; d >= t - 14; d--)
    for (const o of store.day(d))
      if (o.allDay && todoState(o.ev.title) === 'open' && o.endDay < t && !seen.has(o.ev.key) && !(o.repeats && t - o.endDay > 2)) {
        seen.add(o.ev.key);
        out.push(o);
      }
  return out;
}

export function rowsFor(d: Day, only?: string | null): Row[] {
  const n = names.value;
  const out: Row[] = [];
  const hol = holidayOn(holidayCountry.value, d);
  if (hol && !only) out.push({ key: 'h' + d, kind: 'holiday', text: hol, time: '' });
  const allday: Row[] = [];
  const todos: Row[] = [];
  const timed: Row[] = [];
  for (const o of store.day(d, only)) {
    const state = o.allDay ? todoState(o.ev.title) : null;
    if (state) todos.push({ key: o.id, kind: 'todo', text: plainTitle(o.ev.title), time: '', occ: o, done: state === 'done' });
    else if (o.allDay && isBirthday(o)) allday.unshift({ key: o.id, kind: 'birthday', text: people.titled(store, o, true), time: '', occ: o });
    else if (o.allDay) allday.push({ key: o.id, kind: 'allday', text: plainTitle(o.ev.title), time: '', occ: o, part: o.endDay > o.day ? [d - o.day + 1, o.endDay - o.day + 1] : undefined });
    else {
      const from = o.day < d;
      const time = from ? (o.endDay > d ? tr`All day` : `– ${n.time(o.endMin)}`) : n.time(o.startMin);
      timed.push({ key: o.id, kind: 'event', text: plainTitle(o.ev.title), time, occ: o, part: o.endDay > o.day ? [d - o.day + 1, o.endDay - o.day + 1] : undefined });
    }
  }
  if (d === today.value && !only) for (const o of carried()) todos.push({ key: o.id, kind: 'todo', text: plainTitle(o.ev.title), time: '', occ: o, late: true });
  return [...out, ...allday, ...todos, ...timed];
}

/**
 * One week of days, line by line. A stay of several days keeps the same line on each of them, so it
 * reads as one bar; everything else fills the lines around it.
 */
export function inLines(days: Row[][]): (Row | null)[][] {
  const spans = new Map<string, { from: number; to: number }>();
  days.forEach((rows, i) => {
    for (const r of rows) {
      if (r.kind !== 'allday' || !r.part) continue;
      const s = spans.get(r.key);
      if (s) s.to = i;
      else spans.set(r.key, { from: i, to: i });
    }
  });
  const taken: { from: number; to: number }[][] = [];
  const line = new Map<string, number>();
  for (const [key, s] of [...spans].sort(([, a], [, b]) => b.to - b.from - (a.to - a.from) || a.from - b.from)) {
    let k = 0;
    while (taken[k]?.some((x) => x.from <= s.to && x.to >= s.from)) k++;
    (taken[k] ??= []).push(s);
    line.set(key, k);
  }
  return days.map((rows) => {
    const out: (Row | null)[] = [];
    const rest: Row[] = [];
    for (const r of rows) {
      const k = line.get(r.key);
      if (k === undefined) rest.push(r);
      else out[k] = r;
    }
    let k = 0;
    for (const r of rest) {
      while (out[k]) k++;
      out[k] = r;
    }
    return Array.from(out, (r) => r ?? null);
  });
}

/**
 * The first lines of a day, and how many more there are. When not everything fits, today leaves out what is over, and half of
 * the lines are for what has an hour, however much lasts all day or is to be done. `merge`: whatever lasts all day shares one line.
 */
export function firstLines(rows: Row[], max: number, isToday: boolean, merge = false): { show: Row[]; more: number } {
  const ahead = isToday && rows.length > max ? rows.filter((r) => !isPast(r)) : rows;
  const left = ahead.length ? ahead : rows;
  if (left.length <= max) return { show: left, more: rows.length - left.length };
  const events = left.filter((r) => r.kind === 'event');
  const todos = left.filter((r) => r.kind === 'todo');
  const whole = left.filter((r) => r.kind !== 'event' && r.kind !== 'todo');
  const others = events.length + todos.length;
  const share = (n: number, rest: number, room: number) => Math.min(n, Math.max(room - rest, room >> 1));
  const k = merge && max > 1 ? Math.max(1, max - others) : share(whole.length, others, max);
  const show = whole.slice(0, k);
  const last = merge ? whole.slice(k - 1) : [];
  if (k && last.length > 1) show[k - 1] = { key: 'whole', kind: 'allday', text: last.map(called).join(' · '), time: '' };
  show.push(...todos.slice(0, share(todos.length, events.length, max - show.length)));
  show.push(...events.slice(0, max - show.length));
  return { show, more: rows.length - show.length - Math.max(0, k && last.length - 1) };
}

/** A stay of several days: drawn as a bar across a week, or as a line beside the days. */
export const isBar = (r: Row | null): boolean => r?.kind === 'allday' && !!r.part;

/** How many stays at once have a line of their own in the list of days. */
export const LINES = 4;
/** The place of each of those lines, so that it stays straight from day to day. */
const lanes = new Map<string, number>();
let lanesOf: unknown[] = [];
export function laneOf(o: Occ): number {
  const as = [store.version.peek(), store.hidden.peek()];
  if (as.some((x, i) => x !== lanesOf[i])) {
    lanes.clear();
    lanesOf = as;
  }
  const hit = lanes.get(o.id);
  if (hit !== undefined) return hit;
  const used = new Set<number>();
  for (const x of store.day(o.day)) {
    if (x.id === o.id) break;
    if (x.allDay && x.endDay > x.day) used.add(laneOf(x));
  }
  let n = 0;
  while (used.has(n)) n++;
  lanes.set(o.id, n);
  return n;
}

/**
 * What is written in the list of days. A stay is named where it begins, and again wherever somebody may come in: today, and on the
 * first day of a week or a month. On the days between, its line says that it goes on. Without a line, it is named every day.
 */
export const written = (rows: Row[], d: Day): Row[] =>
  rows.filter((r) => !isBar(r) || r.part![0] === 1 || d === today.value || dow(d) === weekStart.value || fromDay(d).d === 1 || laneOf(r.occ!) >= LINES);
/** How long a stay goes on, for beside its name. */
export const goesOn = (r: Row): string => (r.part![0] === r.part![1] ? tr`last day` : tr`until ${names.value.dayMonth(r.occ!.endDay, 'short')}`);

/** 0 for something special, 2 for what happens nearly every day. */
function common(r: Row): number {
  const rule = r.occ?.repeats ? store.get(r.occ.ev.key)?.master?.rule : null;
  if (!rule) return r.kind === 'todo' ? 0.5 : 0;
  return rule.freq === 'DAILY' || (rule.freq === 'WEEKLY' && rule.byday.length > 2) ? 2 : rule.freq === 'WEEKLY' ? 1 : 0;
}

/**
 * A day of `inLines` when there is room for only so many lines. Bars keep theirs. The others go to what is
 * special, in the usual order: a meeting held every morning says the least about a month.
 */
export function foremost(rows: (Row | null)[], room: number): (Row | null)[] {
  if (rows.length <= room) return rows;
  const show = rows.slice(0, room).map((r) => (isBar(r) ? r : null));
  const rest = rows.filter((r): r is Row => !!r && !isBar(r));
  const best = new Set([...rest].sort((a, b) => common(a) - common(b)).slice(0, show.filter((r) => !r).length));
  const next = rest.filter((r) => best.has(r));
  return show.map((r) => r ?? next.shift() ?? null);
}

export const isPast = (r: Row): boolean => (r.kind === 'event' ? r.occ!.end <= now.value : r.kind === 'todo' ? !!r.done : false);

/** The next thing today, if there is one. */
export function nextUp(): Occ | null {
  const t = now.value;
  return store.day(today.value).find((o) => !o.allDay && !o.ev.free && o.start > t) ?? null;
}
