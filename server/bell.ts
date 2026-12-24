/**
 * Watches the calendars of one account while the app is closed, and sends notifications to its devices.
 *
 * It exists only for those who turn notifications on. What it needs for that it keeps in its box, sealed with SESSION_SECRET: the
 * sign-in to the calendar server, a copy of what is still to come, and where the devices are. When the last device turns them
 * off or signs out, or when the secret is another one, the box is emptied.
 */
import { answers, changesIn, eventsIn, pathOf, question, readCalendars, versionsIn, type Author, type Listed } from '../src/core/caldav.ts';
import { splitIcs } from '../src/core/bundle.ts';
import { DAY_MS } from '../src/core/cal.ts';
import { isBorn } from '../src/core/cards.ts';
import { isMe, type Me } from '../src/core/guests.ts';
import { decodeIcs } from '../src/core/ics.ts';
import { difference, steps, type Step } from '../src/core/news.ts';
import { WISHES, type Signup, type Standing } from '../src/core/notify.ts';
import { UTC, utcToWall, wallMinutes, zoneFor } from '../src/core/tz.ts';
import type { Calendar, Resource } from '../src/core/types.ts';
import { fetchForecast, placeForZone, type Forecast } from '../src/core/weather.ts';
import { tr } from '../src/core/words.ts';
import { basic, dav, lock, Problem, publicHost, readLink, secretOf, unlock, type Env, type Session } from './common.ts';
import { asked, dayIn, lasts, newsOf, plan, shelfOf, speak, summary, together, zoneOf, type Happened, type Notice } from './plan.ts';
import { mailbox, send, type Fate, type Stamps } from './push.ts';
import { parseXml } from './xml.ts';

