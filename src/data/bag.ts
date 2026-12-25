/**
 * What goes along from device to device: the settings, the links to other calendars, and the calendars that are only in Eventide.
 *
 * It belongs to the iCloud account, so signing in is all it takes to have it on another device. The server keeps it (server/bag.ts)
 * and counts the versions. This device remembers what it last saw there, and so knows what was changed here and what elsewhere.
 * Nothing is taken out because it is missing here: only what somebody removed by hand is (`gone`).
 */
import { computed, signal } from '@preact/signals';
import { blend, same, type Heard, type Mate, type Say, type Thing } from '../core/bag.ts';
import type { Remote } from '../core/caldav.ts';
import { BORN } from '../core/cards.ts';
import { mark } from '../core/news.ts';
import type { Calendar, Resource } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { DEFAULTS, local, say, set, settings, SHARED, type Settings } from '../state.ts';
import { account, behind, house } from './account.ts';
import { myself } from './bell.ts';
import { api, bodyOf, isJson, small, Trouble, type Answer, type Fetched } from './dav.ts';
import type { CalendarRow } from './db.ts';
import { kind } from './device.ts';

const KEY = 'eventide.bag';
interface Known {
  /** Whose it is: the folder of the account. */
  home: string;
  /** Which bag. Empty: this device has not asked yet. */
  id: string;
  /** Turned off, on whichever device, it is off for all. */
  on: boolean;
  /** All that was in it when this device came along is here. */
  met: boolean;
  /** So is every change up to this version. */
  since: number;
  /** The settings that Eventide knew of here, as a mark. */
  of?: string;
  /** Everything but the events, as it was there the last time. */
  has: Record<string, { v: unknown; rev: number }>;
  /** When a setting was last changed here, ms. */
  late: Record<string, number>;
  /** Settings that were sent, and no answer came: they may be there or not. */
  sent: Record<string, { v: unknown; t: number }[]>;
  /** Removed here by hand, and the server has not heard of it yet. */
  gone: string[];
  /** What was chosen here before this device took over what the others had, and when that was. */
  before?: { at: number; was: Partial<Settings> };
  /** The devices that take part, as the server last said. */
  with?: Mate[];
}
const KNOWS = mark(SHARED.join());
const NEW: Known = { home: '', id: '', on: true, met: false, since: 0, has: {}, late: {}, sent: {}, gone: [] };
export const known = signal<Known>(local.get<Known>(KEY) ?? NEW);
if (typeof window !== 'undefined') addEventListener('storage', (e) => void (e.key === KEY && (known.value = local.get<Known>(KEY) ?? NEW)));
/** Another window may have written in the meantime, so what is stored is what counts. */
const read = (): Known => local.get<Known>(KEY) ?? known.peek();
const keep = (p: Partial<Known>): void => {
  known.value = { ...read(), ...p };
  local.set(KEY, known.value);
};
const there = (key: string): boolean => (read().has[key]?.v ?? null) !== null;

const shared = (k: Known, home: string | undefined): boolean => !!home && k.home === home && !!k.id && k.on;
/** Whether settings, links and own calendars are the same on every device. */
export const together = computed(() => shared(known.value, account.value?.home));
/** The same at this very moment: another window may have found out just now. */
export const joined = (): boolean => shared(read(), account.peek()?.home);
/** Whether they could be: somebody has signed in, and the server can keep things. One that has not managed to yet can, too. */
export const possible = computed(() => !!account.value && (house.value?.bag ?? (!!known.value.id || !!behind.value)));

/** Whether this is the address of a calendar of Eventide's own, or of an event in one. */
export const isOwn = (href: string): boolean => /^\/(?:own|file)-/.test(href);
/** Whether the server has this own calendar, so that events can go into it. */
export const holds = (calId: string): boolean => there(`cal:${calId}`);
const nameOf = ({ id, source }: Calendar): string | null => (source === 'feed' ? `link:${id}` : source === 'birthdays' ? 'born' : source === 'local' ? `cal:${id}` : null);

