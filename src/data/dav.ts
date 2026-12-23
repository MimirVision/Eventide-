/** CalDAV as the app needs it: requests through our own server, answers as plain objects. */
import { decodeIcs } from '../core/ics.ts';
import type { Calendar } from '../core/types.ts';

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
}

/** How long one request may take. On a bad line some are never answered, and every later sync would wait for them. */
export const patience = { ms: 40_000 };
const offline = () => new Trouble('offline', 'You are offline, or the server cannot be reached.');

export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(`/api/${path}`, { signal: AbortSignal.any([line.signal, AbortSignal.timeout(patience.ms)]), credentials: 'same-origin', cache: 'no-store', ...init, headers: { 'x-eventide': '1', ...(init.headers as Record<string, string>) } });
  } catch {
    throw offline();
  }
  if (r.ok || r.status === 304 || r.headers.get('content-type')?.includes('application/json') !== true) return r;
  const e = (await r.json().catch(() => ({}))) as { error?: string; message?: string };
  const message = e.message ?? 'Something went wrong on the server.';
  if (e.error === 'signin' || e.error === 'denied') throw new Trouble('signin', message, r.status);
  if (e.error === 'busy' || (e.error === 'upstream' && r.status === 504)) throw new Trouble('busy', message, r.status);
  throw new Trouble('server', message, r.status);
}

/** What an answer says. The line can still drop while it arrives. */
export const bodyOf = (r: Response): Promise<string> =>
  r.text().catch(() => {
    throw offline();
  });

/** The same for a calendar from somewhere else, which may be in another alphabet. */
export const icsOf = (r: Response): Promise<string> =>
  r.arrayBuffer().then(
    (b) => decodeIcs(new Uint8Array(b), /charset="?([\w-]+)/i.exec(r.headers.get('content-type') ?? '')?.[1]),
    () => {
      throw offline();
    },
  );

const D = 'DAV:';
const C = 'urn:ietf:params:xml:ns:caldav';
const S = 'http://calendarserver.org/ns/';
const A = 'http://apple.com/ns/ical/';
const HEAD = '<?xml version="1.0" encoding="utf-8"?>';
const NS = `xmlns:d="${D}" xmlns:c="${C}" xmlns:s="${S}" xmlns:a="${A}"`;

/** One spelling per address, so the same event is never mistaken for two. Servers may answer with full URLs, even on another host. */
export function pathOf(href: string): string {
  const p = new URL(href.trim(), 'https://calendar.invalid').pathname;
  return p
    .split('/')
    .map((s) => {
      try {
        return encodeURIComponent(decodeURIComponent(s));
      } catch {
        return s;
      }
    })
    .join('/');
}

interface Answer {
  status: number;
  etag?: string;
  text: string;
}
async function dav(method: string, path: string, body?: string, headers: Record<string, string> = {}): Promise<Answer> {
  const r = await api('dav', { method: 'POST', body: body ?? '', headers: { 'x-dav-method': method, 'x-dav-path': path, ...headers }, keepalive: method !== 'REPORT' && method !== 'PROPFIND' && (body?.length ?? 0) < 60_000 });
  if (r.status === 429 || r.status === 503 || r.status === 502 || r.status === 504 || r.status === 507) throw new Trouble('busy', 'The calendar server is busy.', r.status);
  return { status: r.status, etag: r.headers.get('etag') ?? undefined, text: await bodyOf(r) };
}
const XML = (depth: string) => ({ depth, 'content-type': 'application/xml; charset=utf-8' });

// ---------------------------------------------------------------- reading answers

const kids = (e: Element, ns: string, name: string) => [...e.children].filter((c) => c.localName === name && c.namespaceURI === ns);
const code = (e: Element | undefined) => Number(/\s(\d{3})\b/.exec(` ${e?.textContent ?? ''}`)?.[1] ?? 0);

export interface Item {
  href: string;
  /** 0 when the server gave no overall status, which means the properties speak for themselves. */
  status: number;
  prop: (ns: string, name: string) => Element | undefined;
}
export function multistatus(text: string): { items: Item[]; token?: string } {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'multistatus') throw new Trouble('server', 'The calendar server sent something unreadable.');
  const items = kids(root, D, 'response').map((r): Item => {
    const good = kids(r, D, 'propstat').filter((p) => {
      const s = code(kids(p, D, 'status')[0]);
      return !s || (s >= 200 && s < 300);
    });
    const props = good.flatMap((p) => [...(kids(p, D, 'prop')[0]?.children ?? [])]);
    return { href: pathOf(kids(r, D, 'href')[0]?.textContent ?? ''), status: code(kids(r, D, 'status')[0]), prop: (ns, name) => props.find((x) => x.localName === name && x.namespaceURI === ns) };
  });
  return { items, token: kids(root, D, 'sync-token')[0]?.textContent?.trim() || undefined };
}
const etagOf = (i: Item) => i.prop(D, 'getetag')?.textContent?.trim() || undefined;
const isGone = (i: Item) => i.status === 404 || i.status === 410;

