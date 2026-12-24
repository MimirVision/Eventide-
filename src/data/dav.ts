/** CalDAV as the app needs it: requests through our own server, answers as plain objects. */
import { answers, changesIn, eventsIn, question, readCalendars, strong, versionsIn, type Item, type Remote, type Shelf } from '../core/caldav.ts';
import { bornOf, V, type Book, type Born } from '../core/cards.ts';
import { decodeIcs } from '../core/ics.ts';
import { account, house, servers } from './account.ts';
import { named, trail } from './trail.ts';

export type Kind = 'offline' | 'signin' | 'busy' | 'refused' | 'server';
export class Trouble extends Error {
  kind: Kind;
  status: number;
  constructor(kind: Kind, message: string, status = 0) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

let line = new AbortController();
/** Hangs up on everything under way, for signing out in the middle of a sync. */
export function stop(): void {
  line.abort();
  line = new AbortController();
  feeling = null;
}

/**
 * How long one request may take. On a bad line some are never answered, and every later sync would wait for them.
 * The server gives up on Apple a little earlier than that, so that it can still say so.
 */
export const patience = { ms: 40_000, feel: [4_000, 8_000, 15_000], pause: [300, 1_200] };

/** A request that got no answer: we hung up ourselves, it took too long, or the line went dead. */
class Cut extends Error {
  why: 'stopped' | 'late' | 'lost';
  constructor(why: Cut['why']) {
    super(why);
    this.why = why;
  }
}
const off = () => navigator.onLine === false;
const cutOff = (e?: unknown) =>
  new Trouble(
    'offline',
    off() ? 'This device is not connected to the internet.'
      : e instanceof Cut && e.why === 'late' ? 'Your server took too long to answer. Try again in a moment.'
        : 'Your server could not be reached. Check the connection and try again.',
  );

/** One attempt. The clock and the hanging up are done by hand: Safari only learned to join signals in 17.4. */
async function send(path: string, init: RequestInit, ms: number): Promise<Response> {
  const { signal } = line;
  const end = new AbortController();
  const hangUp = () => end.abort();
  let late = false;
  const clock = setTimeout(() => {
    late = true;
    signal.removeEventListener('abort', hangUp);
    end.abort();
  }, ms);
  signal.addEventListener('abort', hangUp, { once: true });
  const h = (init.headers ?? {}) as Record<string, string>;
  const what = path === 'dav' ? named(h['x-dav-method'], h['x-dav-path'], account.peek()?.home, String(init.body ?? '')) : path;
  const t = Date.now();
  try {
    // Our own server never sends anybody elsewhere, so a redirect is something in front of it, and worth telling apart.
    const r = await fetch(`/api/${path}`, { credentials: 'same-origin', cache: 'no-store', redirect: 'manual', ...init, signal: end.signal, headers: { 'x-eventide': '1', ...h } });
    trail(`${what}: ${r.type === 'opaqueredirect' ? 'sent elsewhere' : r.status}${/html/.test(r.headers.get('content-type') ?? '') ? ' (a web page)' : ''}, ${Date.now() - t} ms`, !r.ok);
    return r;
  } catch {
    clearTimeout(clock);
    signal.removeEventListener('abort', hangUp);
    const why = signal.aborted ? 'stopped' : late ? 'late' : 'lost';
    trail(`${what}: ${{ stopped: 'hung up', late: 'no answer in time', lost: 'no connection' }[why]}, ${Date.now() - t} ms`, why !== 'stopped');
    throw new Cut(why);
  }
}

export const isJson = (r: Response) => r.headers.get('content-type')?.includes('application/json') === true;
/** Turns what our own server complains about into words. What the calendar server says is passed on. */
async function judge(r: Response): Promise<Response> {
  if (r.type === 'opaqueredirect') throw new Trouble('server', 'Something in front of your server answered instead of it, perhaps a sign-in page such as Cloudflare Access. Turn that off for this address.');
  if (r.ok || r.status === 304 || !isJson(r)) return r;
  const e = (await r.json().catch(() => ({}))) as { error?: string; message?: string };
  const message = e.message ?? 'Something went wrong on the server.';
  if (e.error === 'signin' || e.error === 'denied') throw new Trouble('signin', message, r.status);
  if (e.error === 'busy' || (e.error === 'upstream' && r.status === 504)) throw new Trouble('busy', message, r.status);
  throw new Trouble('server', message, r.status);
}

/** Whether the server answered since the phone last slept. A phone keeps connections that died in its sleep, and what is sent over one is lost. */
let sure = false;
/** Counts the times it woke up. */
let wakes = 0;
if (typeof document !== 'undefined') {
  const woke = () => {
    sure = false;
    wakes++;
  };
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && woke());
  addEventListener('online', woke);
}

