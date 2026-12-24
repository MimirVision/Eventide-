/** What is different between two versions of an event, in the parts a person would name. And a list of such changes, kept short. */
import { DAY_MS, type Day } from './cal.ts';
import { again, isSeries, occurrences, parseResource, place, rhythm, type Parsed } from './event.ts';
import { sameEvent } from './merge.ts';
import { plainTitle } from './store.ts';
import type { Zone } from './tz.ts';
import type { CalEvent, Occ } from './types.ts';

/** An event at a glance, readable after it has gone. */
export interface Glimpse {
  title: string;
  day: Day;
  endDay: Day;
  startMin: number;
  endMin: number;
  allDay: boolean;
  end: number;
  place: string;
}
export type Part = 'time' | 'title' | 'place' | 'notes' | 'repeat' | 'people' | 'skipped' | 'cancelled';
export interface Difference {
  kind: 'added' | 'changed' | 'deleted';
  uid: string;
  /** As it is now, or as it was when it went. */
  now: Glimpse;
  was?: Glimpse;
  parts: Part[];
  /** It repeats, and this is about all of it: `now` is only the next time. */
  series: boolean;
}

export const glimpse = (o: Occ): Glimpse => ({ title: plainTitle(o.ev.title), day: o.day, endDay: o.endDay, startMin: o.startMin, endMin: o.endMin, allDay: o.allDay, end: o.end, place: o.ev.place.split('\n')[0].trim() });

/** The one to speak of: the next from today, or the last there was. */
function example(p: Parsed, zone: Zone, today: Day): Occ | null {
  if (!isSeries(p)) {
    const ev = p.master ?? p.overrides[0];
    return ev ? place(ev, ev.startUtc, ev.endUtc, ev.recurrenceId ?? ev.startUtc, false, zone) : null;
  }
  const ahead = occurrences(p, today, today + 400, zone).sort((a, b) => a.start - b.start);
  if (ahead.length) return ahead[0];
  const past = occurrences(p, today - 800, today, zone).sort((a, b) => b.start - a.start);
  const ev = p.master ?? p.overrides[0];
  return past[0] ?? (ev ? place(ev, ev.startUtc, ev.endUtc, ev.startUtc, true, zone) : null);
}

const guests = (e: CalEvent) => e.people.map((x) => `${x.email || x.name} ${x.status}`).sort().join();
const when = (e: CalEvent) => `${e.allDay} ${e.startUtc} ${e.endUtc}`;
/** `one`: a single date of a series. Its times are compared elsewhere, and how it repeats is not up to it. */
function between(a: CalEvent, b: CalEvent, one = false): Part[] {
  const out: Part[] = [];
  if (b.status === 'cancelled' && a.status !== 'cancelled') return ['cancelled'];
  if (!one && when(a) !== when(b)) out.push('time');
  if (plainTitle(a.title) !== plainTitle(b.title)) out.push('title');
  if (a.place !== b.place) out.push('place');
  if (!one && (rhythm(a.rule) !== rhythm(b.rule) || a.rule?.until !== b.rule?.until || a.rule?.count !== b.rule?.count)) out.push('repeat');
  if (a.notes.trim() !== b.notes.trim() || a.url !== b.url) out.push('notes');
  if (guests(a) !== guests(b)) out.push('people');
  return out;
}

const read = (key: string, ics: string | null): Parsed | null => {
  try {
    const at = key.indexOf('\n');
    const p = ics === null ? null : parseResource(key.slice(0, at), key.slice(at + 1), ics);
    return p && (p.master || p.overrides.length) ? p : null;
  } catch {
    return null;
  }
};
const uidOf = (p: Parsed) => (p.master ?? p.overrides[0]).uid;
const at = (p: Parsed, rid: number, zone: Zone): Occ | null => {
  const day = Math.floor(rid / DAY_MS);
  const o = again(p, { rid, day, repeats: true } as Occ, zone);
  return o?.rid === rid ? o : null;
};

