/** Learns from the calendar itself: what usually happens, when, where and for how long. */
import { DAY_MS, type Day } from './cal.ts';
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
}

let cache: { store: Store; version: number; list: Habit[]; places: string[] } | null = null;

function learn(store: Store): { list: Habit[]; places: string[] } {
  const v = store.version.peek();
  if (cache?.store === store && cache.version === v) return cache;
  const by = new Map<string, Habit & { starts: Map<number, number>; at: Map<string, number> }>();
  const places = new Map<string, number>();
  for (const { ev } of store.events()) {
    const cal = store.calendar(ev.calId);
    if (!cal || cal.readOnly || cal.source === 'birthdays') continue;
    const place = ev.place.split('\n')[0].trim();
    const w = weight(ev);
    if (place && !/^https?:/.test(place)) places.set(place, (places.get(place) ?? 0) + w);
    const title = plainTitle(ev.title);
    const key = title.toLowerCase();
    let h = by.get(key);
    if (!h) by.set(key, (h = { title, calId: ev.calId, place: '', start: null, length: 60, todo: false, count: 0, last: 0, starts: new Map(), at: new Map() }));
    h.count += w;
    if (place) h.at.set(place, (h.at.get(place) ?? 0) + 1);
    const min = ev.allDay ? -1 : wallMinutes(utcToWall(store.zone, ev.startUtc));
    h.starts.set(min, (h.starts.get(min) ?? 0) + w);
    const last = lastOf(ev);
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
    return { title: h.title, calId: h.calId, place: top(h.at) ?? '', start: s < 0 ? null : s, length: h.length, todo: h.todo, count: h.count, last: h.last };
  });
  cache = { store, version: v, list, places: [...places].sort((a, b) => b[1] - a[1]).map(([p]) => p) };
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

/** Past events whose words begin with what has been typed. */
export function suggest(store: Store, q: string, now: number, n = 4): Habit[] {
  const { list } = learn(store);
  const want = fold(q.trim());
  const score = (h: Habit) => Math.log2(1 + h.count) - (h.last === Infinity ? 0 : Math.abs(now - h.last) / DAY_MS / 90);
  if (!want) return [...list].filter((h) => h.count > 1 && !h.todo).sort((a, b) => score(b) - score(a)).slice(0, n);
  return list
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

/** When a meal is named without a time, the usual hour. */
export function usualHour(title: string): number | null {
  const t = title.toLowerCase();
  if (/\b(breakfast|frokost|frukost|frühstück)\b/.test(t)) return 8 * 60;
  if (/\bbrunch\b/.test(t)) return 11 * 60;
  if (/\b(lunch|lunsj|mittagessen)\b/.test(t)) return 12 * 60;
  if (/\b(dinner|supper|middag|abendessen)\b/.test(t)) return 18 * 60;
  if (/\b(coffee|kaffe|kaffee)\b/.test(t)) return 15 * 60;
  if (/\b(drinks|party|film|movie|kino|concert|konsert)\b/.test(t)) return 19 * 60;
  return null;
}

export type { Day };