/** Who the server takes us for. */
export interface Who {
  /** Anybody's account may be connected here. */
  open?: boolean;
  user?: string | null;
  home?: string;
  server?: string;
  servers?: string[];
  bell?: string;
  bag?: boolean;
}
let feeling: Promise<Who> | null = null;
/**
 * A small question with little patience, before anything that matters: it finds out whether the line is alive, wakes it
 * if it is not, and hears whether the server is set up, before a password is sent.
 */
export function feel(): Promise<Who> {
  if (feeling) return feeling;
  const mine: Promise<Who> = knock().finally(() => {
    if (feeling === mine) feeling = null;
  });
  return (feeling = mine);
}
async function knock(): Promise<Who> {
  const { signal } = line;
  for (let n = 0; ; n++) {
    try {
      const r = await judge(await send('me', {}, patience.feel[n]));
      if (!isJson(r)) throw new Trouble('server', `Something other than your Eventide server answered at this address (${r.status}).`, r.status);
      const who = (await r.json()) as Who;
      sure = true;
      servers.value = who.servers ?? [];
      house.value = { at: Date.now(), open: !!who.open, user: !!who.user, bell: who.bell, bag: who.user ? !!who.bag : undefined };
      return who;
    } catch (e) {
      if (e instanceof Trouble) throw e;
      if (signal.aborted || off() || n + 1 >= patience.feel.length) throw cutOff(e);
      await new Promise((ok) => setTimeout(ok, patience.pause[n]));
      if (signal.aborted) throw cutOff();
    }
  }
}

/** Asking for something twice does no harm. An edit is sent again by the sync, which finds out first whether it got there. */
const harmless = (init: RequestInit) => !/^(PUT|DELETE)$/.test((init.headers as Record<string, string> | undefined)?.['x-dav-method'] ?? '');

export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  if (!sure && document.visibilityState === 'visible') await feel(); // on the way to the background there is no time for that
  const before = wakes;
  try {
    return await judge(await send(path, init, patience.ms));
  } catch (e) {
    if (!(e instanceof Cut)) throw e;
    if (e.why === 'stopped') throw cutOff(e);
    sure = false;
    // What was too slow will be too slow again, unless the phone slept in the middle of it.
    if (!harmless(init) || off() || (e.why === 'late' && before === wakes)) throw cutOff(e);
  }
  await feel();
  return judge(
    // If it was too much at once for going out while the app is being closed, it goes the plain way now.
    await send(path, { ...init, keepalive: false }, patience.ms).catch((e) => {
      sure = false;
      throw cutOff(e);
    }),
  );
}

/** What an answer says. The line can still drop while it arrives. */
export const bodyOf = (r: Response): Promise<string> =>
  r.text().catch(() => {
    throw cutOff();
  });