/** Null when nothing changed that anybody would call a change: an alert of one's own, or how the server writes it. */
export function difference(key: string, before: string | null, after: string | null, zone: Zone, today: Day): Difference | null {
  const [a, b] = [read(key, before), read(key, after)];
  if (!a || !b) {
    const p = b ?? a;
    const o = p && example(p, zone, today);
    return o && { kind: b ? 'added' : 'deleted', uid: uidOf(p), now: glimpse(o), parts: [], series: isSeries(p) };
  }
  if (sameEvent(before!, after!)) return null;
  const all = a.master && b.master ? between(a.master, b.master) : [];
  const [x, y] = [example(a, zone, today), example(b, zone, today)];
  if (!y) return x && { kind: 'deleted', uid: uidOf(a), now: glimpse(x), parts: [], series: true };
  if (all.length) return { kind: 'changed', uid: uidOf(b), now: glimpse(y), was: x ? glimpse(x) : undefined, parts: all, series: isSeries(b) };
  // Only some of its dates.
  const rids = new Set([...a.overrides, ...b.overrides].map((e) => e.recurrenceId).filter((r): r is number => r !== null));
  const [out, back] = [a.master?.exdates ?? new Set<number>(), b.master?.exdates ?? new Set<number>()];
  for (const r of [...out, ...back]) if (!out.has(r) || !back.has(r)) rids.add(r);
  for (const rid of [...rids].sort((p, q) => p - q)) {
    const [was, now] = [at(a, rid, zone), at(b, rid, zone)];
    if (was && !now) return { kind: 'changed', uid: uidOf(b), now: glimpse(was), parts: ['skipped'], series: false };
    if (!now) continue;
    const parts = was ? between(was.ev, now.ev, true) : [];
    if (was && (was.start !== now.start || was.end !== now.end || was.allDay !== now.allDay)) parts.unshift('time');
    if (parts.length || !was) return { kind: was ? 'changed' : 'added', uid: uidOf(b), now: glimpse(now), was: was ? glimpse(was) : undefined, parts, series: false };
  }
  return null;
}

// ---------------------------------------------------------------- the list

export interface Entry extends Difference {
  /** What it was made of; a second window that sees the same change makes the same one. */
  ids: string[];
  at: number;
  /** Calendar and address. */
  key: string;
  /** The calendar's name, in case that goes as well. */
  cal: string;
  /** Done on this device. */
  own: boolean;
  /** Too short-lived to be news: it came and went between two looks. */
  hush?: boolean;
  /** For the way back: how it was, and what was left of it. */
  ics?: string;
  left?: string | null;
  rid?: number;
}

export const KEEP = 30 * DAY_MS;

export interface Step {
  href: string;
  /** Null where there was or is nothing. */
  before: string | null;
  after: string | null;
}
/**
 * What is different after a whole calendar was read again. One behind a link often covers some months only, and that stretch moves on
 * by itself: what comes into it at the far end is not new, and what falls out of it has not been deleted.
 */
export function steps(was: Map<string, string>, now: Map<string, string>): Step[] {
  if (!was.size) return [];
  const all = [...new Set([...was.keys(), ...now.keys()])].map((href) => ({ href, before: was.get(href) ?? null, after: now.get(href) ?? null })).filter((x) => x.before !== x.after);
  // The address answers with something else altogether.
  if (all.filter((x) => x.after === null).length > Math.max(10, was.size / 2)) return [];
  const starts = (m: Map<string, string>) => [...m].flatMap(([href, ics]) => [...ics.matchAll(/BEGIN:VEVENT[^]*?^DTSTART[^:]*:(\d{8})/gm)].map((x) => ({ href, day: x[1] })));
  const [a, b] = [starts(was), starts(now)];
  const last = a.reduce((x, y) => (y.day > x ? y.day : x), '');
  const far = b.reduce((x, y) => (y.day > x ? y.day : x), '');
  const first = new Map([...a, ...b].map((x) => [x.href, x.day]));
  return all.filter((x) => (x.before === null ? first.get(x.href)! <= last : x.after === null ? first.get(x.href)! <= far : true));
}
/** Of what is new, and of what was deleted. */
const MOST = 150;

/** Adds one. What happens to the same event before anybody has looked (after `seen`) is told as one change. */
export function note(list: Entry[], e: Entry, seen: number): Entry[] {
  if (list.some((x) => e.ids.every((id) => x.ids.includes(id)))) return list;
  let add = e;
  const prior = e.own ? undefined : list.find((x) => x.key === e.key && !x.own && x.at > seen && x.kind !== 'deleted');
  if (prior) {
    const ids = [...prior.ids, ...e.ids];
    if (e.kind === 'deleted') add = { ...e, ids, hush: prior.kind === 'added' };
    else if (prior.kind === 'added') add = { ...e, ids, kind: 'added', was: undefined, parts: [] };
    else add = { ...e, ids, was: prior.was ?? e.was, parts: [...new Set([...prior.parts, ...e.parts])] };
  }
  // Deleted a second time: the first is no longer of use.
  const rest = list.filter((x) => x !== prior && !(e.kind === 'deleted' && x.kind === 'deleted' && x.key === e.key && x.rid === e.rid));
  const count = [0, 0];
  return [add, ...rest].sort((a, b) => b.at - a.at).filter((x) => x.at > e.at - KEEP && count[Number(x.kind === 'deleted')]++ < MOST);
}

/** A short name for what something says, the same for the same words. */
export function mark(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
