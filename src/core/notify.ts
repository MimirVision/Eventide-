/** What a device wants to be told of. Chosen in the app, kept by the server that sends the notifications. */
import type { Lang } from './words.ts';

export interface Wishes {
  /** Minutes before, for what has a time but no alert of its own. Null: it stays silent. */
  usual: number | null;
  /** The same for whole days, in minutes from midnight: 540 is nine o'clock that morning. */
  whole: number | null;
  /** When it is time to leave, for what has a travel time. */
  leave: boolean;
  /** What others change in shared calendars, and invitations. */
  news: boolean;
  /** The day ahead, at this minute of the day. */
  morning: number | null;
  /** Tomorrow, the evening before. */
  evening: number | null;
}
export const WISHES: Wishes = { usual: 15, whole: null, leave: true, news: true, morning: 7 * 60, evening: null };

/** Everything the server has to know about one device. */
export interface Signup {
  device: string;
  box: { endpoint: string; p256dh: string; auth: string };
  wishes: Wishes;
  lang: Lang;
  /** How dates are written, and whether clocks go to 12 or to 24. */
  tag: string;
  h12: boolean;
  tz: string;
  fahrenheit: boolean;
  /** Where the weather is wanted for. */
  place: { name: string; lat: number; lon: number } | null;
  /** Calendars that say nothing. Those that are only not shown for the moment are not among them. */
  off: string[];
  /** What a calendar is called here, where that is not its own name. */
  names: Record<string, string>;
  /** Whether changes in a calendar count as news, where that was said. */
  told: Record<string, boolean>;
  /** Calendars behind a link, which only this device knows of. */
  links: { id: string; url: string; name: string }[];
  /** Birthdays from the contacts, which the server does not read by itself: what they are called, and the date (see Born). */
  born: [title: string, date: string][];
}

/** What the server says about itself. */
export interface Standing {
  /** This device gets notifications. */
  on: boolean;
  /** When the calendars were last read. */
  checked: number | null;
  /** They are being read for the first time. */
  reading?: boolean;
  trouble?: 'signin' | 'away';
  /** What comes next. */
  next?: { title: string; at: number };
}

/** The way from a notification to an event. `rid` says which date of a series. */
export const linkTo = (key: string, day: string, rid?: number): string => `/?${new URLSearchParams({ event: key, day, ...(rid !== undefined && { at: rid.toString(36) }) })}`;
export interface Target {
  key?: string;
  day?: string;
  rid?: number;
  news?: boolean;
}
export function readLink(search: string): Target | null {
  const q = new URLSearchParams(search);
  if (q.has('news')) return { news: true };
  const day = /^\d{4}-\d{2}-\d{2}$/.exec(q.get('day') ?? '')?.[0];
  const rid = q.get('at') ? parseInt(q.get('at')!, 36) : NaN;
  return q.get('event') || day ? { key: q.get('event') ?? undefined, day, rid: Number.isFinite(rid) ? rid : undefined } : null;
}
