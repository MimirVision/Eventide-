/** Calendars on this device: the sample, imported files, and the kept copy of what a server holds. */
import { batch, effect, signal, untracked } from '@preact/signals';
import { joinIcs, splitIcs, type Opened } from '../core/bundle.ts';
import type { Change } from '../core/event.ts';
import { decodeIcs } from '../core/ics.ts';
import { resKey, type Calendar, type Resource } from '../core/types.ts';
import { lang, tr } from '../core/words.ts';
import { layers, local, mode, outbox, PREVIEW, say, set, settings, store, today, zone } from '../state.ts';
import { account, LEAVING, type Account } from './account.ts';
import { part } from './bag.ts';
import { db, later, type CalendarRow, type Queued } from './db.ts';
import { DEMO_FAMILY, DEMO_FRIENDS, demoCalendars, demoHome, demoNews, demoResources } from './demo.ts';
import { close, journal, look, open, spread } from './journal.ts';

export const COLORS = ['#ff6b5e', '#ff9234', '#ffb02e', '#e6c229', '#7bc043', '#2fb58f', '#22b8cf', '#3f9bf2', '#5b7cfa', '#9b6df2', '#d65db1', '#f2679b', '#a07855', '#8a97a6'];

/** One that no calendar has yet. */
export const freshColor = (): string => {
  const used = new Set(store.calendars.value.map((c) => c.color.toLowerCase()));
  return [7, 4, 1, 9, 5, 0, 11, 6, 3, 8, 10, 2, 12, 13].map((i) => COLORS[i]).find((c) => !used.has(c)) ?? COLORS[store.calendars.value.length % COLORS.length];
};

/** Own names and colours win over what the server says, in Eventide only. */
export function dressed(c: Calendar): Calendar {
  const { looks, locked } = settings.peek();
  const l = looks[c.id];
  const own = locked.includes(c.id) && !c.readOnly ? { readOnly: true, locked: true } : {};
  return { ...c, ...own, ...(l && { name: l.name || c.name, color: l.color || c.color }) };
}
/** Only to look at from here, or to be changed again. Edits made before that still go out. */
export function lock(ids: string[], on: boolean): void {
  set({ locked: [...settings.value.locked.filter((x) => !ids.includes(x)), ...(on ? ids : [])] });
  store.calendars.value = store.calendars.value.map((c) => (!ids.includes(c.id) || (c.readOnly && !c.locked) ? c : { ...c, readOnly: on, locked: on }));
  tell('anew');
}
export function dress(id: string, look: { name?: string; color?: string }): void {
  set({ looks: { ...settings.value.looks, [id]: { ...settings.value.looks[id], ...look } } });
  store.calendars.value = store.calendars.value.map((c) => (c.id === id ? { ...c, ...Object.fromEntries(Object.entries(look).filter(([, v]) => v)) } : c));
  tell('anew');
}

/** What the settings remember about someone's calendars. */
const BLANK = { hidden: [], defaultCal: null, home: null, work: null, looks: {}, locked: [], friends: [], family: [], sets: [], set: null, told: {}, quiet: [] };

export function showSample(): void {
  batch(() => {
    store.reset(demoCalendars().map(dressed), demoResources(today.peek(), zone.peek().id));
    mode.value = 'sample';
    if (PREVIEW && !settings.peek().home) set({ home: demoHome(zone.peek().id) });
    journal.value = demoNews(store.resources(), today.peek(), zone.peek(), Date.now());
    if (!settings.peek().friends.length) set({ friends: DEMO_FRIENDS });
    if (!settings.peek().family.length) set({ family: DEMO_FAMILY });
  });
}

/** Leaves the sample behind the first time something real arrives. */
export function begin(): void {
  if (mode.peek() !== 'sample') return;
  batch(() => {
    store.reset([], []);
    close();
    look();
    const { friends, family } = settings.peek();
    set({
      ...BLANK,
      friends: friends.every((f) => DEMO_FRIENDS.some((d) => d.name === f.name)) ? [] : friends,
      family: family.filter((n) => !DEMO_FAMILY.includes(n)),
    });
    mode.value = 'local';
  });
}

/** What one open window tells the others: events that changed or went, edits that wait to be sent, and edits that got there. */
export interface News {
  put?: Resource[];
  gone?: string[];
  wait?: Queued[];
  done?: { key: string; rev?: number }[];
  /** Something was added to the journal. */
  noted?: boolean;
}
/** What also has to reach a server: edits, and calendars that were made here or removed by hand. It is icloud.ts that fills this in; the preview goes without. */
export const relay: { queue?: (c: Change[], before: Change[]) => void; heard?: (n: News) => void; made?: () => void; removed?: (id: string) => void } = {};