/** While settings are put in place from elsewhere, nobody has chosen anything here. */
let quiet = false;
function settle(p: Partial<Settings>): void {
  quiet = true;
  set(p);
  quiet = false;
}
/** Something was chosen here. Says whether any of it goes along. */
export function noted(was: Settings, now: Settings): boolean {
  const changed = quiet || !account.peek() ? [] : SHARED.filter((f) => !same(was[f], now[f]));
  if (changed.length) keep({ late: { ...read().late, ...Object.fromEntries(changed.map((f) => [f, Date.now()])) } });
  return changed.length > 0 && joined();
}
/** For some days one can go back to that. */
export const former = computed(() => (known.value.before && Date.now() - known.value.before.at < 7 * 86_400_000 ? known.value.before.was : null));
export function goBack(): void {
  const was = former.peek();
  if (!was) return;
  set(was);
  keep({ before: undefined });
  say(tr`The settings from here apply from now on`);
}

const drop = (key: string): void => keep({ gone: [...new Set([...read().gone, key])] });
/** Removed by hand, so it goes everywhere. */
export function removed(cal: Calendar): void {
  const key = nameOf(cal);
  if (key && joined()) drop(key);
}
/** Everything is to be asked for once more. */
export const anew = (): void => keep({ since: 0, of: KNOWS });
/** On signing out. What belongs to the account is there again with the next sign-in, and nobody else should find it here. */
export function part(): void {
  const { id, on } = read();
  if (id && on) settle(Object.fromEntries(SHARED.map((f) => [f, DEFAULTS[f]])));
  known.value = NEW;
  local.drop(KEY);
}

// ---------------------------------------------------------------- asking the server

async function call(m: Say): Promise<Heard> {
  const body = JSON.stringify({ id: read().id, ...m });
  const r = await api('bag', { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: small(body) });
  if (!r.ok || !isJson(r)) throw new Trouble('server', `Something other than your Eventide server answered at this address (${r.status}).`, r.status);
  return JSON.parse(await bodyOf(r)) as Heard;
}
/** The same for a question in between. If it is another bag by now, everything has to be compared first. */
async function ask(m: Say): Promise<Heard> {
  const r = await call(m);
  if (r.id !== read().id || !r.on) throw new Trouble('busy', 'Your server is busy. Try again in a moment.');
  return r;
}
/** Saves an event of an own calendar, or takes it out, and answers as the calendar server would. 410: this very change was there already, and the event was deleted since. */
export async function putOwn(href: string, ics: string | null, etag?: string, t = Date.now()): Promise<Answer> {
  const r = await ask({ put: [{ k: href, v: ics, rev: Number(etag) || 0, t }] });
  if (href in r.done) return { status: 204, etag: String(r.done[href]), text: '' };
  const [now] = r.held;
  return { status: !now ? 404 : now.v === null && now.by?.includes(t) ? 410 : 412, text: '' };
}
const remote = ({ k, v, rev, by }: Thing): Remote => ({ href: k, etag: String(rev), ics: v as string, edits: by });
export async function fetchOwn(hrefs: string[]): Promise<Fetched> {
  const got = (await ask({ get: hrefs })).things.filter((x) => x.v !== null).map(remote);
  return { got, gone: hrefs.filter((h) => !got.some((g) => g.href === h)), unclear: [] };
}

// ---------------------------------------------------------------- keeping in step

/** What can be done with the calendars on this device (icloud.ts). */
export interface Hands {
  rows: Map<string, CalendarRow>;
  /** A link comes from another device, or an own calendar that is still empty. */
  bring(row: CalendarRow): Promise<void>;
  /** The birthdays are wanted. */
  born(): Promise<void>;
  /** It was removed on another device. */
  away(id: string): Promise<void>;
  /** This link goes by another name from now on: another device had it first. */
  adopt(from: string, to: CalendarRow): Promise<void>;
  /** They are one and the same own calendar: what is only in the first goes into the second. */
  join(from: string, to: string): Promise<void>;
  /** The events of an own calendar, and those of them that were never sent. */
  all(id: string): Resource[];
  fresh(id: string): Resource[];
  /** Some have arrived there, as they were when they were sent. */
  sent(id: string, list: Remote[]): Promise<void>;
  /** Some were changed on another device. */
  events(id: string, got: Remote[], gone: string[]): Promise<void>;
  /** What was said about the versions of its events holds no longer. */
  unmark(row: CalendarRow): Promise<void>;
  save(row: CalendarRow): Promise<void>;
  /** Names and colours have to be put on again. */
  dress(): void;
}
/** What was different on the other devices when this one came along, for the person to know. */
export interface Arrived {
  calendars: string[];
  /** What was chosen here, and is not so any more. */
  before: Partial<Settings>;
}

