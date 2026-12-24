/**
 * Keeps this device and the calendar server the same, in both directions.
 *
 * The device always works from its own copy, so the app opens and edits without a connection. Edits go
 * into a queue that survives closing the app. Each is sent only if the server still has the version the
 * edit was made from; otherwise the two are merged, so nobody's change is silently lost.
 */
import { batch, effect } from '@preact/signals';
import { splitIcs } from '../core/bundle.ts';
import { pathOf, type Listed, type Remote, type Shelf } from '../core/caldav.ts';
import { BORN, yearly } from '../core/cards.ts';
import { calendarLink, isOutlook, newUid, withUid, type Change } from '../core/event.ts';
import { parseICS, text } from '../core/ics.ts';
import { andList, many } from '../core/locale.ts';
import { merge3, sameEvent } from '../core/merge.ts';
import { mark } from '../core/news.ts';
import { plainTitle } from '../core/store.ts';
import { resKey, type Calendar, type Resource } from '../core/types.ts';
import { lang, tr } from '../core/words.ts';
import { local, mode, outbox, say, store } from '../state.ts';
import { account, LEAVING, links, remote, setSync, stuck, sync } from './account.ts';
import { mine, quit } from './bell.ts';
import { api, bodyOf, changesSince, del, feel, fetchBetween, fetchBorn, fetchEvents, icsOf, listAll, listCalendars, put, stop, Trouble } from './dav.ts';
import { db, later, noRoom, type CalendarRow, type Queued } from './db.ts';
import { came, close, reread } from './journal.ts';
import { begin, COLORS, dressed, forgetAll, putCalendar, relay, removeCalendar, sortCals, tell, type News } from './library.ts';
import { trail } from './trail.ts';

const DAY = 86_400_000;
const rows = new Map<string, CalendarRow>();
/** The version of each event the server last told us about. */
const etags = new Map<string, string>();
/** Edits that still have to go. All open windows share them: each change goes to the storage and to the others. */
const queue = new Map<string, Queued>();
/** Edits the storage had no room for. */
const loose = new Set<string>();
let clock = 0;
/** The time, but never the same twice. */
const tick = (): number => (clock = Math.max(Date.now(), clock + 1));

const titleOf = (ics: string | null | undefined): string => {
  const ev = ics && parseICS(ics).flatMap((c) => c.comps).find((c) => c.name === 'VEVENT');
  return (ev && plainTitle(text(ev, 'SUMMARY'))) || tr`An event`;
};
const quoted = (ics: string | null | undefined) => tr`“${titleOf(ics)}”`;
const isRemote = (calId: string) => store.calendar(calId)?.source === 'icloud';
const dir = (href: string) => href.slice(0, href.lastIndexOf('/') + 1);

// ---------------------------------------------------------------- the queue of edits

function report(): void {
  const all = [...queue.values()];
  setSync({ waiting: all.length });
  stuck.value = all.filter((q) => q.error).map((q) => ({ key: q.key, title: titleOf(q.ics ?? q.base), why: q.error! }));
}
function hold(list: Queued[]): void {
  if (!list.length) return;
  for (const q of list) queue.set(q.key, q);
  db.putQueue(list).then(
    () => list.forEach((q) => loose.delete(q.key)),
    (e) => (console.warn('Not stored:', e), list.forEach((q) => loose.add(q.key))),
  );
  tell({ wait: list });
  report();
}
function drop(keys: string[]): void {
  if (!keys.length) return;
  const done = keys.map((key) => ({ key, rev: queue.get(key)?.rev }));
  for (const k of keys) queue.delete(k);
  later(db.deleteQueue(keys));
  tell({ done });
  report();
}
/** Edits from the storage, which hears of everything at once: this window goes by them, too. */
function adopt(list: Iterable<Queued>): void {
  for (const q of list) {
    if ((queue.get(q.key)?.rev ?? 0) > (q.rev ?? 0) || loose.has(q.key)) continue;
    queue.set(q.key, q);
    if (q.etag) etags.set(q.key, q.etag);
    if ((store.resource(q.key)?.ics ?? null) === q.ics) continue;
    if (q.ics === null) store.remove([q.key]);
    else store.add([{ calId: q.calId, href: q.href, etag: q.etag, ics: q.ics }]);
  }
  report();
}
/** Takes over what a window left behind when it was closed, and forgets what another one has sent. */
async function align(): Promise<void> {
  const from = tick();
  const saved = await db.queue().catch(() => null);
  if (!saved || !account.peek()) return;
  const there = new Map(saved.map((q) => [q.key, q]));
  for (const [k, q] of queue) if (!there.has(k) && !loose.has(k) && (q.rev ?? 0) < from) queue.delete(k);
  batch(() => adopt(there.values()));
}
let watch: ReturnType<typeof setTimeout> | undefined;
/** What another window says. */
function heard({ put: got = [], wait = [], done = [] }: News): void {
  for (const { calId, href, etag } of got) {
    const have = etag && store.resource(resKey(calId, href));
    if (have) have.etag = etag;
    if (etag) etags.set(resKey(calId, href), etag);
  }
  for (const q of wait) if ((queue.get(q.key)?.rev ?? 0) <= (q.rev ?? 0)) queue.set(q.key, q);
  for (const { key, rev = 0 } of done) if ((queue.get(key)?.rev ?? 0) <= rev) queue.delete(key);
  report();
  if (!wait.length) return;
  // It will send them itself, unless it is closed before.
  clearTimeout(watch);
  watch = setTimeout(() => void (queue.size && now()), 6000);
}
/** The oldest edit that can go now. One that waits for another stays back until that one is through. */
const next = (): Queued | undefined => [...queue.values()].sort((a, b) => a.at - b.at).find((x) => !x.error && !(x.after && queue.has(x.after)) && !((x.hold ?? 0) > Date.now()));

