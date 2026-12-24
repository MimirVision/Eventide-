/**
 * What goes along with somebody from device to device: what they have chosen, the links they follow, and the calendars that are
 * only in Eventide. The server keeps it (server/bag.ts); here is what both sides mean by it, and what is done when two devices
 * have changed the same thing.
 */

/** One thing: a choice ("set:theme"), a link ("link:…"), a calendar ("cal:…"), or an event in one, by its address. Without a value it was taken out. */
export interface Thing {
  k: string;
  v: unknown;
  /** Counts up with every change of anything in the bag. */
  rev: number;
  /** When somebody changed it, ms. */
  t: number;
  /** The same of the last few changes, as the devices said it. So a device knows its own again when the answer got lost. */
  by?: number[];
}
export interface Say {
  /** The bag this device knows. After it was emptied it is another one. */
  id?: string;
  /** Asks for all that has changed after this version. */
  since?: number;
  /** What to put in. `rev` is the version it was made from, 0 for what is not there yet: anything else in its place stays. */
  put?: Thing[];
  /** Asks for these. */
  get?: string[];
  /** Turns it off, for all devices, or on again. */
  on?: boolean;
  /** Which device this is: a number it has made up, and what kind it is. */
  me?: { id: string; n: string };
  /** This device takes no part any more. */
  bye?: string;
}
/** A device that takes part. */
export interface Mate {
  n: string;
  /** When it last asked, ms. */
  at: number;
  /** It is the one that asks now. */
  me?: boolean;
}
export interface Heard {
  id: string;
  on: boolean;
  /** `things` has everything up to this version. */
  seq: number;
  more?: boolean;
  things: Thing[];
  /** The new versions of what was put in. */
  done: Record<string, number>;
  /** What is there instead, where it was not. */
  held: Thing[];
  /** Events of a calendar that is not there. */
  lost: string[];
  /** Who takes part: first the one that asks, then the one that was last here. For those who say who they are. */
  with?: Mate[];
}

type Dict = Record<string, unknown>;
const isDict = (x: unknown): x is Dict => !!x && typeof x === 'object' && !Array.isArray(x);
/** Written the same way whatever order it was put together in. */
export const said = (x: unknown): string => JSON.stringify(x, (_, v: unknown) => (isDict(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? '';
export const same = (a: unknown, b: unknown): boolean => a === b || said(a) === said(b);

/** What tells the entries of a list apart: people and sets have a name of their own. */
const nameOf = (x: unknown): string => (typeof x === 'string' ? x : isDict(x) && typeof x.name === 'string' ? x.name : said(x)).toLowerCase();
/** What says the same twice is there once. */
const byName = (l: unknown[]): Dict => Object.fromEntries(l.map((x) => [nameOf(x), x]).reverse());

/**
 * Both have changed something since they last agreed. Lists and collections take over what was added and what was taken out on
 * either side; what cannot be both is as `mine` or as it was said elsewhere, whichever is newer. `whole`: its parts only make
 * sense together, as with a place and where it is.
 */
export function blend(base: unknown, mine: unknown, theirs: unknown, newer: boolean, whole = false): unknown {
  if (same(mine, theirs) || same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  if (whole) return newer ? mine : theirs;
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const all = blend(byName(Array.isArray(base) ? base : []), byName(mine), byName(theirs), newer) as Dict;
    const order = [...new Set([...theirs, ...mine].map(nameOf))];
    return order.filter((k) => k in all).map((k) => all[k]);
  }
  if (isDict(mine) && isDict(theirs)) {
    const was = isDict(base) ? base : {};
    const keys = [...new Set([...Object.keys(theirs), ...Object.keys(mine)])];
    return Object.fromEntries(keys.map((k) => [k, blend(was[k], mine[k], theirs[k], newer)]).filter(([, v]) => v !== undefined));
  }
  return newer ? mine : theirs;
}
