/** What is asked of a calendar server, and what its answers say. The app and the notifying part of the server read it the same way. */
import type { Calendar } from './types.ts';
import { tr } from './words.ts';

export const D = 'DAV:';
export const C = 'urn:ietf:params:xml:ns:caldav';
export const S = 'http://calendarserver.org/ns/';
export const A = 'http://apple.com/ns/ical/';
const HEAD = '<?xml version="1.0" encoding="utf-8"?>';
const NS = `xmlns:d="${D}" xmlns:c="${C}" xmlns:s="${S}" xmlns:a="${A}"`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const day = (ms: number) => `${new Date(ms).toISOString().slice(0, 10).replace(/-/g, '')}T000000Z`;

/** The bodies of the questions. */
export const question = {
  calendars: `${HEAD}<d:propfind ${NS}><d:prop><d:resourcetype/><d:displayname/><d:sync-token/><d:current-user-privilege-set/><s:getctag/><s:source/><s:invite/><a:calendar-color/><a:calendar-order/><c:supported-calendar-component-set/></d:prop></d:propfind>`,
  changes: (token: string) => `${HEAD}<d:sync-collection ${NS}><d:sync-token>${esc(token)}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`,
  versions: `${HEAD}<d:propfind ${NS}><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>`,
  /** `who`: also who wrote them, as Apple's own apps ask. */
  events: (hrefs: string[], who = false) => `${HEAD}<c:calendar-multiget ${NS}><d:prop><d:getetag/><c:calendar-data/>${who ? '<s:created-by/><s:updated-by/>' : ''}</d:prop>${hrefs.map((h) => `<d:href>${h}</d:href>`).join('')}</c:calendar-multiget>`,
  between: (from: number, to: number) => `${HEAD}<c:calendar-query ${NS}><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${day(from)}" end="${day(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`,
};

/** As much of an XML element as is needed here. The elements of a browser are such. */
export interface El {
  localName: string;
  namespaceURI: string | null;
  children: ArrayLike<El>;
  textContent: string | null;
  getAttribute(name: string): string | null;
}
const all = (e: El | undefined): El[] => Array.from(e?.children ?? []);
export const kids = (e: El | undefined, ns: string, name: string): El[] => all(e).filter((c) => c.localName === name && c.namespaceURI === ns);
const code = (e: El | undefined) => Number(/\s(\d{3})\b/.exec(` ${e?.textContent ?? ''}`)?.[1] ?? 0);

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

/**
 * Cloudflare marks the version of what it packs anew as a weak one, W/"abc". The calendar server knows it as "abc", and would take
 * an edit of W/"abc" for one that was made from something it never had.
 */