/** The calendar server writes to guests the moment it hears of a change, and that cannot be unsent. So it hears of it when "Undo" has gone from the screen. */
const REGRET = 7_000;
const guests = (ics: string | null | undefined) => /^ATTENDEE[;:]/m.test(ics ?? '');
/** Comes back for the first of those that are held back. */
function rouse(): void {
  const first = Math.min(...[...queue.values()].map((q) => q.hold ?? 0).filter((t) => t > Date.now()));
  if (first < Infinity) soon(first - Date.now() + 20);
}
/** Nobody can take them back any more, or there may be no other moment to send them. */
function release(): void {
  hold([...queue.values()].filter((q) => q.hold).map((q) => ({ ...q, hold: undefined })));
}

function enqueue(changes: Change[], before: Change[]): void {
  const was = new Map(before.map((b) => [resKey(b.calId, b.href), b.ics]));
  const add: Queued[] = [];
  const settled: string[] = [];
  const between = new Set(changes.map((c) => c.calId)).size > 1;
  let copy: string | undefined;
  for (const c of changes) {
    if (!isRemote(c.calId)) continue;
    const key = resKey(c.calId, c.href);
    const old = queue.get(key);
    const base = old ? (old.base ?? null) : (was.get(key) ?? null);
    const etag = old ? old.etag : etags.get(key);
    if (!old?.tries && (c.ics === null ? old && !old.etag : etag && c.ics === base)) {
      // Back where the server already is, or it never got there: nothing to send. It is still the version the server knows it by.
      const have = etag && store.resource(key);
      if (have) have.etag = etag;
      settled.push(key);
      continue;
    }
    const rev = tick();
    const q: Queued = { key, calId: c.calId, href: c.href, ics: c.ics, etag, base, sent: old?.sent, tries: old?.tries ?? 0, at: old?.at ?? rev, rev };
    if (guests(c.ics) || guests(base)) q.hold = Date.now() + REGRET;
    // When an event moves between calendars, the original goes only once the copy has arrived.
    if (between && copy && c.ics === null) q.after = copy;
    if (between && c.ics !== null) copy ??= key;
    add.push(q);
  }
  hold(add);
  drop(settled.filter((k) => queue.has(k)));
  if (add.length) soon(400);
}

/** One edit has gone through; `got` is what the server has now, or null when the event is gone there. */
function settle(q: Queued, got: { ics?: string; etag?: string } | null): void {
  if (got?.etag) etags.set(q.key, got.etag);
  else etags.delete(q.key);
  const cur = queue.get(q.key);
  if (cur && cur.rev !== q.rev) {
    // Edited again while the last version was on its way: that edit now builds on what was just saved.
    return hold([{ ...cur, etag: got?.etag, base: got ? (got.ics ?? q.ics) : null, sent: undefined, tries: 0 }]);
  }
  queue.delete(q.key);
  later(db.doneQueue(q.key, q.rev));
  const done = [{ key: q.key, rev: q.rev }];
  if (got) {
    const r: Resource = { calId: q.calId, href: q.href, etag: got.etag, ics: got.ics ?? q.ics! };
    const have = store.resource(q.key);
    if (have?.ics === r.ics) have.etag = r.etag;
    else store.add([r]);
    later(db.putResources([r]));
    tell({ done, put: [r] });
  } else {
    if (store.resource(q.key)) store.remove([q.key]);
    later(db.deleteResources([q.key]));
    tell({ done, gone: [q.key] });
  }
  report();
}

