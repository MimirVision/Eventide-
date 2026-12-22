/**
 * Turns "Dinner with Maya at Trattoria Friday 7-9pm" into an event draft.
 * Weekday, month and today/tomorrow words also work in the phone's own language,
 * because the names come from Intl rather than from a fixed list.
 */
import { DAY_MS, addMonths, daysInMonth, dow, fromDay, toDay, type Day } from './cal.ts';
import { WD, type RRule } from './rrule.ts';

export type TokenKind = 'date' | 'time' | 'repeat' | 'place' | 'calendar' | 'alert' | 'length';
export interface Token {
  kind: TokenKind;
  from: number;
  to: number;
}
export interface Parse {
  title: string;
  day: Day | null;
  endDay: Day | null;
  start: number | null; // minutes
  end: number | null; // minutes from midnight of `day`; may pass 1440
  length: number | null;
  allDay: boolean;
  todo: boolean;
  place: string;
  calendar: string | null;
  rule: RRule | null;
  alert: number | null; // minutes before
  tokens: Token[];
}
export interface ParseContext {
  today: Day;
  now: number; // minutes since midnight
  locale: string;
  dayFirst: boolean;
  calendars: string[];
}

const EN_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const EN_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, other: 2, half: 0.5 };
const ORD: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1, '1st': 1, '2nd': 2, '3rd': 3, '4th': 4 };

interface Words {
  day: Map<string, number>;
  month: Map<string, number>;
  rel: Map<string, number>;
}
const wordCache = new Map<string, Words>();

