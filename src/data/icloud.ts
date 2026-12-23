/**
 * Keeps this device and the calendar server the same, in both directions.
 *
 * The device always works from its own copy, so the app opens and edits without a connection. Edits go
 * into a queue that survives closing the app. Each is sent only if the server still has the version the
 * edit was made from; otherwise the two are merged, so nobody's change is silently lost.
 */
import { batch, effect } from '@preact/signals';
import { splitIcs } from '../core/bundle.ts';
import { asLink, newUid, withUid, type Change } from '../core/event.ts';
import { parseICS, text } from '../core/ics.ts';
import { many } from '../core/locale.ts';
import { merge3, sameEvent } from '../core/merge.ts';
import { plainTitle } from '../core/store.ts';
import { resKey, type Calendar, type Resource } from '../core/types.ts';
import { local, mode, say, store } from '../state.ts';
import { account, LEAVING, remote, servers, setSync, stuck, sync } from './account.ts';
import { api, bodyOf, changesSince, del, fetchBetween, fetchEvents, icsOf, listAll, listCalendars, pathOf, put, stop, Trouble, type Listed, type Remote, type Shelf } from './dav.ts';
import { db, later, noRoom, type CalendarRow, type Queued } from './db.ts';
import { begin, COLORS, dressed, forgetAll, putCalendar, relay, removeCalendar, sortCals, tell } from './library.ts';

const DAY = 86_400_000;
const rows = new Map<string, CalendarRow>();
/** The version of each event the server last told us about. */
const etags = new Map<string, string>();
const queue = new Map<string, Queued>();
/** Uploads on their way right now. */
const flying = new Set<string>();
let clock = 0;

const titleOf = (ics: string | null | undefined): string => {
  const ev = ics && parseICS(ics).flatMap((c) => c.comps).find((c) => c.name === 'VEVENT');
  return (ev && plainTitle(text(ev, 'SUMMARY'))) || 'An event';
};
const quoted = (ics: string | null | undefined) => `“${titleOf(ics)}”`;
const isRemote = (calId: string) => store.calendar(calId)?.source === 'icloud';
const dir = (href: string) => href.slice(0, href.lastIndexOf('/') + 1);
const list = (x: string[]) => (x.length < 2 ? (x[0] ?? 'version') : `${x.slice(0, -1).join(', ')} and ${x[x.length - 1]}`);

// ---------------------------------------------------------------- the queue of edits

function report(): void {
  const all = [...queue.values()];
  setSync({ waiting: all.length });
  stuck.value = all.filter((q) => q.error).map((q) => ({ key: q.key, title: titleOf(q.ics ?? q.base), why: q.error! }));
}
/** The oldest edit that can go now. One that waits for another stays back until that one is through. */
const next = (): Queued | undefined => [...queue.values()].sort((a, b) => a.at - b.at).find((x) => !x.error && !(x.after && queue.has(x.after)));

function enqueue(changes: Change[], before: Change[]): void {
  const was = new Map(before.map((b) => [resKey(b.calId, b.href), b.ics]));
  const add: Queued[] = [];
  const drop: string[] = [];
  const between = new Set(changes.map((c) => c.calId)).size > 1;
  let copy: string | undefined;
  for (const c of changes) {
    if (!isRemote(c.calId)) continue;
    const key = resKey(c.calId, c.href);
    const old = queue.get(key);
    const base = old ? (old.base ?? null) : (was.get(key) ?? null);
    const etag = old ? old.etag : etags.get(key);
    const settled = !flying.has(key) && (c.ics === null ? !!old && !old.etag && !old.tries : !!etag && c.ics === base);
    if (settled) {
      // Back where the server already is, or it never got there: nothing to send. It is still the version the server knows it by.
      const have = etag && store.resource(key);
      if (have) have.etag = etag;
      queue.delete(key);
      drop.push(key);
      continue;
    }
    const q: Queued = { key, calId: c.calId, href: c.href, ics: c.ics, etag, base, tries: old?.tries ?? 0, at: old?.at ?? (clock = Math.max(Date.now(), clock + 1)), rev: (old?.rev ?? 0) + 1 };
    // When an event moves between calendars, the original goes only once the copy has arrived.
    if (between && copy && c.ics === null) q.after = copy;
    if (between && c.ics !== null) copy ??= key;
    queue.set(key, q);
    add.push(q);
  }
  later(db.putQueue(add));
  later(db.deleteQueue(drop));
  report();
  if (add.length) soon(400);
}