/** When calendars come or go, the others start over: 'anew'. */
let others: BroadcastChannel | undefined;
export const tell = (news: News | 'anew'): void => void others?.postMessage(news);
function listen(): void {
  if (PREVIEW || typeof BroadcastChannel === 'undefined') return;
  const stale = signal(false);
  others = new BroadcastChannel('eventide');
  others.onmessage = ({ data }: MessageEvent<News | 'anew'>) => {
    if (data === 'anew') stale.value = true;
    else if (mode.peek() !== 'sample') {
      if (data.noted) later(open());
      batch(() => {
        store.remove((data.gone ?? []).filter((k) => store.resource(k)));
        store.add((data.put ?? []).filter((r) => store.calendar(r.calId) && store.resource(resKey(r.calId, r.href))?.ics !== r.ics));
        relay.heard?.(data);
      });
    }
  };
  effect(() => void (stale.value && !layers.value.length && location.reload())); // not under someone's hands
}

/** Keeps a copy of every edit on the device, then passes it on. */
function keep(changes: Change[], before: Change[]): void {
  if (mode.peek() === 'sample') return;
  const gone = changes.filter((c) => c.ics === null).map((c) => resKey(c.calId, c.href));
  const kept = changes.filter((c) => c.ics !== null).map((c) => store.resource(resKey(c.calId, c.href)) ?? { calId: c.calId, href: c.href, ics: c.ics! });
  // The queue first: after a sudden stop it is what tells an unsent edit from an old copy.
  relay.queue?.(changes, before);
  tell({ put: kept, gone });
  Promise.all([db.deleteResources(gone), db.putResources(kept)]).catch(() => say(tr`This device could not keep that change. Its storage may be full`, undefined, 6500));
}

/** Reads what is on this device. `ready` hears of it before anything is shown. */
export async function boot(ready?: (rows: CalendarRow[], waiting: Queued[]) => void): Promise<void> {
  let cals: CalendarRow[] = [];
  let res: Resource[] = [];
  let waiting: Queued[] = [];
  let acc: Account | undefined;
  let cut = false;
  try {
    // Signed out, but closed before everything was gone: that comes first, so that nothing of it is shown again.
    if (local.get<boolean>(LEAVING)) {
      part();
      cut = (await db.leave()).any;
    }
    [cals, res, waiting, acc] = await Promise.all([db.calendars(), db.resources(), db.queue(), db.meta<Account>('account')]);
    // Left over from a calendar that is gone, or another window is in the middle of making one.
    const have = new Set(cals.map((c) => c.id));
    const lone = res.filter((r) => !have.has(r.calId));
    if (lone.length) setTimeout(() => later(tidy(lone)), 10_000);
    res = res.filter((r) => have.has(r.calId));
  } catch {
    /* storage is blocked: start clean */
  }
  outbox.push = keep;
  spread.tell = () => tell({ noted: true });
  listen();
  outbox.collection = (id) => {
    const c = store.calendar(id);
    return c?.source === 'icloud' && c.url ? c.url : `/${id}/`;
  };
  batch(() => {
    if (!cals.length && !acc) {
      if (cut) set(BLANK);
      showSample();
    } else {
      store.reset(sortCals(cals).map(dressed), res);
      account.value = acc ?? null;
      mode.value = acc ? 'icloud' : 'local';
    }
    ready?.(cals, waiting);
  });
  if (mode.peek() !== 'sample') await open();
  // The sample speaks the language of the app, also when that is changed.
  let spoken = lang.peek();
  effect(() => {
    if (lang.value === spoken) return;
    spoken = lang.value;
    if (mode.peek() === 'sample') untracked(showSample);
  });
}

/** Takes out events that belonged to no calendar when the app was opened, and still do not. */
async function tidy(lone: Resource[]): Promise<void> {
  const have = new Set((await db.calendars()).map((c) => c.id));
  await db.deleteResources(lone.filter((r) => !have.has(r.calId)).map((r) => resKey(r.calId, r.href)));
}

export const sortCals = <T extends Calendar>(c: T[]): T[] => [...c].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