// ---------------------------------------------------------------- calendars

export interface Listed {
  cal: Calendar;
  ctag?: string;
  token?: string;
}

export function readCalendar(i: Item, home: string, n: number, fallback: string): Listed | null {
  if (i.href === home) return null;
  const types = [...(i.prop(D, 'resourcetype')?.children ?? [])].map((x) => x.localName);
  const linked = types.includes('subscribed');
  if (!types.includes('calendar') && !linked) return null;
  const comps = i.prop(C, 'supported-calendar-component-set');
  if (comps && comps.children.length && ![...comps.children].some((x) => x.getAttribute('name')?.toUpperCase() === 'VEVENT')) return null; // old reminder lists
  const text = (ns: string, name: string) => i.prop(ns, name)?.textContent?.trim() ?? '';
  const rights = i.prop(D, 'current-user-privilege-set');
  const may = rights ? [...rights.children].flatMap((x) => [...x.children].map((y) => y.localName)) : ['all'];
  const users = i.prop(S, 'invite');
  const nameIn = (e: Element | undefined) => {
    const name = e && kids(e, S, 'common-name')[0]?.textContent?.trim();
    return name && !name.includes('@') ? name : '';
  };
  const guests = users ? kids(users, S, 'user').filter((u) => kids(u, S, 'invite-accepted').length) : [];
  const mine = types.includes('shared'); // shared with me, rather than by me
  const shared = mine || types.includes('shared-owner') || guests.length > 0;
  const owner = mine ? nameIn(users && kids(users, S, 'organizer')[0]) : guests.map(nameIn).filter(Boolean).slice(0, 3).join(', ');
  const source = [...(i.prop(S, 'source')?.children ?? [])].find((x) => x.localName === 'href')?.textContent?.trim();
  if (linked && !source) return null;
  return {
    cal: {
      id: `ic:${i.href}`,
      name: text(D, 'displayname') || 'Calendar',
      color: /^#[0-9a-f]{6}/i.exec(text(A, 'calendar-color'))?.[0].toLowerCase() ?? fallback,
      source: linked ? 'feed' : 'icloud',
      url: linked ? source! : i.href.endsWith('/') ? i.href : `${i.href}/`,
      readOnly: linked || !may.some((x) => ['all', 'write', 'write-content', 'bind'].includes(x)),
      shared,
      owner: owner || undefined,
      order: Number(text(A, 'calendar-order')) || n,
    },
    ctag: text(S, 'getctag') || undefined,
    token: text(D, 'sync-token') || undefined,
  };
}

/** The calendars, and the addresses the server had nothing to say about this time: those are not gone, only unclear. */
export interface Shelf {
  list: Listed[];
  unclear: string[];
}
export async function listCalendars(home: string, color: (n: number) => string): Promise<Shelf> {
  const r = await dav(
    'PROPFIND',
    home,
    `${HEAD}<d:propfind ${NS}><d:prop><d:resourcetype/><d:displayname/><d:sync-token/><d:current-user-privilege-set/><s:getctag/><s:source/><s:invite/><a:calendar-color/><a:calendar-order/><c:supported-calendar-component-set/></d:prop></d:propfind>`,
    XML('1'),
  );
  if (r.status !== 207) throw new Trouble('server', `The calendar server would not list the calendars (${r.status}).`, r.status);
  const { items } = multistatus(r.text);
  return {
    list: items.map((i, n) => readCalendar(i, pathOf(home), n, color(n))).filter((x): x is Listed => !!x),
    unclear: items.filter((i) => !i.prop(D, 'resourcetype') && !isGone(i)).map((i) => i.href),
  };
}