/** Keeps the edit on the device and asks the person, instead of throwing away what they wrote. */
function refuse(q: Queued, why: string, status = 0): void {
  trail(`turned down: ${q.ics === null ? 'deleting' : q.etag ? 'changing' : 'adding'} an event${status ? ` (${status})` : ''}`, true);
  hold([{ ...(queue.get(q.key) ?? q), error: why }]);
  say(why, undefined, 6500);
}
function reason(q: Queued, status: number): string {
  const name = quoted(q.ics ?? q.base);
  const cal = store.calendar(q.calId)?.name ?? tr`that calendar`;
  if (status === 403) return tr`${name} could not be saved: ${cal} does not allow it`;
  if (status === 413) return tr`${name} could not be saved: it is too large`;
  return tr`${name} could not be saved: the calendar server said no (${status})`;
}

/** What the server has at this address now, or null for nothing. */
async function theirsAt(href: string): Promise<Remote | null> {
  const { got, unclear } = await fetchEvents(dir(href), [href]);
  if (unclear.length) throw new Trouble('server', 'The calendar server could not say.', unclear[0].status); // no reason to take it for deleted
  return got[0] ?? null;
}

/** Is that what we sent ourselves, and only the answer got lost? */
const ours = (q: Queued, theirs: Remote | null): boolean => !!q.sent?.some((x) => (theirs ? x !== null && sameEvent(theirs.ics, x) : x === null));

async function send(q: Queued): Promise<void> {
  if ((q.rounds = (q.rounds ?? 0) + 1) > 5) throw new Trouble('busy', 'An event keeps changing on the server.');
  const cur = queue.get(q.key) ?? q;
  if (navigator.onLine) hold([{ ...cur, tries: cur.tries + 1, sent: [...(cur.sent ?? []), q.ics].slice(-6) }]);
  if (q.ics === null) {
    const r = await del(q.href, q.etag);
    if (r.status < 300 || r.status === 404 || r.status === 410) return settle(q, null);
    if (r.status !== 412) return refuse(q, reason(q, r.status), r.status);
    const theirs = await theirsAt(q.href);
    if (!theirs) return settle(q, null);
    // Same event under a new version number is nothing a person would call a change.
    if ((q.base && sameEvent(q.base, theirs.ics)) || ours(q, theirs)) return send({ ...q, etag: theirs.etag, base: theirs.ics });
    settle({ ...q, rev: queue.get(q.key)?.rev ?? q.rev }, theirs);
    say(tr`${quoted(theirs.ics)} was just changed on another device, so it was kept`, {
      label: tr`Delete anyway`,
      run: () => {
        const change = [{ calId: q.calId, href: q.href, ics: null }];
        outbox.push(change, store.apply(change));
      },
    });
    return;
  }
  // Taken back, but it may have gone out before that.
  if (q.etag && q.ics === q.base) {
    const theirs = await theirsAt(q.href);
    return theirs?.etag === q.etag ? settle(q, theirs) : reconcile(q, theirs);
  }

  const r = await put(q.href, q.ics, q.etag);
  if (r.status < 300) {
    if (r.etag && !r.weak) return settle(q, { etag: r.etag });
    // No version number back means the server may have changed something: read what it made of it.
    const { got } = await fetchEvents(dir(q.href), [q.href]);
    return settle(q, got[0] ?? { etag: r.etag });
  }
  const taken = !q.etag && (r.status === 409 || /no-uid-conflict/.test(r.text));
  const missing = !!q.etag && (r.status === 404 || r.status === 410);
  if (r.status === 412 || taken || missing) return reconcile(q, await theirsAt(q.href));
  return refuse(q, reason(q, r.status), r.status);
}

/** The server has something other than what this edit was made from. */
async function reconcile(q: Queued, theirs: Remote | null): Promise<void> {
  const cur = queue.get(q.key);
  if (cur?.ics === null) return; // deleted here in the meantime; that goes out next
  const mine = cur?.ics ?? q.ics!;
  const now: Queued = { ...q, ...cur, ics: mine, etag: theirs?.etag, base: theirs?.ics ?? null, sent: undefined };
  const go = (n: Queued) => {
    hold([n]);
    return send({ ...n, rounds: q.rounds });
  };
  if (theirs && sameEvent(theirs.ics, mine)) return settle(now, theirs); // our own upload; only its answer got lost
  if (ours(q, theirs)) return go(now);
  if (!theirs) {
    if (!q.etag) return q.renamed ? refuse(q, reason(q, 412), 412) : rename(now); // the address is free, so the id must be in use elsewhere
    if (mine === q.base) return settle(now, null); // nothing was changed here after all
    say(tr`${quoted(mine)} had been deleted on another device. Your change brought it back`);
    return go(now);
  }
  // Same event under a new version number is nothing a person would call a change.
  if (q.base && sameEvent(theirs.ics, q.base)) return go(now);
  const cal = store.calendar(q.calId);
  if (cal && q.base) came(cal, [{ href: q.href, before: q.base, after: theirs.ics }]);
  const m = merge3(q.base, mine, theirs.ics);
  if (sameEvent(m.ics, theirs.ics)) return settle(now, theirs); // everything of ours is in there already
  const r: Resource = { calId: q.calId, href: q.href, etag: theirs.etag, ics: m.ics };
  store.add([r]);
  later(db.putResources([r]));
  tell({ put: [r] });
  say(m.clash.length ? tr`${quoted(m.ics)} was also changed on another device. Your ${andList(m.clash.map((x) => tr(`${x}¦of an event`)))} was kept` : tr`${quoted(m.ics)} was also changed on another device. Both changes are in`);
  return go({ ...now, ics: m.ics });
}

