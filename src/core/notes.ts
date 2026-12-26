/** The text of an invitation, as Outlook and others send it: what to show of it, and the address of the call. */
import { asLink } from './event.ts';
import type { CalEvent } from './types.ts';
import { tr } from './words.ts';

/** Addresses without the full stop that ends the sentence, mail addresses, and numbers to ring that begin with their country. */
const LINK = /((?:https?:\/\/|(?<![\w.@/-])www\.)[^\s<>")\]]*[^\s<>")\].,;:!?'’]|(?<![\w.+-])[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+|(?<![\w+])\+\d[\d ()./-]{6,}\d)/gi;
/** A link as Outlook writes it in plain text: its words, and right behind them where it leads. */
const WORDED = /<((?:https?:\/\/|mailto:|tel:)[^\n<>]+)>/gi;
/** A line drawn with signs, or several. */
const LINE = /(?:^|\n+)(?:[ \t]*(?:_{10,}|-{10,}|={10,}|\*{10,}|~{10,}|–{10,}|—{10,})[ \t]*(?:\n+|$))+/;
/** Only what joins: an invitation has addresses for its settings and for help at the same places. */
const CALL = new RegExp(
  `https?://(?:[\\w-]+\\.)*(?:${[
    'teams\\.(?:microsoft\\.com|cloud\\.microsoft|live\\.com)/(?=[^\\s<>")\\]]*(?:meetup-join|meet/|l/call/))',
    'zoom\\.us/(?:j|s|w|my|wc)/',
    '(?<!help\\.)webex\\.com/',
    '(?:meet\\.google\\.com|meet\\.example\\.com|whereby\\.com|facetime\\.apple\\.com|gotomeet\\.me|meet\\.jit\\.si)/',
  ].join('|')})[^\\s<>")\\]]+`,
  'i',
);
const WRAPPED = /https?:\/\/(?:[\w-]+\.)*safelinks\.protection\.outlook\.com\/[^\s<>"]*?[?&]url=([^&\s<>"]+)[^\s<>"]*/gi;

export interface Link {
  text: string;
  to: string;
}
/** Words, a link, or a line across. */
export type Piece = string | Link | null;

/** Firms have Outlook lead every address by way of one of its own, which looks at it first. This is the one that was meant. */
export const meant = (s: string): string =>
  s.replace(WRAPPED, (all, inner: string) => {
    try {
      return decodeURIComponent(inner);
    } catch {
      return all;
    }
  });

/** The address of a call in a text. */
export const callIn = (text: string): string | undefined => CALL.exec(text)?.[0] ?? CALL.exec(meant(text))?.[0];

/** That of an event. Some calendars have a field of its own for it. */
export function callOf(ev: CalEvent): string | undefined {
  const own = ev.comp.props.filter((p) => /^(?:CONFERENCE|X-GOOGLE-CONFERENCE|X-MICROSOFT-SKYPETEAMSMEETINGURL)$/.test(p.name)).map((p) => p.value);
  return callIn(asLink(ev.url)) ?? callIn(ev.place) ?? callIn(own.join(' ')) ?? callIn(ev.notes);
}
/** A place on one line. An address on the web is no place to go to: it says what it is instead. */
export function placeLine(place: string): string {
  const line = meant(place.split('\n')[0]).trim();
  const web = /https?:\/\/(?:www\.)?([^\s/]+)\S*/i.exec(line);
  return web ? line.replace(web[0], '').replace(/[\s:,;|()–-]+$/, '').trim() || (callIn(line) ? tr`Video call` : web[1]) : line;
}

const target = (s: string) => (/^(?:https?|mailto|tel):/i.test(s) ? s.replace(/^tel:.*/i, (t) => t.replace(/ /g, '').replace(/#/g, '%23')) : /^www\./i.test(s) ? `https://${s}` : s[0] === '+' ? `tel:${s.replace(/[^\d+]/g, '')}` : `mailto:${s}`);
/** An address to look at: as short as it can be said. */
function brief(s: string): string {
  const bare = meant(s).replace(/^(?:https?:\/\/|mailto:|tel:)/i, '').replace(/\/$/, '');
  return bare.length > 48 && /^https?:/i.test(s) ? `${bare.slice(0, 42).replace(/[^\p{L}\d]+$/u, '')}…` : bare;
}

/** Which words belong to a link is not written: those after the last sign, and of a long sentence the last one. */
function own(before: string): string {
  const line = /[^\n<>|]*$/.exec(before.slice(-200))![0];
  if (/\s$/.test(line)) return '';
  const tail = /^(?:.*(?:[.:;,!?)•–—-]\s|\s\s|\t|\())?\s*(.*)$/.exec(line)![1];
  const words = tail.split(/\s+/);
  return /[\p{L}\d]/u.test(tail) ? (words.length > 6 ? words[words.length - 1] : tail) : '';
}

export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  const add = (p: Piece) => p !== '' && out.push(p);
  const loose = (s: string) => s.split(LINK).forEach((part, i) => add(i % 2 ? { text: brief(part), to: target(part) } : part));
  const lines = text.replace(/\r/g, '').replace(/\[cid:[^\]\n]*\]/gi, '').split('\n').map((l) => l.trimEnd());
  const tidy = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  tidy.split(LINE).forEach((block, i, all) => {
    // A line at the very end divides nothing.
    if (i && block.trim() && all.slice(0, i).some((b) => b.trim())) add(null);
    let at = 0;
    for (const m of block.matchAll(WORDED)) {
      const before = block.slice(at, m.index);
      const words = own(before);
      loose(before.slice(0, before.length - words.length));
      // An address says where it really leads, whatever was written.
      add({ text: !words || /^(?:https?:|www\.)|@/i.test(words) ? brief(m[1]) : words, to: target(m[1]) });
      at = m.index + m[0].length;
    }
    loose(block.slice(at));
  });
  return out;
}

/** The same for paper, where nothing can be pressed. */
export function onPaper(text: string, most: number): string {
  const all = pieces(text).map((p) => (p === null ? '\n\n' : typeof p === 'string' ? p : p.text)).join('').replace(/\n{3,}/g, '\n\n');
  return all.length > most ? `${all.slice(0, all.lastIndexOf(' ', most)).trimEnd()} …` : all;
}
