/** Learns from the calendar itself: what usually happens, when, where and for how long. */
import { DAY_MS, dow, type Day } from './cal.ts';
import { plainTitle, todoState, type Store } from './store.ts';
import type { CalEvent } from './types.ts';
import { utcToWall, wallMinutes } from './tz.ts';

export interface Habit {
  title: string;
  calId: string;
  place: string;
  start: number | null;
  length: number;
  todo: boolean;
  count: number;
  last: number;
  /** How often it was written down by hand, by weekday. Zero for what repeats by itself. */
  hand: number[];
  /** Until when a series brings it round without help. */
  runs: number;
}

export interface Spot {
  place: string;
  geo: [number, number] | null;
}

let cache: { store: Store; version: number; list: Habit[]; places: string[]; spots: Map<string, Spot & { good: number; last: number }> } | null = null;

function learn(store: Store): NonNullable<typeof cache> {
  const v = store.version.value;
  if (cache?.store === store && cache.version === v) return cache;
  const by = new Map<string, Habit & { starts: Map<number, number>; at: Map<string, number> }>();
  const places = new Map<string, number>();
  const spots: NonNullable<typeof cache>['spots'] = new Map();
  for (const { ev, p } of store.events()) {
    const cal = store.calendar(ev.calId);
    if (!cal || cal.readOnly || cal.source === 'birthdays') continue;
    const place = ev.place.split('\n')[0].trim();
    const w = weight(ev);
    if (place && !/^https?:/.test(place)) places.set(place, (places.get(place) ?? 0) + w);
    if (place) {
      // The one that says most about where it is, and of those the latest: people move.
      const good = (ev.place.trim() !== place ? 1 : 0) + (ev.geo ? 1 : 0);
      const had = spots.get(place.toLowerCase());
      if (!had || good > had.good || (good === had.good && ev.startUtc > had.last)) spots.set(place.toLowerCase(), { place: ev.place.trim(), geo: ev.geo, good, last: ev.startUtc });
    }
    const title = plainTitle(ev.title);
    const key = title.toLowerCase();
    let h = by.get(key);
    if (!h) by.set(key, (h = { title, calId: ev.calId, place: '', start: null, length: 60, todo: false, count: 0, last: 0, hand: [0, 0, 0, 0, 0, 0, 0], runs: 0, starts: new Map(), at: new Map() }));
    h.count += w;
    if (!p.master?.rule) h.hand[dow(Math.floor((ev.allDay ? ev.startUtc : utcToWall(store.zone, ev.startUtc)) / DAY_MS))]++;
    if (place) h.at.set(place, (h.at.get(place) ?? 0) + 1);
    const min = ev.allDay ? -1 : wallMinutes(utcToWall(store.zone, ev.startUtc));
    h.starts.set(min, (h.starts.get(min) ?? 0) + w);
    const last = lastOf(ev);
    if (ev.rule) h.runs = Math.max(h.runs, last);
    if (last >= h.last) {
      h.last = last;
      h.calId = ev.calId;
      h.todo = ev.allDay && !!todoState(ev.title);
      if (!ev.allDay) h.length = Math.max(5, Math.round((ev.endUtc - ev.startUtc) / 60_000));
    }
  }
  const top = <K>(m: Map<K, number>): K | undefined => [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
  const list = [...by.values()].map((h) => {
    const s = top(h.starts) ?? -1;
    return { title: h.title, calId: h.calId, place: top(h.at) ?? '', start: s < 0 ? null : s, length: h.length, todo: h.todo, count: h.count, last: h.last, hand: h.hand, runs: h.runs };
  });
  cache = { store, version: v, list, places: [...places].sort((a, b) => b[1] - a[1]).map(([p]) => p), spots };
  return cache;
}

const PER_YEAR = { DAILY: 365, WEEKLY: 52, MONTHLY: 12, YEARLY: 1 };
/** How often something happens in a year; a weekly habit counts for what it is. */
function weight(e: CalEvent): number {
  if (!e.rule) return 1;
  const a = PER_YEAR[e.rule.freq as keyof typeof PER_YEAR] ?? 52;
  const n = (a / (e.rule.interval || 1)) * (e.rule.freq === 'WEEKLY' ? Math.max(1, e.rule.byday.length) : 1);
  return Math.max(1, Math.min(n, e.rule.count ?? n));
}
/** The latest moment it is known to happen; far ahead for a series with no end. */
function lastOf(e: CalEvent): number {
  if (!e.rule) return e.startUtc;
  if (e.rule.until) {
    const m = /^(\d{4})(\d\d)(\d\d)/.exec(e.rule.until);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : e.startUtc;
  }
  const a = PER_YEAR[e.rule.freq as keyof typeof PER_YEAR] ?? 52;
  return e.rule.count ? e.startUtc + (e.rule.count * (e.rule.interval || 1) * 365 * DAY_MS) / a : Infinity;
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** How much something is part of life at the moment. */
const weigh = (h: Habit, now: number, count = h.count) => Math.log2(1 + count) - (h.last === Infinity ? 0 : Math.abs(now - h.last) / DAY_MS / 90);

/** What comes up most, repeating or not. */
export const often = (store: Store, now: number, n: number): Habit[] =>
  learn(store).list.filter((h) => h.count > 1 && !h.todo).sort((a, b) => weigh(b, now) - weigh(a, now)).slice(0, n);

/** With nothing typed yet: what is now and then added by hand, best of all on this weekday. */
export function offers(store: Store, day: Day, now: number, n: number): Habit[] {
  const sum = (h: Habit) => h.hand.reduce((a, x) => a + x, 0);
  const score = (h: Habit) => weigh(h, now, sum(h)) + (2 * h.hand[dow(day)]) / sum(h);
  return learn(store).list.filter((h) => sum(h) > 1 && h.runs < now && !h.todo && now - h.last < 400 * DAY_MS).sort((a, b) => score(b) - score(a)).slice(0, n);
}

/** Events whose words begin with what has been typed. */
export function suggest(store: Store, q: string, now: number, n = 4): Habit[] {
  const want = fold(q.trim());
  const score = (h: Habit) => weigh(h, now);
  if (!want) return [];
  return learn(store).list
    .map((h) => {
      const t = fold(h.title);
      const at = t.startsWith(want) ? 6 : t.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(want)) ? 3 : 0;
      return { h, s: t === want ? 0 : at && at + score(h) };
    })
    .filter((x) => x.s !== 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map((x) => x.h);
}

export function habitFor(store: Store, title: string): Habit | undefined {
  const k = title.trim().toLowerCase();
  return k ? learn(store).list.find((h) => h.title.toLowerCase() === k) : undefined;
}

export function suggestPlaces(store: Store, q: string, n = 5): string[] {
  const want = fold(q.trim());
  return learn(store).places.filter((p) => fold(p) !== want && (!want || fold(p).includes(want))).slice(0, n);
}

/** What places are called in this calendar, those that are gone to most first. */
export const placeNames = (store: Store): string[] => learn(store).places;

/** A place that has been used before, with its address and its spot on the map if they are known. */
export function whole(store: Store, name: string): Spot {
  const s = learn(store).spots.get(name.trim().toLowerCase());
  return s ? { place: s.place, geo: s.geo } : { place: name, geo: null };
}

const HOURS: [number, RegExp][] = [
  [8, /breakfast|frokost|frukost|frühstück|ontbijt|petit[ -]déjeuner|desayuno|colazione/],
  [11, /brunch/],
  [12, /lunch|lunsj|mittagessen|déjeuner/],
  [13, /pranzo/],
  [14, /almuerzo/],
  [15, /coffee|kaffe|kaffee|koffie|fika/],
  [18, /dinner|supper|middag|abendessen|avondeten|etentje/],
  [19, /drinks|party|film|movie|cinema|kino|bio|concert|konsert|konzert|dîner/],
  [20, /cena|concierto|concerto/],
].map(([h, r]) => [h as number, new RegExp(`(?<!\\p{L})(?:${(r as RegExp).source})(?!\\p{L})`, 'u')]);

/** When a meal is named without a time, the usual hour. */
export function usualHour(title: string, tag = 'en'): number | null {
  const t = title.toLowerCase();
  // Danish "frokost" is lunch.
  if (tag.startsWith('da') && /(?<!\p{L})frokost(?!\p{L})/u.test(t)) return 12 * 60;
  const hit = HOURS.find(([, r]) => r.test(t));
  return hit ? hit[0] * 60 : null;
}

export type { Day };