async function rename(q: Queued): Promise<void> {
  const uid = newUid();
  const href = `${dir(q.href)}${uid}.ics`;
  const entry: Queued = { ...q, key: resKey(q.calId, href), href, ics: withUid(q.ics!, uid), renamed: true };
  const r: Resource = { calId: q.calId, href, ics: entry.ics! };
  batch(() => {
    store.remove([q.key]);
    store.add([r]);
  });
  hold([entry, ...[...queue.values()].filter((o) => o.after === q.key).map((o) => ({ ...o, after: entry.key }))]);
  drop([q.key]);
  outbox.moved.set(q.key, { href, uid });
  tell({ put: [r], gone: [q.key] });
  await db.putResources([r]);
  await db.deleteResources([q.key]);
  return send({ ...entry });
}

async function push(): Promise<void> {
  // Oldest first, for as long as there are any: more may arrive while this runs.
  for (let q = next(), guard = 0; q && guard < 1000; q = next(), guard++) {
    try {
      await send({ ...q, rounds: 0 });
    } catch (e) {
      if (!(e instanceof Trouble) || e.kind !== 'server') throw e;
      refuse(q, reason(q, e.status), e.status); // only this one; the others can still go
    }
  }
}

// ---------------------------------------------------------------- reading the server

function keep(calId: string, got: Remote[], gone: string[] = []): void {
  if (!rows.has(calId)) return; // signed out in the meantime
  // Whatever is waiting to be sent is left alone; sending sorts it out.
  const fresh: Resource[] = got.map((g) => ({ calId, ...g })).filter((r) => !queue.has(resKey(r.calId, r.href)));
  const away = gone.map((h) => resKey(calId, h)).filter((k) => !queue.has(k));
  if (!fresh.length && !away.length) return;
  const cal = store.calendar(calId);
  if (cal && rows.get(calId)!.full) {
    const was = (key: string) => store.resource(key)?.ics ?? null;
    came(cal, [...fresh.map((r) => ({ href: r.href, before: was(resKey(calId, r.href)), after: r.ics })), ...away.filter((k) => store.resource(k)).map((k) => ({ href: k.slice(calId.length + 1), before: was(k), after: null }))]);
  }
  for (const r of fresh) etags.set(resKey(calId, r.href), r.etag!);
  for (const k of away) etags.delete(k);
  batch(() => {
    store.remove(away.filter((k) => store.resource(k)));
    store.add(fresh);
  });
  later(db.putResources(fresh));
  later(db.deleteResources(away));
}

const BATCH = 60;
/** Fetches these events and says how many the server neither sent nor called gone. */
async function collect(row: CalendarRow, hrefs: string[]): Promise<number> {
  const parts: string[][] = [];
  for (let i = 0; i < hrefs.length; i += BATCH) parts.push(hrefs.slice(i, i + BATCH));
  let at = 0;
  let done = 0;
  let open = 0;
  const lane = async () => {
    while (at < parts.length) {
      const p = parts[at++];
      const { got, gone } = await fetchEvents(row.url!, p);
      keep(row.id, got, gone);
      const told = new Set([...gone, ...got.map((g) => g.href)]);
      open += p.filter((h) => !told.has(h)).length;
      done += p.length;
      if (hrefs.length > BATCH) setSync({ note: tr`${row.name}: ${done} of ${hrefs.length}` });
    }
  };
  await Promise.all([lane(), lane(), lane()]);
  return open;
}

const known = (calId: string): string[] => [...etags.keys()].filter((k) => k.startsWith(`${calId}\n`)).map((k) => k.slice(calId.length + 1));