/** One edit has gone through; `got` is what the server has now, or null when the event is gone there. */
function settle(q: Queued, got: { ics?: string; etag?: string } | null): void {
  if (got?.etag) etags.set(q.key, got.etag);
  else etags.delete(q.key);
  const cur = queue.get(q.key);
  if (cur && cur.rev !== q.rev) {
    // Edited again while the last version was on its way: that edit now builds on what was just saved.
    cur.etag = got?.etag;
    cur.base = got ? (got.ics ?? q.ics) : null;
    later(db.putQueue([cur]));
  } else {
    queue.delete(q.key);
    later(db.deleteQueue([q.key]));
    if (got) {
      const r: Resource = { calId: q.calId, href: q.href, etag: got.etag, ics: got.ics ?? q.ics! };
      const have = store.resource(q.key);
      if (have?.ics === r.ics) have.etag = r.etag;
      else store.add([r]);
      later(db.putResources([r]));
    }
  }
  report();
}

/** Keeps the edit on the device and asks the person, instead of throwing away what they wrote. */
function refuse(q: Queued, why: string): void {
  const cur = queue.get(q.key) ?? q;
  cur.error = why;
  queue.set(q.key, cur);
  later(db.putQueue([cur]));
  report();
  say(why, undefined, 6500);
}
function reason(q: Queued, status: number): string {
  const name = quoted(q.ics ?? q.base);
  const cal = store.calendar(q.calId)?.name ?? 'that calendar';
  if (status === 403) return `${name} could not be saved: ${cal} does not allow it`;
  if (status === 413) return `${name} could not be saved: it is too large`;
  return `${name} could not be saved: the calendar server said no (${status})`;
}

/** What the server has at this address now, or null for nothing. */
async function theirsAt(href: string): Promise<Remote | null> {
  const { got, unclear } = await fetchEvents(dir(href), [href]);
  if (unclear.length) throw new Trouble('server', 'The calendar server could not say.', unclear[0].status); // no reason to take it for deleted
  return got[0] ?? null;
}

async function send(q: Queued): Promise<void> {
  if ((q.rounds = (q.rounds ?? 0) + 1) > 5) throw new Trouble('busy', 'An event keeps changing on the server.');
  if (q.ics === null) {
    const r = await del(q.href, q.etag);
    if (r.status < 300 || r.status === 404 || r.status === 410) return settle(q, null);
    if (r.status !== 412) return refuse(q, reason(q, r.status));
    const theirs = await theirsAt(q.href);
    if (!theirs) return settle(q, null);
    // Same event under a new version number is nothing a person would call a change.
    if (q.base && sameEvent(q.base, theirs.ics)) return send({ ...q, etag: theirs.etag });
    settle({ ...q, rev: queue.get(q.key)?.rev ?? q.rev }, theirs);
    say(`${quoted(theirs.ics)} was just changed on another device, so it was kept`, {
      label: 'Delete anyway',
      run: () => {
        const change = [{ calId: q.calId, href: q.href, ics: null }];
        const before = store.apply(change);
        enqueue(change, before);
        later(db.deleteResources([q.key]));
      },
    });
    return;
  }

  const r = await put(q.href, q.ics, q.etag);
  if (r.status < 300) {
    if (r.etag && !r.etag.startsWith('W/')) return settle(q, { etag: r.etag });
    // No version number back means the server may have changed something: read what it made of it.
    const { got } = await fetchEvents(dir(q.href), [q.href]);
    return settle(q, got[0] ?? { etag: r.etag });
  }
  const taken = !q.etag && (r.status === 409 || /no-uid-conflict/.test(r.text));
  const missing = !!q.etag && (r.status === 404 || r.status === 410);
  if (r.status === 412 || taken || missing) return reconcile(q);
  return refuse(q, reason(q, r.status));
}

/** The server has something other than what this edit was made from. */
async function reconcile(q: Queued): Promise<void> {
  const theirs = await theirsAt(q.href);
  const cur = queue.get(q.key);
  if (cur) Object.assign(cur, { etag: theirs?.etag, base: theirs?.ics ?? null });
  if (cur?.ics === null) return; // deleted here in the meantime; that goes out next
  const mine = cur?.ics ?? q.ics!;
  if (!theirs) {
    if (!q.etag) return q.renamed ? refuse(q, reason(q, 412)) : rename(q); // the address is free, so the id must be in use elsewhere
    say(`${quoted(mine)} had been deleted on another device. Your change brought it back`);
    return send({ ...q, ics: mine, rev: cur?.rev ?? q.rev, etag: undefined, base: null });
  }
  if (sameEvent(theirs.ics, mine)) return settle({ ...q, rev: cur?.rev ?? q.rev }, theirs); // our own upload; only its answer got lost
  // Same event under a new version number is nothing a person would call a change.
  if (q.base && sameEvent(theirs.ics, q.base)) return send({ ...q, ics: mine, rev: cur?.rev ?? q.rev, etag: theirs.etag, base: theirs.ics });
  const m = merge3(q.base, mine, theirs.ics);
  const entry: Queued = { ...q, ...cur, ics: m.ics, etag: theirs.etag, base: theirs.ics };
  const r: Resource = { calId: q.calId, href: q.href, etag: theirs.etag, ics: m.ics };
  queue.set(q.key, entry);
  store.add([r]);
  later(db.putQueue([entry]));
  later(db.putResources([r]));
  say(m.clash.length ? `${quoted(m.ics)} was also changed on another device. Your ${list(m.clash)} was kept` : `${quoted(m.ics)} was also changed on another device. Both changes are in`);
  return send({ ...entry, rounds: q.rounds });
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
  for (const o of queue.values()) if (o.after === q.key) o.after = entry.key;
  queue.delete(q.key);
  queue.set(entry.key, entry);
  await db.putQueue([...queue.values()]);
  await db.deleteQueue([q.key]);
  await db.putResources([r]);
  await db.deleteResources([q.key]);
  return send({ ...entry });
}

