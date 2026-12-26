/** Everything that depends on the device's language and region, in one place. */
import { DAY_MS, dow, fromDay, type Day } from './cal.ts';
import { lang, tr } from './words.ts';

export interface LocaleInfo {
  tag: string;
  region: string;
  /** First day of the week, Monday = 0. */
  weekStart: number;
  h12: boolean;
  fahrenheit: boolean;
  /** Day before month when written with numbers. */
  dayFirst: boolean;
}

const guessTag = () => (typeof navigator !== 'undefined' && navigator.language) || 'en-GB';

const SUNDAY = new Set('US CA MX BR JP KR TW HK IN ID PH TH IL ZA CO PE VE AU SA'.split(' '));
const SATURDAY = new Set('EG AE IQ IR AF DZ JO KW LY OM QA SD SY YE BH'.split(' '));

/** Time zone to country, for people whose phone language says nothing about where they live. */
const TZ_REGION: Record<string, string> = {
  'Europe/Oslo': 'NO', 'Europe/Stockholm': 'SE', 'Europe/Copenhagen': 'DK', 'Europe/Helsinki': 'FI', 'Atlantic/Reykjavik': 'IS',
  'Europe/London': 'GB', 'Europe/Dublin': 'IE', 'Europe/Berlin': 'DE', 'Europe/Vienna': 'AT', 'Europe/Zurich': 'CH', 'Europe/Paris': 'FR',
  'Europe/Brussels': 'BE', 'Europe/Amsterdam': 'NL', 'Europe/Madrid': 'ES', 'Europe/Lisbon': 'PT', 'Europe/Rome': 'IT', 'Europe/Warsaw': 'PL',
  'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US', 'America/Phoenix': 'US', 'America/Detroit': 'US',
  'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/Edmonton': 'CA', 'America/Halifax': 'CA',
  'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU', 'Australia/Perth': 'AU', 'Pacific/Auckland': 'NZ',
};

/** Where someone lives, as far as a phone can tell. */
export interface Home {
  zone: string;
  /** Another time zone the phone is in, and since when. */
  away?: [zone: string, since: number];
}
const MOVED = 60 * 86_400_000;
/** A trip changes the clock, not the holidays, the first day of the week or the degrees. After two months it was no trip. */
export function homeAfter(was: Home | null, zone: string, now: number): Home {
  if (!was?.zone || was.zone === zone) return { zone };
  if (was.away?.[0] !== zone) return { zone: was.zone, away: [zone, now] };
  return now - was.away[1] > MOVED ? { zone } : was;
}

export function detectLocale(tag = guessTag(), tz = ''): LocaleInfo {
  let region = '';
  let weekStart = -1;
  try {
    const loc = new Intl.Locale(tag) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    region = loc.region ?? '';
    const tzRegion = TZ_REGION[tz] ?? '';
    // The language says little about where someone lives; the clock says more.
    if (tzRegion) region = tzRegion;
    const info = !tzRegion || region === loc.region ? (loc.getWeekInfo?.() ?? loc.weekInfo) : undefined;
    if (info) weekStart = (info.firstDay + 6) % 7;
    region ||= loc.maximize().region ?? '';
  } catch {
    /* keep defaults */
  }
  if (weekStart < 0) weekStart = SUNDAY.has(region) ? 6 : SATURDAY.has(region) ? 5 : 0;
  let h12 = false;
  let dayFirst = true;
  try {
    h12 = !!new Intl.DateTimeFormat(tag, { hour: 'numeric' }).resolvedOptions().hour12;
    const p = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(0).map((x) => x.type);
    dayFirst = p.indexOf('day') < p.indexOf('month');
    if (/^en-US/i.test(tag) && region && !['US', 'CA', 'PH'].includes(region)) {
      dayFirst = true;
      h12 = ['AU', 'NZ', 'IN', 'GB'].includes(region) ? h12 : false;
    }
  } catch {
    /* keep defaults */
  }
  return { tag, region, weekStart, h12, fahrenheit: ['US', 'BS', 'BZ', 'KY', 'PW'].includes(region), dayFirst };
}

type Style = Intl.DateTimeFormatOptions;
const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(tag: string, o: Style): Intl.DateTimeFormat {
  const key = tag + JSON.stringify(o);
  let f = cache.get(key);
  if (!f) cache.set(key, (f = new Intl.DateTimeFormat(tag, { ...o, timeZone: 'UTC' })));
  return f;
}

/** As the first words of a line. */
export const cap = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