async function pull(row: CalendarRow, seen: Listed, thorough: boolean): Promise<void> {
  const url = row.url!;
  const news = (all: Map<string, string>) => [...all].filter(([h, e]) => etags.get(resKey(row.id, h)) !== e).map(([h]) => h);
  const quick = !thorough && row.full && row.token ? await changesSince(url, row.token) : null;
  /** Something is missing from the answer, or a full calendar is suddenly empty. That is believed when it is still so the next time. */
  let odd: boolean;
  if (quick) {
    odd = (await collect(row, news(quick.changed))) > 0;
    keep(row.id, [], quick.gone);
  } else {
    if (!row.full) keep(row.id, (await fetchBetween(url, Date.now() - 45 * DAY, Date.now() + 120 * DAY)) ?? []);
    const all = await listAll(url);
    const lost = known(row.id).filter((h) => !all.has(h));
    const bare = !all.size && lost.length > 0;
    if (!bare || row.doubt) keep(row.id, [], lost);
    odd = (await collect(row, news(all))) > 0 || bare;
  }
  // The markers are saved last: if anything above failed, the next round starts from the old ones. In doubt there are none, and it compares everything.
  const doubt = odd && !row.doubt;
  Object.assign(row, { full: true, doubt, token: doubt ? undefined : quick ? quick.token : seen.token, ctag: doubt ? undefined : seen.ctag, checked: quick ? row.checked : Date.now() });
  if (rows.has(row.id)) await db.putCalendars([row]);
}

const plain = ({ id, name, color, source, url, readOnly, shared, owner, order }: Calendar): Calendar => ({ id, name, color, source, url, readOnly, shared, owner, order });
const show = () => (store.calendars.value = sortCals([...store.calendars.value.filter((c) => !rows.has(c.id)), ...[...rows.values()].map((r) => dressed(plain(r)))]));

/** Brings the list of calendars in line with what the server said. */
async function take({ list: found, unclear }: Shelf): Promise<void> {
  let changed = false;
  for (const { cal } of found) {
    const old = rows.get(cal.id);
    if (old && JSON.stringify(plain(old)) === JSON.stringify(plain(cal))) continue;
    const row: CalendarRow = { ...old, ...plain(cal), key: cal.id };
    rows.set(cal.id, row);
    await db.putCalendars([row]);
    changed = true;
  }
  for (const id of [...rows.keys()].filter((k) => k.startsWith('ic:') && !found.some((f) => f.cal.id === k) && !unclear.includes(k.slice(3)))) {
    // Deleted, or no longer shared with this person.
    const lost = [...queue.keys()].filter((k) => k.startsWith(`${id}\n`));
    if (lost.length) say(tr`${store.calendar(id)?.name ?? tr`A calendar`} is no longer there. ${many(lost.length, 'change')} could not be sent`, undefined, 6500);
    drop(lost);
    for (const h of known(id)) etags.delete(resKey(id, h));
    rows.delete(id);
    await removeCalendar(id);
  }
  if (changed) show();
}
const look = (home: string) => listCalendars(home, (n) => COLORS[(n * 5) % COLORS.length]);

async function pullAll(found: Listed[], byHand: boolean): Promise<void> {
  const stale = (row: CalendarRow) => byHand || Date.now() - (row.checked ?? 0) > 7 * DAY;
  const due = found.filter(({ cal, ctag, token }) => {
    const row = rows.get(cal.id);
    if (!row || cal.source !== 'icloud') return false;
    if (!row.full || stale(row)) return true;
    return ctag ? row.ctag !== ctag : token ? row.token !== token : true;
  });
  // New calendars first, so everything appears quickly; two at a time.
  due.sort((a, b) => Number(!!rows.get(a.cal.id)!.full) - Number(!!rows.get(b.cal.id)!.full));
  let at = 0;
  const lane = async () => {
    while (at < due.length) {
      const f = due[at++];
      const row = rows.get(f.cal.id);
      if (row) await pull(row, f, stale(row));
    }
  };
  await Promise.all([lane(), lane()]);
}

// ---------------------------------------------------------------- calendars that are only links

const FEED_EVERY = 15 * 60_000;
const heardOf = (row: CalendarRow) => (links.value = { ...links.peek(), [row.id]: { read: row.read ?? row.checked ?? 0, mute: !!row.mute } });
/** What Outlook calls everybody's calendar says nothing beside others. */
const nameless = /^(?:calendar|kalender|calendrier|calendario|agenda|kalenteri)$/i;