/** So many characters of events go with one request. */
const LOAD = 300_000;
/** The server would not have these. */
const never = new Set<string>();
interface Card {
  url?: string;
  name: string;
  color: string;
  order: number;
}
const card = ({ url, name, color, order }: CalendarRow): Card => ({ ...(url && { url }), name, color, order });

/** Whether a setting is another one here than it was there the last time. */
const differs = (f: keyof Settings, has: Known['has']): boolean => !same(settings.peek()[f], has[`set:${f}`] ? has[`set:${f}`].v : DEFAULTS[f]);
/** For what is made once: the same number each time it is sent, so that the server knows whether it was there before (`by`). */
const always = (what: string): number => parseInt(mark(what), 36);
/** What is different here from what the server has. `cal`: the calendar whose events are among it. */
function pack(h: Hands): { put: Thing[]; cal?: CalendarRow } {
  const { has, late, sent, gone } = read();
  const put: Thing[] = [];
  const add = (k: string, v: unknown, t = Date.now()) => void (never.has(k) || put.push({ k, v, rev: has[k]?.rev ?? 0, t }));
  for (const k of gone) add(k, null);
  for (const f of SHARED) {
    if (differs(f, has) || sent[`set:${f}`]) add(`set:${f}`, settings.peek()[f], late[f]);
  }
  let cal: CalendarRow | undefined;
  for (const row of h.rows.values()) {
    const k = nameOf(row);
    if (!k || row.alone || gone.includes(k)) continue;
    if (has[k]?.v === null && k !== 'born') continue; // removed on another device, and in a moment here
    if (!has[k]?.v) add(k, k === 'born' ? true : card(row), k === 'born' ? undefined : always(k));
    if (row.source !== 'local' || cal) continue;
    let size = 0;
    for (const { href, ics } of h.fresh(row.id)) {
      if (never.has(href)) continue;
      if (size && size + ics.length > LOAD) break;
      size += ics.length;
      add(href, ics, always(href + ics));
      cal = row;
    }
  }
  return { put, cal };
}

const LISTS: ReadonlySet<string> = new Set(SHARED.filter((f) => Array.isArray(DEFAULTS[f]) || f === 'looks' || f === 'told'));
const fits = (v: unknown, usual: unknown) => v === null || usual === null || (typeof v === typeof usual && Array.isArray(v) === Array.isArray(usual));
/**
 * Takes over what was chosen on other devices, and gives back what was chosen here instead. When this device has only just come
 * along, what they agree on already counts for more than what it brings.
 */
function takeSettings(things: Thing[], first: boolean): Partial<Settings> {
  const { late, sent } = read();
  const has = { ...read().has };
  const patch: Record<string, unknown> = {};
  const before: Record<string, unknown> = {};
  for (const { k, v, rev, t, by } of things) {
    const f = k.slice(4) as keyof Settings;
    if (!k.startsWith('set:') || !SHARED.includes(f) || has[k]?.rev === rev) continue;
    const [mine, usual, had] = [settings.peek()[f], DEFAULTS[f], has[k]];
    if (!rev) {
      delete has[k]; // it is not there at all
      continue;
    }
    const odd = !fits(v, usual); // written by an Eventide that knows more than this one
    has[k] = { v: odd ? mine : v, rev };
    if (odd) continue;
    const single = !LISTS.has(f);
    // Something from here was there already, and only the answer got lost. Then what is different here was chosen after that.
    const own = sent[k]?.findLast((x) => by?.includes(x.t));
    const now = blend(own ? own.v : had ? had.v : usual, mine, v, (late[f] ?? 0) > t, single);
    if (same(now, mine)) continue;
    patch[f] = now;
    if (first && single && !same(mine, usual)) before[f] = mine;
  }
  if (Object.keys(before).length) keep({ before: { at: Date.now(), was: { ...former.peek(), ...before } } });
  if (Object.keys(patch).length) settle(patch as Partial<Settings>);
  keep({ has, late: Object.fromEntries(Object.entries(read().late).filter(([f]) => differs(f as keyof Settings, has))) });
  return before as Partial<Settings>;
}

