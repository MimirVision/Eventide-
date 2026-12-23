/**
 * Turns "Dinner with Maya at Trattoria Friday 7-9pm" into an event draft.
 *
 * Weekday, month and today/tomorrow words come from the browser, in the phone's language and in that of the country it
 * lives in; the small words around them are in talk.ts. Dates are read before times, because a number beside a date is
 * more likely to be an hour than the other way round.
 */
import { DAY_MS, addMonths, daysInMonth, dow, fromDay, isoWeek, toDay, type Day } from './cal.ts';
import { easter, holidaysIn } from './holidays.ts';
import { firstOn, type RRule } from './rrule.ts';
import { BIRTHDAY, TALK, tongues, type Talk } from './talk.ts';

export type TokenKind = 'date' | 'time' | 'repeat' | 'place' | 'calendar' | 'alert' | 'length' | 'link';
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
  /** "For three days", with no word about when: how many days follow the first. */
  more: number;
  allDay: boolean;
  /** "All day" was said, not only left open. */
  whole: boolean;
  todo: boolean;
  place: string;
  url: string;
  calendar: string | null;
  rule: RRule | null;
  /** The last day of a repeat that was given one. */
  until: Day | null;
  alert: number | null; // minutes before
  tokens: Token[];
}
export interface ParseContext {
  today: Day;
  now: number; // minutes since midnight
  locale: string;
  /** Country, for people whose phone is set to another language than the one they speak. */
  region?: string;
  /** Country whose public holidays may be used as dates. */
  holidays?: string;
  dayFirst: boolean;
  h12?: boolean;
  calendars: string[];
  /** Parts of the text the person has said are only words. */
  words?: string[];
}

const EN_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const EN_SHORT: [string, number][] = [['mon', 0], ['tue', 1], ['tues', 1], ['wed', 2], ['thu', 3], ['thur', 3], ['thurs', 3], ['fri', 4], ['sat', 5], ['sun', 6]];
const EN_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const ONE = 'a|an|en|ei|et|ein|eine|einen|einem|einer|een|un|une|una'.split('|');
const REMIND = 'remind me(?: to)?|alert me|with (?:an )?alert|alert(?=\\s+\\d)|reminder(?=:)|minn meg på(?: å)?|påminn meg(?: om)?(?: å)?|mind mig om(?: at)?|påminn mig(?: om)?(?: att)?|erinnere? mich(?: daran)?(?: an)?|herinner me(?: aan| eraan)?|rappelle-moi(?: de)?|recu[ée]rdame(?: que)?|ricordami(?: di)?';

/** Fixed expressions that look like dates. */
const IDIOM =
  /\b(?:sat[- ]?nav|sat (?:exam|test|prep|scores?)|sun[- ]?(?:cream|screen|block|hat|lotion|bed|glasses|bath\w*|salutations?|set|rise|tan|care|protection)|24\/7|black friday|cyber monday|taco tuesday|(?:advent|super(?: ?bowl)?) sunday|sunday (?:roast|school|times))\b/gi;