async function readFeed(row: CalendarRow, first = false): Promise<string> {
  const r = await api('feed', { method: 'POST', body: JSON.stringify({ url: row.url, etag: row.ctag ?? '' }), headers: { 'content-type': 'application/json' } });
  const off = () => !first && !rows.has(row.id); // taken off the list while it was being read
  if (r.status === 304) {
    row.checked = row.read = Date.now();
    row.mute = undefined;
    if (!off()) {
      heardOf(row);
      await db.putCalendars([row]);
    }
    return row.name;
  }
  if (!r.ok) throw new Trouble('server', 'That link could not be read.', r.status);
  const o = splitIcs(await icsOf(r), row.id, row.name);
  if (off()) return row.name;
  const cal = { ...plain(row), name: !row.id.startsWith('feed-') || !o.name ? row.name : nameless.test(o.name) && isOutlook(row.url!) ? 'Outlook' : o.name };
  const entry: CalendarRow = { ...row, ...cal, ctag: r.headers.get('x-feed-etag') ?? undefined, checked: Date.now(), read: Date.now(), mute: undefined };
  rows.set(row.id, entry);
  heardOf(entry);
  const was = new Map(store.resources().filter((r) => r.calId === cal.id).map((r) => [r.href, r.ics]));
  reread(dressed(cal), was, new Map(o.resources.map((r) => [r.href, r.ics])));
  await putCalendar(cal, o.resources, { ctag: entry.ctag, checked: entry.checked });
  return cal.name;
}
async function feeds(byHand: boolean): Promise<void> {
  for (const row of [...rows.values()].filter((r) => r.source === 'feed' && r.url && (byHand || Date.now() - (r.checked ?? 0) > FEED_EVERY))) {
    try {
      await readFeed(row);
    } catch (e) {
      if (e instanceof Trouble && (e.kind === 'offline' || e.kind === 'signin')) throw e;
      // A dead link must not hold up the rest, but nobody should take an old calendar for a new one.
      row.read ??= row.checked;
      row.checked = Date.now();
      row.mute = true;
      if (!rows.has(row.id)) continue;
      heardOf(row);
      await db.putCalendars([row]);
    }
  }
}
async function subscribe(link: string): Promise<string> {
  const url = calendarLink(link);
  const here = [...rows.values()].find((r) => r.source === 'feed' && r.url === url);
  if (here) throw new Error(tr`You already have that one. It is called ${store.calendar(here.id)?.name ?? here.name}.`);
  const id = `feed-${Date.now().toString(36)}`;
  const used = new Set(store.calendars.value.map((c) => c.color));
  const name = await readFeed({ id, key: id, name: tr`Subscribed calendar`, color: COLORS.find((c, i) => i % 2 && !used.has(c)) ?? COLORS[9], source: 'feed', url, readOnly: true, shared: false, order: 200 + rows.size }, true);
  tell('anew');
  return name;
}

// ---------------------------------------------------------------- birthdays from the contacts

let looked = 0;
/** Names and dates of birth, and nothing else of what the contacts hold. */
async function readBorn(): Promise<number> {
  looked = Date.now();
  const row = rows.get(BORN);
  const same = row?.ctag?.startsWith(`${lang.peek()} `);
  const got = await fetchBorn(same ? row?.token : undefined);
  if (!got) {
    row!.checked = looked;
    await db.putCalendars([row!]);
    return store.resources().filter((r) => r.calId === BORN).length;
  }
  const { list, version } = got;
  if (!list.length && row && !row.doubt) {
    // All of them gone at once is more likely a hiccup. Said twice, it is believed.
    row.doubt = true;
    return 0;
  }
  if (!list.length && !row) return 0;
  const cal: Calendar = { id: BORN, name: tr`Birthdays`, color: '#f2679b', source: 'birthdays', readOnly: true, shared: false, order: 300 };
  const entry: CalendarRow = { ...cal, key: BORN, ctag: `${lang.peek()} ${mark(JSON.stringify(list))}`, token: version, checked: looked };
  rows.set(BORN, entry);
  if (row?.ctag === entry.ctag) await db.putCalendars([entry]);
  else await putCalendar(cal, list.map((b) => yearly(BORN, tr`${b.name}’s birthday`, b.date)), entry);
  return list.length;
}
/** Once a day, and when the app has begun to speak another language. */
async function birthdays(byHand: boolean): Promise<void> {
  const row = rows.get(BORN);
  if (!row || (!byHand && (Date.now() - looked < 600_000 || (Date.now() - (row.checked ?? 0) < DAY && row.ctag?.startsWith(`${lang.peek()} `))))) return;
  await readBorn().catch((e) => {
    // The calendars are what matters: only a dead line stops everything.
    if (e instanceof Trouble && e.kind === 'offline') throw e;
  });
}
async function wantBirthdays(): Promise<number> {
  const n = await readBorn();
  if (n) tell('anew');
  return n;
}

// ---------------------------------------------------------------- when to do it