/** Adds or refreshes a calendar and its events. */
export async function putCalendar(c: Calendar, resources: Resource[], extra: Partial<CalendarRow> = {}): Promise<void> {
  begin();
  batch(() => {
    store.calendars.value = sortCals([...store.calendars.value.filter((x) => x.id !== c.id), dressed(c)]);
    const want = new Set(resources.map((r) => resKey(r.calId, r.href)));
    store.remove(store.resources().filter((r) => r.calId === c.id && !want.has(resKey(r.calId, r.href))).map((r) => resKey(r.calId, r.href)));
    store.add(resources);
  });
  const old = (await db.resources()).filter((r) => r.calId === c.id).map((r) => resKey(r.calId, r.href));
  const now = new Set(resources.map((r) => resKey(r.calId, r.href)));
  await db.deleteResources(old.filter((k) => !now.has(k)));
  await db.putResources(resources);
  await db.putCalendars([{ ...c, ...extra }]);
  if (!store.calendar(c.id)) await db.deleteCalendar(c.id, [...now]); // removed while it was being stored
  else if (c.source === 'local') relay.made?.(); // not before all of it is there: a large file takes a while
}

/** Two devices may make a calendar at the same moment. */
export const freshId = (kind: 'own' | 'file' | 'feed'): string => `${kind}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export interface Imported {
  name: string;
  count: number;
  skipped: number;
}
/** What is in a calendar file, before anything is done with it. */
export interface Found extends Opened {
  /** The calendar it becomes, if it becomes one. */
  id: string;
  file: string;
}
export const isCalendarFile = (f: File): boolean => /\.(ics|ical|ifb|icalendar)$/i.test(f.name) || /^text\/(x-v)?calendar/i.test(f.type);

/** All are read before the first is kept, so that a wrong one among them does not leave half of the rest behind. */
export const readFiles = (files: File[]): Promise<Found[]> =>
  Promise.all(
    files.map(async (f) => {
      const source = decodeIcs(new Uint8Array(await f.arrayBuffer()));
      if (!/BEGIN:VCALENDAR/i.test(source)) throw new Error(tr`${f.name} is not a calendar file. Look for one that ends in .ics.`);
      const id = freshId('file');
      const o = splitIcs(source, id, f.name.replace(/\.(ics|ical|ifb|icalendar)$/i, ''));
      if (!o.resources.length) throw new Error(tr`${f.name} has no events in it.`);
      return { ...o, id, file: f.name };
    }),
  );

/** Each becomes a calendar of its own. */
export async function keepFiles(read: Found[]): Promise<Imported[]> {
  const out: Imported[] = [];
  for (const o of read) {
    const { id } = o;
    // Two of the same name could not be told apart.
    const taken = new Set(mode.peek() === 'sample' ? [] : store.calendars.value.map((c) => c.name));
    let { name } = o;
    for (let k = 2; taken.has(name); k++) name = `${o.name} ${k}`;
    const used = new Set(store.calendars.value.filter((c) => mode.peek() !== 'sample' || c.id.startsWith('file-')).map((c) => c.color.toLowerCase()));
    const color = o.color ?? COLORS.filter((_, i) => i % 3 === 1).find((c) => !used.has(c)) ?? COLORS[(out.length * 3) % COLORS.length];
    await putCalendar({ id, name, color, source: 'local', readOnly: false, shared: false, order: 100 + store.calendars.value.length }, o.resources);
    out.push({ name, count: o.resources.length, skipped: o.skipped });
  }
  tell('anew');
  return out;
}
export const importFiles = async (files: File[]): Promise<Imported[]> => keepFiles(await readFiles(files));

export async function newCalendar(name: string, color: string): Promise<string> {
  const id = freshId('own');
  await putCalendar({ id, name, color, source: 'local', readOnly: false, shared: false, order: 100 + store.calendars.value.length }, []);
  tell('anew');
  return id;
}

export async function removeCalendar(id: string): Promise<void> {
  const keys = store.resources().filter((r) => r.calId === id).map((r) => resKey(r.calId, r.href));
  batch(() => {
    store.removeCalendar(id);
    store.calendars.value = store.calendars.value.filter((c) => c.id !== id);
    set({ hidden: settings.value.hidden.filter((x) => x !== id), defaultCal: settings.value.defaultCal === id ? null : settings.value.defaultCal });
  });
  if (mode.peek() === 'sample') return;
  await db.deleteCalendar(id, keys);
  tell('anew');
  if (!store.calendars.value.length && !account.peek()) showSample();
}

/** Removed by hand: on every device, if it is the same on all of them. */
export function discard(id: string): Promise<void> {
  relay.removed?.(id);
  return removeCalendar(id);
}

/** Clears this device. The server is not touched. */
export async function forgetAll(): Promise<void> {
  batch(() => {
    account.value = null;
    set(BLANK);
    showSample();
  });
  await db.wipe();
  tell('anew');
}

export function backup(): { name: string; text: string; count: number } {
  const list = store.resources().filter((r) => !['feed', 'birthdays'].includes(store.calendar(r.calId)?.source ?? ''));
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { name: `eventide-${day}.ics`, text: joinIcs(list, 'Eventide'), count: list.length };
}
