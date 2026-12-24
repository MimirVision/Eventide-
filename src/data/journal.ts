/** What has changed in the calendars since you last looked, and the way back for what was deleted. Kept on this device. */
import { computed, signal } from '@preact/signals';
import { again, newUid, parseResource, withUid, type Change } from '../core/event.ts';
import { merge3 } from '../core/merge.ts';
import { difference, glimpse, mark, note, type Entry } from '../core/news.ts';
import type { Calendar, Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { commit, defaultCalendar, local, mayTell, mode, outbox, say, settings, store, today, zone } from '../state.ts';
import { db, later } from './db.ts';

const SEEN = 'eventide.seen';
export const journal = signal<Entry[]>([]);
/** When the news were last looked at. */
export const seen = signal(local.get<number>(SEEN) ?? 0);
if (typeof window !== 'undefined') addEventListener('storage', (e) => void (e.key === SEEN && (seen.value = local.get<number>(SEEN) ?? 0)));
export function look(): void {
  seen.value = Date.now();
  local.set(SEEN, seen.value);
}

/** Whether what others do in a calendar is worth telling: yes for shared ones and for links, unless said otherwise. */
export const told = (c: Calendar): boolean => settings.value.told[c.id] ?? (c.shared || c.source === 'feed');

const splitKey = (key: string): [string, string] => [key.slice(0, key.indexOf('\n')), key.slice(key.indexOf('\n') + 1)];
/** Which events there are, wherever they are kept: one that has moved to another calendar is not gone. */
const uids = computed(() => {
  const out = new Map<string, string>();
  for (const { ev } of store.events()) out.set(ev.uid, ev.calId);
  return out;
});
/** It is there again, or still there somewhere else. */
function back(e: Entry): boolean {
  if (e.left === undefined || e.left === null) return !!store.resource(e.key) || uids.value.has(e.uid);
  const p = store.get(e.key);
  return !!p && e.rid !== undefined && again(p, { rid: e.rid, day: e.now.day, repeats: true } as Occ, zone.value)?.rid === e.rid;
}

/** What others did, or this person on another device: which of the two, no calendar server says. */
export const news = computed(() => journal.value.filter((e) => {
  const c = store.calendar(splitKey(e.key)[0]);
  return !e.own && !e.hush && !!c && told(c) && (e.kind !== 'deleted' || !back(e));
}));
export const fresh = computed(() => news.value.filter((e) => e.at > seen.value));
/** What can be put back: not what an employer took out of a calendar that is only a link. */
export const bin = computed(() => journal.value.filter((e) => e.kind === 'deleted' && e.ics && (e.own || !store.calendar(splitKey(e.key)[0])?.readOnly) && !back(e)));

/** Lets the other windows know that there is more to read. */
export const spread: { tell?: () => void } = {};

function add(list: Entry[]): void {
  if (!list.length) return;
  const put = (was: Entry[]) => list.reduce((a, e) => note(a, e, seen.peek()), was);
  journal.value = put(journal.peek());
  if (mode.peek() === 'sample') return;
  // Another window may have written in the meantime: what is stored is what counts.
  later(db.changeMeta<Entry[]>('journal', (was) => put(was ?? [])).then((all) => {
    journal.value = all;
    spread.tell?.();
  }));
}
export function forget(): void {
  const keep = journal.peek().filter((e) => e.kind !== 'deleted');
  journal.value = keep;
  if (mode.peek() !== 'sample') later(db.setMeta('journal', keep).then(() => spread.tell?.()));
}
export async function open(): Promise<void> {
  // Nothing is news to someone who has just arrived.
  if (!seen.peek()) look();
  journal.value = (await db.meta<Entry[]>('journal').catch(() => null)) ?? [];
}
export const close = () => void (journal.value = []);

/** Something came in from outside: `before` and `after`, null where there was or is nothing. */
export function came(c: Calendar, changes: { href: string; before: string | null; after: string | null }[]): void {
  const now = Date.now();
  const end = (e: { end: number }) => e.end > now;
  const out: Entry[] = [];
  for (const x of changes) {
    const key = `${c.id}\n${x.href}`;
    const d = difference(key, x.before, x.after, zone.peek(), today.peek());
    // What is over is no news. Deleted, it can still be put back, unless it is not ours to put back.
    const old = d && !end(d.now) && !(d.was && end(d.was));
    if (!d || (old && (d.kind !== 'deleted' || (c.readOnly && !c.locked)))) continue;
    out.push({ ...d, ids: [mark(`${key}\n${d.kind}\n${x.after ?? x.before}`)], at: now, key, cal: c.name, own: false, ...(old && { hush: true }), ...(d.kind === 'deleted' && { ics: x.before ?? undefined, left: x.after }) });
  }
  add(out);
}

/**
 * A calendar behind a link was read again. Such a link often covers some months only, and that stretch moves on by itself:
 * what comes into it at the far end is not new, and what falls out of it has not been deleted.
 */
export function reread(c: Calendar, was: Map<string, string>, now: Map<string, string>): void {
  if (!was.size) return;
  const all = [...new Set([...was.keys(), ...now.keys()])].map((href) => ({ href, before: was.get(href) ?? null, after: now.get(href) ?? null })).filter((x) => x.before !== x.after);
  // The address answers with something else altogether.
  if (all.filter((x) => x.after === null).length > Math.max(10, was.size / 2)) return;
  const starts = (m: Map<string, string>) => [...m].flatMap(([href, ics]) => [...ics.matchAll(/BEGIN:VEVENT[^]*?^DTSTART[^:]*:(\d{8})/gm)].map((x) => ({ href, day: x[1] })));
  const last = starts(was).reduce((a, x) => (x.day > a ? x.day : a), '');
  const far = starts(now).reduce((a, x) => (x.day > a ? x.day : a), '');
  const first = new Map([...starts(was), ...starts(now)].map((x) => [x.href, x.day]));
  came(c, all.filter((x) => (x.before === null ? first.get(x.href)! <= last : x.after === null ? first.get(x.href)! <= far : true)));
}

/** Deleted here. `left`: what remains of the file it was in, null when that went as well. */
function gone(o: Occ, was: string, left: string | null): void {
  const uid = store.get(o.ev.key)?.master?.uid ?? o.ev.uid;
  const at = Date.now();
  add([{ ids: [`${mark(`${o.id}${was}`)}-${at.toString(36)}`], at, key: o.ev.key, uid, cal: store.calendar(o.ev.calId)?.name ?? '', kind: 'deleted', own: true, now: glimpse(o), parts: [], series: o.repeats && left === null, ics: was, left, rid: o.rid }]);
}
outbox.gone = gone;

export async function putBack(e: Entry): Promise<void> {
  const [calId, href] = splitKey(e.key);
  const p = parseResource(calId, href, e.ics!);
  const ev = p.master ?? p.overrides[0];
  if (ev && !(await mayTell(ev, 'back'))) return;
  const home = store.calendar(calId);
  let change: Change;
  if (home && !home.readOnly) {
    const cur = store.resource(e.key)?.ics;
    // Whatever else has happened to the rest of a series since then stays as it is.
    change = { calId, href, ics: cur && e.left && cur !== e.left ? merge3(e.left, e.ics!, cur).ics : e.ics! };
  } else {
    const to = defaultCalendar.value;
    if (!to) return say(tr`There is no calendar to put it in`);
    const uid = newUid();
    change = { calId: to.id, href: `${outbox.collection(to.id)}${uid}.ics`, ics: withUid(e.ics!, uid) };
    journal.value = journal.peek().filter((x) => x !== e);
  }
  commit([change], tr`${e.now.title} is back`, { day: e.now.day });
}