/** The same for a calendar from somewhere else, which may be in another alphabet. */
export const icsOf = (r: Response): Promise<string> =>
  r.arrayBuffer().then(
    (b) => decodeIcs(new Uint8Array(b), /charset="?([\w-]+)/i.exec(r.headers.get('content-type') ?? '')?.[1]),
    () => {
      throw cutOff();
    },
  );

export interface Answer {
  status: number;
  etag?: string;
  /** Whoever carried the answer here may have packed it anew: the version is right, but it need not be word for word what was sent. */
  weak?: boolean;
  text: string;
}
/** Whether this can go out even while the app is being closed. Browsers turn away what is above 64 KB in all, and a letter can take three bytes. */
export const small = (body = ''): boolean => body.length < 16_000;
async function dav(method: string, path: string, body?: string, headers: Record<string, string> = {}): Promise<Answer> {
  const r = await api('dav', { method: 'POST', body: body ?? '', headers: { 'x-dav-method': method, 'x-dav-path': path, ...headers }, keepalive: (method === 'PUT' || method === 'DELETE') && small(body) });
  if (r.status === 429 || r.status === 503 || r.status === 502 || r.status === 504 || r.status === 507) throw new Trouble('busy', 'The calendar server is busy.', r.status);
  const tag = r.headers.get('x-dav-etag') ?? r.headers.get('etag');
  return { status: r.status, etag: strong(tag), weak: /^W\//.test(tag ?? ''), text: await bodyOf(r) };
}
const XML = (depth: string) => ({ depth, 'content-type': 'application/xml; charset=utf-8' });

/** What the answer says, item by item. */
function multistatus(text: string): { items: Item[]; token?: string } {
  const m = answers(new DOMParser().parseFromString(text, 'application/xml').documentElement);
  if (!m) throw new Trouble('server', 'The calendar server sent something unreadable.');
  return m;
}

export async function listCalendars(home: string, color: (n: number) => string): Promise<Shelf> {
  const r = await dav('PROPFIND', home, question.calendars, XML('1'));
  if (r.status !== 207) throw new Trouble('server', `The calendar server would not list the calendars (${r.status}).`, r.status);
  return readCalendars(multistatus(r.text).items, home, color);
}

/** What changed since a token. Null when the server no longer knows that token. */
export async function changesSince(url: string, token: string): Promise<{ changed: Map<string, string>; gone: string[]; token: string } | null> {
  const changed = new Map<string, string>();
  const gone: string[] = [];
  let at = token;
  for (let page = 0; page < 60; page++) {
    const r = await dav('REPORT', url, question.changes(at), XML('0'));
    if (r.status !== 207) return null;
    const m = multistatus(r.text);
    const c = changesIn(m.items, url);
    if (!c || !m.token) return null;
    for (const h of c.gone) changed.delete(h);
    gone.push(...c.gone);
    for (const [h, e] of c.changed) changed.set(h, e);
    if (!c.more || m.token === at) return { changed, gone: gone.filter((h) => !changed.has(h)), token: m.token };
    at = m.token;
  }
  return null;
}

/** Every event's address and version. */
export async function listAll(url: string): Promise<Map<string, string>> {
  const r = await dav('PROPFIND', url, question.versions, XML('1'));
  if (r.status !== 207) throw new Trouble('server', `The calendar server would not list the events (${r.status}).`, r.status);
  return versionsIn(multistatus(r.text).items);
}

/** What came, what is known to be gone, and what the server could not say just now. */
export interface Fetched {
  got: Remote[];
  gone: string[];
  unclear: { href: string; status: number }[];
}

/** Reads events one at a time, four at once, and stops when the server has had enough. */
async function oneByOne(hrefs: string[]): Promise<Fetched & { enough?: Trouble }> {
  const out: Fetched & { enough?: Trouble } = { got: [], gone: [], unclear: [] };
  let at = 0;
  const lane = async () => {
    while (at < hrefs.length) {
      const href = hrefs[at++];
      if (out.enough) {
        out.unclear.push({ href, status: out.enough.status });
        continue;
      }
      try {
        const r = await dav('GET', href);
        if (r.status === 404 || r.status === 410) out.gone.push(href);
        else if (r.status === 200 && r.etag && /BEGIN:VCALENDAR/i.test(r.text)) out.got.push({ href, etag: r.etag, ics: r.text.replace(/\r\n/g, '\n') }); // as it would come in a list
        else out.unclear.push({ href, status: r.status });
      } catch (e) {
        if (!(e instanceof Trouble) || e.kind === 'offline' || e.kind === 'signin') throw e;
        if (e.kind === 'busy') out.enough = e;
        out.unclear.push({ href, status: e.status });
      }
    }
  };
  await Promise.all([lane(), lane(), lane(), lane()]);
  return out;
}

/** Calendars whose events could not be had in bulk, and until when that is not tried again. */
const alone = new Map<string, number>();

/**
 * Asks for many events at once. What does not come that way is asked for by itself: iCloud has been seen to refuse the
 * bulk question altogether, and to call every event in it missing. So an event only counts as gone when its own address says so.
 */
export async function fetchEvents(url: string, hrefs: string[]): Promise<Fetched> {
  let got: Remote[] = [];
  let refused = 0;
  if (Date.now() >= (alone.get(url) ?? 0)) {
    const r = await dav('REPORT', url, question.events(hrefs), XML('1'));
    if (r.status === 207) got = eventsIn(multistatus(r.text).items);
    else refused = r.status;
  }
  const no = () => new Trouble('server', `The calendar server would not send the events (${refused}).`, refused);
  if (refused === 404 || refused === 410) throw no(); // the calendar itself is gone
  const have = new Set(got.map((g) => g.href));
  const left = hrefs.length === 1 && got.length ? [] : hrefs.filter((h) => !have.has(h));
  if (!left.length) return { got, gone: [], unclear: [] };
  const one = await oneByOne(left);
  if (!got.length && !one.got.length && !one.gone.length) {
    if (one.enough) throw one.enough;
    if (refused) throw no();
  }
  if (!got.length && one.got.length > 1) alone.set(url, Date.now() + 6 * 3_600_000);
  return { got: [...got, ...one.got], gone: one.gone, unclear: one.unclear };
}

/** Only what happens in a stretch of time: used to show something quickly the first time. */
export async function fetchBetween(url: string, from: number, to: number): Promise<Remote[] | null> {
  const r = await dav('REPORT', url, question.between(from, to), XML('1'));
  return r.status === 207 ? eventsIn(multistatus(r.text).items) : null;
}

/** Saves one event. Without an etag it must not exist yet; with one, it must still be that version. */
export const put = (href: string, ics: string, etag?: string) => dav('PUT', href, ics, { 'content-type': 'text/calendar; charset=utf-8', ...(etag ? { 'if-match': strong(etag)! } : { 'if-none-match': '*' }) });
export const del = (href: string, etag?: string) => dav('DELETE', href, undefined, etag ? { 'if-match': strong(etag)! } : {});

/** Everybody with a birthday in this account's contacts. Null when nothing in them has changed since `seen`. */
export async function fetchBorn(seen?: string): Promise<{ list: Born[]; version: string } | null> {
  const ask = async (m: object) => {
    const r = await api('contacts', { method: 'POST', body: JSON.stringify(m), headers: { 'content-type': 'application/json' } });
    return { status: r.status, text: await bodyOf(r) };
  };
  const cards = (text: string) => {
    const { items } = multistatus(text);
    return { all: !items.some((i) => i.status === 507), list: items.flatMap((i) => i.prop(V, 'address-data')?.textContent ?? []) };
  };
  const no = (status: number) => new Trouble('server', `Your contacts could not be read (${status}).`, status);
  const out: string[] = [];
  const { books } = JSON.parse((await ask({})).text) as { books: Book[] };
  const version = books.every((b) => b.version) ? books.map((b) => `${b.at} ${b.version}`).join('\n') : '';
  if (version && version === seen) return null;
  for (const { at: book } of books) {
    const r = await ask({ book });
    const got = r.status === 207 ? cards(r.text) : null;
    if (got?.all && got.list.length) {
      out.push(...got.list);
      continue;
    }
    // Not every server knows how to look for them. Then all the cards are fetched, many at a time.
    const l = await ask({ book, list: true });
    if (l.status !== 207) throw no(l.status);
    const hrefs = [...versionsIn(multistatus(l.text).items).keys()];
    for (let k = 0; k < hrefs.length; k += 200) {
      const some = await ask({ book, some: hrefs.slice(k, k + 200) });
      if (some.status !== 207) throw no(some.status);
      out.push(...cards(some.text).list);
    }
  }
  return { list: bornOf(out), version };
}
