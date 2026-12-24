/** Search, and the small facts worth knowing about what was found. */
import { fromDay, type Day } from './cal.ts';
import { plainTitle, type Store } from './store.ts';
import type { CalEvent, Occ } from './types.ts';
import { isSeries, occurrences, place as placeOcc } from './event.ts';

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export interface Found {
  ahead: Occ[];
  past: Occ[];
  /** The one thing nearly every hit is about, when there is one. */
  pattern: { title: string; year: number; last: Occ | null; next: Occ | null; gap: number | null } | null;
}

export function find(store: Store, q: string, today: Day, now: number): Found {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return { ahead: [], past: [], pattern: null };
  const hidden = store.hidden.value;
  const hit = new Map<string, boolean>();
  const test = (e: CalEvent): boolean => {
    const id = `${e.key}@${e.recurrenceId}`;
    let v = hit.get(id);
    if (v === undefined) {
      const text = fold(`${plainTitle(e.title)} ${e.place} ${e.notes} ${e.people.map((p) => p.name).join(' ')} ${store.calendar(e.calId)?.name ?? ''}`);
      hit.set(id, (v = words.every((w) => text.includes(w))));
    }
    return v;
  };
  const from = today - 760;
  const to = today + 400;
  const seen = new Set<string>();
  const list: Occ[] = [];
  for (const o of store.range(from, to))
    if (test(o.ev)) {
      seen.add(o.id);
      list.push(o);
    }
  // One-off events from further away still count, and so does what is left out among the days.
  const skip = store.skip.value;
  for (const { ev, p } of store.events()) {
    if (hidden.has(ev.calId) || ev.status === 'cancelled' || !test(ev)) continue;
    if (skip?.(ev)) {
      list.push(...occurrences(p, from, to, store.zone).filter((o) => o.ev === ev));
      continue;
    }
    if (p.master === ev && (ev.rule || ev.rdates.length)) continue;
    const o = placeOcc(ev, ev.startUtc, ev.endUtc, ev.recurrenceId ?? ev.startUtc, isSeries(p), store.zone);
    if (!seen.has(o.id) && (o.day < from || o.day > to)) list.push(o);
  }
  const ahead = list.filter((o) => o.end > now).sort((a, b) => a.start - b.start);
  const past = list.filter((o) => o.end <= now).sort((a, b) => b.start - a.start);

  const tally = new Map<string, Occ[]>();
  for (const o of list) {
    const k = fold(plainTitle(o.ev.title));
    if (words.every((w) => k.includes(w))) tally.set(k, [...(tally.get(k) ?? []), o]);
  }
  const top = [...tally.values()].sort((a, b) => b.length - a.length)[0];
  let pattern: Found['pattern'] = null;
  if (top && top.length > 2) {
    const before = top.filter((o) => o.end <= now).sort((a, b) => b.start - a.start);
    const after = top.filter((o) => o.start > now).sort((a, b) => a.start - b.start);
    const gaps = before.slice(0, 9).map((o, i) => (before[i + 1] ? o.day - before[i + 1].day : null)).filter((g): g is number => g !== null);
    pattern = {
      title: plainTitle(top[0].ev.title),
      year: before.filter((o) => o.day > today - 365).length,
      last: before[0] ?? null,
      next: after[0] ?? null,
      gap: gaps.length > 1 ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
    };
  }
  return { ahead, past, pattern };
}

export const yearOf = (d: Day) => fromDay(d).y;