async function push(): Promise<void> {
  // Oldest first, for as long as there are any: more may arrive while this runs.
  for (let q = next(), guard = 0; q && guard < 1000; q = next(), guard++) {
    flying.add(q.key);
    q.tries++;
    later(db.putQueue([q]));
    try {
      await send({ ...q, rounds: 0 });
    } catch (e) {
      if (!(e instanceof Trouble) || e.kind !== 'server') throw e;
      refuse(q, reason(q, e.status)); // only this one; the others can still go
    } finally {
      flying.delete(q.key);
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
      if (hrefs.length > BATCH) setSync({ note: `${row.name}: ${done} of ${hrefs.length}` });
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
    if (lost.length) say(`${store.calendar(id)?.name ?? 'A calendar'} is no longer there. ${many(lost.length, 'change')} could not be sent`, undefined, 6500);
    for (const k of lost) queue.delete(k);
    for (const h of known(id)) etags.delete(resKey(id, h));
    rows.delete(id);
    await db.deleteQueue(lost);
    await removeCalendar(id);
    report();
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

async function readFeed(row: CalendarRow, first = false): Promise<string> {
  const r = await api('feed', { method: 'POST', body: JSON.stringify({ url: row.url, etag: row.ctag ?? '' }), headers: { 'content-type': 'application/json' } });
  const off = () => !first && !rows.has(row.id); // taken off the list while it was being read
  if (r.status === 304) {
    row.checked = Date.now();
    if (!off()) await db.putCalendars([row]);
    return row.name;
  }
  if (!r.ok) throw new Trouble('server', 'That link could not be read.', r.status);
  const o = splitIcs(await icsOf(r), row.id, row.name);
  if (off()) return row.name;
  const cal = { ...plain(row), name: row.id.startsWith('feed-') && o.name ? o.name : row.name };
  const entry: CalendarRow = { ...row, ...cal, ctag: r.headers.get('x-feed-etag') ?? undefined, checked: Date.now() };
  rows.set(row.id, entry);
  await putCalendar(cal, o.resources, { ctag: entry.ctag, checked: entry.checked });
  return cal.name;
}
async function feeds(byHand: boolean): Promise<void> {
  for (const row of [...rows.values()].filter((r) => r.source === 'feed' && r.url && (byHand || Date.now() - (r.checked ?? 0) > 2 * 3_600_000))) {
    try {
      await readFeed(row);
    } catch (e) {
      if (e instanceof Trouble && (e.kind === 'offline' || e.kind === 'signin')) throw e;
      row.checked = Date.now(); // a dead link must not hold up the rest
    }
  }
}
async function subscribe(link: string): Promise<string> {
  const url = asLink(link);
  const here = [...rows.values()].find((r) => r.source === 'feed' && r.url === url);
  if (here) throw new Error(`You already have that one. It is called ${store.calendar(here.id)?.name ?? here.name}.`);
  const id = `feed-${Date.now().toString(36)}`;
  const used = new Set(store.calendars.value.map((c) => c.color));
  const name = await readFeed({ id, key: id, name: 'Subscribed calendar', color: COLORS.find((c, i) => i % 2 && !used.has(c)) ?? COLORS[9], source: 'feed', url, readOnly: true, shared: false, order: 200 + rows.size }, true);
  tell('anew');
  return name;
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
    for (const q of queue.values()) q.error = undefined;
    report();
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
    // What another window could not send before it was closed. If it is still open after all, the same thing sent twice does no harm.
    for (const q of await db.queue()) if (!queue.has(q.key) && !q.error && began - q.at > 120_000) queue.set(q.key, q);
    await push();
    const found = await look(acc.home);
    if (!found.list.length && [...rows.keys()].some((k) => k.startsWith('ic:'))) throw new Trouble('server', 'The calendar server sent no calendars.');
    await take(found);
    await pullAll(found.list, byHand);
    await feeds(byHand);
    trouble = 0;
    const last = Date.now();
    if (next()) again = true;
    setSync({ phase: again ? 'working' : 'idle', last, note: '' });
    later(db.setMeta('last', last));
  } catch (e) {
    const t = e instanceof Trouble ? e : new Trouble('server', noRoom(e) ? 'This device has no room left for the calendars.' : 'Something went wrong while syncing.');
    if (!(e instanceof Trouble) && !noRoom(e)) console.error(e);
    if (t.kind === 'signin') setSync({ phase: 'signin', note: t.message });
    else {
      trouble++;
      setSync(t.kind === 'offline' ? { phase: 'offline', note: '' } : { phase: 'problem', note: t.message });
      soon(Math.min(15 * 60_000, 15_000 * 2 ** Math.min(trouble - 1, 6)));
    }
  }
}

// ---------------------------------------------------------------- signing in and out

async function adopt(user: string, home: string, server?: string): Promise<number> {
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
  const r = await api('login', { method: 'POST', body: JSON.stringify({ user, password, ...(server ? { server } : {}) }), headers: { 'content-type': 'application/json' } }).catch((e) => {
    if (due) local.set(LEAVING, true);
    throw e;
  });
  const me = JSON.parse(await bodyOf(r)) as { user: string; home: string };
  const n = await adopt(me.user, me.home, server);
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
    again = false;
  };
  drop();
  stop();
  await running?.catch(() => undefined);
  drop(); // what a round under way still put there would pass for a calendar already fetched at the next sign-in
  stuck.value = [];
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
  (parting ??= api('logout', { method: 'POST', body: '{}' })
    .then((r) => void (r.ok && local.set(LEAVING, null)), () => undefined)
    .finally(() => (parting = null)));
async function disconnect(): Promise<void> {
  local.set(LEAVING, true);
  await leave();
  void farewell();
}

function retry(key: string): void {
  const q = queue.get(key);
  if (!q) return;
  q.error = undefined;
  report();
  void now();
}
/** Gives up on an edit and shows the server's version again. */
function putBack(key: string): void {
  const all = [key, ...[...queue.values()].filter((q) => q.after === key).map((q) => q.key)];
  batch(() => {
    for (const k of all) {
      const q = queue.get(k);
      if (!q) continue;
      queue.delete(k);
      if (q.base) {
        const r: Resource = { calId: q.calId, href: q.href, etag: q.etag, ics: q.base };
        store.add([r]);
        later(db.putResources([r]));
      } else {
        store.remove([k]);
        later(db.deleteResources([k]));
      }
      // News about this event was set aside while the edit waited, so compare everything once.
      const row = rows.get(q.calId);
      if (row) row.ctag = row.token = undefined;
    }
  });
  later(db.deleteQueue(all));
  report();
  void now();
}

export async function start(): Promise<void> {
  Object.assign(remote, { connect, disconnect, now, subscribe, retry, putBack });
  try {
    for (const r of await db.calendars()) if (r.source === 'icloud' || r.source === 'feed') rows.set(r.id, r);
    for (const q of await db.queue()) queue.set(q.key, q);
    setSync({ last: (await db.meta<number>('last')) ?? null });
  } catch {
    /* no storage: everything is fetched again */
  }
  for (const r of store.resources()) if (r.etag) etags.set(resKey(r.calId, r.href), r.etag);
  // The queue is saved before the calendar, so after a sudden stop it knows best.
  batch(() => {
    for (const q of queue.values()) {
      if (q.etag) etags.set(q.key, q.etag);
      const have = store.resource(q.key)?.ics ?? null;
      if (have === q.ics) continue;
      if (q.ics === null) store.remove([q.key]);
      else store.add([{ calId: q.calId, href: q.href, etag: q.etag, ics: q.ics }]);
    }
  });
  relay.queue = enqueue;
  for (const [changes, before] of relay.early.splice(0)) enqueue(changes, before); // edits made while this was loading
  report();

  // A subscription that is removed elsewhere in the app is not refreshed again.
  effect(() => {
    const ids = new Set(store.calendars.value.map((c) => c.id));
    for (const id of [...rows.keys()]) if (id.startsWith('feed-') && !ids.has(id)) rows.delete(id);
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
    else if (queue.size) void now(); // last chance before the phone suspends the app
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
    const me = (await (await api('me')).json()) as { user?: string | null; home?: string; server?: string; servers?: string[] };
    servers.value = me.servers ?? [];
    if (me.user && me.home) await adopt(me.user, me.home, me.server);
  } catch {
    /* no server, or offline */
  }
}