function words(locale: string): Words {
  const hit = wordCache.get(locale);
  if (hit) return hit;
  const w: Words = { day: new Map(), month: new Map(), rel: new Map([['today', 0], ['tonight', 0], ['tomorrow', 1], ['tmrw', 1], ['yesterday', -1]]) };
  const clean = (s: string) => s.toLocaleLowerCase(locale).replace(/\.$/, '');
  const add = (map: Map<string, number>, name: string, v: number) => {
    if (name.length >= 3 && !/\d/.test(name) && !map.has(name)) map.set(name, v);
  };
  EN_DAYS.forEach((d, i) => {
    w.day.set(d, i);
    w.day.set(d.slice(0, 3), i);
  });
  for (const [k, v] of [['tues', 1], ['wednes', 2], ['thur', 3], ['thurs', 3]] as const) w.day.set(k, v);
  EN_MONTHS.forEach((m, i) => {
    w.month.set(m, i + 1);
    if (m !== 'may') w.month.set(m.slice(0, 3), i + 1);
  });
  w.month.set('sept', 9);
  try {
    for (let i = 0; i < 7; i++) {
      const long = clean(new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format((4 + i) * DAY_MS));
      add(w.day, long, i);
      add(w.day, clean(new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format((4 + i) * DAY_MS)), i);
      if (/dag$/.test(long)) add(w.day, long + 'en', i);
    }
    for (let m = 1; m <= 12; m++)
      for (const month of ['long', 'short'] as const) {
        const d = toDay(2026, m, 15) * DAY_MS;
        const part = new Intl.DateTimeFormat(locale, { month, day: 'numeric', timeZone: 'UTC' }).formatToParts(d).find((p) => p.type === 'month')?.value;
        if (part) add(w.month, clean(part), m);
        add(w.month, clean(new Intl.DateTimeFormat(locale, { month, timeZone: 'UTC' }).format(d)), m);
      }
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    for (const n of [0, 1, 2]) {
      const s = clean(rtf.format(n, 'day'));
      if (!/\d/.test(s)) add(w.rel, s, n);
    }
  } catch {
    /* English still works */
  }
  wordCache.set(locale, w);
  return w;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alt = (m: Map<string, number>) => [...m.keys()].sort((a, b) => b.length - a.length).map(esc).join('|');

export function parseQuick(input: string, ctx: ParseContext): Parse {
  const w = words(ctx.locale);
  const out: Parse = { title: '', day: null, endDay: null, start: null, end: null, length: null, allDay: false, todo: false, place: '', calendar: null, rule: null, alert: null, tokens: [] };
  // `left` mirrors the input; recognised parts are blanked so nothing is read twice.
  let left = input;
  const take = (kind: TokenKind, from: number, to: number) => {
    while (to > from && /\s/.test(input[to - 1])) to--;
    out.tokens.push({ kind, from, to });
    left = left.slice(0, from) + '\u0000'.repeat(to - from) + left.slice(to);
  };
  const B = '(?<![\\p{L}\\p{N}\\u0000])';
  const E = '(?![\\p{L}\\p{N}])';
  const find = (re: string, use: (m: RegExpExecArray) => boolean | void, kind: TokenKind): boolean => {
    const m = new RegExp(B + '(?:' + re + ')' + E, 'iu').exec(left);
    if (!m || use(m) === false) return false;
    take(kind, m.index, m.index + m[0].length);
    return true;
  };
  const low = (s: string) => s.toLocaleLowerCase(ctx.locale);
  const DAYS = alt(w.day);
  const MONTHS = alt(w.month);
  const RELS = alt(w.rel);
  const N = `\\d+|${Object.keys(NUM).join('|')}`;
  const num = (s: string) => NUM[s.toLowerCase()] ?? Number(s);

  const todo = /^\s*(?:\[ ?\]|todo:?|to-do:?|task:?|☐)\s+/i.exec(left);
  if (todo) {
    out.todo = true;
    left = '\u0000'.repeat(todo[0].length) + left.slice(todo[0].length);
  }

  // "/family" or "#family" picks a calendar.
  const slash = /(?:^|\s)[/#]([\p{L}\p{N}][\p{L}\p{N}-]*)/u.exec(left);
  if (slash) {
    const q = low(slash[1]);
    const hit = ctx.calendars.find((c) => low(c) === q) ?? ctx.calendars.find((c) => low(c).startsWith(q));
    if (hit) {
      out.calendar = hit;
      const at = slash.index + slash[0].search(/[/#]/);
      take('calendar', at, at + slash[1].length + 1);
    }
  }

  // Alerts come first, otherwise "30 min before" would be read as a length.
  find(
    `(?:remind me|alert(?: me)?|with (?:an )?alert)(?:\\s+(${N})\\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?|w|weeks?)(?:\\s+(?:before|ahead|early|earlier|prior))?)?|(${N})\\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?|w|weeks?)\\s+before`,
    (m) => {
      const n = m[1] ?? m[3];
      const u = (m[2] ?? m[4] ?? 'm').toLowerCase()[0];
      out.alert = n ? num(n) * ({ m: 1, h: 60, d: 1440, w: 10080 } as Record<string, number>)[u] : 15;
    },
    'alert',
  );

  const rule = (o: Partial<RRule>): RRule => ({ freq: 'WEEKLY', interval: 1, byday: [], bymonthday: [], bymonth: [], bysetpos: [], byyearday: [], byweekno: [], wkst: 0, ...o });
  const wdOf = (s: string) => w.day.get(low(s).replace(/\.$/, '')) ?? w.day.get(low(s).replace(/s$/, '')) ?? 0;

  // --- repeats
  find(`(?:every|each)\\s+(first|second|third|fourth|last|1st|2nd|3rd|4th)\\s+(${DAYS})(?:\\s+(?:of|in)\\s+(?:the|each|every)\\s+month)?`, (m) => {
    out.rule = rule({ freq: 'MONTHLY', byday: [{ n: ORD[m[1].toLowerCase()], wd: wdOf(m[2]) }] });
  }, 'repeat') ||
    find(`(?:every|each)\\s+(${N})\\s*(days?|weeks?|months?|years?)`, (m) => {
      const freq = ({ d: 'DAILY', w: 'WEEKLY', m: 'MONTHLY', y: 'YEARLY' } as const)[m[2].toLowerCase()[0] as 'd'];
      out.rule = rule({ freq, interval: Math.max(1, Math.round(num(m[1]))) });
    }, 'repeat') ||
    find(`(?:every|each)\\s+other\\s+(${DAYS})s?`, (m) => {
      out.rule = rule({ interval: 2, byday: [{ n: 0, wd: wdOf(m[1]) }] });
    }, 'repeat') ||
    find(`(?:every|each)\\s+(?:weekday|workday)s?|weekdays`, () => {
      out.rule = rule({ byday: [0, 1, 2, 3, 4].map((wd) => ({ n: 0, wd })) });
    }, 'repeat') ||
    find(`(?:every|each)\\s+((?:${DAYS})s?(?:\\s*(?:,|and|&|\\+)\\s*(?:${DAYS})s?)*)`, (m) => {
      const days = m[1].split(/\s*(?:,|\band\b|&|\+)\s*/i).map(wdOf);
      out.rule = rule({ byday: [...new Set(days)].sort().map((wd) => ({ n: 0, wd })) });
    }, 'repeat') ||
    find(`(?:every|each)\\s+(day|morning|evening|night|week|month|year)|daily|weekly|fortnightly|biweekly|monthly|yearly|annually`, (m) => {
      const s = (m[1] ?? m[0]).toLowerCase();
      if (/^(day|dai|mor|eve|nig)/.test(s)) out.rule = rule({ freq: 'DAILY' });
      else if (/^(fort|biw)/.test(s)) out.rule = rule({ interval: 2 });
      else if (/^week/.test(s)) out.rule = rule({});
      else if (/^month/.test(s)) out.rule = rule({ freq: 'MONTHLY' });
      else out.rule = rule({ freq: 'YEARLY' });
      if (/^mor/.test(s)) out.start = 8 * 60;
      if (/^(eve|nig)/.test(s)) out.start = 19 * 60;
    }, 'repeat');

  // --- times
  const T = '(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?';
  const clock = (h: string, m: string | undefined, ap: string | undefined, hint?: string): number | null => {
    let hh = +h;
    const mm = +(m ?? 0);
    const half = (ap ?? hint ?? '').toLowerCase()[0];
    if (hh > 24 || mm > 59) return null;
    if (half && hh > 12) return ap ? null : hh * 60 + mm;
    if (half === 'p' && hh < 12) hh += 12;
    if (half === 'a' && hh === 12) hh = 0;
    return hh * 60 + mm;
  };
  /** A bare "7" for something social means the evening, not 07:00. */
  const social = /\b(dinner|drinks|party|concert|show|film|movie|cinema|theatre|theater|supper|date|match|game)\b|tonight|evening/i.test(input);
  const guess = (min: number, explicit: boolean) => (!explicit && min >= 60 && min < (social ? 12 : 7) * 60 ? min + 720 : min);

  const range = (m: RegExpExecArray, i: number): boolean => {
    const [h1, m1, a1, h2, m2, a2] = m.slice(i, i + 6);
    if (!m1 && !a1 && !m2 && !a2 && !/(from|at|kl|between|@)/i.test(m[0])) return false;
    let s = clock(h1, m1, a1, a2);
    let e = clock(h2, m2, a2);
    if (s === null || e === null) return false;
    // "11-1pm" runs over noon.
    if (!a1 && a2 && s > e) s -= 720;
    const explicit = !!(a1 || a2 || +h1 > 12 || +h2 > 12 || h1.length === 2 || (m1 && h1.length === 2));
    if (!explicit) {
      s = guess(s, false);
      while (e <= s) e += 720;
    }
    if (e <= s) e += 1440;
    out.start = s;
    out.end = e;
    return true;
  };
  const gotRange = find(`(?:from\\s+|between\\s+|at\\s+|@\\s*|kl\\.?\\s*)?${T}\\s*(?:-|–|—|to|til|till|until|and)\\s*${T}(?:\\s*uhr)?`, (m) => {
    // "12-15 jan" is a date span, not a time.
    const after = left.slice(m.index + m[0].length);
    if (new RegExp(`^\\.?\\s*(?:${MONTHS})${E}`, 'iu').test(after)) return false;
    return range(m, 1);
  }, 'time');
  if (!gotRange) {
    const set = (min: number | null) => {
      if (min === null) return false;
      out.start = min;
    };
    find(`(?:at\\s+|@\\s*|from\\s+)?(noon|midday|midnight)`, (m) => set(/night/i.test(m[1]) ? 1440 : 720), 'time') ||
      find(`(?:at\\s+|@\\s*|from\\s+|kl\\.?\\s*|um\\s+|à\\s+)?(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)`, (m) => set(clock(m[1], m[2], m[3])), 'time') ||
      find(`(?:at\\s+|@\\s*|from\\s+|kl\\.?\\s*|um\\s+|à\\s+)?(\\d{1,2}):(\\d{2})(?:\\s*uhr)?`, (m) => {
        const v = clock(m[1], m[2], undefined);
        return set(v === null ? null : guess(v, m[1].length === 2 || +m[1] >= 7 + (social ? 5 : 0)));
      }, 'time') ||
      find(`(?:kl\\.?\\s*|um\\s+)(\\d{1,2})(?:[.:](\\d{2}))?(?:\\s*uhr)?`, (m) => set(clock(m[1], m[2], undefined)), 'time') ||
      find(`(?:at|@|from)\\s*(\\d{1,2})(?:\\.(\\d{2}))?(?!\\s*(?:st|nd|rd|th|/|\\.\\d))`, (m) => {
        const v = clock(m[1], m[2], undefined);
        return set(v === null ? null : guess(v, +m[1] > 12));
      }, 'time') ||
      find(`half\\s+past\\s+(\\d{1,2})`, (m) => set(guess(+m[1] * 60 + 30, false)), 'time');
    if (out.start !== null)
      find(`(?:until|till|til|to|-|–)\\s*${T}`, (m) => {
        const e0 = clock(m[1], m[2], m[3]);
        if (e0 === null) return false;
        let e = e0;
        if (!m[3] && +m[1] <= 12) while (e <= out.start!) e += 720;
        out.end = e <= out.start! ? e + 1440 : e;
      }, 'time');
  }

  // "in 2 hours" is a moment, not a length, so it goes first.
  find(`in\\s+(${N})\\s*(h|hrs?|hours?|m|min|mins|minutes?)`, (m) => {
    const at = ctx.now + num(m[1]) * (/^h/i.test(m[2]) ? 60 : 1);
    const r = Math.ceil(at / 5) * 5;
    out.start = r % 1440;
    out.day = ctx.today + Math.floor(r / 1440);
  }, 'date');

  // --- length
  find(`(?:for\\s+)?(\\d+)\\s*h(?:ours?|rs?)?\\s*(?:and\\s+)?(\\d+)\\s*(?:m|min|mins|minutes)?`, (m) => {
    out.length = +m[1] * 60 + +m[2];
  }, 'length') ||
    find(`(?:for\\s+)?(?:(${N})|(\\d+[.,]\\d+))\\s*(?:-\\s*)?(h|hrs?|hours?|timer?)`, (m) => {
      const n = m[2] ? Number(m[2].replace(',', '.')) : num(m[1]);
      out.length = Math.round((m[1]?.toLowerCase() === 'half' ? 0.5 : n) * 60);
    }, 'length') ||
    find(`(?:for\\s+)?half\\s+an?\\s+hour`, () => {
      out.length = 30;
    }, 'length') ||
    find(`(?:for\\s+)?(\\d+)\\s*(?:-\\s*)?(m|min|mins|minutes|minutter)`, (m) => {
      out.length = +m[1];
    }, 'length');
  let nights = 0;
  find(`for\\s+(${N})\\s+(days?|nights?|weeks?)`, (m) => {
    const n = num(m[1]);
    nights = /^w/i.test(m[2]) ? n * 7 - 1 : /^n/i.test(m[2]) ? n : n - 1;
  }, 'length');

  // --- dates
  const { today } = ctx;
  const ty = fromDay(today);
  const near = (m: number, d: number, y?: string): Day | null => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    if (y) {
      const yy = +y < 100 ? 2000 + +y : +y;
      return d <= daysInMonth(yy, m) ? toDay(yy, m, d) : null;
    }
    for (let yy = ty.y; yy < ty.y + 8; yy++) if (d <= daysInMonth(yy, m) && toDay(yy, m, d) >= today) return toDay(yy, m, d);
    return null;
  };
  const upcoming = (wd: number, next = false) => {
    const d = today + ((wd - dow(today) + 7) % 7);
    if (!next) return d;
    // "next Friday" said on Tuesday means the one in next week.
    const monday = today - dow(today) + 7;
    return monday + wd;
  };
  const DD = '(\\d{1,2})(?:st|nd|rd|th|\\.)?';
  const YR = "(?:,?\\s+(\\d{4}))?";
  const setDay = (d: Day | null, end: Day | null = null): boolean => {
    if (d === null) return false;
    out.day = d;
    if (end !== null && end > d) out.endDay = end;
    return true;
  };
  const ON = '(?:(?:on|the|this|den|am|le)\\s+)*';
  const SEP = '\\s*(?:-|–|—|to|til|till|until|through|thru)\\s*';
  const monthOf = (s: string) => w.month.get(low(s).replace(/\.$/, '')) ?? 0;

  const gotDate =
    find(`${ON}(\\d{4})-(\\d{2})-(\\d{2})`, (m) => setDay(near(+m[2], +m[3], m[1])), 'date') ||
    // 12–15 jan · 28 dec – 2 jan · jan 12–15
    find(`(?:from\\s+)?${ON}${DD}${SEP}${DD}\\s*(?:of\\s+)?(${MONTHS})\\.?${YR}`, (m) => {
      const a = near(monthOf(m[3]), +m[1], m[4]);
      return setDay(a, a === null ? null : a - +m[1] + +m[2]);
    }, 'date') ||
    find(`(?:from\\s+)?${ON}${DD}\\s*(${MONTHS})\\.?${SEP}${DD}\\s*(${MONTHS})\\.?${YR}`, (m) => {
      const a = near(monthOf(m[2]), +m[1], m[5]);
      if (a === null) return false;
      const y = fromDay(a).y;
      const b = toDay(y, monthOf(m[4]), +m[3]);
      return setDay(a, b < a ? toDay(y + 1, monthOf(m[4]), +m[3]) : b);
    }, 'date') ||
    find(`(?:from\\s+)?${ON}(${MONTHS})\\.?\\s+${DD}${SEP}${DD}${YR}`, (m) => {
      const a = near(monthOf(m[1]), +m[2], m[4]);
      return setDay(a, a === null ? null : a - +m[2] + +m[3]);
    }, 'date') ||
    find(`${ON}(?:(?:${DAYS})\\.?,?\\s+)?${DD}\\s*(?:of\\s+)?(${MONTHS})\\.?${YR}`, (m) => setDay(near(monthOf(m[2]), +m[1], m[3])), 'date') ||
    find(`${ON}(?:(?:${DAYS})\\.?,?\\s+)?(${MONTHS})\\.?\\s+${DD}${YR}`, (m) => setDay(near(monthOf(m[1]), +m[2], m[3])), 'date') ||
    find(`${ON}(\\d{1,2})([/.])(\\d{1,2})(?:\\2(\\d{2,4}))?\\.?`, (m) => {
      const [a, b] = [+m[1], +m[3]];
      const dayFirst = m[2] === '.' || ctx.dayFirst;
      return setDay(dayFirst ? (near(b, a, m[4]) ?? near(a, b, m[4])) : (near(a, b, m[4]) ?? near(b, a, m[4])));
    }, 'date') ||
    // friday to sunday
    find(`(?:from\\s+)?${ON}(${DAYS})${SEP}(${DAYS})`, (m) => {
      const a = upcoming(wdOf(m[1]));
      return setDay(a, a + ((wdOf(m[2]) - wdOf(m[1]) + 7) % 7 || 7));
    }, 'date') ||
    find(`${ON}next\\s+(${DAYS})`, (m) => setDay(upcoming(wdOf(m[1]), true)), 'date') ||
    find(`${ON}(${DAYS})s?\\.?`, (m) => setDay(upcoming(wdOf(m[1]))), 'date') ||
    find(`in\\s+(${N})\\s+(days?|weeks?|months?)`, (m) => {
      const n = num(m[1]);
      return setDay(/^d/i.test(m[2]) ? today + n : /^w/i.test(m[2]) ? today + 7 * n : addMonths(today, n));
    }, 'date') ||
    find(`${ON}(?:the\\s+)?day\\s+after\\s+tomorrow`, () => setDay(today + 2), 'date') ||
    find(`${ON}next\\s+(week|month)`, (m) => setDay(/w/i.test(m[1]) ? today - dow(today) + 7 : toDay(ty.y, ty.m + 1, 1)), 'date') ||
    find(`${ON}(?:(this|next)\\s+)?weekend`, (m) => {
      const sat = today + ((5 - dow(today) + 7) % 7) + (/next/i.test(m[1] ?? '') ? 7 : 0);
      return setDay(sat, sat + 1);
    }, 'date') ||
    find(`(${RELS})`, (m) => {
      if (/tonight/i.test(m[1]) && out.start === null) out.start = 19 * 60;
      return setDay(today + (w.rel.get(low(m[1])) ?? 0));
    }, 'date') ||
    find(`(?:on\\s+)?the\\s+(\\d{1,2})(?:st|nd|rd|th)`, (m) => {
      const d = +m[1];
      for (let k = 0; k < 3; k++) {
        const f = toDay(ty.y, ty.m + k, 1);
        const { y, m: mo } = fromDay(f);
        if (d <= daysInMonth(y, mo) && f + d - 1 >= today) return setDay(f + d - 1);
      }
      return false;
    }, 'date');
  void gotDate;
  if (nights > 0 && out.day !== null) out.endDay = out.day + nights;

  // A part of the day only counts next to a date, so "Morning coffee" keeps its name.
  if (out.start === null && (out.day !== null || /\bthis (morning|afternoon|evening)\b/i.test(left)))
    find(`(?:in\\s+the\\s+|this\\s+)?(morning|afternoon|evening|night)`, (m) => {
      const prev = out.tokens.some((t) => t.kind === 'date' && t.to <= m.index && !left.slice(t.to, m.index).trim().replace(/\u0000/g, ''));
      if (!prev && !/^(in|this)/i.test(m[0])) return false;
      out.start = ({ m: 9, a: 14, e: 19, n: 20 } as Record<string, number>)[m[1].toLowerCase()[0]] * 60;
    }, 'time');

  find('all[ -]day', () => {
    out.allDay = true;
  }, 'length');

  // --- calendar, said out loud: "in Family", "on the work calendar". Only a whole name counts, and only where the phrase ends.
  if (!out.calendar && ctx.calendars.length)
    find(`(?:in|on|to|i|im|på|dans)\\s+(?:(?:the|my|our)\\s+)?(${ctx.calendars.map(esc).sort((a, b) => b.length - a.length).join('|')})(?:\\s+calendar)?(?=[\\s,.]*(?:\\u0000|$))`, (m) => {
      out.calendar = ctx.calendars.find((c) => low(c) === low(m[1])) ?? null;
      return !!out.calendar;
    }, 'calendar');

  // --- place: "at Somewhere" or "@Somewhere", up to the next recognised part
  const pl = /(?<![\p{L}\p{N}\u0000])(?:at|@)\s*(?=[\p{L}\p{N}])([^\u0000]+?)(?=\s*(?:\u0000|$|\s(?:with|on|for|from|by)\s))/iu.exec(left);
  if (pl && !/^(?:the\s+)?(?:end|start|beginning|least|last|once)\b/i.test(pl[1])) {
    const s = pl[1].trim().replace(/[,;.]+$/, '');
    if (s) {
      out.place = s;
      take('place', pl.index, pl.index + pl[0].length);
    }
  }

  out.title = left
    .replace(/\u0000+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;–-]+|[\s,;–-]+$/g, '')
    .replace(/\s+(?:on|at|from|for|in|the|kl\.?)$/i, '')
    .replace(/\s+([,;])/g, '$1')
    .trim();
  if (out.title) out.title = out.title.charAt(0).toLocaleUpperCase() + out.title.slice(1);

  // --- fill the gaps
  if (out.rule && out.day === null) {
    const wds = out.rule.byday;
    if (out.rule.freq === 'WEEKLY' && wds.length) {
      // Skip today when its time has already gone.
      const late = out.start !== null && out.start <= ctx.now;
      out.day = Math.min(...wds.map((b) => (late && b.wd === dow(today) ? today + 7 : upcoming(b.wd))));
    }
    else if (out.rule.freq === 'MONTHLY' && wds.length) {
      for (let k = 0; k < 3 && out.day === null; k++) {
        const first = toDay(ty.y, ty.m + k, 1);
        const { y, m } = fromDay(first);
        const d0 = first + ((wds[0].wd - dow(first) + 7) % 7);
        let d = wds[0].n > 0 ? d0 + (wds[0].n - 1) * 7 : d0;
        if (wds[0].n < 0) while (d + 7 < first + daysInMonth(y, m)) d += 7;
        if (d >= today) out.day = d;
      }
    }
  }
  if (out.start !== null && out.start >= 1440) {
    out.day = (out.day ?? today) + 1;
    out.start -= 1440;
    if (out.end !== null) out.end -= 1440;
  }
  if (out.start !== null && out.end === null && out.length) out.end = out.start + out.length;
  if (out.start === null && out.length && !out.allDay) {
    // "45 min run tomorrow": there is a length but no time yet; the caller picks one.
  }
  // With no date, a time that has already passed today means tomorrow.
  if (out.day === null && out.start !== null) out.day = out.start <= ctx.now ? today + 1 : today;
  if (out.day !== null && out.start === null && !out.length) out.allDay = true;
  if (out.endDay !== null && out.start === null) out.allDay = true;
  out.tokens.sort((a, b) => a.from - b.from);
  return out;
}

/** A plain-English description of a repeat rule. */
export function describeRule(r: RRule, names: (i: number, w?: 'long' | 'short') => string): string {
  const every = (unit: string) => (r.interval === 1 ? `Every ${unit}` : r.interval === 2 ? `Every other ${unit}` : `Every ${r.interval} ${unit}s`);
  let s: string;
  const wds = r.byday.map((b) => b.wd).sort((a, b) => a - b);
  const listed = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  if (r.freq === 'DAILY') s = every('day');
  else if (r.freq === 'WEEKLY') {
    if (wds.join() === '0,1,2,3,4' && r.interval === 1) s = 'Every weekday';
    else if (!wds.length) s = every('week');
    else if (wds.length === 1 && r.interval <= 2) s = every(names(wds[0], 'long'));
    else s = `${every('week')} on ${listed(wds.map((i) => names(i, wds.length > 2 ? 'short' : 'long')))}`;
  } else if (r.freq === 'MONTHLY') {
    s = every('month');
    if (r.byday.length === 1 && r.byday[0].n) s += ` on the ${ordinal(r.byday[0].n)} ${names(r.byday[0].wd, 'long')}`;
    else if (r.bymonthday.length) s += ` on the ${listed(r.bymonthday.map((d) => (d < 0 ? (d === -1 ? 'last day' : `${ordinal(-d)} last day`) : `${d}${suffix(d)}`)))}`;
  } else if (r.freq === 'YEARLY') s = every('year');
  else s = `Repeats (${WD.length ? r.freq.toLowerCase() : ''})`;
  if (r.count) s += `, ${r.count} times`;
  return s;
}
const suffix = (n: number): string => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'));
const ordinal = (n: number): string => (n === -1 ? 'last' : n < 0 ? `${ordinal(-n)} last` : (['', 'first', 'second', 'third', 'fourth', 'fifth'][n] ?? `${n}${suffix(n)}`));
