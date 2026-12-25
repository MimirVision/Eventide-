/** Driving to where something is: from where one may set out, and what is made of the time it takes. */
import { dow, type Day } from './cal.ts';
import { plainTitle, todoState, type Store } from './store.ts';
import type { Occ } from './types.ts';

export type Point = [number, number];
/** A place somebody often sets out from. */
export interface Base {
  place: string;
  at: Point;
}
export interface Start {
  from: 'home' | 'work' | 'before';
  at: Point;
  /** What it is called, for the place of what comes before. */
  name: string;
  /** Hardly anybody sets out from there at that hour: from work on a Sunday. */
  odd?: boolean;
}

/** As the crow flies, m. */
export function apart([a, b]: Point, [c, d]: Point): number {
  const r = Math.PI / 180;
  const h = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Nobody takes the car for less, and few for more. */
const NEAR = 400;
const FAR = 700_000;
/** When one sets out from work rather than from home, on a working day, and until when one still may. */
const OFFICE = [9 * 60, 16 * 60 + 30, 19 * 60];
/** So long after something else one may come from there. */
const PAUSE = 120;

/** What one may be coming from: the last thing that day with a place on the map that ended shortly before. */
export function before(store: Store, day: Day, min: number, not?: string): Occ | null {
  let last: Occ | null = null;
  for (const o of store.day(day)) {
    if (o.allDay || !o.ev.geo || o.ev.key === not || o.ev.free || todoState(o.ev.title) || o.endDay !== day || o.endMin > min || o.endMin < min - PAUSE) continue;
    if (!last || o.endMin > last.endMin) last = o;
  }
  return last;
}

/** From where somebody may drive to something that begins then, the likeliest first. `off`: nobody is at work that day. */
export function starts(to: Point, day: Day, min: number, { home, work, off = false }: { home: Base | null; work: Base | null; off?: boolean }, prior?: Occ | null): Start[] {
  const all: Start[] = [];
  const add = (s: Start | null) => {
    if (!s || all.some((x) => apart(x.at, s.at) < NEAR)) return;
    const m = apart(s.at, to);
    if (m >= NEAR && m <= FAR) all.push(s);
  };
  const there = !off && dow(day) < 5 && min >= OFFICE[0] && min <= OFFICE[2];
  const usual: (Start | null)[] = [home && { from: 'home', at: home.at, name: '' }, work && { from: 'work', at: work.at, name: '', odd: !there }];
  const [first, second] = (there && min <= OFFICE[1] ? usual.reverse() : usual).filter(Boolean);
  add(first);
  add(prior?.ev.geo ? { from: 'before', at: prior.ev.geo, name: prior.ev.place.split('\n')[0].split(',')[0].trim() || plainTitle(prior.ev.title) } : null);
  add(second);
  return all;
}

/** In minutes, up to the next five: one has to get to the car, too. Null for what is round the corner, or a journey. */
export const minutes = (secs: number | undefined): number | null => (secs === undefined || secs < 120 || secs > 8 * 3600 ? null : Math.ceil(secs / 300) * 5);
/** For the sample, where nobody can be asked: with a little more than the straight line, slower in town than between towns. */
export const roughly = (from: Point, to: Point): number => {
  const m = apart(from, to) * 1.35;
  return 120 + Math.min(m, 12_000) / 9 + Math.max(0, m - 12_000) / 19;
};