export const strong = (tag?: string | null): string | undefined => tag?.trim().replace(/^W\//, '') || undefined;

export interface Item {
  href: string;
  /** 0 when the server gave no overall status, which means the properties speak for themselves. */
  status: number;
  prop: (ns: string, name: string) => El | undefined;
}
/** Null when it is no answer of a calendar server at all. */
export function answers(root: El | null | undefined): { items: Item[]; token?: string } | null {
  if (!root || root.localName !== 'multistatus') return null;
  const items = kids(root, D, 'response').map((r): Item => {
    const good = kids(r, D, 'propstat').filter((p) => {
      const s = code(kids(p, D, 'status')[0]);
      return !s || (s >= 200 && s < 300);
    });
    const props = good.flatMap((p) => all(kids(p, D, 'prop')[0]));
    return { href: pathOf(kids(r, D, 'href')[0]?.textContent ?? ''), status: code(kids(r, D, 'status')[0]), prop: (ns, name) => props.find((x) => x.localName === name && x.namespaceURI === ns) };
  });
  return { items, token: kids(root, D, 'sync-token')[0]?.textContent?.trim() || undefined };
}
export const etagOf = (i: Item) => strong(i.prop(D, 'getetag')?.textContent);
export const isGone = (i: Item) => i.status === 404 || i.status === 410;

// ---------------------------------------------------------------- calendars

export interface Listed {
  cal: Calendar;
  ctag?: string;
  token?: string;
}

export function readCalendar(i: Item, home: string, n: number, fallback: string): Listed | null {
  if (i.href === home) return null;
  const types = all(i.prop(D, 'resourcetype')).map((x) => x.localName);
  const linked = types.includes('subscribed');
  if (!types.includes('calendar') && !linked) return null;
  const comps = all(i.prop(C, 'supported-calendar-component-set'));
  if (comps.length && !comps.some((x) => x.getAttribute('name')?.toUpperCase() === 'VEVENT')) return null; // old reminder lists
  const text = (ns: string, name: string) => i.prop(ns, name)?.textContent?.trim() ?? '';
  const rights = i.prop(D, 'current-user-privilege-set');
  const may = rights ? all(rights).flatMap((x) => all(x).map((y) => y.localName)) : ['all'];
  const users = i.prop(S, 'invite');
  const nameIn = (e: El | undefined) => {
    const name = kids(e, S, 'common-name')[0]?.textContent?.trim();
    return name && !name.includes('@') ? name : '';
  };
  const guests = kids(users, S, 'user').filter((u) => kids(u, S, 'invite-accepted').length);
  const mine = types.includes('shared'); // shared with me, rather than by me
  const shared = mine || types.includes('shared-owner') || guests.length > 0;
  const owner = mine ? nameIn(kids(users, S, 'organizer')[0]) : guests.map(nameIn).filter(Boolean).slice(0, 3).join(', ');
  const source = all(i.prop(S, 'source')).find((x) => x.localName === 'href')?.textContent?.trim();
  if (linked && !source) return null;
  return {
    cal: {
      id: `ic:${i.href}`,
      name: text(D, 'displayname') || tr`Calendar`,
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
export const readCalendars = (items: Item[], home: string, color: (n: number) => string): Shelf => ({
  list: items.map((i, n) => readCalendar(i, pathOf(home), n, color(n))).filter((x): x is Listed => !!x),
  unclear: items.filter((i) => !i.prop(D, 'resourcetype') && !isGone(i)).map((i) => i.href),
});

// ---------------------------------------------------------------- events

export interface Remote {
  href: string;
  etag: string;
  ics: string;
  /** Who wrote it last, or made it, for servers that say so. */
  by?: Author;
  /** In a calendar of Eventide's own: the last few edits that went into it, by their numbers. */
  edits?: number[];
}
export interface Author {
  name: string;
  /** What the calendar server calls them. */
  at: string;
}
/** Apple's servers know who last changed something in a shared calendar. */
function authorOf(i: Item): Author | undefined {
  for (const e of [i.prop(S, 'updated-by'), i.prop(S, 'created-by')]) {
    if (!e) continue;
    const say = (name: string) => kids(e, S, name)[0]?.textContent?.trim() ?? '';
    const name = [say('first-name'), say('last-name')].filter(Boolean).join(' ') || say('common-name');
    const at = (kids(e, D, 'href')[0]?.textContent ?? '').trim().replace(/^mailto:/i, '');
    if (name || at) return { name: name.includes('@') ? '' : name, at };
  }
  return undefined;
}

export const eventsIn = (items: Item[]): Remote[] =>
  items.flatMap((i) => {
    const ics = i.prop(C, 'calendar-data')?.textContent;
    const etag = etagOf(i);
    const by = authorOf(i);
    return ics && etag ? [{ href: i.href, etag, ics, ...(by && { by }) }] : [];
  });

/** One page of what changed. `more`: the server cut the list short. Null when something happened that it does not explain: the full list will tell. */
export function changesIn(items: Item[], url: string): { changed: [string, string][]; gone: string[]; more: boolean } | null {
  const out = { changed: [] as [string, string][], gone: [] as string[], more: false };
  for (const i of items) {
    if (i.href.replace(/\/$/, '') === url.replace(/\/$/, '')) {
      if (i.status === 507) out.more = true;
      continue; // Apple lists the calendar itself as well
    }
    if (isGone(i)) out.gone.push(i.href);
    else {
      const e = etagOf(i);
      if (!e) return null;
      out.changed.push([i.href, e]);
    }
  }
  return out;
}

/** Every event's address and version. One the server is unsure about has an empty version: it is there, and has to be asked for. */
export function versionsIn(items: Item[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of items) if (!isGone(i) && !i.href.endsWith('/') && !all(i.prop(D, 'resourcetype')).length) out.set(i.href, etagOf(i) ?? '');
  return out;
}
