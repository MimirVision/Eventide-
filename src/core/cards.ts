/** Birthdays from somebody's contacts: what is asked for, what a card says, and the yearly event that comes of it. */
import { kids, S, type Item } from './caldav.ts';
import { escapeText, unescapeText } from './ics.ts';
import type { Resource } from './types.ts';

export const V = 'urn:ietf:params:xml:ns:carddav';
const HEAD = '<?xml version="1.0" encoding="utf-8"?>';
const NS = `xmlns:d="DAV:" xmlns:v="${V}"`;
/** Of each card only what is needed here. iCloud is known to send all of it nevertheless; the rest is thrown away on arrival. */
const WANTED = '<d:prop><d:getetag/><v:address-data><v:prop name="VERSION"/><v:prop name="FN"/><v:prop name="N"/><v:prop name="NICKNAME"/><v:prop name="ORG"/><v:prop name="BDAY"/></v:address-data></d:prop>';
export const asking = {
  home: `${HEAD}<d:propfind ${NS}><d:prop><v:addressbook-home-set/></d:prop></d:propfind>`,
  books: `${HEAD}<d:propfind ${NS}><d:prop><d:resourcetype/><d:sync-token/><s:getctag xmlns:s="${S}"/></d:prop></d:propfind>`,
  /** All who have a birthday. */
  born: `${HEAD}<v:addressbook-query ${NS}>${WANTED}<v:filter><v:prop-filter name="BDAY"/></v:filter></v:addressbook-query>`,
  list: `${HEAD}<d:propfind ${NS}><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>`,
  some: (hrefs: string[]) => `${HEAD}<v:addressbook-multiget ${NS}>${WANTED}${hrefs.map((h) => `<d:href>${h.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</d:href>`).join('')}</v:addressbook-multiget>`,
};
export const isBook = (i: Item): boolean => kids(i.prop('DAV:', 'resourcetype'), V, 'addressbook').length > 0;
/** Another one whenever something in the book has changed. */
export const versionOf = (i: Item): string => (i.prop(S, 'getctag') ?? i.prop('DAV:', 'sync-token'))?.textContent?.trim() ?? '';
export interface Book {
  at: string;
  version: string;
}

/** `date`: 1985-04-12, or 04-12 for somebody whose year is not told. */
export interface Born {
  name: string;
  date: string;
}

/** What the calendar made of them is called on a device. */
export const BORN = 'contacts';
export const isBorn = (date: string): boolean => /^(?:\d{4}-)?(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(date);

const LINE = /^(?:[\w-]+\.)?(FN|N|NICKNAME|ORG|BDAY)((?:;(?:"[^"]*"|[^":])*)?):(.*)$/i;
/** Null: no birthday, or nobody's. */
export function bornIn(card: string): Born | null {
  const has: Record<string, { more: string; value: string }> = {};
  for (const l of card.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')) {
    const m = LINE.exec(l);
    if (m && m[3].trim()) has[m[1].toUpperCase()] ??= { more: m[2], value: m[3].trim() };
  }
  const words = (s = '') => unescapeText(s).replace(/\s+/g, ' ').trim();
  const [last, first, middle] = (has.N?.value ?? '').split(/(?<!\\);/).map(words);
  const name = words(has.FN?.value) || [first, middle, last].filter(Boolean).join(' ') || words(has.NICKNAME?.value) || words(has.ORG?.value.split(/(?<!\\);/)[0]);
  // 1985-04-12, 19850412, with a time after it, or --04-12 without a year.
  const d = /^(?:(\d{4})-?|--)(\d\d)-?(\d\d)(?!\d)/.exec(has.BDAY?.value ?? '');
  if (!name || !d) return null;
  const [, y, m, day] = d;
  if (+m < 1 || +m > 12 || +day < 1 || +day > [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][+m - 1]) return null;
  // Apple writes 1604 where the year is not told, and says so beside it.
  const told = y && +y >= 1800 && /OMIT-YEAR=(\d+)/i.exec(has.BDAY.more)?.[1] !== y;
  return { name: name.slice(0, 200), date: `${told ? `${y}-` : ''}${m}-${day}` };
}

/** Each of them once, and always in the same order: people may be in several address books. */
export function bornOf(cards: string[]): Born[] {
  const all = cards.map(bornIn).filter((b) => b !== null);
  const full = new Set(all.filter((b) => b.date.length > 5).map((b) => `${b.name} ${b.date.slice(5)}`));
  const one = new Map(all.filter((b) => b.date.length > 5 || !full.has(`${b.name} ${b.date}`)).map((b) => [`${b.name} ${b.date}`, b]));
  return [...one.values()].sort((a, b) => a.date.slice(-5).localeCompare(b.date.slice(-5)) || a.name.localeCompare(b.name));
}

/** The day that comes round every year. Without a year it begins in 1604, a leap year too long ago for anybody's age. */
export function yearly(calId: string, title: string, date: string): Resource {
  const day = date.slice(-5).replace('-', '');
  const year = date.length > 5 ? date.slice(0, 4) : '1604';
  // Whoever was born on 29 February has their day on the last of the month.
  const rule = day === '0229' ? 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1' : 'FREQ=YEARLY';
  const uid = `${date}-${title}`;
  return {
    calId,
    href: `/${calId}/${encodeURIComponent(uid)}.ics`,
    ics: ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Eventide//EN', 'BEGIN:VEVENT', `UID:${escapeText(uid)}`, 'DTSTAMP:19700101T000000Z', `DTSTART;VALUE=DATE:${year}${day}`, `RRULE:${rule}`, `SUMMARY:${escapeText(title)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'),
  };
}