/** Read “The Thursday Murder Club”. */
const QUOTED = /["“”„«»][^"“”„«»]+["“”„«»]/g;
/** What stands before a number that is no time of day: page 10, room 12. */
const COUNTED =
  /(?:^|[^\p{L}])(?:pages?|pp?|ch|chapters?|rooms?|no|nr|nos|numbers?|seasons?|ep|episodes?|lessons?|units?|ages?|aged|grades?|levels?|weeks?|steps?|parts?|items?|version|vs?|route|bus|line|gates?|platform|track|size|score|#|side[nr]?|kap(?:ittel)?|rom|uker?|seiten?|kapitel|raum|woche|linje|buss|spor|trinn|klasse|størrelse)\.?\s*$/iu;
/** What stands after one: 10 km, 5-6 people. */
const MEASURED = /^\s*(?:kr|€|eur|euros?|usd|nok|sek|dkk|\$|£|%|km|kg|l|liter|litres?|m|cm|mm|x|people|persons?|pers|personer|guests?|kids|barn|pax|stk|pcs|points?|ganger|times|degrees|°)(?![\p{L}\p{N}])/iu;
/** Days with a name of their own, besides the public holidays. */
const FEASTS: [string, number, number][] = [
  ['christmas eve', 12, 24], ['julaften', 12, 24], ['juleaften', 12, 24], ['julafton', 12, 24], ['heiligabend', 12, 24], ['christmas day', 12, 25], ['boxing day', 12, 26],
  ['new year’s eve', 12, 31], ['nyttårsaften', 12, 31], ['nytårsaften', 12, 31], ['nyårsafton', 12, 31], ['silvester', 12, 31], ['new year’s day', 1, 1], ['valentine’s day', 2, 14], ['halloween', 10, 31],
];
/** The same, counted from Easter Sunday. */
const EASTERLY: [string, number][] = [
  ['easter', 0], ['easter sunday', 0], ['easter monday', 1], ['easter saturday', -1], ['good friday', -2], ['maundy thursday', -3], ['palm sunday', -7], ['ash wednesday', -46], ['shrove tuesday', -47], ['pancake tuesday', -47], ['pancake day', -47],
  ['påske', 0], ['påskedag', 0], ['påskeaften', -1], ['palmesøndag', -7], ['askeonsdag', -46], ['pinse', 49], ['pinseaften', 48], ['påsk', 0], ['påskdagen', 0], ['påskafton', -1], ['palmsöndag', -7], ['pingst', 49],
  ['ostern', 0], ['ostersonntag', 0], ['karsamstag', -1], ['gründonnerstag', -3], ['palmsonntag', -7], ['aschermittwoch', -46], ['rosenmontag', -48], ['pfingsten', 49], ['pfingstsonntag', 49],
  ['pasen', 0], ['eerste paasdag', 0], ['tweede paasdag', 1], ['pinksteren', 49], ['pâques', 0], ['pascua', 0], ['pasqua', 0], ['pasquetta', 1],
];
/** "Mia’s birthday", "Bursdag Mia": comes round every year. The party does not, nor does the 80th. */
const isBirthday = (title: string) =>
  !/\d/.test(title) &&
  (new RegExp(`(?:${BIRTHDAY})$`, 'i').test(title) || new RegExp(`^(?:${BIRTHDAY})(?:\\s+(?:of|de|di|van|von|til|for))?\\s+\\p{Lu}[\\p{L}’'-]+$`, 'u').test(title.charAt(0).toLowerCase() + title.slice(1)));

let named: { key: string; map: Map<string, Day> } | undefined;
/** The next time each named day comes round. */
function feastsFrom(today: Day, countries: (string | undefined)[]): Map<string, Day> {
  const key = `${today} ${countries}`;
  if (named?.key === key) return named.map;
  const map = new Map<string, Day>();
  const { y } = fromDay(today);
  for (const [name, m, d] of FEASTS) map.set(name, toDay(y, m, d) >= today ? toDay(y, m, d) : toDay(y + 1, m, d));
  for (const [name, off] of EASTERLY) map.set(name, easter(y) + off >= today ? easter(y) + off : easter(y + 1) + off);
  for (const c of countries)
    if (c)
      for (const at of [y, y + 1])
        for (const [d, names] of holidaysIn(c, at))
          if (d >= today)
            for (const s of names.split(/ · | \/ /).filter((s) => !/\(/.test(s)))
              // "1. juledag" is how it is written, whatever the list of holidays says.
              for (const t of new Set([low(s), low(s).replace(/^første /, '1. ').replace(/^andre /, '2. ')])) if (!map.has(t)) map.set(t, d);
  named = { key, map };
  return map;
}

/** Social things are in the evening, unless told otherwise. */
const SOCIAL = /\b(?:dinner|drinks|party|concert|gig|show|film|movie|cinema|theat(?:re|er)|supper|date|match|game|pub|quiz|middag|fest|konsert|kino|teater|abendessen|feier|konzert|dîner|soirée|cena|fiesta|concierto|cine|etentje|feest|bioscoop|bio)\b/i;
const EARLY = /\b(?:breakfast|wake|sunrise|early|alarm|frokost|frukost|frühstück|ontbijt|petit-déjeuner|desayuno|colazione)\b/i;
/** Whoever writes down when a train leaves writes what it says on the ticket. */
const TRAVEL = /\b(?:flight|fly|flight|train|ferry|boat|departure|flug|zug|bahn|fähre|tog|tåg|ferge|vol|vuelo|tren|volo|treno|trein|vlucht)\b/i;

/** All letters, near enough. Browsers take seven times as long over a pattern with \p{L} in it, and there are two hundred. */
const L = 'A-Za-z\\u00aa\\u00b5\\u00ba\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u02af\\u0370-\\u1fff\\u3040-\\ud7ff';

/** Short English weekdays that are everyday words elsewhere: "fri" is a day off up north, "mon" is "my" in French. */
const WORDY: Record<string, string> = { nb: 'fri', nn: 'fri', no: 'fri', da: 'fri', sv: 'fri', fr: 'mon' };
/** An English phone in such a country has to look at what stands around them. */
const NEAR: Record<string, [string, string]> = {
  fri: ['(?<!(?:har?|have|haft|hatt|tar?|tager?|tatt|får?|holder|er|är|helt)\\s+)', `(?!\\s+(?:i|fra|från|til|till|hel[ea]|på|og|och|den|om|uke|uge|vecka|[${L}]*dag[${L}]*)(?![${L}]))`],
  mon: ['', `(?=\\.|[\\s,]*(?:$|[\\u0000\\d–-]|(?:at|from|until|till|to|with|in|on|for|by|and|noon|morning|afternoon|evening|night)(?![${L}])))`],
};

const GONE = '\u0000';
const KEPT = '\ue000';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alt = (names: Iterable<string>) => [...new Set(names)].sort((a, b) => b.length - a.length).map(esc).join('|');
const low = (s: string) => s.toLowerCase().normalize('NFC').replace(/\.$/, '');

interface Words {
  talk: Talk[];
  day: Map<string, number>;
  month: Map<string, number>;
  rel: Map<string, number>;
  /** A weekday where a date may stand. Short ones only where they cannot be a word of their own, or a person called Tor or Sam. */
  DAYS: string;
  /** After "every" any spelling will do. */
  ANYDAY: string;
  /** Mondays, mandager, montags. */
  MANY: string;
  short: Set<string>;
  /** Dates are written 24.12. here. */
  dots: boolean;
  french: boolean;
  /** "Week 28" is a common way to say when. */
  weeks: string;
  /** Whose public holidays people know by name. */
  homes: string[];
}
const cache = new Map<string, Words>();

function words(locale: string, region = ''): Words {
  const key = `${locale} ${region}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const tags = tongues(locale, region);
  const lang = (t: string) => t.toLowerCase().split('-')[0];
  const day = new Map<string, number>();
  const month = new Map<string, number>();
  const rel = new Map([['today', 0], ['tomorrow', 1], ['tmrw', 1], ['yesterday', -1]]);
  const short = new Set<string>();
  const long: string[] = [...EN_DAYS];
  const many: string[] = EN_DAYS.map((d) => `${d}s`);
  let dots = false;
  const add = (map: Map<string, number>, name: string, v: number) => {
    if (name.length < 3 || /\d/.test(name)) return false;
    if (!map.has(name)) map.set(name, v);
    return map.get(name) === v;
  };
  EN_DAYS.forEach((d, i) => (day.set(d, i), day.set(`${d}s`, i)));
  for (const [d, i] of EN_SHORT) day.set(d, i);
  EN_MONTHS.forEach((m, i) => {
    month.set(m, i + 1);
    if (m !== 'may') month.set(m.slice(0, 3), i + 1);
  });
  month.set('sept', 9);
  tags.forEach((tag, nth) => {
    if (lang(tag) === 'en') return;
    const own = TALK[lang(tag)];
    try {
      // Making a formatter is slow, using it is not.
      const say = (o: Intl.DateTimeFormatOptions) => {
        const f = new Intl.DateTimeFormat(tag, { ...o, timeZone: 'UTC' });
        return (d: Day) => low(f.formatToParts(d * DAY_MS).find((p) => p.type === (o.weekday ? 'weekday' : 'month'))?.value ?? '');
      };
      const [long1, short1] = [say({ weekday: 'long' }), say({ weekday: 'short' })];
      for (let i = 0; i < 7; i++) {
        const name = long1(4 + i);
        for (const s of [name, ...(/dag$/.test(name) ? [`${name}en`] : lang(tag) === 'fi' ? [`${name}na`] : [])]) if (add(day, s, i)) long.push(s);
        if (own?.many && add(day, name + own.many, i)) many.push(name + own.many);
        // An English phone in Norway: "man" and "tor" are left alone there.
        if (nth === 0 && add(day, short1(4 + i), i)) short.add(short1(4 + i));
      }
      // Some languages bend the name of the month when a day stands beside it.
      for (const month1 of [say({ month: 'long', day: 'numeric' }), say({ month: 'short', day: 'numeric' }), say({ month: 'long' }), say({ month: 'short' })]) for (let m = 1; m <= 12; m++) add(month, month1(toDay(2026, m, 15)), m);
      const rtf = new Intl.RelativeTimeFormat(tag, { numeric: 'auto' });
      for (const n of [-1, 0, 1, 2]) {
        const s = low(rtf.format(n, 'day'));
        add(rel, s, n);
        if (/^i /.test(s)) add(rel, s.replace(' ', ''), n); // imorgon, idag
      }
      dots ||= /\d\.\s?\d/.test(new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(0));
    } catch {
      /* English still works */
    }
  });
  const beside = `(?=\\.|[\\s,]*(?:$|[\\u0000\\d–-]|kl(?![${L}])))`;
  const own = WORDY[lang(tags[0])];
  const odd = tags.map((t) => WORDY[lang(t)]).find((s) => s && s !== own);
  const english = [...EN_SHORT.map(([d]) => d).filter((d) => d !== own && d !== odd).sort((a, b) => b.length - a.length), ...(odd ? [NEAR[odd].join(odd)] : [])].join('|');
  const talk = tags.map((t) => TALK[lang(t)]).filter((t) => !!t);
  const w: Words = {
    talk, day, month, rel, short, dots,
    DAYS: `(?:${alt(long)}|(?<!(?:with|med|mit|avec|con|met|hos|bei|chez|call|meet|ring)\\s+)(?:(?:${english})${short.size ? `|(?:${alt(short)})${beside}` : ''}))`,
    ANYDAY: `(?:${alt(day.keys())})\\.?`,
    MANY: `(?:${alt(many)})`,
    french: tags.some((t) => lang(t) === 'fr'),
    homes: tags.map((t) => ({ en: 'GB', nb: 'NO', no: 'NO', nn: 'NO', da: 'DK', sv: 'SE', de: 'DE', nl: 'NL', fr: 'FR', es: 'ES', it: 'IT' })[lang(t)]).filter((c) => c !== undefined),
    weeks: tags.map((t) => ({ nb: 'uke', no: 'uke', nn: 'veke', da: 'uge', sv: 'vecka|v\\.?', de: 'kw|woche', nl: 'week' })[lang(t)]).filter(Boolean).join('|'),
  };
  cache.set(key, w);
  return w;
}

const compiled = new Map<string, RegExp>();
function rx(src: string, flags: string): RegExp {
  const key = flags + src;
  let r = compiled.get(key);
  if (!r) {
    if (compiled.size > 600) compiled.clear();
    compiled.set(key, (r = new RegExp(src, flags)));
  }
  r.lastIndex = 0;
  return r;
}
const B = `(?<![${L}0-9\\u0000\\ue000])`;
const E = `(?![${L}0-9])`;
const FREQ = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const;
const EMPTY: Parse = { title: '', day: null, endDay: null, start: null, end: null, length: null, more: 0, allDay: false, whole: false, todo: false, place: '', url: '', calendar: null, rule: null, until: null, alert: null, tokens: [] };

export function parseQuick(input: string, ctx: ParseContext): Parse {
  if (!input.trim()) return { ...EMPTY, tokens: [] };
  const w = words(ctx.locale, ctx.region);
  const { talk, DAYS, ANYDAY, MANY } = w;
  const { today } = ctx;
  const ty = fromDay(today);
  const out: Parse = { ...EMPTY, tokens: [] };

  // `left` mirrors the input. What has been understood is blanked, so nothing is read twice; what belongs to the title in any case is masked.
  let left = input.replace(QUOTED, (s) => KEPT.repeat(s.length)).replace(IDIOM, (s) => KEPT.repeat(s.length));
  for (const s of ctx.words ?? []) left = left.replace(s, () => KEPT.repeat(s.length));
  const take = (kind: TokenKind, from: number, to: number, keep = false) => {
    while (to > from && /\s/.test(input[to - 1])) to--;
    out.tokens.push({ kind, from, to });
    left = left.slice(0, from) + (keep ? KEPT : GONE).repeat(to - from) + left.slice(to);
  };
  /** Takes the first place that fits and that `use` accepts. */
  const find = (kind: TokenKind, src: string, use: (m: RegExpExecArray) => boolean | void, keep?: (m: RegExpExecArray) => boolean): boolean => {
    const re = rx(`${B}(?:${src})${E}`, 'gi');
    for (let m = re.exec(left); m; m = re.exec(left)) {
      const next = m.index + 1;
      if (m[0] && use(m) !== false) {
        take(kind, m.index, m.index + m[0].length, keep?.(m));
        return true;
      }
      re.lastIndex = next;
    }
    return false;
  };
  /** The same expression, tried at one place only. */
  const at = (src: string, pos: number): RegExpExecArray | null => {
    const re = rx(src, 'iy');
    re.lastIndex = pos;
    return re.exec(left);
  };

  // A web address is the link, however many dates and hours there are in it. "At" before one is no place.
  const web = /(?:(?<![\p{L}\p{N}])(?:at|via|on|@)\s*)?(https?:\/\/[^\s<>"“”\ue000]*[^\s<>"“”\ue000.,;:!?)\]’'])[.,;:!?]*/iu.exec(left);
  /** What was written, without addresses: a party in one of those is none. */
  const prose = input.replace(/https?:\/\/\S+/gi, '');
  if (web) {
    out.url = web[1];
    take('link', web.index, web.index + web[0].length);
    left = left.replace(/https?:\/\/\S+/gi, (s) => KEPT.repeat(s.length));
  }

  // ---------------------------------------------------------------- the small words, in all languages at once

  type Plain = { [K in keyof Talk]-?: Talk[K] extends string | undefined ? K : never }[keyof Talk];
  const any = (k: Plain) => talk.map((t) => t[k]).filter(Boolean).join('|');
  const part = (k: 'units' | 'parts' | 'ord', i: number) => talk.map((t) => t[k][i]).join('|');
  const [TO, ON, HOUR, MIN, EVERY] = [any('to'), any('on'), any('hour'), any('min'), any('every')];
  const MONTHS = alt(w.month.keys());
  const RELS = alt(w.rel.keys());
  const FROM = `(?:(?:${any('from')})\\s+)`;
  const ONS = `(?:(?:${ON})\\s+)*`;
  const AT = `(?:(?:${any('at')})\\s+|@\\s*|klo?\\.?\\s*)`;
  const SEP = `(?:\\s+(?:${TO})\\s+|\\s*[-–—]\\s*)`;
  const UNIT = `(?:(${part('units', 0)})|(${part('units', 1)})|(${part('units', 2)})|(${part('units', 3)}))`;
  const which = (m: RegExpExecArray, i: number, n = 4) => Array.from({ length: n }, (_, k) => k).find((k) => m[i + k] !== undefined) ?? 0;
  const ORDS = [0, 1, 2, 3, 4].map((i) => part('ord', i)).join('|');
  const ordOf = (s: string) => [1, 2, 3, 4, -1][Math.max(0, [0, 1, 2, 3, 4].findIndex((i) => rx(`^(?:${part('ord', i)})$`, 'i').test(s)))];
  const N = `\\d+|(?:${alt([...ONE, ...talk.flatMap((t) => t.num)])})(?=\\s)`; // a space, or "at" would be "a t"
  const num = (s: string): number => (/^\d/.test(s) ? Number(s) : ONE.includes(low(s)) ? 1 : (talk.map((t) => t.num.indexOf(low(s)) + 1).find((n) => n > 0) ?? 1));
  const wdOf = (s: string) => w.day.get(low(s)) ?? 0;
  const [MORNING, NOONISH, EVENING] = [0, 1, 2].map((i) => part('parts', i));
  /** Words a date or a time may be followed by. "Friday 4 people" is no hour, "Friday 4 with Ida" is one. */
  const MORE = `with|at|on|in|for|from|by|until|till|til|to|and|near|before|after|med|mit|avec|con|met|hos|bei|chez|på|i|im|auf|en|dans|${any('at')}|${any('from')}|${TO}|${any('and')}|${any('span')}`;
  const ends = (to: number) => rx(`^[\\s,;.!)]*(?:$|\\u0000|(?:${MORE}|@)(?![${L}0-9]))`, 'i').test(left.slice(to));
  const noun = (to: number) => /^\s+\p{L}/u.test(left.slice(to)) && !ends(to);
  const opens = (from: number) => !/[^\s\u0000]/.test(left.slice(0, from));
  const measured = (from: number, to: number) => /[£$€]\s?$/.test(left.slice(0, from)) || MEASURED.test(left.slice(to));
  const dated = () => out.tokens.filter((t) => t.kind === 'date' || t.kind === 'repeat');
  const after = (from: number) => dated().some((t) => t.to <= from && !/[^\s,\u0000]/.test(left.slice(t.to, from)));
  const beside = (from: number, to: number) => after(from) || dated().some((t) => t.from >= to && !/[^\s,]/.test(left.slice(to, t.from)));

  // 1/2 day off, 1/2 marathon
  left = left.replace(rx(`(?<![\\d/])(?:1/[234]|2/3|3/4)(?=\\s*(?:${part('units', 0)}|marathons?|maraton|term|price)(?![${L}]))`, 'gi'), (s) => KEPT.repeat(s.length));

  const todo = /^\s*(?:\[ ?\]|todo:?|to-do:?|task:?|☐)\s+/i.exec(left);
  if (todo) {
    out.todo = true;
    left = GONE.repeat(todo[0].length) + left.slice(todo[0].length);
  }

  // "/family" or "#family" picks a calendar.
  const slash = /(?:^|\s)[/#]([\p{L}\p{N}][\p{L}\p{N}-]*)/u.exec(left);
  if (slash) {
    const q = low(slash[1]);
    const hit = ctx.calendars.find((c) => low(c) === q) ?? ctx.calendars.find((c) => low(c).startsWith(q));
    if (hit) {
      out.calendar = hit;
      const from = slash.index + slash[0].search(/[/#]/);
      take('calendar', from, from + slash[1].length + 1);
    }
  }

  // Alerts come first, otherwise "30 min before" would be read as a length.
  const DUR = `(?:(${MIN})|(${HOUR})|(${part('units', 0)})|(${part('units', 1)}))`;
  const minutes = (m: RegExpExecArray, i: number) => num(m[i]) * [1, 60, 1440, 10080][which(m, i + 1)];
  find('alert', `(${REMIND})(?:\\s+(${N})\\s*${DUR}(?:\\s+(?:${any('before')}|ahead|early|earlier|prior))?)?|(${N})\\s*${DUR}\\s+(?:${any('before')})`, (m) => {
    if (m[7] && !ends(m.index + m[0].length)) return false; // an hour before the concert
    // "Remind me to call Anna at 5" means at five.
    out.alert = m[2] ? minutes(m, 2) : m[7] ? minutes(m, 7) : opens(m.index) ? 0 : 15;
  });

  // ---------------------------------------------------------------- how times are written

  const T = `(\\d{1,2})(?:[:.${w.french ? 'h' : ''}](\\d{2})${w.french ? `|\\s?h(?![${L}])` : ''})?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?(?:\\s*uhr)?`;
  const clock = (h: string, m: string | undefined, ap: string | undefined, hint?: string): number | null => {
    let hh = +h;
    const mm = +(m ?? 0);
    const half = (ap ?? hint ?? '').toLowerCase()[0];
    if (hh > 24 || mm > 59 || (hh === 24 && mm)) return null;
    if (half && hh > 12) return ap ? null : hh * 60 + mm;
    if (half === 'p' && hh < 12) hh += 12;
    if (half === 'a' && hh === 12) hh = 0;
    return hh * 60 + mm;
  };
  const social = SOCIAL.test(prose) || rx(`${B}(?:${any('tonight')}|${EVENING})${E}`, 'i').test(prose);
  let early = EARLY.test(prose);
  /** Written the 24-hour way: 09, 17. */
  const military = (h: string) => h.length === 2 && (h[0] === '0' || +h > 12);
  /** A bare "7" for something social means the evening, "5" the afternoon. Whoever wakes up at 5, or flies at 6:40, means just that. */
  const guess = (h: string, m: string | undefined, min: number): number => {
    if (military(h) || early || min < 60 || (m !== undefined && (h.length === 2 || TRAVEL.test(prose)))) return min;
    return min < (social ? 12 : m !== undefined && ctx.h12 === false ? 5 : 7) * 60 ? min + 720 : min;
  };
  const endAfter = (start: number, e: number, h: string, ap?: string) => (e > start ? e : !ap && !military(h) && e + 720 > start ? e + 720 : e + 1440);
  /** Is an hour named somewhere? Then a number beside a weekday may be a date. */
  const clocked = rx(`\\d{1,2}[:.]\\d{2}(?!\\.?\\d)|\\d\\s*(?:am|pm|uhr)(?![${L}])|${B}${AT}\\d`, 'i').test(left);

  // ---------------------------------------------------------------- how dates are written

  const YEARS = Array.from({ length: clocked ? 21 : 9 }, (_, i) => ty.y - 5 + i).join('|'); // 2030 may be half past eight
  const YR = `(?:,?\\s+(${YEARS}))?`;
  const DD = '(?<!\\d[:.])(\\d{1,2})(?:st|nd|rd|th|er|\\.|:[ae])?';
  const OF = '(?:(?:of|de|di|van)\\s+)?';
  const WDAY = `(?:${DAYS}\\.?,?\\s+)?`;
  /** Not "8 Jan 10", where the ten is something else; "12:30 Jan 8" is fine. */
  const ALONE = '(?<!(?<![\\d:.])\\d{1,2}(?:st|nd|rd|th|\\.)?\\s*(?:of\\s+)?)';
  const CUT = `(?=[\\s,]*(?:$|[\\u0000–-]|\\d|(?:${MORE})(?![${L}0-9])))`;
  const year = (s?: string) => (s ? (+s < 100 ? 2000 + +s : +s) : undefined);
  /** The next such date from `from` on. */
  const near = (m: number, d: number, y?: number, from: Day = today): Day | null => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    if (y) return d <= daysInMonth(y, m) ? toDay(y, m, d) : null;
    const y0 = fromDay(from).y;
    for (let yy = y0; yy < y0 + 9; yy++) if (d <= daysInMonth(yy, m) && toDay(yy, m, d) >= from) return toDay(yy, m, d);
    return null;
  };
  const inMonth = (d: number, from: Day, fits: (x: Day) => boolean = () => true): Day | null => {
    const s = fromDay(from);
    for (let k = 0; k < 13; k++) {
      const first = toDay(s.y, s.m + k, 1);
      const { y, m } = fromDay(first);
      if (d >= 1 && d <= daysInMonth(y, m) && first + d - 1 >= from && fits(first + d - 1)) return first + d - 1;
    }
    return null;
  };
  const nthDay = (n: number, wd: number, month: number, y?: number): Day | null => {
    const first = near(month, 1, y ?? (month === ty.m ? ty.y : undefined));
    if (first === null) return null;
    if (n > 0) return first + ((wd - dow(first) + 7) % 7) + 7 * (n - 1);
    const end = addMonths(first, 1) - 1;
    return end - ((dow(end) - wd + 7) % 7);
  };
  const monday = today - dow(today);
  const weekday = (wd: number, from?: Day): Day => (from === undefined ? today + ((wd - dow(today) + 7) % 7) : from + ((wd - dow(from) + 7) % 7 || 7));
  const monthOf = (s: string) => w.month.get(low(s)) ?? 0;
  const numeric = (a: number, b: number, y?: number, from?: Day): Day | null => (ctx.dayFirst ? (near(b, a, y, from) ?? near(a, b, y, from)) : (near(a, b, y, from) ?? near(b, a, y, from)));
  // With another date in the sentence, or where nobody writes dates like that, "9.30" is a time.
  const named = rx(`${B}(?:${DAYS}|${RELS}|\\d{1,2}\\.?\\s*(?:${MONTHS}))${E}`, 'i').test(left);
  const pointed = (m: RegExpExecArray, from?: Day): Day | null => {
    const d = near(+m[3], +m[2], undefined, from);
    const clocklike = +m[2] <= 24 && m[3].length === 2 && +m[3] < 60;
    return d !== null && clocklike && (!w.dots || (m[1] === undefined ? named : dow(d) !== wdOf(m[1]))) ? null : d;
  };

  /** Every way to write one day. `from` is the day it has to come after, for the end of a stretch. */
  const forms: [src: string, read: (m: RegExpExecArray, from?: Day) => Day | null][] = [
    ['(\\d{4})-(\\d{2})-(\\d{2})', (m) => near(+m[2], +m[3], +m[1])],
    [`${WDAY}${ONS}${DD}\\s*${OF}(${MONTHS})\\.?${YR}`, (m, f) => near(monthOf(m[2]), +m[1], year(m[3]), f)],
    [`${WDAY}${ONS}${ALONE}(${MONTHS})\\.?\\s+${DD}(?![:.]\\d)${YR}`, (m, f) => near(monthOf(m[1]), +m[2], year(m[3]), f)],
    [`${WDAY}${ONS}(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?!\\s*(?:${HOUR})(?![${L}]))`, (m, f) => numeric(+m[1], +m[2], year(m[3]), f)],
    [`${WDAY}${ONS}(\\d{1,2})\\.\\s?(\\d{1,2})\\.(?:\\s?(20\\d{2})|(\\d{2})(?![:.\\d]))?`, (m, f) => near(+m[2], +m[1], year(m[3] ?? m[4]), f)],
    [`(?:(${DAYS})\\.?,?\\s+)?${ONS}(\\d{1,2})\\.(\\d{1,2})${CUT}`, pointed],
    [`(${DAYS})\\.?,?\\s+${ONS}(\\d{1,2})(?:st|nd|rd|th|\\.(?!\\d))`, (m, f) => (m[0].endsWith('.') && !w.dots ? null : (inMonth(+m[2], f ?? today, (d) => dow(d) === wdOf(m[1])) ?? inMonth(+m[2], f ?? today)))],
    // Wednesday 30 at 14:00
    [`(${DAYS})\\.?,?\\s+(\\d{1,2})(?=[\\s,]*(?:$|\\u0000|\\d{1,2}[:.]\\d{2}|(?:${MORE})(?![${L}0-9])))`, (m, f) => {
      const d = +m[2] > 24 || clocked ? inMonth(+m[2], f ?? today, (x) => dow(x) === wdOf(m[1])) : null;
      return d !== null && d < today + 62 ? d : null;
    }],
    [`(${ORDS})\\s+(${ANYDAY})\\s+(?:of|in|i|im|van|en|de|di)\\s+(${MONTHS})\\.?${YR}`, (m) => nthDay(ordOf(m[1]), wdOf(m[2]), monthOf(m[3]), year(m[4]))],
    [`(?:${any('last')})\\s+(${DAYS})`, (m, f) => (f === undefined ? today - ((dow(today) - wdOf(m[1]) + 7) % 7 || 7) : null)],
    [`(${DAYS})\\s+${ONS}(?:i\\s+|in\\s+)?(?:${any('next')})\\s+(?:${part('units', 1)})|(?:${any('next')})\\s+(?:${part('units', 1)})\\s+${ONS}(${DAYS})`, (m) => monday + 7 + wdOf(m[1] ?? m[2])],
    // "Next Friday" said on Tuesday means the one in next week.
    [`(?:${any('next')})\\s+(${DAYS})|(${DAYS})\\s+(?:${any('next')})`, (m) => monday + 7 + wdOf(m[1] ?? m[2])],
    [`(${DAYS})\\s+week`, (m) => weekday(wdOf(m[1])) + 7],
    [`(${DAYS})\\s+(?:${any('wait')})\\s+(${N})\\s+(?:${part('units', 1)})`, (m) => monday + 7 * num(m[2]) + wdOf(m[1])],
    [`(${DAYS})\\.?`, (m, f) => weekday(wdOf(m[1]), f)],
    ['(?:the\\s+)?day\\s+after\\s+tomorrow', () => today + 2],
    [`(${RELS})`, (m) => today + (w.rel.get(low(m[1])) ?? 0)],
    [`(?:the|den?|le|el|il|am)\\s+(\\d{1,2})(?:st|nd|rd|th|er|e|:[ae]|\\.(?!\\d)|${CUT})`, (m, f) => inMonth(+m[1], f ?? today)],
    // Dentist 14th at 10
    [`(?<!['’]s?\\s+)(\\d{1,2})(?:st|nd|rd|th)${CUT}`, (m, f) => (named ? null : inMonth(+m[1], f ?? today))],
  ];
  const tries = forms.map(([src]) => rx(`(?:${src})${E}`, 'iy'));
  /** "Tor" and "Sam" with a capital are people, unless the sentence begins with them. */
  const person = (m: RegExpExecArray) => w.short.size > 0 && [...m[0].matchAll(/\p{L}+/gu)].some((x) => m.index + x.index! > 0 && /^\p{Lu}/u.test(x[0]) && w.short.has(low(x[0])));
  /** All dates that can be read from this very place, after the words in `lead` and any "on the". */
  function* datesAt(pos: number, lead: string, from?: Day): Generator<{ day: Day; to: number }> {
    const front = at(`(?:${lead})`, pos);
    if (!front) return;
    const p0 = pos + front[0].length;
    const ons = at(ONS, p0)![0];
    // In "on the 15th" the "the" may belong to the date itself.
    const spots = [ons.length, ...[...ons.matchAll(/\S+/g)].map((m) => m.index!).reverse()].map((x) => p0 + x);
    for (let i = 0; i < forms.length; i++)
      for (const spot of new Set(spots)) {
        tries[i].lastIndex = spot;
        const m = tries[i].exec(left);
        if (!m || person(m)) continue;
        const day = forms[i][1](m, from);
        if (day !== null && (from === undefined || day > from)) yield { day, to: spot + m[0].length };
      }
  }
  const starts = () => [...left.matchAll(rx(`${B}[${L}0-9]`, 'g'))].map((m) => m.index!);
  const findDay = (kind: TokenKind, lead: string, use: (d: Day) => boolean | void): boolean => {
    for (const pos of starts())
      for (const d of datesAt(pos, lead))
        if (use(d.day) !== false) {
          take(kind, pos, d.to);
          return true;
        }
    return false;
  };

  // ---------------------------------------------------------------- repeats

  const rule = (o: Partial<RRule>): RRule => ({ freq: 'WEEKLY', interval: 1, byday: [], bymonthday: [], bymonth: [], bysetpos: [], byyearday: [], byweekno: [], wkst: 0, ...o });
  const AND = `\\s*(?:,|&|\\+|(?<![${L}])(?:${any('and')})(?![${L}]))\\s*`;
  const LIST = `${ANYDAY}(?:${AND}(?:${ANYDAY}))*`;
  const listed = (s: string) => [...new Set(s.split(rx(AND, 'i')).filter(Boolean).map(wdOf))].sort().map((wd) => ({ n: 0, wd }));
  const nth = `(${ORDS})\\s+(${ANYDAY})`;
  const MONTHLY = any('monthly');
  const monthly = (m: RegExpExecArray) => void (out.rule = rule({ freq: 'MONTHLY', byday: [{ n: ordOf(m[1]), wd: wdOf(m[2]) }] }));
  const OTHER = ['(?:every|each)\\s+other', any('other')].filter(Boolean).join('|');
  const repeats =
    find('repeat', `(?:(?:${EVERY})\\s+)?${ONS}(?:${part('ord', 4)})\\s+(?:${part('units', 0)}|dagen)\\s+(?:${MONTHLY})`, () => {
      out.rule = rule({ freq: 'MONTHLY', bymonthday: [-1] });
      out.day = addMonths(toDay(ty.y, ty.m, 1), 1) - 1;
    }) ||
    find('repeat', `(?:(?:${EVERY})\\s+)?${ONS}${nth}\\s+(?:${MONTHLY})`, monthly) ||
    find('repeat', `(?:(?:every|each)\\s+month|monthly)\\s+on\\s+the\\s+${nth}`, monthly) ||
    find('repeat', `(?:${OTHER})\\s+(?:${UNIT}|(${LIST}))`, (m) => {
      out.rule = m[5] ? rule({ interval: 2, byday: listed(m[5]) }) : rule({ freq: FREQ[which(m, 1)], interval: 2 });
    }) ||
    find('repeat', `(?:${EVERY})\\s+${nth}`, (m) => {
      // "Every second Tuesday" is every other one; the others are counted from the first of the month.
      if (ordOf(m[1]) === 2) out.rule = rule({ interval: 2, byday: [{ n: 0, wd: wdOf(m[2]) }] });
      else monthly(m);
    }) ||
    find('repeat', `(?:${EVERY})\\s+(\\d{1,2})(?:st|nd|rd|th|\\.)(?:\\s+(?:${MONTHLY}))?`, (m) => {
      const d = +m[1];
      if (d < 1 || d > 31 || noun(m.index + m[0].length)) return false;
      out.rule = rule({ freq: 'MONTHLY', bymonthday: [d] });
      out.day = inMonth(d, today);
    }) ||
    find('repeat', `(?:${EVERY})\\s+(?:${DD}\\s*${OF}(${MONTHS})|(${MONTHS})\\s+${DD})`, (m) => {
      out.day = m[1] ? near(monthOf(m[2]), +m[1]) : near(monthOf(m[3]), +m[4]);
      out.rule = rule({ freq: 'YEARLY' });
      return out.day !== null;
    }) ||
    find('repeat', `(?:${EVERY})\\s+(${N}|${ORDS})\\.?\\s*${UNIT}(?:\\s+(?:${ON})\\s+(${LIST}))?`, (m) => {
      const freq = FREQ[which(m, 2)];
      const n = /^\d+$/.test(m[1]) || !rx(`^(?:${ORDS})$`, 'i').test(m[1]) ? num(m[1]) : ordOf(m[1]);
      out.rule = rule({ freq, interval: Math.max(1, n), ...(m[6] && freq === 'WEEKLY' ? { byday: listed(m[6]) } : {}) });
      return !m[6] || freq === 'WEEKLY';
    }) ||
    find('repeat', `(?:${EVERY})\\s+(?:${any('workday')})|weekdays|hverdager|vardagar|werktags`, () => {
      out.rule = rule({ byday: [0, 1, 2, 3, 4].map((wd) => ({ n: 0, wd })) });
    }) ||
    find('repeat', `(?:${EVERY})\\s+(${LIST})`, (m) => {
      out.rule = rule({ byday: listed(m[1]) });
    }) ||
    find('repeat', `(?:${ONS})(${MANY}(?:${AND}(?:${MANY}))*)`, (m) => {
      out.rule = rule({ byday: listed(m[1]) });
    }) ||
    find('repeat', `(?:(?:of|in|i|im|de|du|di|van)\\s+)?(?:${EVERY})\\s+(?:${UNIT}(?:\\s+(?:${ON})\\s+(${LIST}))?|(${MORNING})|(${NOONISH})|(${EVENING}))`, (m) => {
      if (m[6] ?? m[7] ?? m[8]) {
        out.rule = rule({ freq: 'DAILY' });
        out.start = [8, 14, 19][which(m, 6, 3)] * 60;
        return;
      }
      const freq = FREQ[which(m, 1)];
      out.rule = rule({ freq, ...(m[5] && freq === 'WEEKLY' ? { byday: listed(m[5]) } : {}) });
      return !m[5] || freq === 'WEEKLY';
    }) ||
    find(
      'repeat',
      '(daily|daglige?n?|dagligt|täglich)|(weekly|ukentlig|ugentlig|wöchentlich)|(fortnightly|biweekly)|(monthly|månedlige?|monatlich)|(yearly|annually|årlige?n?|årligt|jährlich)',
      (m) => {
        const i = which(m, 1, 5);
        out.rule = rule({ freq: (['DAILY', 'WEEKLY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const)[i], interval: i === 2 ? 2 : 1 });
      },
      // "Weekly review" is what it is called.
      (m) => noun(m.index + m[0].length),
    ) ||
    // Saturday and Sunday at 9: once on each.
    find('repeat', `${ONS}(${DAYS}(?:${AND}(?:${DAYS}))+)`, (m) => {
      const byday = listed(m[1]);
      out.rule = rule({ byday, count: byday.length });
      return !person(m) && byday.length > 1;
    });
  // … and how long it goes on: "until 17 June", "for ten weeks", "8 times".
  let lasts: { n: number; unit: number } | null = null;
  if (repeats)
    findDay('repeat', `(?:${TO})\\s+`, (d) => {
      out.until = d;
      return d > today;
    }) ||
      find('repeat', `(?:${TO})\\s+(${MONTHS})${YR}`, (m) => {
        out.until = near(monthOf(m[1]), 1, year(m[2]))! - 1;
      }) ||
      find('repeat', `(?:(?:${any('span')})\\s+)?(${N})\\s+(?:${any('times')})|x\\s?(\\d{1,3})`, (m) => {
        out.rule!.count = Math.max(1, num(m[1] ?? m[2]));
      }) ||
      find('repeat', `(?:${any('span')})\\s+(${N})\\s+${UNIT}`, (m) => {
        lasts = { n: Math.max(1, num(m[1])), unit: which(m, 2) };
      });

  // ---------------------------------------------------------------- dates

  const setDays = (a: Day | null, b: Day | null = null): boolean => {
    if (a === null) return false;
    out.day = a;
    if (b !== null && b > a) out.endDay = b;
    return true;
  };
  const hourAt = (pos: number): { min: number; to: number } | null => {
    const m = at(`[\\s,]+${AT}?${T}${E}`, pos);
    const v = m && clock(m[1], m[2], m[3]);
    return m && v !== null ? { min: m[3] ? v : guess(m[1], m[2], v), to: pos + m[0].length } : null;
  };
  /** 28 Dec to 2 Jan, Friday to Sunday, 1/7-14/7, Friday 17:00 to Sunday 15:00. */
  const stretch = (): boolean => {
    for (const pos of starts())
      for (const a of datesAt(pos, `${FROM}?`))
        for (const s of [hourAt(a.to), null]) {
          const gap = at(SEP, s?.to ?? a.to);
          if (!gap) continue;
          for (const b of datesAt(gap.index + gap[0].length, '', a.day)) {
            const e = s && hourAt(b.to);
            out.day = a.day;
            if (s) {
              out.start = s.min;
              out.end = (e?.min ?? s.min) + (b.day - a.day) * 1440;
            } else out.endDay = b.day;
            take('date', pos, e?.to ?? b.to);
            return true;
          }
        }
    return false;
  };
  /** From the a-th to the b-th of a month. "28-2 jan" begins in the one before. */
  const within = (a: number, b: number, month: number, y?: number): boolean => {
    const end = near(month, b, y);
    if (end === null || a < 1 || a === b) return false;
    const last = fromDay(end - b); // last day of the month before
    return setDays(a < b ? end - b + a : a <= last.d ? toDay(last.y, last.m, a) : null, end);
  };
  const isoMonday = (n: number): Day | null => {
    for (let y = ty.y; y < ty.y + 3; y++) {
      const jan4 = toDay(y, 1, 4);
      const d = jan4 - dow(jan4) + 7 * (n - 1);
      if (d + 6 >= today && isoWeek(d).week === n) return d;
    }
    return null;
  };
  const away = /\b(?:vacation|holidays?|ferie|semester|urlaub|vakantie|vacances|vacaciones|vacanza|leave|closed|stengt)\b/i.test(prose);
  /** A name for a day stays in the title where it is one: "Weekend trip", "Christmas Eve at Nana's". */
  const naming = (m: RegExpExecArray) => m[1] === undefined && (opens(m.index) || noun(m.index + m[0].length));
  const feasts = feastsFrom(today, [ctx.holidays, ...w.homes]);
  /** "New Years Eve" is good enough. */
  const plainly = (s: string) => low(s).replace(/['’]/g, '');
  const feast = (names: string[]) =>
    find('date', `((?:${ON})\\s+)*(${names.map((s) => esc(s).replace(/['’]/g, "['’]?")).join('|') || GONE})`, (m) => setDays(feasts.get(names.find((s) => plainly(s) === plainly(m[2])) ?? '') ?? null), naming);
  const weekly = (s: string) => rx(`(?:^|\\s)${DAYS}$`, 'i').test(s); // Good Friday, Easter Monday

  if (out.day === null)
    void (
      (feast([...feasts.keys()].filter(weekly)) && (findDay('date', '', (d) => d === out.day), true)) ||
      find('date', `${FROM}?${ONS}${DD}${SEP}${ONS}${DD}\\s*${OF}(${MONTHS})\\.?${YR}`, (m) => within(+m[1], +m[2], monthOf(m[3]), year(m[4]))) ||
      find('date', `${FROM}?${ONS}${ALONE}(${MONTHS})\\.?\\s+${DD}${SEP}${DD}(?![:.]\\d)${YR}`, (m) => +m[2] < +m[3] && within(+m[2], +m[3], monthOf(m[1]), year(m[4]))) ||
      stretch() ||
      // 1.-14.7., 1-14/7
      find('date', `${FROM}?${ONS}(\\d{1,2})(\\.?)\\s*[-–—]\\s*(\\d{1,2})(?:\\.(\\d{1,2})(\\.?)|/(\\d{1,2}))(?![/\\d])`, (m) => (m[6] ? ctx.dayFirst : w.dots && !!(m[2] || m[5])) && within(+m[1], +m[3], +(m[6] ?? m[4]))) ||
      // until 5 jan: from today on
      (!repeats && !out.todo && findDay('date', `(?:until|bis(?: zum)?|jusqu[’']?(?:à|au)|hasta(?: el)?|tot(?: en met)?|t/m|fino al?|til og med|till och med|t\\.?o\\.?m\\.?)\\s+`, (d) => d > today && setDays(today, d))) ||
      findDay('date', `(?:${FROM}|(?:by|${TO})\\s+)?`, (d) => setDays(d)) ||
      find('date', `(?:${any('wait')})\\s+(${N})\\s+${UNIT}(?:['’]?\\s+time)?`, (m) => {
        const n = num(m[1]);
        return setDays([today + n, today + 7 * n, addMonths(today, n), addMonths(today, 12 * n)][which(m, 2)]);
      }) ||
      find('date', `${ONS}(?:(?:${any('next')})\\s+(?:(${part('units', 1)})|(${part('units', 2)})|(${part('units', 3)}))|(?:la\\s+)?(?:(${part('units', 1)})|(${part('units', 2)})|(${part('units', 3)}))\\s+(?:${any('next')}))`, (m) => {
        const u = which(m, 1, 6) % 3;
        return u === 0 ? setDays(monday + 7, away ? monday + 13 : null) : setDays(u === 1 ? toDay(ty.y, ty.m + 1, 1) : toDay(ty.y + 1, 1, 1));
      }) ||
      find('date', `(?:in\\s+|i\\s+|${ONS})(?:(${w.weeks || GONE})|week)\\s*(\\d{1,2})(?:${SEP}(\\d{1,2}))?`, (m) => {
        // In much of Europe everyone knows the number of the week. "Week 3 homework" is something else.
        if (!m[1] && noun(m.index + m[0].length)) return false;
        const a = isoMonday(+m[2]);
        const b = m[3] ? isoMonday(+m[3]) : a;
        return a !== null && b !== null && b >= a && setDays(a, b + 6);
      }) ||
      find(
        'date',
        `((?:${ON}|${any('next')}|i|til|in\\s+the|over\\s+the|for\\s+the)\\s+)*(?:${any('weekend')})`,
        (m) => {
          const sat = today + (dow(today) === 6 ? -1 : 5 - dow(today)) + (rx(`(?:${any('next')})\\s`, 'i').test(m[0]) ? 7 : 0);
          return setDays(Math.max(today, sat), sat + 1);
        },
        naming,
      ) ||
      feast([...feasts.keys()].filter((s) => !weekly(s)))
    );
  if (find('date', any('tonight'), () => void (out.day ??= today)) && out.start === null) out.start = 19 * 60;
  early ||= rx(`${B}(?:${MORNING})${E}`, 'i').test(left); // by now "i morgen" has been read as tomorrow

  // ---------------------------------------------------------------- times

  const said = out.start; // "every evening", "tonight": an hour that is given wins
  if (out.end === null) {
    out.start = null;
    const START = `(?:${FROM}|(?:${any('between')})\\s+|${AT})`;
    const range = (m: RegExpExecArray): boolean => {
      const [, pre, h1, m1, a1, h2, m2, a2] = m;
      const to = m.index + m[0].length;
      const free = !pre && !m1 && !m2 && !a1 && !a2 && !/uhr$/i.test(m[0]);
      if (free && (!(beside(m.index, to) || ends(to)) || COUNTED.test(left.slice(0, m.index)))) return false;
      if (measured(m.index, to) || at(`\\.?\\s*(?:${MONTHS})${E}`, to)) return false;
      let s = clock(h1, m1, a1, a2);
      const e0 = clock(h2, m2, a2);
      if (s === null || e0 === null) return false;
      if (!a1 && a2 && s > e0) s -= 720; // 11-1pm runs over noon
      if (s < 0) return false;
      if (!a1 && !a2) s = guess(h1, m1, s);
      const e = endAfter(s, e0, h2, a2);
      if (free && e - s > (military(h1) || military(h2) ? 14 : 10) * 60) return false;
      out.start = s;
      out.end = e;
      return true;
    };
    /** "At 12 Oak Street" is a place. */
    const street = (to: number) => /^\s+\p{Lu}/u.test(left.slice(to)) || /^(?:\s+[\p{L}'’]+){1,3}\s+(?:street|st|road|rd|avenue|ave|lane|gate|gata|vei|vegen|straße|strasse|platz)\b/iu.test(left.slice(to));
    const set = (h: string, m: string | undefined, ap?: string): boolean => {
      const v = clock(h, m, ap);
      if (v === null) return false;
      out.start = ap ? v : guess(h, m, v);
      return true;
    };
    /** Half past three, a quarter to four, halv åtte. */
    const by = (hour: string, minutes: number): boolean => {
      const h = num(hour);
      if (h > 24 || Math.abs(minutes) > 59) return false;
      out.start = guess(hour, undefined, h * 60 + minutes);
      return true;
    };
    const spoken = () =>
      talk.some((t) => {
        const one = `(\\d{1,2}|${t.num.join('|')})`;
        const pre = `(?:(?:${t.at}|${FROM})\\s+)?`;
        return (
          (!!t.quarter && (find('time', `${pre}(?:${t.quarter[0]})\\s+${one}`, (m) => by(m[1], 15)) || find('time', `${pre}(?:${t.quarter[1]})\\s+${one}`, (m) => by(m[1], -15)))) ||
          (!!t.half && find('time', `${pre}(?:${t.half})\\s+${one}`, (m) => ends(m.index + m[0].length) && by(m[1], t === TALK.en ? 30 : -30))) ||
          find('time', `(?:(?:${t.at}|@)\\s+(${t.num.join('|')})(?:\\s+o[’']?clock)?|(${t.num.join('|')})\\s+o[’']?clock)`, (m) => ends(m.index + m[0].length) && by(m[1] ?? m[2], 0))
        );
      });
    const [NOON, MIDNIGHT] = [any('noon'), any('midnight')];
    const single = () =>
      find(
        'time',
        `(${AT}|${FROM})?(?:(${NOON})|(${MIDNIGHT})|(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.))`,
        (m) => {
          if (m[4]) return set(m[4], m[5], m[6]);
          out.start = m[3] ? 1440 : 720;
        },
        // "Noon run", "Midnight mass"
        (m) => !m[1] && !m[4] && opens(m.index) && /^\s+\p{L}/u.test(left.slice(m.index + m[0].length)),
      ) ||
      find('time', `(?:${AT}|${FROM})?(?:(half|(?:a\\s+)?quarter|(?:\\d{1,2}|five|ten|twenty)(?:\\s+min(?:ute)?s?)?)\\s+(past|to))\\s+(\\d{1,2}|${TALK.en.num.join('|')})`, (m) => {
        const k = m[1].toLowerCase();
        const n = k === 'half' ? 30 : /quarter/.test(k) ? 15 : ({ five: 5, ten: 10, twenty: 20 }[k.split(' ')[0]] ?? parseInt(k, 10));
        return by(m[3], /^p/i.test(m[2]) ? n : -n);
      }) ||
      find('time', `(?:${AT}|${FROM})?(\\d{1,2}):(\\d{2})(?:\\s*uhr)?`, (m) => set(m[1], m[2])) ||
      find('time', `(?:${AT}|${FROM})?(\\d{1,2})(?:\\.(\\d{2}))?\\s*(?:uhr|o[’']?\\s?clock)`, (m) => set(m[1], m[2])) ||
      find('time', `(${AT})?(${FROM})?(\\d{1,2})(?:[.:${w.french ? 'h' : ''}](\\d{2}))?(?:\\s?h|\\s+heures?|\\s+horas)?(?!\\s*(?:st|nd|rd|th|/|\\.\\d))`, (m) => {
        const to = m.index + m[0].length;
        if ((!m[1] && !m[2]) || measured(m.index, to)) return false;
        const sure = /^kl/i.test(m[1] ?? '');
        if (!m[4] && !sure && (street(to) || (!ends(to) && (!!m[2] || /^(?:about|around|by|ca|circa)/i.test(m[1]) || !/^\s+\p{Ll}/u.test(left.slice(to)))))) return false;
        return set(m[3], m[4]);
      }) ||
      spoken() ||
      find('time', '(\\d{1,2})(?:[:.](\\d{2}))?\\s*ish', (m) => set(m[1], m[2])) ||
      find('time', `(?:(\\d{1,2})\\.(\\d{2})|(\\d{1,2})\\s?h(\\d{2})?)`, (m) => {
        // 9.30, or 14h30 where the number is too large for a length
        const to = m.index + m[0].length;
        if (m[3] ? !(+m[3] >= 8 || (w.french && !!m[4] && beside(m.index, to))) : measured(m.index, to) || !(dated().length || ends(to))) return false;
        return set(m[1] ?? m[3], m[2] ?? m[4] ?? '00');
      }) ||
      find('time', `(${AT}|${FROM})?([01]\\d|2[0-3])([0-5]\\d)`, (m) => {
        // 1430. Without "at" it could be the title of a film.
        const to = m.index + m[0].length;
        const fair = +m[3] % 5 === 0 && ends(to) && !COUNTED.test(left.slice(0, m.index)) && (beside(m.index, to) || !/^(?:19|20)/.test(m[2]));
        return (!!m[1] || fair) && set(m[2], m[3]);
      }) ||
      // Saturday 11, 8 til late
      find('time', '(\\d{1,2})(?:\\s+(?:until|till?)\\s+(?:late|close))?', (m) => {
        const to = m.index + m[0].length;
        return (/[a-z]$/i.test(m[0]) || (after(m.index) && ends(to))) && !measured(m.index, to) && +m[1] > 0 && set(m[1], undefined);
      });

    if (!find('time', `(${START})?${T}${SEP}${T}`, range) && !find('time', `((?:${any('between')})\\s+)${T}\\s+(?:${any('and')})\\s+${T}`, range)) {
      // The end may stand on its own: "9pm Friday until 1am", "10am - noon", "at daycare until 16:00".
      const TILL = `${AT}?(?:${T}|(${NOON})|(${MIDNIGHT}))`;
      type Stop = { v: number; h: string; ap?: string; only?: boolean };
      /** `i` is where the groups of TILL begin. */
      const stopAt = (m: RegExpExecArray, i: number): Stop | null => {
        const to = m.index + m[0].length;
        const v = m[i + 3] ? 720 : m[i + 4] ? 1440 : clock(m[i], m[i + 1], m[i + 2]);
        if (v === null || measured(m.index, to) || (m[i] && !m[i + 1] && !m[i + 2] && !ends(to))) return null;
        return { v, h: m[i] ?? '12', ap: m[i + 2] ?? m[i + 3] ?? m[i + 4] };
      };
      let end = null as Stop | null;
      find('time', `(${TO})\\s+${TILL}`, (m) => {
        end = stopAt(m, 2);
        if (end) end.only = /^(?:until|bis|hasta|jusqu|tot|t\/m|t\.?o\.?m|till? o)/i.test(m[1]) || (/^till$/i.test(m[1]) && !talk.includes(TALK.sv));
        return !!end;
      });
      if (single()) {
        const first = out.tokens[out.tokens.length - 1]; // what single() has just taken
        const m = end ? null : at(`\\s*[-–—]\\s*${TILL}${E}`, first.to);
        const more = m && stopAt(m, 1);
        if (m && more) take('time', first.to, m.index + m[0].length);
        const e = end ?? more;
        if (e) out.end = endAfter(out.start!, e.v, e.h, e.ap);
      } else if (end) {
        const v = end.ap ? end.v : guess(end.h, undefined, end.v);
        if (!end.only) out.start = v; // "move the meeting to 3pm"
        else {
          // From now, or from the morning of another day.
          out.day ??= ctx.now < v ? today : today + 1;
          out.end = v;
          out.start = out.day === today && ctx.now < v ? Math.floor(ctx.now / 5) * 5 : Math.max(0, Math.min(540, v - 60));
        }
      }
    }
    out.start ??= said;
  }

  // "in 2 hours" is a moment, not a length, so it goes first.
  const ONES = `(?:(?:${ONE.join('|')})\\s+)?`;
  find('date', `(?:${any('wait')})\\s+(?:(${N})\\s*(?:(${HOUR})|(?:${MIN}))|${ONES}(${any('halfhour')}))(?!-[${L}])`, (m) => {
    const r = Math.ceil((ctx.now + (m[3] ? 30 : num(m[1]) * (m[2] ? 60 : 1))) / 5) * 5;
    out.start = r % 1440;
    out.day = today + Math.floor(r / 1440);
    out.end = null;
  });

  // ---------------------------------------------------------------- lengths

  const FOR = `(?:(?:${any('span')})\\s+)?`;
  /** "En t-skjorte" is no hour, and "an hour before the concert" no length. */
  const WHOLE = `(?!-[${L}]|\\s+(?:${any('before')}|after|later|earlier)(?![${L}]))`;
  find('length', `${FOR}(\\d+)\\s*(?:${HOUR})\\s*(?:(?:${any('and')})\\s+)?(\\d{1,2})\\s*(?:${MIN})?`, (m) => {
    out.length = +m[1] * 60 + +m[2];
  }) ||
    find('length', `${FOR}(?:(\\d+)\\s*)?(?:1/2|½)\\s*(?:${HOUR})`, (m) => {
      out.length = +(m[1] ?? 0) * 60 + 30;
    }) ||
    find('length', `${FOR}(?:(${N})\\s+and\\s+a\\s+half\\s+hours?|(${N})\\s+hours?\\s+and\\s+a\\s+half|halvann?en\\s+time)`, (m) => {
      out.length = num(m[1] ?? m[2] ?? '1') * 60 + 30;
    }) ||
    find('length', `${FOR}${ONES}(?:${any('halfhour')})`, () => {
      out.length = 30;
    }) ||
    find('length', `${FOR}(?:(\\d+[.,]\\d+)|(${N}))\\s*(?:-\\s*)?(?:${HOUR})${WHOLE}`, (m) => {
      const n = m[1] ? Number(m[1].replace(',', '.')) : num(m[2]);
      if (!n || n > 72) return false;
      out.length = Math.round(n * 60);
    }) ||
    find('length', `${FOR}(\\d+)(\\s*)(?:-\\s*)?(${MIN})${WHOLE}`, (m) => {
      // 400 m is a distance, and a 50m pool is not fifty minutes
      const n = +m[1];
      if (n < 1 || n > 1440 || (m[3].toLowerCase() === 'm' && (m[2] || n > 120 || n % 5 || !ends(m.index + m[0].length)))) return false;
      out.length = n;
    });
  if (!repeats && out.endDay === null)
    find('length', `((?:${any('span')})\\s+)?(${N})\\s+(?:(${any('nights')})|${UNIT})`, (m) => {
      const to = m.index + m[0].length;
      const n = num(m[2]);
      const u = m[3] ? -1 : which(m, 4);
      if (n < 1 || (!m[1] && (out.day === null || u > 1 || !ends(to)))) return false;
      const d = out.day ?? today;
      const last = u < 0 ? d + n : [d + n, d + 7 * n, addMonths(d, n), addMonths(d, 12 * n)][u] - 1;
      if (out.day === null) out.more = last - d;
      else if (last > d) out.endDay = last;
    });

  // A part of the day only counts next to a date, so "Morning coffee" keeps its name.
  find('time', `(in\\s+the\\s+|this\\s+|på\\s+|om\\s+|am\\s+|i\\s+|por\\s+la\\s+|de\\s+la\\s+)?(?:(${MORNING})|(${NOONISH})|(${EVENING}))`, (m) => {
    if (m[1] ? !/^this/i.test(m[1]) && out.day === null : !after(m.index)) return false;
    out.start ??= m[2] !== undefined ? 540 : m[3] !== undefined ? 840 : /^night/i.test(m[4]) ? 1200 : 1140;
    out.day ??= today;
  });

  find('length', any('allday'), () => {
    out.whole = true;
  });

  // --- calendar, said out loud: "in Family", "on the work calendar". Only a whole name counts, and only where the phrase ends.
  if (!out.calendar && ctx.calendars.length)
    find('calendar', `(?:in|on|to|i|im|på|dans)\\s+(?:(?:the|my|our)\\s+)?(${alt(ctx.calendars)})(?:\\s+calendar)?(?=[\\s,.]*(?:\\u0000|$))`, (m) => {
      out.calendar = ctx.calendars.find((c) => low(c) === low(m[1])) ?? null;
      return !!out.calendar;
    });

  // --- place: "at Somewhere" or "@Somewhere", up to the next recognised part
  const pl = /(?<![\p{L}\p{N}\u0000]|\b(?:look|looking|good|laugh|aim)\s)(?:at|@)\s*(?=[\p{L}\p{N}])([^\u0000\ue000]+?)(?=\s*(?:[\u0000\ue000]|$|\s(?:with|on|for|from|by)\s))/iu.exec(left);
  if (pl && !/^(?:the\s+)?(?:end|start|beginning|least|last|once|all)\b/i.test(pl[1])) {
    const s = input.slice(pl.index + pl[0].length - pl[1].length, pl.index + pl[0].length).trim().replace(/[,;.]+$/, '');
    if (s) {
      out.place = s;
      take('place', pl.index, pl.index + pl[0].length);
    }
  }

  const TRIM = /^[\s,;:·|–—-]+|[\s,;:·|–—-]+$/g;
  out.title = left
    .replace(/\ue000/g, (_, i: number) => input[i])
    .replace(/\u0000+/g, ' ')
    .replace(/[([{][\s,;–-]*[)\]}]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?: [-–—·|])+(?= [-–—·|] )/g, '')
    .replace(TRIM, '')
    .replace(rx(`(?:\\s+(?:on|at|from|for|in|the|by|and|kl\\.?|${any('from')}|${TO}))+$`, 'i'), '')
    .replace(out.alert !== null ? /^(?:to|about|that|å|at|att)\s+/i : /^of\s+/i, '')
    .replace(/\s+([,;.])(?=\s|$)/g, '$1')
    .replace(TRIM, '');
  // A link and nothing else is called after where it leads.
  if (!out.title && out.url) out.title = out.url.replace(/^https?:\/\/(?:www\.)?|[/?#].*$/gi, '');
  else if (out.title) out.title = out.title.charAt(0).toLocaleUpperCase() + out.title.slice(1);

  // ---------------------------------------------------------------- filling the gaps

  if (out.endDay !== null && out.day !== null && out.start !== null) {
    if (out.end !== null) {
      // "Work Mon-Fri 9-17" is not one event of five days.
      if (!out.rule) out.rule = rule({ freq: 'DAILY' });
      out.until ??= out.endDay;
    } else out.end = out.start + (out.endDay - out.day) * 1440;
    out.endDay = null;
  }
  const r = out.rule;
  if (r) {
    // "Every day 1-14 July" is a stretch of days; "a cabin weekend every month" is one event over several.
    if (out.endDay !== null && out.day !== null && out.endDay - out.day >= [1, 7, 28, 365][FREQ.indexOf(r.freq as 'DAILY')] * r.interval) {
      out.until ??= out.endDay;
      out.endDay = null;
    }
    if (r.byday.length) {
      // The first day has to be one of its own days. Today is skipped when its time has already gone.
      const late = out.day === null && out.start !== null && out.start <= ctx.now;
      const from = (out.day ?? today) + (late ? 1 : 0);
      out.day = firstOn(r, from);
    }
    if (lasts) {
      const { n, unit } = lasts as { n: number; unit: number };
      out.day ??= today;
      if (FREQ[unit] === r.freq && r.byday.length < 2) r.count = Math.max(1, Math.ceil(n / r.interval));
      else out.until = [out.day + n, out.day + 7 * n, addMonths(out.day, n), addMonths(out.day, 12 * n)][unit] - 1;
    }
    // "From 5 January 2028 until 30 June" ends that year, not the one before.
    for (let i = 0; i < 4 && out.until !== null && out.day !== null && out.until < out.day; i++) out.until = addMonths(out.until, 12);
    if (out.until !== null) delete r.count;
  }
  if (out.start !== null && out.start >= 1440) {
    out.day = (out.day ?? today) + 1;
    out.start -= 1440;
    if (out.end !== null) out.end -= 1440;
  }
  if (out.start !== null && out.end === null && out.length) out.end = out.start + out.length;
  // With no date, a time that has already passed today means tomorrow. (With only a length, the caller picks the time.)
  if (out.day === null && out.start !== null) out.day = out.start <= ctx.now ? today + 1 : today;
  if (out.start !== null) out.whole = false;
  else if (out.whole || out.endDay !== null || (out.day !== null && !out.length)) out.allDay = true;
  // "Remind me to buy milk" names no hour: that is something to get done.
  if (out.alert === 0 && out.start === null && !out.rule && !out.length && out.endDay === null && !out.more && !out.whole) out.todo = true;
  if (!out.rule && out.allDay && out.day !== null && out.endDay === null && !out.todo && isBirthday(out.title)) out.rule = rule({ freq: 'YEARLY' });
  out.tokens.sort((a, b) => a.from - b.from);
  return out;
}

/** A plain-English description of a repeat rule. `last` is its last day, already in words. */
export function describeRule(r: RRule, names: (i: number, w?: 'long' | 'short') => string, last = ''): string {
  const every = (unit: string) => (r.interval === 1 ? `Every ${unit}` : r.interval === 2 ? `Every other ${unit}` : `Every ${r.interval} ${unit}s`);
  const wds = r.byday.map((b) => b.wd).sort((a, b) => a - b);
  const listed = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  let s: string;
  if (r.freq === 'DAILY') s = every('day');
  else if (r.freq === 'WEEKLY') {
    if (wds.length > 1 && r.count === wds.length && r.interval === 1) return listed(wds.map((i) => names(i, wds.length > 2 ? 'short' : 'long')));
    if (wds.join() === '0,1,2,3,4' && r.interval === 1) s = 'Every weekday';
    else if (!wds.length) s = every('week');
    else if (wds.length === 1 && r.interval <= 2) s = every(names(wds[0], 'long'));
    else s = `${every('week')} on ${listed(wds.map((i) => names(i, wds.length > 2 ? 'short' : 'long')))}`;
  } else if (r.freq === 'MONTHLY') {
    s = every('month');
    if (r.byday.length === 1 && r.byday[0].n) s += ` on the ${ordinal(r.byday[0].n)} ${names(r.byday[0].wd, 'long')}`;
    else if (r.bymonthday.length) s += ` on the ${listed(r.bymonthday.map((d) => (d < 0 ? (d === -1 ? 'last day' : `${ordinal(-d)} last day`) : `${d}${suffix(d)}`)))}`;
  } else if (r.freq === 'YEARLY') s = every('year');
  else s = every(r.freq.slice(0, -2).toLowerCase()); // hourly and the like, from other calendars
  if (r.count) s += r.count === 1 ? ', once' : `, ${r.count} times`;
  else if (last) s += `, until ${last}`;
  return s;
}
const suffix = (n: number): string => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'));
const ordinal = (n: number): string => (n === -1 ? 'last' : n < 0 ? `${ordinal(-n)} last` : (['', 'first', 'second', 'third', 'fourth', 'fifth'][n] ?? `${n}${suffix(n)}`));