export class Names {
  tag: string;
  h12: boolean;
  constructor(tag: string, h12: boolean) {
    this.tag = tag;
    this.h12 = h12;
  }
  day(d: Day, o: Style): string {
    return fmt(this.tag, o).format(d * DAY_MS);
  }
  weekday(d: Day, width: 'long' | 'short' | 'narrow' = 'long'): string {
    return cap(this.day(d, { weekday: width })).replace(/\.$/, '');
  }
  /** Weekday name by index, Monday = 0. */
  wd(i: number, width: 'long' | 'short' | 'narrow' = 'short'): string {
    return this.weekday(4 + i, width); // 5 Jan 1970 was a Monday
  }
  month(d: Day, width: 'long' | 'short' = 'long'): string {
    return cap(this.day(d, { month: width })).replace(/\.$/, '');
  }
  /** "22 December" or "December 22", as the language prefers. */
  dayMonth(d: Day, width: 'long' | 'short' = 'long', year = false): string {
    return this.day(d, { day: 'numeric', month: width, ...(year ? { year: 'numeric' } : {}) });
  }
  full(d: Day, year = false): string {
    return cap(this.day(d, { weekday: 'long', day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) }));
  }
  /** "Tue 28 Mar", with its year if that is not the next one. */
  date(d: Day, today: Day, weekday: 'long' | 'short' = 'short'): string {
    return this.day(d, { weekday, day: 'numeric', month: 'short', ...(distant(d, today) ? { year: 'numeric' } : {}) });
  }
  /** "21–27 Dec", in the language's own style. */
  days(a: Day, b: Day, year = false): string {
    const f = fmt(this.tag, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
    if (!year && fromDay(a).y !== fromDay(b).y) return `${f.format(a * DAY_MS)} – ${f.format(b * DAY_MS)}`;
    return a === b ? f.format(a * DAY_MS) : f.formatRange(a * DAY_MS, b * DAY_MS).replace(/\s–\s/g, '–');
  }
  time(min: number): string {
    const m = ((Math.round(min) % 1440) + 1440) % 1440;
    const h = Math.floor(m / 60);
    const mm = String(m % 60).padStart(2, '0');
    if (!this.h12) return `${String(h).padStart(2, '0')}:${mm}`;
    const s = h < 12 ? 'am' : 'pm';
    return `${h % 12 || 12}${mm === '00' ? '' : ':' + mm}\u202f${s}`;
  }
  hour(h: number): string {
    if (!this.h12) return String(h % 24).padStart(2, '0');
    return `${h % 12 || 12}\u202f${h % 24 < 12 ? 'am' : 'pm'}`;
  }
  range(a: number, b: number): string {
    return a === b ? this.time(a) : `${this.time(a)} – ${this.time(b)}`;
  }
  /** The same where there is little room: "10:00–11:30", or "10–11:30 am". Half a day and more would need "am" and "pm", and there is no room for both. */
  tight(a: number, b: number): string {
    const from = this.time(a);
    if (!this.h12) return `${from}–${this.time(b)}`;
    return (b - a + 1440) % 1440 < 720 ? `${from.replace(/\u202f[ap]m$/, '')}–${this.time(b)}` : from;
  }
}

/** The name of a day or a month inside a sentence: "Hver mandag". English keeps the capital. */
export const within = (name: string): string => (lang.value === 'en' ? name : name.charAt(0).toLocaleLowerCase() + name.slice(1));

/** "Monday, Tuesday and Friday" */
export const andList = (words: string[]): string => (words.length < 2 ? words.join('') : tr`${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** "1 calendar", "2 calendars", in English here as everywhere. */
export const many = (n: number, one: string, more = `${one}s`): string => `${n} ${tr(n === 1 ? one : more)}`;

/** "Norway", in the language of the interface. */
export function countryName(code: string, english: string): string {
  if (lang.value === 'en') return english;
  try {
    return new Intl.DisplayNames([lang.value], { type: 'region' }).of(code) ?? english;
  } catch {
    return english;
  }
}

/** Keeps "Stand-up" in one piece when a sentence wraps. */
export const unbroken = (s: string): string => s.replace(/(\S-)(?=\S)/g, '$1\u2060');

/** "2 h 15 min", used for lengths and gaps. */
export function span(min: number): string {
  min = Math.round(min);
  if (min < 60) return tr`${min} min`;
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (d) return `${many(d, 'day')}${h ? ` ${tr`${h} h`}` : ''}`;
  return `${tr`${h} h`}${m ? ` ${tr`${m} min`}` : ''}`;
}

/** The same in fewer signs, where several stand side by side: "1½ h". */
export const spanShort = (min: number): string => (min > 60 && min < 1440 && min % 60 === 30 ? tr`${`${(min - 30) / 60}½`} h` : span(min));

/** "28 March" is the one that comes next, or was not long ago. Any other needs its year. */
export const distant = (d: Day, today: Day): boolean => d < today - 180 || d > today + 330;

export function relativeDay(d: Day, today: Day): string {
  const n = d - today;
  if (n === 0) return tr`Today`;
  if (n === 1) return tr`Tomorrow`;
  if (n === -1) return tr`Yesterday`;
  const a = Math.abs(n);
  const s = a < 14 ? many(a, 'day') : a < 60 ? many(Math.round(a / 7), 'week') : a < 700 ? many(Math.round(a / 30.44), 'month') : many(Math.round(a / 365.25), 'year');
  return n > 0 ? tr`In ${s}` : tr`${s} ago`;
}

export const sameMonth = (a: Day, b: Day) => {
  const x = fromDay(a);
  const y = fromDay(b);
  return x.m === y.m && x.y === y.y;
};
export { dow };