let running: Promise<void> | null = null;
let again = false;
let hand = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let trouble = 0;
/** When the round under way began. */
let began = 0;

function soon(ms: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void now(), ms);
}

function now(byHand = false): Promise<void> {
  if (!account.peek() || local.get<boolean>(LEAVING)) return Promise.resolve();
  if (byHand) {
    hand = true;
    release();
    hold([...queue.values()].filter((q) => q.error).map((q) => ({ ...q, error: undefined })));
    setSync({ phase: 'working', note: '' }); // at once, even if another window has its turn first
  }
  again = true;
  running ??= (async () => {
    while (again && account.peek()) {
      again = false;
      const h = hand;
      hand = false;
      await locked(() => round(h));
    }
  })().finally(() => (running = null));
  return running;
}

/** Two open windows take turns. */
const locked = (job: () => Promise<void>): Promise<void> => (navigator.locks ? navigator.locks.request('eventide-sync', job) : job()) as Promise<void>;

async function round(byHand: boolean): Promise<void> {
  const acc = account.peek();
  if (!acc?.home) return;
  clearTimeout(timer);
  began = Date.now();
  setSync({ phase: 'working', note: '' });
  try {
    await align();
    await push();
    const found = await look(acc.home);
    if (!found.list.length && [...rows.keys()].some((k) => k.startsWith('ic:'))) throw new Trouble('server', 'The calendar server sent no calendars.');
    await take(found);
    await pullAll(found.list, byHand);
    await feeds(byHand);
    await birthdays(byHand);
    trouble = 0;
    const last = Date.now();
    if (next()) again = true;
    else rouse();
    setSync({ phase: again ? 'working' : 'idle', last, note: '' });
    later(db.setMeta('last', last));
  } catch (e) {
    const t = e instanceof Trouble ? e : new Trouble('server', noRoom(e) ? 'This device has no room left for the calendars.' : 'Something went wrong while syncing.');
    if (!(e instanceof Trouble) && !noRoom(e)) console.error(e);
    trail(`sync stopped: ${t.kind}${t.status ? ` ${t.status}` : ''}. ${t.message}${e instanceof Trouble ? '' : ` ${(e as Error)?.name ?? ''} ${(e as Error)?.stack?.split('\n').find((l) => /assets|src/.test(l))?.trim().replace(/https?:\/\/[^/\s]+/g, '') ?? ''}`}`, true);
    if (t.kind === 'signin') setSync({ phase: 'signin', note: t.message });
    else {
      trouble++;
      const alive = t.kind === 'offline' && navigator.onLine; // the phone is online, and only the server is silent
      setSync(t.kind === 'offline' ? { phase: 'offline', note: alive ? 'Your server does not answer' : '' } : { phase: 'problem', note: t.message });
      soon(alive && trouble === 1 ? 2_000 : Math.min(15 * 60_000, 15_000 * 2 ** Math.min(trouble - 1, 6)));
    }
  }
}

// ---------------------------------------------------------------- signing in and out

async function enter(user: string, home: string, server?: string): Promise<number> {
  const found = await look(pathOf(home)); // first, so that a failure changes nothing here
  if (!found.list.length) throw new Trouble('server', 'You are signed in, but this account has no calendars yet.');
  const before = account.peek();
  if (before && before.user !== user) await leave();
  begin();
  const acc = { user, home: pathOf(home), since: (before?.user === user && before.since) || Date.now(), server };
  batch(() => {
    account.value = acc;
    mode.value = 'icloud';
  });
  await db.setMeta('account', acc);
  await take(found);
  setSync({ phase: 'idle', note: '' });
  void navigator.storage?.persist?.().catch(() => undefined);
  void now();
  return found.list.length;
}
async function connect(user: string, password: string, server?: string): Promise<number> {
  // A sign-out the server is still to hear of must not take the new sign-in with it.
  await parting;
  const due = local.get<boolean>(LEAVING);
  local.set(LEAVING, null);
  const r = await api('login', { method: 'POST', body: JSON.stringify({ user, password, device: mine.peek().device, ...(server ? { server } : {}) }), headers: { 'content-type': 'application/json' } }).catch((e) => {
    if (due) local.set(LEAVING, true);
    throw e;
  });
  const me = JSON.parse(await bodyOf(r)) as { user: string; home: string };
  const n = await enter(me.user, me.home, server);
  tell('anew');
  return n;
}