// ---------------------------------------------------------------- events

export interface Remote {
  href: string;
  etag: string;
  ics: string;
}

/** What changed since a token. Null when the server no longer knows that token. */
export async function changesSince(url: string, token: string): Promise<{ changed: Map<string, string>; gone: string[]; token: string } | null> {
  const changed = new Map<string, string>();
  const gone: string[] = [];
  let at = token;
  for (let page = 0; page < 60; page++) {
    const r = await dav('REPORT', url, `${HEAD}<d:sync-collection ${NS}><d:sync-token>${at.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`, XML('0'));
    if (r.status !== 207) return null;
    const m = multistatus(r.text);
    let more = false;
    for (const i of m.items) {
      if (i.href.replace(/\/$/, '') === url.replace(/\/$/, '')) {
        if (i.status === 507) more = true; // the server cut the list short
        continue; // Apple lists the calendar itself as well
      }
      if (isGone(i)) {
        gone.push(i.href);
        changed.delete(i.href);
      } else {
        const e = etagOf(i);
        if (!e) return null; // something happened to it, but what? The full list will tell
        changed.set(i.href, e);
      }
    }
    if (!m.token) return null;
    if (!more || m.token === at) return { changed, gone: gone.filter((h) => !changed.has(h)), token: m.token };
    at = m.token;
  }
  return null;
}

/** Every event's address and version. One the server is unsure about has an empty version: it is there, and has to be asked for. */
export async function listAll(url: string): Promise<Map<string, string>> {
  const r = await dav('PROPFIND', url, `${HEAD}<d:propfind ${NS}><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>`, XML('1'));
  if (r.status !== 207) throw new Trouble('server', `The calendar server would not list the events (${r.status}).`, r.status);
  const out = new Map<string, string>();
  for (const i of multistatus(r.text).items) {
    if (!isGone(i) && !i.href.endsWith('/') && !i.prop(D, 'resourcetype')?.children.length) out.set(i.href, etagOf(i) ?? '');
  }
  return out;
}

/** What came, what is known to be gone, and what the server could not say just now. */
export interface Fetched {
  got: Remote[];
  gone: string[];
  unclear: Item[];
}
function read(text: string): Fetched {
  const out: Fetched = { got: [], gone: [], unclear: [] };
  for (const i of multistatus(text).items) {
    const ics = i.prop(C, 'calendar-data')?.textContent;
    const etag = etagOf(i);
    if (ics && etag) out.got.push({ href: i.href, etag, ics });
    else if (isGone(i)) out.gone.push(i.href);
    else if (i.status >= 400) out.unclear.push(i);
  }
  return out;
}

export async function fetchEvents(url: string, hrefs: string[]): Promise<Fetched> {
  const r = await dav('REPORT', url, `${HEAD}<c:calendar-multiget ${NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>${hrefs.map((h) => `<d:href>${h}</d:href>`).join('')}</c:calendar-multiget>`, XML('1'));
  if (r.status !== 207) throw new Trouble('server', `The calendar server would not send the events (${r.status}).`, r.status);
  return read(r.text);
}

const day = (ms: number) => `${new Date(ms).toISOString().slice(0, 10).replace(/-/g, '')}T000000Z`;
/** Only what happens in a stretch of time: used to show something quickly the first time. */
export async function fetchBetween(url: string, from: number, to: number): Promise<Remote[] | null> {
  const r = await dav(
    'REPORT',
    url,
    `${HEAD}<c:calendar-query ${NS}><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${day(from)}" end="${day(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`,
    XML('1'),
  );
  return r.status === 207 ? read(r.text).got : null;
}

/** Saves one event. Without an etag it must not exist yet; with one, it must still be that version. */
export const put = (href: string, ics: string, etag?: string) => dav('PUT', href, ics, { 'content-type': 'text/calendar; charset=utf-8', ...(etag ? { 'if-match': etag } : { 'if-none-match': '*' }) });
export const del = (href: string, etag?: string) => dav('DELETE', href, undefined, etag ? { 'if-match': etag } : {});