/** Where things are kept, and what rings the alarm clock. Cloudflare and Node each have their own. */
export interface Box {
  get(key: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
  put(key: string, value: Uint8Array<ArrayBuffer>): Promise<void>;
  drop(key: string): Promise<void>;
  empty(): Promise<void>;
  wake(at: number): Promise<void>;
}

interface Device extends Signup {
  /** When it was last in use, and how many news it has had since. */
  seen: number;
  badge: number;
}
interface Letter extends Notice {
  device: string;
  tries?: number;
}
/** One event, by its address. Without `ics` it is known, but nothing of it is still to come. */
type Book = Map<string, { etag: string; ics: string }>;
interface Kept {
  slot: string;
  cal: Calendar;
  ctag?: string;
  /** What `ctag` will be when all in `todo` has been read. */
  goal?: string;
  token?: string;
  /** The version of a link. */
  etag?: string;
  read: number;
  /** When all of it was last read. 0: not yet, so nothing in it is news. */
  whole: number;
  /** Addresses still to be asked for. */
  todo: string[];
  /** Until then its events are asked for one by one: the server would not send many at once. */
  single?: number;
}
interface Found extends Step {
  slot: string;
  by?: Author;
}
interface Account {
  session: Session;
  origin: string;
  devices: Device[];
  stamps: Stamps;
  kept: Kept[];
  slots: number;
  /** Worked out ahead from the calendars, up to `planned`. All before `rung` has been sent. */
  due: Letter[];
  planned: number;
  rung: number;
  /** One by one: news, and what could not be delivered yet. */
  post: Letter[];
  found: Found[];
  /** Edits made in the app a moment ago, and addresses where one of them went wrong. */
  mine: { href: string; ics: string | null }[];
  again: string[];
  next: number;
  checked: number | null;
  /** How often in a row the password was not accepted, and since when. */
  refused: number;
  since: number;
  warned: boolean;
  /** Until then the server is not asked who changed something: it did not like the question. */
  shy: number;
  wx: Record<string, { at: number; f: Forecast }>;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
/** So many requests may be made each time it wakes up. Cloudflare's free plan allows 50. */
const BUDGET = 40;
const MANY = 40;
const AHEAD = 36 * HOUR;
class Enough extends Error {}

const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const words = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
/** Only what makes sense is taken from what the app says. */
function signup(m: Record<string, unknown>, env: Env): Signup {
  const device = words(m.device, 64);
  if (!/^[\w-]{8,64}$/.test(device)) throw new Problem(400, 'form', 'That request could not be read.');
  const w = (m.wishes ?? {}) as Record<string, unknown>;
  const minutes = (v: unknown, usual: number | null, from: number, to: number) => (v === null ? null : typeof v === 'number' && v >= from && v <= to ? Math.round(v) : usual);
  let tag = words(m.tag, 40);
  try {
    new Intl.DateTimeFormat(tag);
  } catch {
    tag = 'en-GB';
  }
  const p = m.place as { name?: unknown; lat?: unknown; lon?: unknown } | null | undefined;
  return {
    device,
    box: mailbox(m.box, env),
    wishes: {
      usual: minutes(w.usual, WISHES.usual, 0, 40_320),
      whole: minutes(w.whole, WISHES.whole, -40_320, 1439),
      leave: w.leave !== false,
      news: w.news !== false,
      morning: minutes(w.morning, WISHES.morning, 0, 1439),
      evening: minutes(w.evening, WISHES.evening, 0, 1439),
    },
    lang: m.lang === 'nb' ? 'nb' : 'en',
    tag,
    h12: m.h12 === true,
    tz: zoneFor(words(m.tz, 60)) ? words(m.tz, 60) : 'UTC',
    fahrenheit: m.fahrenheit === true,
    place: p && typeof p.lat === 'number' && typeof p.lon === 'number' ? { name: words(p.name, 100), lat: p.lat, lon: p.lon } : null,
    off: list(m.off, 300).map((x) => words(x, 600)).filter(Boolean),
    names: Object.fromEntries(Object.entries((m.names ?? {}) as object).filter((e) => typeof e[1] === 'string' && e[1]).slice(0, 300).map(([id, name]) => [id, words(name, 200)])),
    told: Object.fromEntries(Object.entries((m.told ?? {}) as object).filter((e): e is [string, boolean] => typeof e[1] === 'boolean').slice(0, 300)),
    links: list(m.links, 30).flatMap((x) => {
      const { id, url, name } = (x ?? {}) as Record<string, unknown>;
      const at = words(url, 2000).trim().replace(/^webcals?:\/\//i, 'https://');
      return typeof id === 'string' && URL.canParse(at) && publicHost(new URL(at)) ? [{ id: id.slice(0, 600), url: at, name: words(name, 200) }] : [];
    }),
    born: list(m.born, 2000).flatMap((x): [string, string][] => (Array.isArray(x) && words(x[0], 300) && isBorn(words(x[1], 10)) ? [[words(x[0], 300), x[1]]] : [])),
  };
}

export class Bell {
  private box: Box;
  private env: Env;
  private clock: () => number;
  private opened: Promise<Account | null> | null = null;
  private books = new Map<string, Book>();
  private touched = new Set<string>();
  private busy = false;
  private left = 0;

  constructor(box: Box, env: Env, clock: () => number = Date.now) {
    this.box = box;
    this.env = env;
    this.clock = clock;
  }

  // ---------------------------------------------------------------- the box

  private async store(key: string, value: unknown): Promise<void> {
    const packed = new Response(new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip')));
    await this.box.put(key, await lock(new Uint8Array(await packed.arrayBuffer()), `eventide-bell-1 ${key}`, this.env));
  }
  /** Undefined: there is nothing. Null: it cannot be read, which means that the secret is another one. */
  private async fetch<T>(key: string): Promise<T | null | undefined> {
    const sealed = await this.box.get(key);
    if (!sealed) return undefined;
    const packed = await unlock(sealed, `eventide-bell-1 ${key}`, this.env);
    return packed && ((await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).json()) as T);
  }
  private open(): Promise<Account | null> {
    return (this.opened ??= (async () => {
      secretOf(this.env); // without any secret nothing is thrown away
      const a = await this.fetch<Account>('account');
      if (a === null) await this.box.empty();
      return a ?? null;
    })().catch((e) => {
      this.opened = null;
      throw e;
    }));
  }
  private async close(): Promise<void> {
    this.opened = Promise.resolve(null);
    this.books.clear();
    this.touched.clear();
    await this.box.empty();
  }
  private async book(slot: string): Promise<Book> {
    let b = this.books.get(slot);
    if (!b) this.books.set(slot, (b = new Map((await this.fetch<[string, string, string][]>(slot))?.map(([href, etag, ics]) => [href, { etag, ics }]) ?? [])));
    return b;
  }
  /** Writes down where things stand, and when to go on. */
  private async save(a: Account): Promise<void> {
    for (const slot of this.touched) {
      const b = this.books.get(slot);
      this.touched.delete(slot);
      if (b && a.kept.some((k) => k.slot === slot)) await this.store(slot, [...b].map(([href, v]) => [href, v.etag, v.ics]));
      else await this.box.drop(slot);
    }
    await this.store('account', a);
    await this.box.wake(Math.max(this.clock() + 50, Math.min(a.next, a.planned - AHEAD / 3, a.mine.length ? 0 : Infinity, ...a.post.map((l) => l.at), ...a.due.map((l) => l.at))));
  }

  // ---------------------------------------------------------------- what the app says

  async tell(m: Record<string, unknown> & { do?: string; session?: Session; origin?: string }): Promise<object> {
    let a = await this.open();
    const now = this.clock();
    if (m.do === 'on') {
      const s = signup(m, this.env);
      const was = a?.devices.find((d) => d.device === s.device);
      a ??= { session: m.session!, origin: m.origin!, devices: [], stamps: {}, kept: [], slots: 0, due: [], planned: 0, rung: now, post: [], found: [], mine: [], again: [], next: 0, checked: null, refused: 0, since: 0, warned: false, shy: 0, wx: {} };
      this.opened = Promise.resolve(a);
      if (m.session!.t >= a.session.t) a.session = m.session!;
      a.origin = m.origin!;
      // A phone that was set up anew has another name, but its mailbox is the same.
      a.devices = [...a.devices.filter((d) => d.device !== s.device && d.box.endpoint !== s.box.endpoint), { ...s, seen: now, badge: was?.badge ?? 0 }].sort((x, y) => y.seen - x.seen).slice(0, 12);
      a.planned = 0;
      if (!was || s.links.some((l) => !was.links.some((x) => x.url === l.url))) a.next = 0;
      if (a.kept.some((k) => k.read)) await this.replan(a); // so that the answer says what comes next by the new wishes
      await this.save(a);
      return this.standing(a, s.device);
    }
    if (!a) return { on: false, checked: null } satisfies Standing;
    const device = a.devices.find((d) => d.device === m.device);
    switch (m.do) {
      case 'off':
        a.devices = a.devices.filter((d) => d !== device);
        if (!a.devices.length) await this.close();
        else await this.save(a);
        return { on: false, checked: null } satisfies Standing;
      case 'seen':
        if (device) {
          Object.assign(device, { seen: now, badge: Math.max(0, Math.min(999, Math.round(Number(m.badge)) || 0)) });
          await this.save(a);
        }
        return this.standing(a, device?.device);
      case 'test': {
        if (!device) return { fate: 'gone' };
        const { names } = speak(device);
        const next = this.standing(a, device.device).next;
        const today = dayIn(zoneOf(device), now);
        const wall = next && utcToWall(zoneOf(device), next.at);
        const body = next ? tr`This is how it looks. Next up: ${next.title}, ${names.date(Math.floor(wall! / DAY_MS), today)} ${names.time(wallMinutes(wall!))}.` : tr`This is how it looks.`;
        const fate = await this.deliver(a, device, { kind: 'word', at: now, until: now + 5 * MIN, title: tr`Notifications work`, body, to: '/' });
        if (a.devices.length) await this.save(a);
        else await this.close();
        return { fate };
      }
      case 'later': {
        const at = Number(m.at);
        const to = words(m.to, 2000);
        if (device && at > now && at < now + 30 * DAY_MS && to.startsWith('/?')) {
          a.post.push({ kind: 'word', device: device.device, at, until: at + HOUR, title: words(m.title, 300), body: words(m.body, 1000), to });
          await this.save(a);
        }
        return { on: !!device };
      }
      case 'signed':
        Object.assign(a, { session: m.session!, refused: 0, warned: false, next: 0 });
        await this.save(a);
        return {};
      case 'mine':
        a.mine.push({ href: pathOf(words(m.href, 4000)), ics: typeof m.ics === 'string' ? m.ics : null });
        await this.save(a);
        return {};
      case 'again': {
        const href = pathOf(words(m.href, 4000));
        a.mine = a.mine.filter((x) => x.href !== href);
        a.again.push(href);
        a.next = 0;
        await this.save(a);
        return {};
      }
      default:
        return this.standing(a, device?.device);
    }
  }
  private standing(a: Account, device?: string): Standing {
    const on = a.devices.some((d) => d.device === device);
    const next = [...a.due, ...a.post].filter((l) => l.device === device && (l.kind === 'event' || l.kind === 'leave') && l.at > this.clock()).sort((x, y) => x.at - y.at)[0];
    return {
      on,
      checked: a.checked,
      ...((!a.checked || a.kept.some((k) => k.cal.source === 'icloud' && !k.read)) && !a.refused && { reading: true }),
      ...(a.refused > 2 ? { trouble: 'signin' as const } : a.checked && this.clock() - a.checked > 3 * HOUR && { trouble: 'away' as const }),
      ...(next && { next: { title: next.title, at: next.at } }),
    };
  }

  // ---------------------------------------------------------------- waking up

  /** Sends what is due, then has a look at the calendars if it is time for that. Never fails: it always sets the alarm for the next time. */
  async wake(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.left = BUDGET;
    let a: Account | null = null;
    let locked = true;
    try {
      a = await this.open();
      locked = false;
      if (!a) return;
      await this.handOver(a);
      await this.ring(a);
      if (this.clock() >= a.next) {
        a.next = this.clock() + this.every(a);
        await this.check(a);
      }
      this.report(a);
      if (a.planned - this.clock() < AHEAD / 2) await this.replan(a);
      await this.ring(a);
    } catch (e) {
      // There is more to do than fits into one go. Anything else is tried again next time.
      if (a && e instanceof Enough) a.next = Math.min(a.next, this.clock() + 200);
    } finally {
      this.busy = false;
      try {
        if (a && (await this.opened) === a) {
          if (a.devices.length) await this.save(a);
          else await this.close();
        } else if (locked) await this.box.wake(this.clock() + HOUR); // no secret, or no answer from where things are kept
      } catch {
        await this.box.wake(this.clock() + 10 * MIN).catch(() => undefined);
      }
      this.books.clear();
      this.touched.clear();
    }
  }
  private spend = (): void => {
    if (this.left-- <= 0) throw new Enough();
  };
  /** Often enough by day, seldom at night, and hardly at all while nobody has signed in again. */
  private every(a: Account): number {
    const own = Number(this.env.CHECK_EVERY);
    if (a.warned) return 6 * HOUR;
    if (own > 0) return own * MIN;
    const h = wallMinutes(utcToWall(a.devices[0] ? zoneOf(a.devices[0]) : UTC, this.clock())) / 60;
    return h >= 23 || h < 6 ? 20 * MIN : 5 * MIN;
  }

  /** Edits made in the app are in the copy at once: their alerts may be due before the calendars are read again, and they are no news. */
  private async handOver(a: Account): Promise<void> {
    if (!a.mine.length) return;
    const zone = a.devices[0] ? zoneOf(a.devices[0]) : UTC;
    for (const m of a.mine.splice(0)) {
      const k = a.kept.find((x) => x.cal.source === 'icloud' && m.href.startsWith(x.cal.url!));
      if (!k?.whole) continue;
      const book = await this.book(k.slot);
      if (m.ics === null) book.delete(m.href);
      else book.set(m.href, { etag: '', ics: lasts(k.cal.id, m.href, m.ics, zone, this.clock()) ? m.ics : '' });
      this.touched.add(k.slot);
    }
    await this.replan(a);
  }

  // ---------------------------------------------------------------- sending

  private me = (a: Account): Me => ({ user: a.session.u, home: a.session.h });

  /** Sends everything that is due by now. */
  private async ring(a: Account): Promise<void> {
    const now = this.clock() + 250;
    a.rung = Math.max(a.rung, now);
    const [ready, wait] = [[...a.post, ...a.due].filter((l) => l.at <= now), a.post.filter((l) => l.at > now)];
    a.due = a.due.filter((l) => l.at > now);
    a.post = [...ready, ...wait];
    for (const d of [...a.devices]) {
      const all = ready.filter((l) => l.device === d.device);
      const news = all.filter((l) => l.kind === 'news' && l.until > now);
      const groups = [...(news.length > 3 ? [news] : news.map((l) => [l])), ...all.filter((l) => !news.includes(l)).map((l) => [l])];
      for (const g of groups) {
        const l = g[0];
        const done = () => (a.post = a.post.filter((x) => !g.includes(x)));
        if (l.until <= now) {
          done();
          continue;
        }
        this.spend();
        let n: Notice = g.length > 1 ? together(d, g) : l;
        if (l.kind === 'morning' || l.kind === 'evening') {
          const store = shelfOf(d, this.calendars(a, d), await this.resources(a, d));
          n = { ...l, ...summary(d, store, this.me(a), l.kind, this.clock(), await this.weather(a, d)) };
        }
        if (l.kind === 'news') d.badge += g.length;
        const fate = await this.deliver(a, d, n);
        done();
        if (fate === 'later') {
          if (l.kind === 'news') d.badge -= g.length;
          const tries = (l.tries ?? 0) + 1;
          a.post.push(...g.map((x) => ({ ...x, tries, at: this.clock() + Math.min(2 ** tries, 30) * MIN })));
        }
        if (fate === 'gone') break;
      }
    }
    a.post = a.post.filter((l) => a.devices.some((d) => d.device === l.device));
  }
  private async deliver(a: Account, d: Device, n: Notice): Promise<Fate> {
    const now = this.clock();
    const fate = await send(d.box, { title: n.title, body: n.body, to: n.to, lang: d.lang, ttl: Math.max(60, (n.until - now) / 1000), ...(n.kind === 'news' && { badge: d.badge }) }, a.origin, a.stamps, this.env, now);
    if (fate === 'gone') a.devices = a.devices.filter((x) => x !== d);
    return fate;
  }
  /** The last good forecast will do for a day: who gives it does not always answer a server. */
  private async weather(a: Account, d: Device): Promise<Forecast | null> {
    const p = d.place ?? placeForZone(d.tz);
    const key = `${p.lat.toFixed(2)} ${p.lon.toFixed(2)}`;
    const have = a.wx[key];
    if (have && this.clock() - have.at < 2 * HOUR) return have.f;
    try {
      this.spend();
      a.wx = { [key]: { at: this.clock(), f: await fetchForecast(p.lat, p.lon, d.tz, AbortSignal.timeout(8000)) } };
    } catch (e) {
      if (e instanceof Enough) throw e;
    }
    const f = a.wx[key];
    return f && this.clock() - f.at < DAY_MS ? f.f : null;
  }

  // ---------------------------------------------------------------- planning ahead

  /** The calendars of the account and those behind the links of this device, by the names it has for them. */
  private calendars(a: Account, d: Device): Calendar[] {
    return a.kept.flatMap((k) => (k.cal.id.startsWith('link:') ? d.links.filter((l) => l.url === k.cal.url).map((l) => ({ ...k.cal, id: l.id, name: l.name || k.cal.name })) : [{ ...k.cal, name: d.names[k.cal.id] ?? k.cal.name }]));
  }
  private async resources(a: Account, d: Device): Promise<Resource[]> {
    const out: Resource[] = [];
    for (const k of a.kept) {
      const ids = k.cal.id.startsWith('link:') ? d.links.filter((l) => l.url === k.cal.url).map((l) => l.id) : [k.cal.id];
      const book = ids.length ? await this.book(k.slot) : new Map();
      for (const calId of ids) for (const [href, v] of book) if (v.ics) out.push({ calId, href: this.hrefFor(k, calId, href), etag: v.etag, ics: v.ics });
    }
    return out;
  }
  /** Events behind a link are named after the calendar they are shown in. */
  private hrefFor = (k: Kept, calId: string, href: string): string => (k.cal.id.startsWith('link:') ? href.replace(`/${k.cal.id}/`, `/${calId}/`) : href);

  private async replan(a: Account): Promise<void> {
    const to = this.clock() + AHEAD;
    const due: Letter[] = [];
    for (const d of a.devices) {
      const res = await this.resources(a, d);
      due.push(...plan(d, shelfOf(d, this.calendars(a, d), res), this.me(a), a.rung, to).map((n) => ({ ...n, device: d.device })));
    }
    a.due = due;
    a.planned = to;
  }

  /** Tells each device what others did. */
  private report(a: Account): void {
    const found = a.found.splice(0);
    if (!found.length) return;
    a.planned = 0;
    const me = this.me(a);
    const now = this.clock();
    const uid = (ics: string | null) => /^UID[^:]*:(.+?)\r?$/m.exec(ics ?? '')?.[1];
    const alive = new Set(found.map((f) => uid(f.after)));
    for (const d of a.devices) {
      if (!d.wishes.news) continue;
      const zone = zoneOf(d);
      for (const f of found) {
        const k = a.kept.find((x) => x.slot === f.slot);
        if (!k) continue;
        for (const cal of this.calendars({ ...a, kept: [k] }, d)) {
          if (d.off.includes(cal.id)) continue;
          const key = `${cal.id}\n${this.hrefFor(k, cal.id, f.href)}`;
          speak(d);
          const invited = !!asked(key, f.after, me) && !asked(key, f.before, me);
          if (!invited && !(d.told[cal.id] ?? (cal.shared || cal.source === 'feed'))) continue;
          if (f.by && isMe({ email: f.by.at, at: f.by.at }, me)) continue;
          let diff = difference(key, f.before || null, f.after, zone, dayIn(zone, now));
          // It was there before, but so far away that nothing was kept of it.
          if (diff && f.before === '') diff = { ...diff, kind: 'changed', parts: [] };
          if (!diff || (diff.now.end <= now && !(diff.was && diff.was.end > now))) continue;
          if (diff.kind === 'deleted' && alive.has(uid(f.before))) continue; // it moved to another calendar
          const h: Happened = { d: diff, key, cal, by: f.by?.name ?? '', after: f.after };
          a.post.push({ ...newsOf(d, h, me, now), device: d.device });
        }
      }
    }
  }

  // ---------------------------------------------------------------- reading the calendars

  private async ask(a: Account, method: string, path: string, body?: string, depth = '1'): Promise<{ status: number; etag: string; text: string }> {
    const s = a.session;
    const headers: Record<string, string> = body ? { 'content-type': 'application/xml; charset=utf-8', depth } : {};
    const { res, url } = await dav(new URL(path, s.o), basic(s.u, s.p), { method, headers, body }, this.env, Date.now() + 30_000, this.spend);
    if (res.status === 401) {
      await res.body?.cancel();
      throw new Problem(401, 'signin', 'The calendar server no longer accepts this password.');
    }
    if (url.origin !== s.o) a.session = { ...s, o: url.origin };
    return { status: res.status, etag: res.headers.get('etag') ?? '', text: await res.text() };
  }
  private async many(a: Account, method: string, path: string, body: string, depth?: string) {
    const r = await this.ask(a, method, path, body, depth);
    return { status: r.status, m: r.status === 207 ? answers(parseXml(r.text)) : null };
  }

  private async check(a: Account): Promise<void> {
    const now = this.clock();
    let shelf;
    try {
      const { m } = await this.many(a, 'PROPFIND', a.session.h, question.calendars);
      if (!m) return;
      shelf = readCalendars(m.items, a.session.h, () => '#888888');
    } catch (e) {
      if (e instanceof Problem && e.code === 'signin') this.refuse(a);
      throw e;
    }
    Object.assign(a, { refused: 0, warned: false, checked: now });

    // Which calendars there are now. One the server is unsure about stays as it is.
    const links = [...new Map(a.devices.flatMap((d) => d.links).map((l) => [l.url, l])).values()];
    const there = new Map<string, Listed>([
      ...shelf.list.map((l): [string, Listed] => [l.cal.id, l]),
      ...links.map((l): [string, Listed] => [`link:${l.url}`, { cal: { id: `link:${l.url}`, name: l.name, color: '#888888', source: 'feed', url: l.url, readOnly: true, shared: false, order: 99 } }]),
    ]);
    const unclear = new Set(shelf.unclear.map((h) => `ic:${h}`));
    for (const k of a.kept) if (!there.has(k.cal.id) && !unclear.has(k.cal.id)) this.touched.add(k.slot);
    const before = a.kept.length;
    a.kept = a.kept.filter((k) => there.has(k.cal.id) || unclear.has(k.cal.id));
    if (a.kept.length < before) a.planned = 0;
    for (const l of there.values()) {
      const k = a.kept.find((x) => x.cal.id === l.cal.id);
      if (k) k.cal = l.cal;
      else a.kept.push({ slot: `c${++a.slots}`, cal: l.cal, read: 0, whole: 0, todo: [] });
    }
    for (const href of a.again) {
      const k = a.kept.find((x) => x.cal.source === 'icloud' && href.startsWith(x.cal.url!));
      if (k && !k.todo.includes(href)) k.todo.push(href);
    }

    for (const k of [...a.kept]) {
      const l = there.get(k.cal.id);
      if (!l) continue;
      try {
        if (k.cal.source === 'feed') {
          if (now - k.read >= Math.min(30 * MIN, this.every(a) * 6)) await this.readFeed(a, k);
        } else if (!k.whole || k.todo.length || now - k.whole > 30 * DAY_MS || (l.ctag ? l.ctag !== k.ctag : l.token ? l.token !== k.token : now - k.read > 30 * MIN)) await this.readCalendar(a, k, l);
      } catch (e) {
        if (e instanceof Enough || (e instanceof Problem && e.code === 'signin')) throw e;
        k.read ||= now; // it was tried, and will be again
      }
    }
    a.again = [];
  }

  /** One refusal can be a hiccup. After three, over a quarter of an hour, somebody has to sign in again, and is told so once. */
  private refuse(a: Account): void {
    const now = this.clock();
    if (!a.refused++) a.since = now;
    if (a.refused < 3 || now - a.since < Math.min(15 * MIN, this.every(a) * 2) || a.warned) return;
    a.warned = true;
    a.next = now + this.every(a);
    for (const d of a.devices) {
      speak(d);
      a.post.push({ kind: 'word', device: d.device, at: now, until: now + 3 * DAY_MS, title: tr`Sign in again`, body: tr`Your calendars can no longer be read. Open Eventide and sign in, or alerts for new events will not come.`, to: '/' });
    }
  }

  private async readCalendar(a: Account, k: Kept, l: Listed): Promise<void> {
    const url = k.cal.url!;
    const now = this.clock();
    const zone = a.devices[0] ? zoneOf(a.devices[0]) : UTC;
    const book = await this.book(k.slot);
    const hush = new Set(a.again);
    const keep = (href: string, etag: string, ics: string, by?: Author) => {
      const was = book.get(href);
      book.set(href, { etag, ics: lasts(k.cal.id, href, ics, zone, now) ? ics : '' });
      this.touched.add(k.slot);
      if (k.whole && !hush.has(href) && was?.ics !== ics) a.found.push({ slot: k.slot, href, before: was ? was.ics : null, after: ics, by });
      else a.planned = 0;
    };
    const lose = (href: string) => {
      const was = book.get(href);
      if (!book.delete(href)) return;
      this.touched.add(k.slot);
      if (k.whole && was!.ics && !hush.has(href)) a.found.push({ slot: k.slot, href, before: was!.ics, after: null });
      else a.planned = 0;
    };

    // What changed since the last time.
    let token = k.whole && now - k.whole < 30 * DAY_MS ? k.token : undefined;
    if (token) k.goal = l.ctag;
    for (let page = 0; token && page < 20; page++) {
      const { m } = await this.many(a, 'REPORT', url, question.changes(token), '0');
      const c = m && changesIn(m.items, url);
      if (!c || !m.token) {
        token = undefined;
        break;
      }
      c.gone.forEach(lose);
      k.todo = [...new Set([...k.todo.filter((h) => !c.gone.includes(h)), ...c.changed.filter(([href, etag]) => book.get(href)?.etag !== etag).map(([href]) => href)])];
      const last = !c.more || m.token === token;
      k.token = token = m.token;
      if (last) break;
    }
    // All of it: at first, when the server has forgotten where we were, and once a month, because the time that is kept moves on.
    if (!token && !(k.todo.length && !k.whole)) {
      const { m, status } = await this.many(a, 'PROPFIND', url, question.versions);
      if (!m) throw new Problem(502, 'upstream', `The calendar server would not list the events (${status}).`);
      const all = versionsIn(m.items);
      const { m: near } = await this.many(a, 'REPORT', url, question.between(now - 2 * DAY_MS, now + 400 * DAY_MS));
      const got = new Map((near ? eventsIn(near.items) : []).map((e) => [e.href, e]));
      const gone = [...book.keys()].filter((h) => !all.has(h) && !got.has(h));
      // The address answers with something else altogether.
      const other = k.whole > 0 && gone.length > Math.max(10, book.size / 2);
      if (other) k.whole = 0;
      gone.forEach(lose);
      for (const e of got.values()) {
        const had = book.get(e.href);
        if (had?.etag !== e.etag) keep(e.href, e.etag, e.ics);
        else if (!had.ics) book.set(e.href, { etag: e.etag, ics: lasts(k.cal.id, e.href, e.ics, zone, now) ? e.ics : '' }); // near enough by now
      }
      // The rest is over, or years away. But if nothing came, or the question was refused, each is asked for by its address.
      k.todo = [];
      for (const [href, etag] of all) {
        if (got.has(href)) continue;
        const had = book.get(href);
        if (had ? !etag || had.etag !== etag : !got.size) k.todo.push(href);
        else if (!had) book.set(href, { etag, ics: '' });
      }
      this.touched.add(k.slot);
      a.planned = 0;
      k.token = l.token;
      k.goal = l.ctag;
    }

    while (k.todo.length) {
      const some = k.todo.slice(0, MANY);
      const got = new Set<string>();
      if (now >= (k.single ?? 0)) {
        const who = k.cal.shared && k.whole > 0 && now >= a.shy;
        let r = await this.many(a, 'REPORT', url, question.events(some, who));
        if (!r.m && who) {
          r = await this.many(a, 'REPORT', url, question.events(some));
          if (r.m) a.shy = now + 7 * DAY_MS;
        }
        for (const e of r.m ? eventsIn(r.m.items) : []) {
          got.add(e.href);
          keep(e.href, e.etag, e.ics, e.by);
        }
        k.todo = k.todo.filter((h) => !got.has(h));
      }
      let alone = 0;
      for (const href of some.filter((h) => !got.has(h))) {
        const r = await this.ask(a, 'GET', href);
        if (r.status === 429 || r.status === 503) throw new Problem(503, 'busy', 'The calendar server is busy. Wait a minute and try again.');
        if (r.status === 404 || r.status === 410) lose(href);
        else if (r.status === 200 && r.etag && /BEGIN:VCALENDAR/i.test(r.text)) {
          keep(href, r.etag.trim().replace(/^W\//, ''), r.text.replace(/\r\n/g, '\n'));
          alone++;
        }
        k.todo = k.todo.filter((h) => h !== href);
      }
      if (!got.size && alone > 1) k.single = now + 6 * HOUR;
    }
    if (!k.whole || !token) k.whole = now;
    k.read = now;
    k.ctag = k.goal;
  }

  private async readFeed(a: Account, k: Kept): Promise<void> {
    const now = this.clock();
    k.read = now;
    const { file, charset, etag } = await readLink(k.cal.url!, k.etag ?? '', this.env, this.spend);
    if (!file) return;
    const zone = a.devices[0] ? zoneOf(a.devices[0]) : UTC;
    const book = await this.book(k.slot);
    const was = new Map([...book].filter(([, v]) => v.ics).map(([href, v]) => [href, v.ics]));
    const fresh = new Map(splitIcs(decodeIcs(file, charset), k.cal.id, k.cal.name || tr`Calendar`).resources.filter((r) => lasts(r.calId, r.href, r.ics, zone, now)).map((r) => [r.href, r.ics]));
    if (k.whole) a.found.push(...steps(was, fresh).map((s) => ({ ...s, slot: k.slot })));
    this.books.set(k.slot, new Map([...fresh].map(([href, ics]) => [href, { etag: '', ics }])));
    this.touched.add(k.slot);
    a.planned = 0;
    k.etag = etag;
    k.whole = now;
  }
}