/** Takes everything that came from the server off this device. Calendars made from files stay. */
async function leave(): Promise<void> {
  const drop = () => {
    clearTimeout(timer);
    rows.clear();
    etags.clear();
    queue.clear();
    loose.clear();
    clearTimeout(watch);
    again = false;
  };
  drop();
  stop();
  await running?.catch(() => undefined);
  drop(); // what a round under way still put there would pass for a calendar already fetched at the next sign-in
  stuck.value = [];
  close();
  setSync({ phase: 'idle', last: null, waiting: 0, note: '' });
  const cals = store.calendars.peek();
  if (!cals.some((c) => c.source === 'local')) return forgetAll();
  await db.leave();
  for (const c of cals.filter((x) => x.source !== 'local')) await removeCalendar(c.id);
  batch(() => {
    account.value = null;
    mode.value = 'local';
  });
}
let parting: Promise<void> | null = null;
/** Only the server can take back the sealed cookie. Without a connection this is tried again as soon as there is one. */
const farewell = (): Promise<void> =>
  (parting ??= api('logout', { method: 'POST', body: JSON.stringify({ device: mine.peek().device }) })
    .then((r) => void (r.ok && local.set(LEAVING, null)), () => undefined)
    .finally(() => (parting = null)));
async function disconnect(): Promise<void> {
  local.set(LEAVING, true);
  const quiet = quit();
  await leave();
  void quiet.then(farewell);
}

function retry(key: string): void {
  const q = queue.get(key);
  if (!q) return;
  hold([{ ...q, error: undefined }]);
  void now();
}
/** Gives up on an edit and shows the server's version again. */
function putBack(key: string): void {
  const all = [key, ...[...queue.values()].filter((q) => q.after === key).map((q) => q.key)].flatMap((k) => queue.get(k) ?? []);
  const put = all.filter((q) => q.base).map((q): Resource => ({ calId: q.calId, href: q.href, etag: q.etag, ics: q.base! }));
  const gone = all.filter((q) => !q.base).map((q) => q.key);
  batch(() => {
    store.remove(gone);
    store.add(put);
    drop(all.map((q) => q.key));
  });
  // News about these events was set aside while the edits waited, so compare everything once.
  for (const q of all) {
    const row = rows.get(q.calId);
    if (row) row.ctag = row.token = undefined;
  }
  later(db.putResources(put));
  later(db.deleteResources(gone));
  tell({ put, gone });
  void now();
}

/** What was on this device when the app was opened: which calendars come from where, and which edits still have to go. */
export function ready(saved: CalendarRow[], waiting: Queued[]): void {
  Object.assign(remote, { connect, disconnect, now, subscribe, birthdays: wantBirthdays, retry, putBack });
  for (const r of saved) if (r.source === 'icloud' || r.source === 'feed' || r.source === 'birthdays') rows.set(r.id, r);
  for (const r of store.resources()) if (r.etag) etags.set(resKey(r.calId, r.href), r.etag);
  // The queue is saved before the calendar, so after a sudden stop it knows best.
  adopt(waiting);
  relay.queue = enqueue;
  relay.heard = heard;
}

export async function start(): Promise<void> {
  const last = await db.meta<number>('last').catch(() => null);
  if (last && !sync.peek().last) setSync({ last });

  for (const r of rows.values()) if (r.source === 'feed') heardOf(r);
  // A subscription that is removed elsewhere in the app is not refreshed again. Nor are the birthdays.
  effect(() => {
    const ids = new Set(store.calendars.value.map((c) => c.id));
    for (const id of [...rows.keys()]) if ((id.startsWith('feed-') || id === BORN) && !ids.has(id)) rows.delete(id);
  });

  // Back on the network, or back from the background: what was asked before that will hardly be answered. An edit that did
  // arrive is recognised when it is sent again.
  const afresh = (after = 0) => {
    if (local.get<boolean>(LEAVING)) return void farewell();
    if (running && Date.now() - began >= after) stop();
    void now();
  };
  addEventListener('online', () => afresh());
  addEventListener('offline', () => void (account.peek() && setSync({ phase: 'offline', note: '' })));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') Date.now() - (sync.peek().last ?? 0) > 15_000 && afresh(10_000);
    else if (queue.size) {
      release();
      void now(); // last chance before the phone suspends the app
    }
  });
  setInterval(() => void (document.visibilityState === 'visible' && sync.peek().phase !== 'signin' && now()), 90_000);
  // Signed out in another window: this one starts over, too.
  addEventListener('storage', (e) => void (e.key === LEAVING && e.newValue === 'true' && location.reload()));

  if (local.get<boolean>(LEAVING)) {
    await farewell();
    if (local.get<boolean>(LEAVING)) return; // no connection yet
  }
  if (account.peek()) return void now();
  // Nothing on this device, but the server still knows us: iOS sometimes clears storage and keeps the cookie.
  try {
    const me = await feel();
    if (me.user && me.home) await enter(me.user, me.home, me.server);
  } catch {
    /* no server, or offline */
  }
}