/** Everywhere in the settings, one calendar takes the place of another. */
function rename(from: string, to: string): void {
  const swap = (x: unknown): unknown => {
    if (x === from) return to;
    if (Array.isArray(x)) return [...new Set(x.map(swap))];
    if (!x || typeof x !== 'object') return x;
    return Object.fromEntries(Object.entries(x).flatMap(([k, v]): [string, unknown][] => (k !== from ? [[k, swap(v)]] : to in x ? [] : [[to, swap(v)]])));
  };
  const now = swap(settings.peek()) as Settings;
  if (!same(now, settings.peek())) set(now);
}

/** Brings the calendars here in line with those in the bag. `just`: what was heard a moment ago. */
async function takeCalendars(h: Hands, just: Set<string>): Promise<{ came: string[]; more: boolean }> {
  const came: string[] = [];
  let more = false;
  const { has, id: bag } = read();
  for (const [k, { v, rev }] of Object.entries(has)) {
    if (k.startsWith('set:') || read().gone.includes(k)) continue;
    const id = k === 'born' ? BORN : k.slice(k.indexOf(':') + 1);
    const row = h.rows.get(id);
    if (row?.alone) continue;
    if (v === null) {
      if (row) await h.away(id);
      continue;
    }
    if (row) {
      if (row.source === 'local' && row.token !== bag) await h.save(Object.assign(row, { token: bag }));
      continue;
    }
    if (k === 'born') {
      await h.born();
      continue;
    }
    const { url, name, color, order } = v as Card;
    const fresh: CalendarRow = { id, key: id, name, color, order, source: url ? 'feed' : 'local', readOnly: !!url, shared: false, ...(url ? { url } : { token: bag }) };
    // The same link was added on two devices. The one that was in the bag first stays.
    const twin = url && [...h.rows.values()].find((r) => r.source === 'feed' && r.url === url);
    if (twin) {
      const its = has[`link:${twin.id}`];
      const both = !!its && its.v !== null;
      if (both) drop(its.rev < rev ? k : `link:${twin.id}`);
      if (both && its.rev < rev) continue;
      rename(twin.id, id);
      await h.adopt(twin.id, fresh);
      continue;
    }
    await h.bring(fresh);
    came.push(settings.peek().looks[id]?.name || name);
    // It was heard of long ago, and so were the events in it.
    if (!url && !just.has(k)) more = true;
  }
  return { came, more };
}

/** The same file may have been opened on two devices, before they knew of each other. Something in it may have been changed since. Says what they are called. */
async function twins(h: Hands): Promise<string[]> {
  const own = [...h.rows.values()].filter((r) => r.source === 'local' && !r.alone);
  const inside = (r: CalendarRow) => new Map(h.all(r.id).map((x) => [x.href.slice(r.id.length + 1), x.ics]));
  const both: string[] = [];
  for (const a of own.filter((r) => !there(`cal:${r.id}`))) {
    const mine = inside(a);
    const b = own.find((r) => r.name === a.name && there(`cal:${r.id}`) && [...inside(r)].some(([at, ics]) => mine.get(at) === ics));
    if (!b) continue;
    rename(a.id, b.id);
    await h.join(a.id, b.id);
    both.push(b.name);
  }
  return both;
}

/** It is another bag, or there is none any more: what was known of the versions means nothing now. */
async function renew(h: Hands, { id, on }: Heard): Promise<void> {
  for (const row of [...h.rows.values()]) if (row.source === 'local' && row.token && (!on || row.token !== id)) await h.unmark(row);
  // What was chosen since the sign-in is newer than anything in a bag that this device has only just found.
  keep({ id, on, met: false, since: 0, has: {}, late: read().id ? {} : read().late, sent: {}, gone: [] });
}
/** For all devices. Off, the server keeps nothing any more, and each device goes on with what it has. */
export const turn = async (h: Hands, on: boolean): Promise<void> => renew(h, await call({ on }));

/** Compares this device with the bag, in both directions. `whole`: with everything in it, in case something was missed. */
export async function exchange(h: Hands, whole = false): Promise<Arrived | null> {
  const home = account.peek()?.home;
  if (!home || house.peek()?.bag === false) return null;
  if (read().home !== home) keep({ ...NEW, home, late: read().home ? {} : read().late });
  // After an update there may be settings that were passed by until now, as nothing was known of them.
  if (whole || read().of !== KNOWS) anew();
  const arrived: Arrived = { calendars: [], before: {} };
  for (let idle = 0, n = 0; idle < 3 && n < 300; n++) {
    const { id, on, met, since } = read();
    // At first it only listens: what is there already need not be put in once more.
    const { put, cal }: ReturnType<typeof pack> = met && on ? pack(h) : { put: [] };
    let r: Heard;
    const choices = put.filter((x) => x.k.startsWith('set:'));
    if (choices.length && navigator.onLine) {
      const was = read().sent;
      keep({ sent: { ...was, ...Object.fromEntries(choices.map(({ k, v, t }) => [k, [...(was[k] ?? []).filter((x) => x.t !== t), { v, t }].slice(-8)])) } });
    }
    try {
      r = await call({ since, me: { id: myself(), n: kind() }, ...(put.length && { put }) });
    } catch (e) {
      if (!(e instanceof Trouble) || e.status !== 413 || !cal) throw e;
      // Too much to have on every device. It stays on this one, and the rest goes on.
      await h.unmark(cal);
      await h.save(Object.assign(cal, { alone: true }));
      if (there(`cal:${cal.id}`)) drop(`cal:${cal.id}`);
      continue;
    }
    if (account.peek()?.home !== home) return null; // signed out in the meantime
    if (r.id !== id || r.on !== on) await renew(h, r);
    if (!same(read().with, r.with)) keep({ with: r.with });
    if (!r.on) return null;
    const first = !read().met;
    idle = r.things.length || Object.keys(r.done).length ? 0 : idle + 1;

    // What has arrived there, and what is there now.
    const has = { ...read().has };
    const up: Remote[] = [];
    for (const { k, v } of put) {
      if (!(k in r.done)) continue;
      if (k.startsWith('/')) up.push({ href: k, etag: String(r.done[k]), ics: v as string });
      else has[k] = { v, rev: r.done[k] };
    }
    for (const k of r.lost) never.add(k);
    const things = [...r.things, ...r.held];
    for (const x of things) if (!/^(?:set:|\/)/.test(x.k) && (r.held.includes(x) || (has[x.k]?.rev ?? -1) < x.rev)) has[x.k] = { v: x.v, rev: x.rev };
    keep({ has, gone: read().gone.filter((k) => (has[k]?.v ?? null) !== null) });
    if (up.length) await h.sent(cal!.id, up);

    // The settings first: they know what the calendars are called here.
    Object.assign(arrived.before, takeSettings(things, first));
    if (choices.length) keep({ sent: Object.fromEntries(Object.entries(read().sent).filter(([k]) => !choices.some((x) => x.k === k))) });
    const { came, more } = await takeCalendars(h, new Set(things.map((x) => x.k)));
    arrived.calendars.push(...came);
    const events = new Map<string, Thing[]>();
    for (const x of things) {
      const cal = /^\/([^/]+)\//.exec(x.k)?.[1];
      if (cal && h.rows.has(cal)) events.set(cal, [...(events.get(cal) ?? []), x]);
    }
    for (const [cal, list] of events) await h.events(cal, list.filter((x) => x.v !== null).map(remote), list.filter((x) => x.v === null).map((x) => x.k));
    if (things.some((x) => x.k === 'set:looks')) h.dress();
    // Only now, when all of it is stored here.
    keep({ since: more ? 0 : r.seq });
    if (more || r.more) continue;
    if (first) {
      const both = await twins(h);
      arrived.calendars = arrived.calendars.filter((x) => !both.includes(x));
      keep({ met: true });
    }
    if (!pack(h).put.length) return arrived;
  }
  return arrived;
}
