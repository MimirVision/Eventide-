/**
 * Turns "Dinner with Maya at Trattoria Friday 7-9pm" into an event draft.
 *
 * Weekday, month and today/tomorrow words come from the browser, in the phone's language and in that of the country it
 * lives in; the small words around them are in talk.ts. Dates are read before times, because a number beside a date is
 * more likely to be an hour than the other way round.
 */
import { DAY_MS, addMonths, daysInMonth, dow, fromDay, isoWeek, toDay, type Day } from './cal.ts';
import { easter, holidaysIn } from './holidays.ts';
import { andList, within } from './locale.ts';
import { firstOn, type RRule } from './rrule.ts';
import { BIRTHDAY, TALK, WITH, bare, spelled, tongues, type Talk } from './talk.ts';
import { lang, tr } from './words.ts';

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
  /** The day whose page is open: what is said without a day is meant for it. */
  on?: Day;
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
  /** Names of places that have been used before. */
  places?: string[];
}

const EN_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const EN_SHORT: [string, number][] = [['mon', 0], ['tue', 1], ['tues', 1], ['wed', 2], ['weds', 2], ['thu', 3], ['thur', 3], ['thurs', 3], ['fri', 4], ['sat', 5], ['sun', 6]];
const EN_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const ONE = 'a|an|en|ei|et|ein|eine|einen|einem|einer|een|un|une|una'.split('|');
/** "Remind me to …": the rest is what it is about. */
const REMIND = 'remind me(?: to)?|alert me|with (?:an )?alert|minn meg(?: på)?(?: det)?(?: å)?|påminn meg(?: om)?(?: det)?(?: å)?|(?:på)?mind mig(?: om)?(?: det)?(?: at)?|påminn mig(?: om)?(?: det)?(?: att)?|erinnere? mich(?: daran)?(?: an)?|herinner me(?: er)?(?: aan| eraan)?|rappelle-moi(?: de)?|recu[ée]rdame(?:lo)?(?: que)?|ricordami(?:lo)?(?: di)?';
/** The same as a thing: "alert 15 min", "reminder: buy milk". */
/** Only where it opens the text. */
const MIND = /^\s*(?:(?:please\s+)?(?:remember|don['’]?t forget) to|husk å|ikke gl[eø]m å|husk at|glem ikke at|kom ihåg att|glöm inte att|penser à|ne pas oublier (?:de|d['’]))(?=\s|(?<=['’]))\s*/i;
const ALARM = 'alert|reminder|alarm|varsel|varsling|varsle?(?: m[ei]g)?|påminnelse|påmindelse|erinnerung|herinnering|rappel|alerte|aviso|alerta|recordatorio|promemoria|avviso';

/** Fixed expressions that look like dates. */
const IDIOM =
  /\b(?:sat[- ]?nav|sat (?:exam|test|prep|scores?)|sun[- ]?(?:cream|screen|block|hat|lotion|bed|glasses|bath\w*|salutations?|set|rise|tan|care|protection)|24\/7|black friday|cyber monday|taco tuesday|(?:advent|super(?: ?bowl)?) sunday|sunday (?:roast|school|times))\b/gi;
/** Read “The Thursday Murder Club”. */
const QUOTED = /["“”„«»][^"“”„«»]+["“”„«»]/g;
/** What stands before a number that is no time of day: page 10, room 12. */
const COUNTED =
  /(?:^|[^\p{L}])(?:pages?|pp?|ch|chapters?|rooms?|no|nr|nos|numbers?|seasons?|ep|episodes?|lessons?|units?|ages?|aged|grades?|levels?|weeks?|steps?|parts?|items?|version|vs?|route|bus|line|gates?|platform|track|size|score|#|side[nr]?|kap(?:ittel)?|rom|uker?|seiten?|kapitel|raum|woche|linje|buss|spor|trinn|klasse|størrelse)\.?\s*$/iu;
/** What stands after one: 10 km, 5-6 people. */
const MEASURED = /^\s*(?:kr|€|eur|euros?|usd|nok|sek|dkk|\$|£|%|km|kg|l|liter|litres?|m|cm|mm|x|people|persons?|pers|personer|guests?|kids|barn|pax|stk|pcs|points?|ganger|times|degrees|°)(?![\p{L}\p{N}'’])/iu;
/** Days with a name of their own, besides the public holidays. */
const FEASTS: [string, number, number][] = [
  ['christmas eve', 12, 24], ['julaften', 12, 24], ['juleaften', 12, 24], ['julafton', 12, 24], ['heiligabend', 12, 24], ['christmas day', 12, 25], ['boxing day', 12, 26],
  ['new year’s eve', 12, 31], ['nyttårsaften', 12, 31], ['nytårsaften', 12, 31], ['nyårsafton', 12, 31], ['silvester', 12, 31], ['silvesterparty', 12, 31], ['silvesterfeier', 12, 31], ['nyttårsfest', 12, 31], ['nytårsfest', 12, 31], ['nyårsfest', 12, 31], ['oudjaarsavond', 12, 31], ['oudejaarsavond', 12, 31], ['oudjaar', 12, 31], ['kerstavond', 12, 24], ['saint-sylvestre', 12, 31], ['nochebuena', 12, 24], ['nochevieja', 12, 31], ['vigilia di natale', 12, 24], ['san silvestro', 12, 31], ['new year’s day', 1, 1], ['valentine’s day', 2, 14], ['halloween', 10, 31],
];
/** The same, counted from Easter Sunday. */
const EASTERLY: [string, number][] = [
  ['easter', 0], ['easter sunday', 0], ['easter monday', 1], ['easter saturday', -1], ['good friday', -2], ['maundy thursday', -3], ['palm sunday', -7], ['ash wednesday', -46], ['shrove tuesday', -47], ['pancake tuesday', -47], ['pancake day', -47],
  ['påske', 0], ['påskedag', 0], ['påskeaften', -1], ['palmesøndag', -7], ['askeonsdag', -46], ['pinse', 49], ['pinseaften', 48], ['påsk', 0], ['påskdagen', 0], ['påskafton', -1], ['palmsöndag', -7], ['pingst', 49],
  ['ostern', 0], ['ostersonntag', 0], ['karsamstag', -1], ['gründonnerstag', -3], ['palmsonntag', -7], ['aschermittwoch', -46], ['rosenmontag', -48], ['pfingsten', 49], ['pfingstsonntag', 49],
  ['pasen', 0], ['eerste paasdag', 0], ['tweede paasdag', 1], ['pinksteren', 49], ['pâques', 0], ['pascua', 0], ['pasqua', 0], ['pasquetta', 1],
];
/** Whose birthday it can be without a capital, and the day two people married. */
const KIN = 'mum|mom|dad|gran(?:ny|d?ma|d?pa)?|grandma|grandpa|mor|far|mormor|morfar|farmor|farfar|bestemor|bestefar|mamma|pappa|oma|opa|maman|papa|mamie|papi|mamá|papá|abuel[ao]|nonn[ao]|mariage|boda|matrimonio';
/** "Mia’s birthday", "Bursdag Mia": comes round every year. The party does not, nor does the 80th. */
const isBirthday = (title: string) =>
  !/\d/.test(title) &&
  (new RegExp(`(?:${BIRTHDAY})$`, 'i').test(title) ||
    new RegExp(`^(?:${BIRTHDAY})(?:\\s+(?:of|de|di|van|von|til|for))?(?:\\s+(?:la|l['’]))?\\s+(?:\\p{Lu}[\\p{L}’'-]+|${KIN})$`, 'u').test(title.charAt(0).toLowerCase() + title.slice(1)));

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
  for (const [s, d] of [...map]) for (const t of [bare(s), spelled(s)]) if (!map.has(t)) map.set(t, d);
  named = { key, map };
  return map;
}

/** Social things are in the evening, unless told otherwise: the first until late, the last only up to eight o'clock. */
const SOCIAL = [/\b(?:drinks|party|gig|pub|clubbing)\b/i, /\b(?:dinner|concert|show|film|movie|cinema|theat(?:re|er)|supper|date|quiz|middag|fest|konsert|kino|teater|abendessen|feier|konzert|d[îi]ner|soir[ée]e|cena|fiesta|concierto|cine|etentje|feest|bioscoop|bio)\b/i, /\b(?:match|game)\b/i];
/** "Café du matin" says which coffee. Only beside an hour or a day does it say when. */
const KIND = /^(?:du|de|del|della|di)\s/i;
/** Morning, afternoon, evening, night and noon: from when, and until when it may still begin. */
type Part = 0 | 1 | 2 | 3 | 4;
const PARTS = [[540, 720], [840, 1080], [1140, 1440], [1320, 1440], [720, 840]];
const EASTER = /^(?:easter|påske?|ostern|pasen|p[âa]ques|pascua|pasqua)$/i;
/** "Move it to 3pm" names the new hour. Anything else that goes on "til 16" ends then. */
const MOVE = /(?<!\p{L})(?:move|change|shift|push|postpone|reschedule|bring|flytt\w*|utsett\w*|endre|flyt\w*|udsæt\w*|ændr\w*|skjut\w*|ändra|byt\w*)(?!\p{L})/iu;
const EARLY = /\b(?:breakfast|wake|sunrise|early|alarm|frokost|frukost|frühstück|ontbijt|petit-déjeuner|desayuno|colazione)\b/i;
const JOURNEY = /(?<!\p{L})(?:trip|travel|cabin|camping|holiday|vacation|retreat|\p{L}*(?:(?<!kul)tur|reise|resa|rejse|hytt[ea]|stuga|hus)|hotell?|ferie|semester|urlaub|vakantie|reis|voyage|vacances|séjour|viaje|vacaciones|viaggio|vacanza)(?!\p{L})/iu;
/** Whoever writes down when a train leaves writes what it says on the ticket. */
const TRAVEL = /\b(?:flight|fly|flight|train|ferry|boat|departure|flug|zug|bahn|fähre|tog|tåg|ferge|vol|vuelo|tren|volo|treno|trein|vlucht)\b/i;

/** All letters, near enough. Browsers take seven times as long over a pattern with \p{L} in it, and there are two hundred. */
const L = 'A-Za-z\\u00aa\\u00b5\\u00ba\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u02af\\u0370-\\u1fff\\u3040-\\ud7ff';

/** Short English weekdays that are everyday words elsewhere: "fri" is a day off up north, "mon" is "my" in French. */
const WORDY: Record<string, string> = { nb: 'fri', nn: 'fri', no: 'fri', da: 'fri', sv: 'fri', fr: 'mon' };
/** Short names that are as common as the official ones. */
const TIRS: Record<number, string[]> = { 1: ['tirs'], 3: ['tors'] };
const ALSO: Record<string, Record<number, string[]>> = { nb: TIRS, nn: TIRS, no: TIRS, es: { 2: ['mie'], 5: ['sab'] } };
/** An English phone in such a country has to look at what stands around them. */
const NEAR: Record<string, [string, string]> = {
  fri: [`(?<!(?<![${L}])(?:har?|have|haft|hatt|tar?|tager?|tatt|får?|holder|er|är|helt)\\s+)`, `(?!\\s+(?:i|fra|från|til|till|hel[ea]|på|og|och|den|om|uke|uge|vecka|[${L}]*dag[${L}]*)(?![${L}]))`],
  mon: ['', `(?=\\.|[\\s,]*(?:$|[\\u0000\\d–-]|(?:at|from|until|till|to|with|in|on|for|by|and|noon|morning|afternoon|evening|night)(?![${L}])))`],
};

/** Weekdays in two letters, Monday first. Half of them are words as well, so they need a date, an hour or another one beside them. */
const PAIRS: Record<string, string[]> = { de: ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'], nl: ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'] };

/** "Next" where it follows the day: vendredi prochain. */
const BEHIND = 'prochaine?|pr[óo]xim[oa]|que viene|prossim[oa]';

const GONE = '\u0000';
/** People are called Tor, Sam and Mo. */
const ALONE = '(?<!(?:with|med|mit|avec|con|met|hos|bei|chez|call|meet|ring)\\s+)';
/** A pattern nothing fits. */
const NEVER = '(?!)';
const KEPT = '\ue000';
/** In the morning, in the afternoon, in the evening: words that say which seven o'clock is meant. */
const [AM, PM, EVE] = ['\ue001', '\ue002', '\ue003'];
/** Seven signs, one for each day of the week: where a short name has been found to be one. */
const SURE = 0xe010;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alt = (names: Iterable<string>) => [...new Set(names)].sort((a, b) => b.length - a.length).map((s) => esc(s).replace(/['’]/g, "['’]")).join('|');
const low = (s: string) => s.toLowerCase().normalize('NFC').replace(/\.$/, '').replace(/'/g, '’');

interface Words {
  talk: Talk[];
  day: Map<string, number>;
  month: Map<string, number>;
  rel: Map<string, number>;
  /** A weekday where a date may stand. Short ones only where they cannot be a word of their own, or a person called Tor or Sam. */
  DAYS: string;
  /** Mo, Di, Mi. */
  TWO: string;
  /** After "every" any spelling will do. */
  ANYDAY: string;
  /** Mondays, mandager, montags. */
  MANY: string;
  short: Set<string>;
  /** "Fri" where it is a day off and no Friday. */
  free: string;
  briefs: Brief[];
  /** Dates are written 24.12. here. */
  dots: boolean;
  /** … or 24-12. */
  dashes: boolean;
  french: boolean;
  /** "Week 28" is a common way to say when. */
  weeks: string;
  /** Fredagskveld, Freitagabend, vrijdagmiddag: the weekday and the part of it in one word. */
  joined: string;
  /** Whose public holidays people know by name. */
  homes: string[];
}
/** Before the number of a week. */
const WEEKS: Record<string, string> = { nb: 'uke', no: 'uke', nn: 'veke', da: 'uge', sv: 'vecka|v\\.?', de: 'kw|woche', nl: 'week', fr: 'semaine', es: 'semana', it: 'settimana' };
/** Short days that are names or English words too. On an English phone abroad these need more than a number beside them. */
const DOUBLE = /^(?:man|ons|tor|sam|mar|mer|dim|dom|gio|vie|sab|mo|di|do|ma)$/;

/** Short days of a language and where they can be nothing else: "tor kl 9", "Mo Abend", "lun y mié", "am Sa". */
interface Brief {
  day: Map<string, number>;
  names: string;
  src: string;
  /** An hour, a week, a month or a part of the day, said in the same language. */
  hours: string;
  /** Written with a capital, as in German. */
  capital: boolean;
}
/** On a phone in another language they also count before 18:30, and at the end if they mean nothing else. At home that has been thought of already. */
function brief(tag: string, t: Talk, day: Map<string, number>, months: string[], home: boolean): Brief {
  const names = [...day.keys()];
  const end = `(?![${L}0-9])`;
  const one = `(?:${alt(names)})\\.?${end}`;
  const some = (fit: (s: string) => boolean) => alt(names.filter(fit)) || NEVER;
  const hour = '\\d{1,2}(?:[:.]\\d{2})?';
  const clock = t.oclock ? `${hour}\\s?(?:${t.oclock.replace(/^uhr\|h$/, 'uhr')})` : NEVER;
  const small = [t.next, t.last, t.every, t.other, t.wait, t.on, t.num.join('|'), '\\d+|la|en'].filter(Boolean).join('|');
  const hours = [
    `(?:(?:${t.from}|${t.between})\\s+)?(?:${t.at})\\s*\\d`,
    `(?:${t.from}|${t.between})\\s+\\d`,
    `(?:${hour}\\s*(?:[-–]|${t.to})\\s*)?${clock}${end}`,
    t.mark ? `\\d{1,2}\\s?${t.mark}\\s?\\d{2}${end}` : NEVER,
    `(?:${[...t.parts, ...(t.night?.slice(0, 1) ?? [])].join('|')})${end}`,
    `(?:(?:${small})\\s+){0,3}(?:${t.units[1]})${end}|(?:${WEEKS[tag] ?? NEVER})\\s*\\d`,
    `\\d{1,2}\\.?\\s*(?:${alt(months) || NEVER})${end}`,
  ].join('|');
  const row = `(?:\\s*(?:[,/&+–-]|(?<![${L}])(?:${t.and}|${t.to}${home ? '' : '|and|to'})(?![${L}]))\\s*|\\s+)`;
  const led = [t.every, t.next, t.last, ...t.on.split('|').filter((x) => !/^(?:den|dem|der|de|d\\\.)$/.test(x))].join('|');
  const near = [
    `(?:${some((s) => !/^(?:man|sam)$/.test(s))})\\.?${end}(?=[\\s,]*(?:\\d{1,2}[:.]\\d{2}(?!\\d)|\\d{1,2}\\s*[-–]\\s*\\d{1,2}(?![\\d.:-])|\\d{1,2}\\.\\s?\\d{1,2}\\.|\\d{1,2}\\.?\\s*(?:${EN_MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|')})${end}))`,
    `(?:${some((s) => !DOUBLE.test(s))})${end}(?=\\.?[\\s,]*(?:$|\\d))`,
  ].join('|');
  const src = [
    `(${one}(?:${row}${one})+)`,
    `(${one}(?=[\\s,]*(?:${hours})))`,
    `(?<=(?<![${L}]|\\d\\s?)(?:${led})\\s+)${one}`,
    `(?<=(?<![${L}0-9])(?:(?:${t.at})\\s*${hour}|${clock})\\s+)${one}(?=[\\s,]*$)`,
    ...(home ? [] : [near]),
  ].join('|');
  // "5 mar" is a date, "en mer" is at sea, "to do" is English.
  const not = `[${L}0-9]|[${L}]-|\\d\\.?\\s*(?=mar)|(?<![${L}])(?:(?:the|to|i|we|you|they)\\s|(?:en|la)\\s(?=mer)|(?:al|la)\\s(?=mar))`;
  return { day, names: alt(names), hours, capital: tag === 'de', src: `(?<!${not})${ALONE}(?:${src})` };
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
  let [dots, dashes] = [false, false];
  const briefs: Brief[] = [];
  const add = (map: Map<string, number>, name: string, v: number) => {
    if (name.length < 3 || /\d/.test(name)) return false;
    if (!map.has(name)) map.set(name, v);
    return map.get(name) === v;
  };
  /** The other ways to type it. A short one is soon another word: "søn" is Sunday, "son" is not. */
  const ways = (name: string, short = false) => [...new Set([name, ...(name.length > 3 && !short ? [bare(name), spelled(name)] : [])])];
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
      const said = new Map<string, number>();
      for (let i = 0; i < 7; i++) {
        const name = long1(4 + i);
        for (const x of [name, ...(/dag$/.test(name) ? [`${name}en`] : lang(tag) === 'fi' ? [`${name}na`] : [])]) for (const s of ways(x)) if (add(day, s, i)) long.push(s);
        for (const x of own?.many.split('|') ?? []) for (const s of x ? ways(name + x) : []) if (add(day, s, i)) many.push(s);
        // An English phone in Norway: "man" and "tor" are left alone there, unless they have company.
        const few = [short1(4 + i), ...(ALSO[lang(tag)]?.[i] ?? [])];
        if (nth === 0) for (const s of few) if (add(day, s, i)) short.add(s);
        for (const s of few) if (!/\d/.test(s)) said.set(s, i);
      }
      // Some languages bend the name of the month when a day stands beside it.
      const months: string[] = [];
      for (const month1 of [say({ month: 'long', day: 'numeric' }), say({ month: 'short', day: 'numeric' }), say({ month: 'long' }), say({ month: 'short' })])
        for (let m = 1; m <= 12; m++)
          for (const s of ways(month1(toDay(2026, m, 15)))) {
            const fresh = !month.has(s);
            if (add(month, s, m) && fresh) months.push(s);
          }
      if (own) briefs.push(brief(lang(tag), own, said, months, nth === 0));
      const rtf = new Intl.RelativeTimeFormat(tag, { numeric: 'auto' });
      for (const n of [-1, 0, 1, 2]) {
        for (const s of ways(low(rtf.format(n, 'day')))) {
          add(rel, s, n);
          if (/^i /.test(s)) add(rel, s.replace(' ', ''), n); // imorgon, idag
        }
      }
      const written = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(0);
      dots ||= /\d\.\s?\d/.test(written);
      dashes ||= /\d-\d/.test(written);
    } catch {
      /* English still works */
    }
  });
  const own = WORDY[lang(tags[0])];
  const odd = tags.map((t) => WORDY[lang(t)]).find((s) => s && s !== own);
  const [behind, ahead] = odd === 'fri' ? NEAR.fri : ['', ''];
  // Beside another English one it is a day all the same: "mon-fri".
  const others = `(?:${EN_SHORT.map(([d]) => d).filter((d) => d !== own && d !== odd).join('|')})`;
  const gap = '(?:\\s+(?:(?:and|to)\\s+)?|\\s*[-–,/&+]\\s*)';
  const english = [
    ...EN_SHORT.map(([d]) => d).filter((d) => d !== own && d !== odd).sort((a, b) => b.length - a.length),
    ...(own ?? odd ? [`(?<=(?<![${L}])${others}\\.?${gap})${own ?? odd}`, `${own ?? odd}(?=\\.?${gap}${others}(?![${L}]))`] : []),
    ...(odd ? [NEAR[odd].join(odd)] : []),
  ].join('|');
  const talk = tags.map((t) => TALK[lang(t)]).filter((t) => !!t);
  const weeks = tags.map((t) => WEEKS[lang(t)]).filter(Boolean).join('|');
  // Which week is meant may follow a short name: "man-fre uke 2", "Mo-Fr nächste Woche".
  const whichWeek = `(?:(?:i|in)\\s+)?(?:(?:${weeks || NEVER})\\s*\\d|(?:${talk.map((t) => t.next).join('|')})\\s+(?:${talk.map((t) => t.units[1]).join('|')}))`;
  const beside = `(?=\\.|[\\s,]*(?:$|[\\u0000\\d–-]|kl(?![${L}])|${whichWeek}))`;
  const pairs = PAIRS[lang(tags[0])] ?? [];
  pairs.forEach((s, i) => day.set(s, i));
  const TWO = pairs.length ? `${ALONE}(?:${pairs.join('|')})` : NEVER;
  const hours = talk.map((t) => `${t.at}|${t.from}|${t.between}`).join('|');
  const near = `(?=\\.?(?:\\s*(?:[-–+&/,]|bis|und|en|t/m|tot(?: en met)?)\\s*(?:${TWO})(?![${L}])|[\\s,]*(?:$|[\\u0000\\ue001-\\ue003\\d]|(?:${hours})\\s+\\d|${whichWeek})))`;
  const w: Words = {
    talk, day, month, rel, short, dots, dashes, TWO,
    // What must not stand beside a Friday stands beside a day off.
    free: behind && `(?<![${L}])(?<!(?<![${L}])${others}\\.?${gap})(?:${behind.replace('(?<!', '(?<=')}fri|fri${ahead.replace('(?!', '(?=')})(?![${L}])`,
    DAYS: `(?:${alt(long)}|[\\ue010-\\ue016]+|${ALONE}(?:(?:${english})${short.size ? `|(?:${alt(short)})${beside}` : ''}${pairs.length ? `|(?:${TWO})${near}` : ''}))`,
    ANYDAY: `(?:${alt(day.keys())}|[\\ue010-\\ue016]+)\\.?`,
    briefs,
    MANY: `(?:${alt(many)})`,
    french: tags.some((t) => lang(t) === 'fr'),
    homes: tags.map((t) => ({ en: 'GB', nb: 'NO', no: 'NO', nn: 'NO', da: 'DK', sv: 'SE', de: 'DE', nl: 'NL', fr: 'FR', es: 'ES', it: 'IT' })[lang(t)]).filter((c) => c !== undefined),
    weeks,
    joined: `(${alt(long.filter((s) => /(?:dag|tag|woch)$/.test(s))) || NEVER})(s?(?:(morgen|morgon|früh|ochtend|(?:for|för|vor)mittag|(?:for|för)middag)|((?:etter|efter|nach)mi(?:dd|tt)ag|(?<!s)middag)|(kveld|kväll|aften|abend|avond)|(natt?|nacht)|(mittag))(?:en)?)`,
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
/** The number of a house, with the letter that may follow it and the town. "Storgata 5-7" could as well be two hours. */
const HOUSE = String.raw`\d{1,3}(?:[a-zA-Z]|\s[A-H])?(?![\p{L}\p{N}]|\s?[-–/:.]\s?\d)(?:,?\s+\d{4}\s+\p{Lu}[\p{L}’'-]+|,\s*\p{Lu}[\p{L}’'-]+)?`;
const STREET = [
  // Kirkegata 3, Maridalsveien 15B, Storgatan 5, Hauptstraße 12
  String.raw`\p{Lu}[\p{L}’'-]{2,}(?:gata|gaten|gate|gatan|gade|veien|vegen|vägen|vei|veg|vej|väg|allé|alléen|alleen|allee|plass|plassen|platz|torg|torget|torvet|brygge|brygga|bryggen|bakken|svingen|stien|ringen|kroken|haugen|tunet|terrasse|terrassen|jordet|straße|strasse|weg|straat|laan)\s+${HOUSE}`,
  // Karl Johans gate 22. What comes first is what it is about: "Dentist Karl Johans gate 22".
  String.raw`(?<=\S\s+)(?:\p{Lu}[\p{L}’'.-]*\s+){1,3}(?:gate|vei|veg|vej|plass|plads|allé|torg|brygge|terrasse|gt\.?|vn\.?)\s+${HOUSE}`,
  // 12 Oak Street
  String.raw`\d{1,4}[a-z]?\s+(?:\p{Lu}[\p{L}’']+\s+){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Square|Place|Court|Crescent|Close|Boulevard|Blvd)(?![\p{L}\p{N}])`,
].join('|');
/** In Scandinavian, what is on or in something with a name of its own is there: "på Kontrast", "i Drammen", "ved Sognsvann". */
const THERE = /(?<![\p{L}\p{N}\u0000])(på|i|ved|vid)\s+(\p{Lu}[^\s\u0000\ue000]*(?:\s+(?!(?:med|og|och|for|för|fra|från|til|till|om|så|etter|før|hos|sammen|på|i|ved)\s)[^\s\u0000\ue000]+){0,3})/u;
/** … but a course in something is not, nor what is on a screen. */
const COURSE = /(?:kurs|prøve|eksamen|innføring|opplæring|undervisning|tentamen|test|lekser|foredrag|workshop|time)\s+$/i;
const SCREEN = /^(?:TV|NRK|Netflix|HBO|Viaplay|Max|Disney|YouTube|Spotify|Facebook|Instagram|Snap|Messenger|Twitch|Vipps|Norsk|Engelsk|Tysk|Fransk|Spansk|Svensk|Dansk|Jul|Påske|Romjul|Pinse|Sommer|Vinter|Høst|Vår|Helg|Ferie|Uke|Vegne|Nytt)/iu;
const KNOWN_AT = 'at|in|on|på|i|ved|vid|hos|bei|im|in|bij|chez|à|en|da|@';

const EMPTY: Parse = { title: '', day: null, endDay: null, start: null, end: null, length: null, more: 0, allDay: false, whole: false, todo: false, place: '', url: '', calendar: null, rule: null, until: null, alert: null, tokens: [] };

export function parseQuick(input: string, ctx: ParseContext): Parse {
  if (!input.trim()) return { ...EMPTY, tokens: [] };
  const w = words(ctx.locale, ctx.region);
  const { talk, DAYS, TWO, ANYDAY, MANY } = w;
  const { today } = ctx;
  const ty = fromDay(today);
  const out: Parse = { ...EMPTY, tokens: [] };

  // `left` mirrors the input. What has been understood is blanked, so nothing is read twice; what belongs to the title in any case is masked.
  let left = input.replace(QUOTED, (s) => KEPT.repeat(s.length)).replace(IDIOM, (s) => KEPT.repeat(s.length));
  for (const s of ctx.words ?? []) left = left.replace(s, () => KEPT.repeat(s.length));
  // "Fri mandag" is a day off, on an English phone too. It stays one after the Monday has been taken.
  if (w.free) left = left.replace(rx(w.free, 'gi'), (s) => KEPT.repeat(s.length));
  for (const b of w.briefs)
    left = left.replace(rx(b.src, 'gi'), (s: string, row: string | undefined, before: string | undefined, from: number) => {
      const one = rx(`(?<![${L}])(?:${b.names})(?![${L}])`, 'gi');
      const found = s.match(one) ?? [];
      const big = (x: string) => /^\p{Lu}/u.test(x);
      const start = !left.slice(0, from).trim();
      // German days are written big, except in haste: "so, do that" is no weekend, and "so um 18 Uhr" is about six. The others are small: Tor and Sam are people.
      const day = b.capital
        ? found.every(big) ? !!(row || before) || !start || !/^(?:do|so)$/i.test(s) : !/^so$/i.test(s) && (!!before || rx(`^[\\s,]*(?:${b.hours})`, 'i').test(left.slice(from + s.length)))
        : found.every((x, i) => !big(x) || (!i && start && !/^(?:tor|sam|dom|gio)$/i.test(x)));
      if (!day || (row && new Set(found.map(low)).size < found.length)) return s;
      return s.replace(one, (d) => String.fromCharCode(SURE + b.day.get(low(d))!).repeat(d.length));
    });
  // "at 7…" trails off after the time, it is not part of it.
  left = left.replace(/(?<=\d)(?:…|\.{2,})\s*$/, (s) => ' '.repeat(s.length));
  /** The input, with those days in it. */
  const seen = left;
  /** Where a day's own name was left in the title. */
  let name: [number, number] | null = null;
  const take = (kind: TokenKind, from: number, to: number, keep = false) => {
    while (to > from && /\s/.test(input[to - 1])) to--;
    if (keep && kind === 'date') name = [from, to];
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
  const part = (k: 'units' | 'parts' | 'ord' | 'ofday' | 'often' | 'night' | 'quarters', i: number) => talk.map((t) => t[k]?.[i]).filter(Boolean).join('|');
  const [TO, ON, HOUR, MIN, EVERY] = [any('to'), any('on'), any('hour'), any('min'), any('every')];
  const MONTHS = alt(w.month.keys());
  const RELS = alt(w.rel.keys());
  const FROM = `(?:(?:${any('from')})\\s+)`;
  const ONS = `(?:(?:${ON})\\s+|l['’](?=[${L}]))*`;
  const AT = `(?:(?:${any('at')})(?:\\s+|(?<=['’]))|@\\s*|klo?\\.?\\s*)`;
  const SEP = `(?:\\s+(?:${TO})\\s+|\\s*[-–—]\\s*)`;
  const UNIT = `(?:(${part('units', 0)})|(${part('units', 1)})|(${part('units', 2)})|(${part('units', 3)}))`;
  const which = (m: RegExpExecArray, i: number, n = 4) => Array.from({ length: n }, (_, k) => k).find((k) => m[i + k] !== undefined) ?? 0;
  const ORDS = [0, 1, 2, 3, 4].map((i) => part('ord', i)).join('|');
  const ordOf = (s: string) => (/^\d/.test(s) ? parseInt(s, 10) : [1, 2, 3, 4, -1][Math.max(0, [0, 1, 2, 3, 4].findIndex((i) => rx(`^(?:${part('ord', i)})$`, 'i').test(s)))]);
  const N = `\\d+|(?:${alt([...ONE, ...talk.flatMap((t) => t.num)])})(?=[\\s'’])`; // a space, or "at" would be "a t"
  const num = (s: string): number => (/^\d/.test(s) ? Number(s) : ONE.includes(low(s)) ? 1 : (talk.map((t) => t.num.indexOf(low(s)) + 1).find((n) => n > 0) ?? 1));
  // An address with the number of a house is a place wherever it stands, and that number is no date and no hour.
  const home = new RegExp(`(?:(?<![\\p{L}\\p{N}])(?:at|in|på|i|ved|vid|@)\\s*(?<=[\\s@]))?(?<![\\p{L}\\p{N}\\u0000\\ue000’'-])(${STREET})(?!\\.?\\s*(?:${MONTHS}|${[0, 1, 2, 3].map((i) => part('units', i)).join('|')}|år|years?|stk|pers)(?![\\p{L}]))`, 'u').exec(left);
  if (home && /[\p{L}\p{N}]/u.test(left.slice(0, home.index) + left.slice(home.index + home[0].length))) {
    out.place = home[1];
    take('place', home.index, home.index + home[0].length);
  }
  const wdOf = (s: string) => (/^[\ue010-\ue016]/.test(s) ? s.charCodeAt(0) - SURE : (w.day.get(low(s)) ?? w.day.get(low(s).replace(/\.$/, '')) ?? 0));
  const [MORNING, NOONISH, EVENING] = [0, 1, 2].map((i) => part('parts', i));
  const NIGHT = part('night', 0) || NEVER;
  /** Words a date or a time may be followed by. "Friday 4 people" is no hour, "Friday 4 with Ida" is one. */
  const HALVES = `(?:${talk.flatMap((t) => [t.half, ...(t.quarter ?? [])]).filter(Boolean).join('|')}|past|to)`;
  const MORE = `with|at|on|in|for|from|by|until|till|til|to|and|near|before|after|med|mit|avec|con|met|hos|bei|chez|på|i|im|auf|en|dans|${['at', 'from', 'to', 'and', 'span', 'between', 'allday', 'midnight', 'every'].map((k) => any(k as Plain)).join('|')}|${any('noon') || NEVER}|${any('other') || NEVER}|${HALVES}`;
  const NEXT = `(?:(?:${MORE})(?![${L}0-9])|all['’])`;
  /** Half an hour, a quarter of one, three quarters. */
  const BIT = `(?:${part('quarters', 1)}|${part('quarters', 0)}|${any('halfhour')})`;
  const bit = (s: string) => (rx(`(?:${part('quarters', 1)})$`, 'i').test(s) ? 45 : rx(`(?:${part('quarters', 0)})$`, 'i').test(s) ? 15 : 30);
  const ends = (to: number) => rx(`^[\\s,;.!)]*(?:$|\\u0000|@|${NEXT}|(?:\\d+(?:[.,]\\d+)?\\s*(?:${HOUR}|${MIN})|(?:(?:${ONE.join('|')})\\s+)?${BIT})(?![${L}0-9]))`, 'i').test(left.slice(to));
  const noun = (to: number) => /^(?:\s+|-)\p{L}/u.test(left.slice(to)) && !ends(to);
  const opens = (from: number) => !/[^\s\u0000\ue001-\ue003]/.test(left.slice(0, from));
  /** Nothing before it, except the name of a day. */
  const first = (from: number) => opens(from) || (!!name && opens(name[0]) && !/[^\s,\u0000\ue001-\ue003]/.test(left.slice(name[1], from)));
  const measured = (from: number, to: number) => /[£$€]\s?$/.test(left.slice(0, from)) || MEASURED.test(left.slice(to));
  const dated = () => out.tokens.filter((t) => t.kind === 'date' || t.kind === 'repeat');
  const after = (from: number) => dated().some((t) => t.to <= from && !/[^\s,\u0000]/.test(left.slice(t.to, from)));
  /** Right after a date, or after the part of the day that stands beside one. */
  const led = (from: number) => {
    const m = after(from) ? null : (rx(`[${AM}-${EVE}]+[\\s,]*$`, '').exec(left.slice(0, from)) ?? rx(`${B}(?:${MORNING}|${NOONISH}|${EVENING}|${NIGHT})[\\s,]*$`, 'i').exec(left.slice(0, from)));
    return m ? after(m.index) : after(from);
  };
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
  const ONES = `(?:(?:${ONE.join('|')})\\s+)?`;
  const DUR = `(?:(${MIN})|(${HOUR})|(${part('units', 0)})|(${part('units', 1)}))`;
  const AHEAD = `(?:(${N})\\s*${DUR}|${ONES}(${BIT}))`;
  const minutes = (m: RegExpExecArray, i: number) => (m[i] === undefined ? bit(m[i + 5]) : num(m[i]) * [1, 60, 1440, 10080][which(m, i + 1)]);
  const given = (m: RegExpExecArray, i: number) => m[i] !== undefined || m[i + 5] !== undefined;
  find('alert', `(${REMIND}|(?:${ALARM})(?=\\s?:|\\s+(?:${N}|${ONES}${BIT}|${any('eve')})))(?:\\s*:?\\s+(?:${AHEAD}(?:\\s+(?:${any('before')}|ahead|early|earlier|prior))?|(${any('eve')})))?|${AHEAD}\\s+(?:${any('before')})`, (m) => {
    if (given(m, 9) && !ends(m.index + m[0].length)) return false; // an hour before the concert
    // "Remind me to call Anna at 5" means at five.
    out.alert = given(m, 2) ? minutes(m, 2) : m[8] ? 1440 : given(m, 9) ? minutes(m, 9) : opens(m.index) ? 0 : 15;
  });
  // "Remember to call Anna at 5" asks for the same as "remind me to".
  const mind = MIND.exec(left);
  if (mind) {
    take('alert', 0, mind[0].length);
    out.alert ??= 0;
  }

  // ---------------------------------------------------------------- how times are written

  /** What follows the hour of a clock. "18 uur" is six o'clock, "2 uur" may well be how long it takes. */
  const CLOCK = `(?:uhr|${any('oclock')})`;
  const marks = [...new Set(talk.map((t) => t.mark ?? ''))].join('');
  const LATER = `(?!\\d|\\s*(?:${MIN})(?![${L}]))`; // 18h30, but 18h 45 min
  /** 18:30, 18.30, 18h30, 18 h 30. In "9h 10 km" the ten is something else. */
  const MM = marks ? `(?:(?:[:.]|[${marks}]|\\s[${marks}]\\s?|[${marks}]\\s(?=\\d{2}[\\s,]*(?:$|[^${L}\\s,]|${NEXT})))(\\d{2})${LATER})` : '(?:[:.](\\d{2}))';
  const OC = `(?:\\s?${CLOCK}(?![${L}]))`;
  const T = `(\\d{1,2})${MM}?${OC}?\\s*(am|pm|a\\.m\\.|p\\.m\\.|[${AM}-${EVE}]+)?${OC}?`;
  /** `ap` stands beside the hour, `hint` somewhere near. */
  const clock = (h: string, m: string | undefined, ap: string | undefined, hint?: string): number | null => {
    let hh = +h;
    const mm = +(m ?? 0);
    const half = (ap ?? hint ?? '').toLowerCase()[0];
    if (hh > 24 || mm > 59 || (hh === 24 && mm)) return null;
    if (half && hh > 12) return ap && /[ap]/.test(half) ? null : hh * 60 + mm;
    if ((half === 'p' || half === PM) && hh < 12) hh += 12;
    if (half === 'a' && hh === 12) hh = 0;
    if (half === EVE && hh > 4) hh += 12; // twelve at night is midnight, two at night is two
    return hh * 60 + mm;
  };

  // "At 7 in the evening", "morgens um 8": which seven is meant. Marked before the dates are read, or "mañana" would be tomorrow.
  const HOURS = `(?:\\d{1,2}|${alt(talk.flatMap((t) => t.num))})`;
  const PAST = `(?:${talk.flatMap((t) => t.past ?? []).join('|') || NEVER})`;
  left = left.replace(rx(`${B}(?:(${part('ofday', 0)})|(${part('ofday', 1)})|(${part('ofday', 2)}))${E}`, 'gi'), (s, a, b, _c, i: number, all: string) => {
    const before = rx(`(?:^|[^${L}0-9/.:])(?:(${ON}|${MONTHS})\\.?\\s+)?((?:${AT}|${FROM}|${HALVES}\\s+)?)(?:(\\d{1,2})(?::\\d{2})?\\s*[-–—]\\s*)?(\\d{1,2}(?=${MM}?${OC}?[\\s,]*$)|${HOURS})(?:${MM}?${OC}?|(?:${OC}|\\s+o['’]?clock)?\\s+${PAST})[\\s,]*$`, 'i').exec(all.slice(0, i));
    const fits = (before && (!before[1] || !!before[2]) && +(before[3] ?? 0) < 25 && (/^\d/.test(before[4]) ? +before[4] < 25 : !!before[2])) || (!KIND.test(s) && rx(`^[\\s,]+(?:(?:${AT}|${FROM}|(?:${any('between')})\\s+)(?:${HOURS}|${HALVES}\\s)|\\d{1,2}(?:[:.\\s,–-]|${MM}|${OC}|$)(?!\\s*(?:${MONTHS}|\\d{1,2}[./])))`, 'i').test(all.slice(i + s.length)));
    return fits ? (a ? AM : b ? PM : EVE).repeat(s.length) : s;
  });
  // Split in two, the day of "fredagskveld" is read like any other.
  const joined: { from: number; to: number; part: Part }[] = [];
  left = left.replace(rx(`${B}${w.joined}${E}`, 'gi'), (_s, day: string, rest: string, a, b, c, d, _e, i: number) => {
    joined.push({ from: i + day.length, to: i + day.length + rest.length, part: a ? 0 : b ? 1 : c ? 2 : d ? 3 : 4 });
    return day + (a ? AM : (c ?? d) ? EVE : PM).repeat(rest.length);
  });
  /** … said before the hour. */
  const ahead = (from: number) => rx(`([${AM}-${EVE}]+)[\\s,]*$`, '').exec(left.slice(0, from))?.[1];

  /** Up to which hour a bare number is taken for the evening. */
  let dusk = rx(`${B}(?:${any('tonight')}|${EVENING}|${NIGHT})${E}`, 'i').test(prose) ? 12 : ([ctx.h12 === false ? 10 : 12, 10, 9][SOCIAL.findIndex((r) => r.test(prose))] ?? 0);
  let early = EARLY.test(prose);
  /** Written the 24-hour way: 09, 17. */
  const military = (h: string) => h.length === 2 && (h[0] === '0' || +h > 12);
  /** A bare "7" for something social means the evening, "5" the afternoon. Whoever wakes up at 5, or flies at 6:40, means just that. */
  const guess = (h: string, m: string | undefined, min: number): number => {
    if (late(min) !== min) return late(min);
    if (military(h) || early || min < 60 || (m !== undefined && (h.length === 2 || TRAVEL.test(prose)))) return min;
    return min < (dusk || (m !== undefined && ctx.h12 === false ? 5 : 7)) * 60 ? min + 720 : min;
  };
  /** "Friday night at 2", "i natt kl 2": in the night after that day. */
  const late = (min: number): number => {
    if (min >= 300 || !(partOf === 2 || partOf === 3 || rx(`\\u0000[\\s,]*(?:${EVENING}|${NIGHT})${E}`, 'i').test(left))) return min;
    return out.day === today && ctx.now < min ? min : min + 1440;
  };
  const endAfter = (start: number, e: number, h: string, ap?: string) => (e > start ? e : !ap && !military(h) && e + 720 > start ? e + 720 : e + 1440);
  /** An hour of the clock, beyond doubt. */
  const HOURLY = `\\d{1,2}[:.]\\d{2}(?!\\.?\\d)|\\d\\s*(?:am|pm|uhr|[${AM}-${EVE}]+)(?![${L}])|(?:[89]|1\\d|2[0-4])${OC}|${B}${AT}\\d`;
  /** Is one named somewhere? Then a number beside a weekday may be a date. */
  const clocked = rx(HOURLY, 'i').test(left);

  // ---------------------------------------------------------------- how dates are written

  const YEARS = Array.from({ length: clocked ? 21 : 9 }, (_, i) => ty.y - 5 + i).join('|'); // 2030 may be half past eight
  const YR = `(?:,?\\s+(${YEARS}))?`;
  const DD = '(?<!\\d[:.])(\\d{1,2})(?:st|nd|rd|th|er|\\.|:[ae])?';
  const OF = '(?:(?:of|de|di|van)\\s+)?';
  const WDAY = `(?:(?:${DAYS}|${TWO})[${AM}-${EVE}]*\\.?,?\\s+)?`;
  /** "At 9 Dec 28", "between 10 and 12 December 28th", "18-20 Dec 28": here the number before the month is an hour. */
  const hourly = (i: number, after: number) => numbered(after) && rx(`(?:${AT}|(?:${any('between')})\\s+\\S+\\s+(?:${any('and')})\\s+|(?<![\\d:.])\\d{1,2}${SEP})$`, 'i').test(left.slice(0, i));
  const numbered = (from: number) => {
    const m = /^\s*\d{1,2}(?:st|nd|rd|th)?(?![\d:.])/.exec(left.slice(from));
    return !!m && ends(from + m[0].length);
  };
  /** Not "8 Jan 10", where the ten is something else; "12:30 Jan 8" is fine. */
  const alone = (all: RegExpExecArray, month: string) => {
    const i = all.index + all[0].toLowerCase().indexOf(month.toLowerCase());
    // "Dinner with Jan 28 December", "met Jan 18 uur"
    if (i === all.index && rx(`(?:^|[^${L}])(?:${WITH})\\s+$`, 'i').test(left.slice(0, i))) return false;
    if (rx(`^(?:${SEP}\\d{1,2})?\\s*(?:${CLOCK}|${MONTHS})(?![${L}])`, 'i').test(left.slice(all.index + all[0].length))) return false;
    const m = i > all.index ? null : /(?<![\d:.])\d{1,2}(?:st|nd|rd|th|\.)?\s*(?:of\s+)?$/i.exec(left.slice(0, i));
    return !m || parseInt(m[0], 10) > 31 || hourly(m.index, i + month.length);
  };
  const CUT = `(?=[\\s,]*(?:$|[\\u0000${AM}-${EVE}–-]|\\d|${NEXT}))`;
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
    if (rx(`${B}${AT}$`, 'i').test(left.slice(0, m.index))) return null; // "kl 8.10" is ten past eight
    const d = near(+m[3], +m[2], undefined, from);
    const clocklike = +m[2] <= 24 && m[3].length === 2 && +m[3] < 60;
    return d !== null && clocklike && (!w.dots || (m[1] === undefined ? named : dow(d) !== wdOf(m[1]))) ? null : d;
  };

  const isoMonday = (n: number): Day | null => {
    for (let y = ty.y; y < ty.y + 3; y++) {
      const jan4 = toDay(y, 1, 4);
      const d = jan4 - dow(jan4) + 7 * (n - 1);
      if (d + 6 >= today && isoWeek(d).week === n) return d;
    }
    return null;
  };
  const WEEK = `(?:(?:${any('next')})\\s+(?:${part('units', 1)})|(?:${part('units', 1)})\\s+(?:${any('next')}))`;
  /** Every way to write one day. `from` is the day it has to come after, for the end of a stretch. */
  const forms: [src: string, read: (m: RegExpExecArray, from?: Day) => Day | null][] = [
    ['(\\d{4})-(\\d{2})-(\\d{2})', (m) => near(+m[2], +m[3], +m[1])],
    [`${WDAY}${ONS}${DD}\\s*${OF}(${MONTHS})\\.?${YR}`, (m, f) => (hourly(m.index, m.index + m[0].length) ? null : near(monthOf(m[2]), +m[1], year(m[3]), f))],
    [`${WDAY}${ONS}(${MONTHS})\\.?\\s+${DD}(?![:.]\\d)${YR}`, (m, f) => (alone(m, m[1]) ? near(monthOf(m[1]), +m[2], year(m[3]), f) : null)],
    [`${WDAY}${ONS}(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2})|-(${YEARS})(?![\\d/.]))?`, (m, f) => (+m[1] < +m[2] && +m[2] < 5 && rx(`^\\s*(?:${HOUR})(?![${L}])`, 'i').test(left.slice(m.index + m[0].length)) ? null : numeric(+m[1], +m[2], year(m[3] ?? m[4]), f))],
    // 28-12-2026, and 28-12 where people write that. "10-12" is a stretch of hours, unless something says otherwise.
    [`(?:(${DAYS}|${TWO})\\.?,?\\s+)?((?:${ON})\\s+)*(\\d{1,2})-(\\d{1,2})(?:-(20\\d{2}|\\d{2}))?(?![\\d:.-])`, (m, f) => {
      const d = m[5] ? numeric(+m[3], +m[4], year(m[5]), f) : w.dashes && !rx(`^${OC}`, 'i').test(left.slice(m.index + m[0].length)) ? near(+m[4], +m[3], undefined, f) : null;
      if (d === null || m[5]) return d;
      return (m[1] !== undefined ? dow(d) === wdOf(m[1]) : !!m[2] || f !== undefined || +m[3] > 24) ? d : null;
    }],
    [`${WDAY}${ONS}(\\d{1,2})\\.\\s?(\\d{1,2})\\.(?:\\s?(20\\d{2})|(\\d{2})(?![:.\\d]))?`, (m, f) => near(+m[2], +m[1], year(m[3] ?? m[4]), f)],
    [`(?:(${DAYS})\\.?,?\\s+)?${ONS}(\\d{1,2})\\.(\\d{1,2})${CUT}`, pointed],
    [`(${DAYS})\\.?,?\\s+${ONS}(\\d{1,2})(?:st|nd|rd|th|\\.(?!\\d))`, (m, f) => {
      if (m[0].endsWith('.') && !w.dots) return null;
      const d = inMonth(+m[2], f ?? today, (d) => dow(d) === wdOf(m[1]));
      return noun(m.index + m[0].length) ? (d !== null && d < today + 32 ? d : null) : (d ?? inMonth(+m[2], f ?? today)); // "fredag 5. klasse"
    }],
    // Tirsdag uke 2, KW 2 Dienstag
    [`(${DAYS})\\.?,?\\s+(?:(?:i|in)\\s+)?(?:${w.weeks || NEVER})\\s*(\\d{1,2})|(?:${w.weeks || NEVER})\\s*(\\d{1,2}),?\\s+${ONS}(${DAYS})`, (m) => {
      const d = isoMonday(+(m[2] ?? m[3]));
      return d === null ? null : d + wdOf(m[1] ?? m[4]);
    }],
    // Wednesday 30 at 14:00
    [`(${DAYS})\\.?,?\\s+(\\d{1,2})(?=[\\s,]*(?:$|\\u0000|\\d{1,2}[:.]\\d{2}|${NEXT}))`, (m, f) => {
      const d = +m[2] > 24 || clocked ? inMonth(+m[2], f ?? today, (x) => dow(x) === wdOf(m[1])) : null;
      return d !== null && d < today + 62 ? d : null;
    }],
    [`(${ORDS})\\s+(${ANYDAY})\\s+(?:of|in|i|im|van|en|de|di)\\s+(${MONTHS})\\.?${YR}`, (m) => nthDay(ordOf(m[1]), wdOf(m[2]), monthOf(m[3]), year(m[4]))],
    [`(?:${any('last')})\\s+(${DAYS})`, (m, f) => (f === undefined ? today - ((dow(today) - wdOf(m[1]) + 7) % 7 || 7) : null)],
    [`(${DAYS})\\s+(?:(?:i|in|of|de la|della|de|du)\\s+)?${ONS}${WEEK}|(?:la\\s+)?${WEEK}\\s+${ONS}(${DAYS})`, (m) => monday + 7 + wdOf(m[1] ?? m[2])],
    // "Next Friday" said on Tuesday means the one in next week.
    [`(?:${any('next')})\\s+(${DAYS})|(${DAYS})\\s+(?:next|${BEHIND})`, (m) => (m[2] && /\s\p{Lu}\S*$/u.test(m[0]) && noun(m.index + m[0].length) ? null : monday + 7 + wdOf(m[1] ?? m[2]))],
    [`(${DAYS})\\s+week(?!\\s*\\d)`, (m) => weekday(wdOf(m[1])) + 7],
    [`(${DAYS})\\s+(?:${any('wait')})\\s+(${N})\\s+(?:${part('units', 1)})`, (m) => monday + 7 * num(m[2]) + wdOf(m[1])],
    [`(${DAYS})\\.?`, (m, f) => weekday(wdOf(m[1]), f)],
    ['(?:the\\s+)?day\\s+after\\s+tomorrow', () => today + 2],
    [`(${RELS})`, (m) => (/^ma[nñ]ana$/i.test(m[1]) && /(?:^|\s)(?:la|esta|cada)\s+$/i.test(left.slice(0, m.index)) ? null : today + (w.rel.get(low(m[1])) ?? 0))], // la mañana is the morning
    [`(?:the|den?|d\\.|${w.french ? 'le|' : ''}el|il|am)\\s+(\\d{1,2})(?:st|nd|rd|th|er|e|:[ae]|\\.(?!\\d)|${CUT})`, (m, f) => inMonth(+m[1], f ?? today)],
    // Dentist 14th at 10
    [`(?<!['’]s?\\s+)(\\d{1,2})(?:st|nd|rd|th)${CUT}`, (m, f) => (named ? null : inMonth(+m[1], f ?? today))],
  ];
  /** "17. mai-komiteen" is a committee, "fredag-søndag" a stretch of days. */
  const WORD = `${E}(?!-(?!(?:${DAYS}|${MONTHS}|${RELS})${E})[${L}])`;
  const tries = forms.map(([src]) => rx(`(?:${src})${WORD}`, 'iy'));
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
        if (day === null || (from !== undefined && day <= from)) continue;
        const to = spot + m[0].length;
        // 28 Dec (Monday)
        const wd = /\d/.test(m[0]) ? at(`,?\\s+(?:(${DAYS})|\\((${DAYS})\\))${E}`, to) : null;
        yield { day, to: wd && wdOf(wd[1] ?? wd[2]) === dow(day) ? to + wd[0].length : to };
      }
  }
  const starts = () => [...left.matchAll(rx(`${B}[${L}0-9\\ue010-\\ue016]`, 'g'))].map((m) => m.index!);
  const findDay = (kind: TokenKind, lead: string, use: (d: Day, pos: number) => boolean | void, keep?: (pos: number) => boolean): boolean => {
    for (const pos of starts())
      for (const d of datesAt(pos, lead))
        if (use(d.day, pos) !== false) {
          take(kind, pos, d.to, keep?.(pos));
          return true;
        }
    return false;
  };
  /** "Pay before Friday" is a day less and "call after the weekend" one more. Both keep their words. */
  const side = (from: number): number => {
    const m = rx(`${B}(?:(${any('ere')})|${any('after')})\\s+(?:(?:the|den?|dem|der|het|le|la|el|il|lo)\\s+|l['’])?$`, 'i').exec(left.slice(0, from));
    return m ? (m[1] ? -1 : 1) : 0;
  };
  const shifted = (from: number) => side(from) !== 0;

  // ---------------------------------------------------------------- repeats

  const rule = (o: Partial<RRule>): RRule => ({ freq: 'WEEKLY', interval: 1, byday: [], bymonthday: [], bymonth: [], bysetpos: [], byyearday: [], byweekno: [], wkst: 0, ...o });
  const AND = `\\s*(?:,|&|\\+|/|(?<![${L}])(?:${any('and')})(?![${L}]))\\s*`;
  const RANGE = `\\s*(?:[-–—]|(?<![${L}])(?:${TO})(?![${L}]))\\s*`;
  /** Mon, Tue-Thu and Sat */
  const SOME = `${ANYDAY}(?:${RANGE}${ANYDAY}(?!\\s*\\d{1,2}\\.?\\s*(?:${MONTHS})))?`;
  const LIST = `${SOME}(?:${AND}${SOME})*`;
  const listed = (s: string, gap = '') => {
    const days = s.split(rx(gap ? `${AND}|\\.?${gap}` : AND, 'i')).filter(Boolean).flatMap((x) => {
      const [a, b] = x.split(rx(RANGE, 'i')).map(wdOf);
      return b === undefined ? [a] : Array.from({ length: ((b - a + 7) % 7) + 1 }, (_, i) => (a + i) % 7);
    });
    return [...new Set(days)].sort().map((wd) => ({ n: 0, wd }));
  };
  const nth = `(${ORDS}|[1-5]\\.)\\s+(${ANYDAY})`;
  /** "Every two weeks on Friday", "alle zwei Wochen freitags". */
  const UPON = `(?:\\s+(?:(?:${ON})\\s+)?(${LIST}))?`;
  const MONTHLY = any('monthly');
  const ORDINAL = '(?:st|nd|rd|th|er|ste|de|e|:[ae]|\\.)';
  const monthly = (m: RegExpExecArray) => void (out.rule = rule({ freq: 'MONTHLY', byday: [{ n: ordOf(m[1]), wd: wdOf(m[2]) }] }));
  const OTHER = ['(?:every|each)\\s+other', any('other')].filter(Boolean).join('|');
  const repeats =
    find('repeat', `(?:(?:${EVERY})\\s+)?${ONS}(?:${part('ord', 4)})\\s+(?:${part('units', 0)}|dagen)\\s+(?:${MONTHLY})`, () => {
      out.rule = rule({ freq: 'MONTHLY', bymonthday: [-1] });
      out.day = addMonths(toDay(ty.y, ty.m, 1), 1) - 1;
    }) ||
    find('repeat', `(?:(?:${EVERY})\\s+)?${ONS}${nth}\\s+(?:${MONTHLY})`, monthly) ||
    find('repeat', `(?:(?:every|each)\\s+month|monthly)\\s+on\\s+the\\s+${nth}`, monthly) ||
    // Un vendredi sur deux
    (w.french && find('repeat', `une?\\s+(?:${UNIT}|(${ANYDAY}))\\s+sur\\s+(\\d+|${TALK.fr.num.slice(1, 6).join('|')})`, (m) => {
      out.rule = rule({ ...(m[5] ? { byday: listed(m[5]) } : { freq: FREQ[which(m, 1)] }), interval: Math.max(1, num(m[6])) });
    })) ||
    find('repeat', `(?:${OTHER})\\s+(?:${UNIT}${UPON}|(${LIST}))`, (m) => {
      const freq = m[6] ? 'WEEKLY' : FREQ[which(m, 1)];
      out.rule = rule({ freq, interval: 2, ...(m[5] ?? m[6] ? { byday: listed(m[5] ?? m[6]) } : {}) });
      return !m[5] || freq === 'WEEKLY';
    }) ||
    find('repeat', `(?:${EVERY})\\s+${nth}`, (m) => {
      // "Every second Tuesday" is every other one; the others are counted from the first of the month.
      if (ordOf(m[1]) === 2) out.rule = rule({ interval: 2, byday: [{ n: 0, wd: wdOf(m[2]) }] });
      else monthly(m);
    }) ||
    // Every 1st, elke eerste van de maand, tous les 15 du mois
    find('repeat', `(?:${EVERY})\\s+(?:(\\d{1,2})(?:st|nd|rd|th|:[ae]|\\.)|${ONS}(?:(\\d{1,2})${ORDINAL}?|(?:${part('ord', 0)}))\\s+(?:${MONTHLY}))(?:\\s+(?:${MONTHLY}))?`, (m) => {
      const d = +(m[1] ?? m[2] ?? 1);
      if (d < 1 || d > 31 || noun(m.index + m[0].length)) return false;
      out.rule = rule({ freq: 'MONTHLY', bymonthday: [d] });
      out.day = inMonth(d, today);
    }) ||
    find('repeat', `(?:${EVERY})\\s+(?:${DD}\\s*${OF}(${MONTHS})|(${MONTHS})\\s+${DD})`, (m) => {
      out.day = m[1] ? near(monthOf(m[2]), +m[1]) : near(monthOf(m[3]), +m[4]);
      out.rule = rule({ freq: 'YEARLY' });
      return out.day !== null;
    }) ||
    find('repeat', `(?:${EVERY}|om\\s+de)\\s+(${N}|${ORDS})\\.?\\s*${UNIT}${UPON}`, (m) => {
      const freq = FREQ[which(m, 2)];
      const n = /^\d+$/.test(m[1]) || !rx(`^(?:${ORDS})$`, 'i').test(m[1]) ? num(m[1]) : ordOf(m[1]);
      out.rule = rule({ freq, interval: Math.max(1, n), ...(m[6] && freq === 'WEEKLY' ? { byday: listed(m[6]) } : {}) });
      return !m[6] || freq === 'WEEKLY';
    }) ||
    // Miércoles alternos
    find('repeat', `${ONS}(?:los\\s+)?(?:(${LIST})|(d[íi]as)|(semanas)|(meses))\\s+altern[oa]s`, (m) => {
      out.rule = rule({ interval: 2, ...(m[1] ? { byday: listed(m[1]) } : { freq: FREQ[which(m, 2)] }) });
    }) ||
    // Every two Fridays
    find('repeat', `(?:${EVERY})\\s+(${N})\\s+(${LIST})`, (m) => {
      out.rule = rule({ interval: Math.max(1, num(m[1])), byday: listed(m[2]) });
    }) ||
    find('repeat', `(?:${EVERY}|all[ae]?)\\s+(?:${any('workday')})|(?:${ONS})(?:weekdays|hverdage[rn]?e?|vardagar|werktags|wochentags|werkdagen|doordeweeks|en semaine|entre semana)`, () => {
      out.rule = rule({ byday: [0, 1, 2, 3, 4].map((wd) => ({ n: 0, wd })) });
    }) ||
    find('repeat', `(?:${EVERY})\\s+(${LIST})`, (m) => {
      out.rule = rule({ byday: listed(m[1]) });
    }) ||
    find('repeat', `(?:los|om(?=\\s+[${L}]+(?:en|ene|erne|arna)(?![${L}])))\\s+(${LIST})|(?:(?:all[ae]?|les|['’]s|always|alltid|altid|immer|altijd|toujours|siempre|sempre)\\s+)?${ONS}(${MANY}(?:${AND}(?:${MANY}))*)`, (m) => {
      out.rule = rule({ byday: listed(m[1] ?? m[2]) });
    }) ||
    find('repeat', `(?:(?:of|in|i|im|de|du|di|van)\\s+)?(?:${EVERY})\\s+(?:${UNIT}${UPON}|(${MORNING})|(${NOONISH})|(${EVENING})|(${NIGHT}))`, (m) => {
      if (m[6] ?? m[7] ?? m[8] ?? m[9]) {
        out.rule = rule({ freq: 'DAILY' });
        out.start = [8, 14, 19, 22][which(m, 6)] * 60;
        return;
      }
      const freq = FREQ[which(m, 1)];
      out.rule = rule({ freq, ...(m[5] && freq === 'WEEKLY' ? { byday: listed(m[5]) } : {}) });
      return !m[5] || freq === 'WEEKLY';
    }) ||
    find(
      'repeat',
      [0, 1, 2, 3, 4].map((i) => `(${part('often', i)})`).join('|'),
      (m) => {
        const i = which(m, 1, 5);
        out.rule = rule({ freq: (['DAILY', 'WEEKLY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const)[i], interval: i === 2 ? 2 : 1 });
      },
      // "Weekly review" and "réunion hebdomadaire" are what it is called.
      (m) => (/^(?:quoti|hebdo|bimens|mens|annu|diari|seman|quincen|anual|giorn|settim|quindic|bisett)/i.test(m[0]) ? /\p{L}\s+$/u.test(left.slice(0, m.index)) && !rx(`(?:\\d\\S*|(?:${AT}|${FROM})\\S+)(?:\\s+(?:${HOUR}))?\\s+$`, 'i').test(left.slice(0, m.index)) : noun(m.index + m[0].length) && !rx(`^\\s+${ONS}(?:${DAYS}|${RELS})${E}`, 'i').test(left.slice(m.index + m[0].length))),
    ) ||
    // Saturday and Sunday at 9: once on each.
    find('repeat', `${ONS}${ALONE}((?:${ANYDAY}(?:${AND}|\\s+))+${DAYS})\\.?`, (m) => {
      // "Mon wed fri", but not "Tor lørdag" or "Fri mandag og tirsdag": with nothing but a space between them, both are short or both are long.
      const alike = m[1].replace(/\./g, '').replace(rx(AND, 'gi'), ',').split(',').every((x) => new Set(x.trim().split(/\s+/).map((d) => d.length < 5)).size < 2);
      if (person(m) || !alike) return false;
      const byday = listed(m[1].replace(/\s+/g, ' '), ' ');
      out.rule = rule({ byday, count: byday.length });
      return byday.length > 1;
    });
  // Rent 25th every month
  if (out.rule?.freq === 'MONTHLY' && !out.rule.byday.length && !out.rule.bymonthday.length)
    find('date', `${ONS}(\\d{1,2})${ORDINAL}(?=[\\s,]*${GONE})`, (m) => {
      out.day = inMonth(+m[1], today);
      return out.day !== null;
    });
  // … and how long it goes on: "until 17 June", "for ten weeks", "8 times".
  let lasts: { n: number; unit: number } | null = null;
  if (repeats)
    findDay('repeat', `(?:${TO})\\s+`, (d) => {
      out.until = d;
      return d > today;
    }) ||
      find('repeat', `(?!(?:à|a|alle)\\s)(?:${TO})\\s+(${MONTHS})${YR}`, (m) => {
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
            // "Thursday to Friday next week" is all in that week.
            const named = rx(`^${FROM}?${ONS}(?:${ANYDAY})$`, 'i').test(seen.slice(pos, a.to)) && rx(`^(?:${ANYDAY})[\\s,]+(?:(?:i|in|of|de|la)\\s+)*(?:(?:${w.weeks || NEVER}|week)\\s*\\d|${WEEK})`, 'i').test(seen.slice(gap.index + gap[0].length, b.to));
            const from = named ? b.day - ((dow(b.day) - dow(a.day) + 7) % 7) : a.day;
            out.day = from;
            if (s) {
              out.start = s.min;
              out.end = (e?.min ?? s.min) + (b.day - from) * 1440;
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
  const AWAY = 'vacation|holidays?|ferie|semester|urlaub|vakantie|vacances|vacaciones|vacanza|leave|closed|stengt';
  const away = rx(`${B}(?:${AWAY})${E}`, 'i').test(prose);
  /** A name for a day stays in the title where it is one: "Weekend trip", "Christmas Eve at Nana's". */
  const naming = (m: RegExpExecArray) => m[1] === undefined && (opens(m.index) || noun(m.index + m[0].length) || /(?:^|\s)(?:(?:of|de|di|del|van|von)\s+|d['’])$/i.test(left.slice(0, m.index)));
  const feasts = feastsFrom(today, [ctx.holidays, ...w.homes]);
  /** "New Years Eve" is good enough. */
  const plainly = (s: string) => low(s).replace(/['’]/g, '');
  const feast = (names: string[]) =>
    find('date', `((?:${ON}|an|zu|à|a|en|op|met|at|til|till|i)\\s+)*(${names.map((s) => esc(s).replace(/['’]/g, "['’]?")).join('|') || NEVER})`, (m) => {
      const d = feasts.get(names.find((s) => plainly(s) === plainly(m[2])) ?? '') ?? null;
      const by = side(m.index);
      return setDays(d === null ? d : d + (by > 0 && EASTER.test(m[2]) ? 2 : by)); // Easter has two days
    }, (m) => naming(m) || shifted(m.index));
  const weekly = (s: string) => rx(`(?:^|\\s)${DAYS}$`, 'i').test(s); // Good Friday, Easter Monday

  // "This morning", "vanmiddag", "heute morgen": the day and the part of it in one.
  let partOf: Part | null = null;
  const during = (part: Part) => {
    partOf = part;
    if (part === 0) early = true;
    if (part === 2 || part === 3) dusk = 12;
  };
  const joint: [string, number, Part][] = [...talk.flatMap((t) => t.joint ?? []), [any('tonight'), 0, 2], [part('night', 1) || NEVER, 0, 3]];
  if (out.day === null)
    find('date', joint.map(([s]) => `(${s})`).join('|') || NEVER, (m) => {
      const [, day, part] = joint[which(m, 1, joint.length)];
      out.day = today + day;
      during(part);
    });
  if (out.day === null)
    void (
      (feast([...feasts.keys()].filter(weekly)) && (findDay('date', '', (d) => d === out.day), true)) ||
      find('date', `${FROM}?${ONS}${DD}${SEP}${ONS}${DD}\\s*${OF}(${MONTHS})\\.?${YR}`, (m) => !numbered(m.index + m[0].length) && within(+m[1], +m[2], monthOf(m[3]), year(m[4]))) ||
      find('date', `${FROM}?${ONS}(${MONTHS})\\.?\\s+${DD}${SEP}${DD}(?![:.]\\d)${YR}`, (m) => alone(m, m[1]) && +m[2] < +m[3] && within(+m[2], +m[3], monthOf(m[1]), year(m[4]))) ||
      stretch() ||
      // 1.-14.7., 1-14/7
      find('date', `${FROM}?${ONS}(\\d{1,2})(\\.?)\\s*[-–—]\\s*(\\d{1,2})(?:\\.(\\d{1,2})(\\.?)|/(\\d{1,2}))(?![/\\d])`, (m) => (m[6] ? ctx.dayFirst : w.dots && !!(m[2] || m[5])) && within(+m[1], +m[3], +(m[6] ?? m[4]))) ||
      // until 5 jan: from today on
      (!repeats && !out.todo && findDay('date', `(?:until|bis(?: zum)?|jusqu[’']?(?:à|au)|hasta(?: el)?|tot(?: en met)?|t/m|fino al?|til og med|till och med|t\\.?o\\.?m\\.?)\\s+`, (d) => d > today && setDays(today, d))) ||
      findDay('date', `(?:${FROM}|(?:by|${TO})\\s+)?`, (d, from) => setDays(Math.max(today, d + side(from))), shifted) ||
      find('date', `(?:${any('wait')})\\s+(${N})\\s+${UNIT}(?:['’]?\\s+time)?`, (m) => {
        const n = num(m[1]);
        return setDays([today + n, today + 7 * n, addMonths(today, n), addMonths(today, 12 * n)][which(m, 2)]);
      }) ||
      find('date', `${ONS}(?:(?:${any('next')})\\s+(?:(${part('units', 1)})|(${part('units', 2)})|(${part('units', 3)}))|(?:la\\s+)?(?:(${part('units', 1)})|(${part('units', 2)})|(${part('units', 3)}))\\s+(?:${any('next')}))`, (m) => {
        const u = which(m, 1, 6) % 3;
        return u === 0 ? setDays(monday + 7, away ? monday + 13 : null) : setDays(u === 1 ? toDay(ty.y, ty.m + 1, 1) : toDay(ty.y + 1, 1, 1));
      }) ||
      find('date', `(?:in\\s+|i\\s+|${ONS})(?:(${w.weeks || NEVER})|week)\\s*(\\d{1,2})(?:(?:${SEP}|${AND})(\\d{1,2}))?`, (m) => {
        // In much of Europe everyone knows the number of the week. "Week 3 homework" is something else.
        if ((!m[1] || /^set?[mt]/i.test(m[1])) && noun(m.index + m[0].length)) return false;
        const a = isoMonday(+m[2]);
        const b = m[3] ? isoMonday(+m[3]) : a;
        return a !== null && b !== null && b >= a && setDays(a, out.rule?.count ? null : b + 6);
      }) ||
      find(
        'date',
        `((?:${ON}|${any('next')}|i|til|in\\s+the|over\\s+the|for\\s+the)\\s+)*(?:${any('weekend')})`,
        (m) => {
          const sat = today + (dow(today) === 6 ? -1 : 5 - dow(today)) + (rx(`(?:${any('next')})\\s`, 'i').test(m[0]) ? 7 : 0);
          const by = side(m.index);
          return by ? setDays(by > 0 ? sat + 2 : Math.max(today, sat - 1)) : setDays(Math.max(today, sat), sat + 1);
        },
        (m) => naming(m) || shifted(m.index),
      ) ||
      feast([...feasts.keys()].filter((s) => !weekly(s)))
    );
  // "Friday at 9 next week", "Monday to Wednesday in week 8": the week can stand apart from the day.
  const spot = out.tokens.find((k) => k.kind === 'date');
  const days = `(?<![${L}])(?:${ANYDAY}|${ON}|${any('from')}${out.end === null ? '' : `|${AT}?${T}`})(?![${L}])|\\s(?:${TO})\\s|[-–—]`;
  /** Said with nothing but the names of days. */
  const byName = out.day !== null && !!spot && !/[^\s,.]/.test(seen.slice(spot.from, spot.to).replace(rx(days, 'gi'), ''));
  if (byName) {
    const into = (mon: Day | null) => mon !== null && setDays(mon + dow(out.day!), out.endDay && mon + dow(out.day!) + out.endDay - out.day!);
    void (
      find('date', `(?:(?:i|in|of|de|van)\\s+)?${ONS}(?:la\\s+)?${WEEK}`, () => into(monday + 7)) ||
      find('date', `(?:(?:i|in|de|van)\\s+)?${ONS}(?:${w.weeks ? `${w.weeks}|week` : NEVER})\\s*(\\d{1,2})`, (m) => into(isoMonday(+m[1])))
    );
  }
  for (const j of joined) {
    if (left[j.from - 1] === GONE) during(j.part);
    else left = left.slice(0, j.from) + seen.slice(j.from, j.to) + left.slice(j.to);
  }
  // "28 December tonight" has its date already
  find('date', any('tonight'), () => during(2));
  early ||= rx(`${B}(?:${MORNING})${E}`, 'i').test(left); // by now "i morgen" has been read as tomorrow

  // ---------------------------------------------------------------- how lengths are written

  const LANG = '(?:\\s+lang)?'; // zwei Stunden lang
  /** "En t-skjorte" is no hour, and "an hour before the concert" no length. */
  const WHOLE = `(?!-[${L}]|\\s+(?:${any('before')}|after|later|earlier)(?![${L}]))`;
  /** "3 nights in Paris", "two hours with Ida": that is what it is called, however long it says it takes. */
  const titled = (m: RegExpExecArray) => opens(m.index) && rx(`^(?:${N})`, 'i').test(m[0]) && rx(`^\\s+(?:in|on|with|i|på|hos|med|en|à|chez|avec|auf|im|bei|mit|op|bij|met|con|da|a|al|ved)\\s+[${L}]`, 'i').test(left.slice(m.index + m[0].length));
  /** Takes the first length that has `pre` before it. */
  function lengths(pre: string, fits: (m: RegExpExecArray) => boolean = () => true): boolean {
    const get = (src: string, minutes: (m: RegExpExecArray) => number) => find('length', pre + src, (m) => {
      const n = fits(m) ? minutes(m) : 0;
      if (!n) return false;
      out.length = n;
    }, titled);
    return (
      get(`(\\d+)\\s*(?:${HOUR})\\s*(?:(?:${any('and')})\\s+)?(\\d{1,2})(?!\\s*(?:${HOUR})(?![${L}]))\\s*(?:${MIN})?`, (m) => (+m[1] < 73 && +m[2] < 60 ? +m[1] * 60 + +m[2] : 0)) ||
      get(`(?:(\\d+)\\s*)?(?:1/2|½)\\s*(?:${HOUR})`, (m) => +(m[1] ?? 0) * 60 + 30) ||
      get(`(?:(${N})\\s+and\\s+a\\s+half\\s+hours?|(${N})\\s+hours?\\s+and\\s+a\\s+half|halvann?en\\s+time)`, (m) => num(m[1] ?? m[2] ?? '1') * 60 + 30) ||
      get(`${ONES}(${BIT})`, (m) => bit(m[1])) ||
      get(`(?:(\\d+[.,]\\d+)|(${N})['’]?)\\s*(?:-\\s*)?(?:${HOUR})${LANG}${WHOLE}`, (m) => {
        const n = m[1] ? Number(m[1].replace(',', '.')) : num(m[2]);
        return n > 72 ? 0 : Math.round(n * 60);
      }) ||
      get(`(\\d+)(\\s*)(?:-\\s*)?(${MIN})${LANG}${WHOLE}`, (m) => {
        // 400 m is a distance, and a 50m pool is not fifty minutes
        const n = +m[1];
        return n > 1440 || (m[3].toLowerCase() === 'm' && (m[2] || n > 120 || n % 5 || !ends(m.index + m[0].length))) ? 0 : n;
      })
    );
  }
  // "Réunion de 2h" and "vergadering van 2 uur" say how long, "le train de 8h" says when.
  lengths(`(?:${any('of')})\\s*`, (m) => {
    const to = m.index + m[0].length;
    if (at(`${SEP}${AT}?\\d`, to)) return false;
    const n = parseInt(/\d+/.exec(m[0])?.[0] ?? '1', 10);
    return !rx(`\\d\\s?${CLOCK}(?:\\s?\\d{1,2})?$`, 'i').test(m[0]) || n <= (/(?:horas|heures|ore)$/i.test(m[0]) ? 8 : 4) || rx(HOURLY, 'i').test(`${left.slice(0, m.index)}\n${left.slice(to)}`);
  });

  // ---------------------------------------------------------------- times

  const said = out.start; // "every evening", "tonight": an hour that is given wins
  if (out.end === null) {
    out.start = null;
    const BETWEEN = `(?:(?:${any('between')})\\s+(?:${AT})?)`;
    const START = `(?:${FROM}(?:${AT})?|${BETWEEN}|${AT})`;
    const range = (m: RegExpExecArray): boolean => {
      const [, pre, h1, m1, a, h2, m2, a2] = m;
      const a1 = a ?? ahead(m.index);
      const to = m.index + m[0].length;
      const free = !pre && !m1 && !m2 && !a1 && !a2 && !rx(`${CLOCK}$`, 'i').test(m[0]);
      // "Salle 12 à 18h30", but "Atelier 10 à 12h"
      if (!pre && /^\d+\s+(?:à|a|al|alle)\s/i.test(m[0]) && !after(m.index) && (/\salle\s/i.test(m[0]) || !beside(m.index, to) || !!m2 || +h1 < 7 || +h2 <= +h1 || +h2 - +h1 > 4)) return false;
      if (free && (!(beside(m.index, to) || ends(to)) || COUNTED.test(left.slice(0, m.index)))) return false;
      if (measured(m.index, to) || at(`\\.?\\s*(?:${MONTHS})${E}`, to)) return false;
      let s = clock(h1, m1, a1, a2);
      const e0 = clock(h2, m2, a2);
      if (s === null || e0 === null) return false;
      if (!a1 && a2 && s > e0 && !(a2[0] === EVE && e0 < 300)) s -= 720; // 11-1pm runs over noon, 10 to 2 at night over midnight
      if (s < 0) return false;
      s = a1 || a2 ? late(s) : guess(h1, m1, s);
      const e = endAfter(s, e0, h2, a2);
      if (free && e - s > (military(h1) || military(h2) ? 14 : 10) * 60) return false;
      out.start = s;
      out.end = e;
      return true;
    };
    /** "At 12 Oak Street" is a place. */
    const street = (to: number) => /^\s+\p{Lu}/u.test(left.slice(to)) || /^(?:\s+[\p{L}'’]+){1,3}\s+(?:street|st|road|rd|avenue|ave|lane|gate|gata|vei|vegen|straße|strasse|platz)\b/iu.test(left.slice(to));
    const set = (h: string, m: string | undefined, ap: string | undefined): boolean => {
      const v = clock(h, m, ap);
      if (v === null) return false;
      out.start = ap ? late(v) : guess(h, m, v);
      return true;
    };
    /** "After five" is from five on. "Before ten" is ten as well, and keeps its words. */
    const SINCE = `(?:(?:${any('from')}|${any('after')})\\s+)`;
    const limit = (from: number) => rx(`${B}(?:${any('ere')})\\s+$`, 'i').test(left.slice(0, from));
    const hour = (src: string, use: (m: RegExpExecArray) => boolean | void, keep?: (m: RegExpExecArray) => boolean) => find('time', src, use, (m) => !!keep?.(m) || limit(m.index));
    /** Half past three, a quarter to four, halv åtte. */
    const by = (hour: string, minutes: number, ap: string | undefined): boolean => {
      const h = num(hour);
      const v = clock(`${h}`, undefined, undefined, ap);
      if (v === null || Math.abs(minutes) > 59) return false;
      out.start = ap ? v + minutes : guess(hour, undefined, v + minutes);
      return true;
    };
    const HALF = `(?:\\s*([${AM}-${EVE}]+))?`;
    const spoken = () =>
      talk.some((t) => {
        const one = `(\\d{1,2}|${t.num.join('|')})`;
        const pre = `(?:${AT}|${SINCE}(?:${AT})?)?`;
        return (
          (!!t.quarter && (hour(`${pre}(?:${t.quarter[0]})\\s+${one}${HALF}`, (m) => by(m[1], 15, m[2] ?? ahead(m.index))) || hour(`${pre}(?:${t.quarter[1]})\\s+${one}${HALF}`, (m) => by(m[1], -15, m[2] ?? ahead(m.index))))) ||
          // Fem over ti, zehn vor acht, fem på halv åtte
          (!!t.minutes && hour(`(${AT}|${SINCE}(?:${AT})?)?(\\d{1,2}|${[5, 10].map((n) => t.num[n - 1]).join('|')}|(tjue|tyve|tjugo|zwanzig|twintig))(?:\\s+(?:${t.min}))?\\s+(?:(${t.minutes[0]})|${t.minutes[1]})\\s+(?:(${t.half})\\s+)?${one}${HALF}`, (m) => {
            const n = m[3] ? 20 : num(m[2]);
            const to = m.index + m[0].length;
            if (n > 29 || !(m[1] || beside(m.index, to) || (n % 5 === 0 && ends(to)))) return false;
            return by(m[6], (m[4] ? n : -n) - (m[5] ? 30 : 0), m[7] ?? ahead(m.index));
          })) ||
          (!!t.half && hour(`${pre}(?:${t.half})\\s+${one}${HALF}`, (m) => (t !== TALK.en || ends(m.index + m[0].length)) && by(m[1], t === TALK.en ? 30 : -30, m[2] ?? ahead(m.index)))) ||
          hour(`(?:${AT}(${t.num.join('|')})(?:${OC}|\\s+o[’']?clock)?|(${t.num.join('|')})(?:\\s+(?:o[’']?clock|uhr)))${HALF}`, (m) => (ends(m.index + m[0].length) || (after(m.index) && (t !== TALK.en || !street(m.index + m[0].length)))) && by(m[1] ?? m[2], 0, m[3] ?? ahead(m.index)))
        );
      });
    /** À sept heures et demie, a las ocho y cuarto, alle 9 meno un quarto. */
    const added = () =>
      talk.some(
        (t) =>
          !!t.past &&
          hour(`(${AT}|${SINCE}(?:${AT})?)?(\\d{1,2}|${t.num.join('|')})(${OC})?\\s+(?:(${t.past[0]})|(${t.past[1]})|(${t.past[2]}))${HALF}`, (m) => (!!m[1] || !!m[3]) && by(m[2], [30, 15, -15][which(m, 4, 3)], m[7] ?? ahead(m.index))),
      );
    const [NOON, MIDNIGHT] = [any('noon'), any('midnight')];
    /** "Noon run", "Midnight mass": a name, and the hour only if no other is given. */
    const noon = (named: boolean) =>
      hour(
        `(${AT}|${SINCE})?(?:(${NOON})|(${MIDNIGHT}))`,
        (m) => {
          if (!named && !m[1] && noun(m.index + m[0].length)) return false;
          out.start = m[3] ? 1440 : 720;
        },
        (m) => named && !m[1] && noun(m.index + m[0].length),
      );
    const single = () =>
      added() ||
      hour(`(?:${AT}|${SINCE})?(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)`, (m) => set(m[1], m[2], m[3])) ||
      noon(false) ||
      hour(`(?:${AT}|${SINCE})?(?:(half|(?:a\\s+)?quarter|(?:\\d{1,2}|five|ten|twenty)(?:\\s+min(?:ute)?s?)?)\\s+(past|to))\\s+(\\d{1,2}|${TALK.en.num.join('|')})${HALF}`, (m) => {
        const k = m[1].toLowerCase();
        const n = k === 'half' ? 30 : /quarter/.test(k) ? 15 : ({ five: 5, ten: 10, twenty: 20 }[k.split(' ')[0]] ?? parseInt(k, 10));
        return by(m[3], /^p/i.test(m[2]) ? n : -n, m[4] ?? ahead(m.index));
      }) ||
      // 7 in the evening, 8 Uhr morgens
      hour(`(?:${AT}|${SINCE}(?:${AT})?)?(\\d{1,2})${MM}?${OC}?\\s*([${AM}-${EVE}]+)`, (m) => set(m[1], m[2], m[3])) ||
      hour(`(?:${AT}|${SINCE}(?:${AT})?)?(\\d{1,2}):(\\d{2})${OC}?`, (m) => set(m[1], m[2], ahead(m.index))) ||
      hour(`(?:${AT}|${SINCE}(?:${AT})?)?(\\d{1,2})(?:\\.(\\d{2}))?\\s*(?:uhr|o[’']?\\s?clock)`, (m) => set(m[1], m[2], ahead(m.index))) ||
      hour(`(?:(${AT})|(${SINCE})(?:${AT})?)?(\\d{1,2})${MM}?(?:\\s?h|${OC})?(?!\\s*(?:(?:st|nd|rd|th)(?![${L}])|/|\\.\\d))`, (m) => {
        const to = m.index + m[0].length;
        if ((!m[1] && !m[2] && !limit(m.index)) || measured(m.index, to)) return false;
        const sure = /^kl/i.test(m[1] ?? '');
        // With nothing before it, what follows is the title: "Friday at 9 Dentist".
        if (!m[4] && !sure && !(first(m.index) && /^[\s,]+[\p{L}\p{N}\ue000]/u.test(left.slice(to))) && (street(to) || (!ends(to) && (!!m[2] || /^(?:about|around|by|ca|circa)/i.test(m[1]) || !/^\s+\p{Ll}/u.test(left.slice(to)))))) return false;
        return set(m[3], m[4], ahead(m.index));
      }) ||
      spoken() ||
      hour('(\\d{1,2})(?:[:.](\\d{2}))?\\s*ish', (m) => set(m[1], m[2], undefined)) ||
      hour(`(?:(\\d{1,2})\\.(\\d{2})|(\\d{1,2})\\s?(?:h|${CLOCK})(?:\\s?(\\d{2})${LATER})?)`, (m) => {
        // 9.30, or 14h30 where the number is too large for a length
        const to = m.index + m[0].length;
        const named = /\d\s?u(?:ur)?(?![a-z])/i.test(m[0]) || partOf !== null || said !== null || !after(m.index); // Friday evening 7h
        if (m[3] ? !(+m[3] >= 8 || (!!marks && !!m[4] && beside(m.index, to)) || (named && led(m.index))) : measured(m.index, to) || !(dated().length || ends(to))) return false;
        return set(m[1] ?? m[3], m[2] ?? m[4] ?? '00', ahead(m.index));
      }) ||
      hour(`(${AT}|${SINCE})?([01]\\d|2[0-3])([0-5]\\d)${OC}?`, (m) => {
        // 1430. Without "at" it could be the title of a film.
        const to = m.index + m[0].length;
        const fair = +m[3] % 5 === 0 && ends(to) && !COUNTED.test(left.slice(0, m.index)) && (beside(m.index, to) || !/^(?:19|20)/.test(m[2]));
        return (!!m[1] || fair) && set(m[2], m[3], undefined);
      }) ||
      // Saturday 11, 8 til late
      hour('(\\d{1,2})(?![.,]\\d)(?:(?:\\s+(?:until|till?)\\s+|\\s*[-–]\\s*)(?:late|close))?', (m) => {
        const to = m.index + m[0].length;
        return (/[a-z]$/i.test(m[0]) || ((led(m.index) || !!ahead(m.index)) && ends(to))) && !measured(m.index, to) && +m[1] > 0 && set(m[1], undefined, ahead(m.index));
      }) ||
      noon(true);

    const THE = `(?:(?:${any('the') || NEVER})\\s+|${AT})`;
    if (!find('time', `(${START})?${T}${SEP}${T}`, range) && !find('time', `(${START})${T}${SEP}${THE}${T}`, range) && !find('time', `(${BETWEEN})${T}\\s+(?:${any('and')})\\s+${THE}?${T}`, range)) {
      // The end may stand on its own: "9pm Friday until 1am", "10am - noon", "at daycare until 16:00".
      const TILL = `${AT}?(?:${T}|(${NOON})|(${MIDNIGHT}))`;
      /** `only`: names the end and nothing else. `sure`: more than a bare number. */
      type Stop = { v: number; h: string; ap?: string; only?: boolean; sure: boolean; token: number };
      /** `i` is where the groups of TILL begin. */
      const stopAt = (m: RegExpExecArray, i: number): Stop | null => {
        const to = m.index + m[0].length;
        const v = m[i + 3] ? 720 : m[i + 4] ? 1440 : clock(m[i], m[i + 1], m[i + 2]);
        if (v === null || measured(m.index, to) || (m[i] && !m[i + 1] && !m[i + 2] && !ends(to))) return null;
        return { v, h: m[i] ?? '12', ap: m[i + 2] ?? m[i + 3] ?? m[i + 4], sure: !!(m[i + 1] ?? m[i + 2]) || !/^\p{L}+\s+\d+\s*$/u.test(m[0]), token: out.tokens.length };
      };
      let end = null as Stop | null;
      find('time', `(${TO})\\s+${TILL}`, (m) => {
        if (/^(?:à|a|al|alle)$/i.test(m[1]) && !rx(`(?:${AT}|${FROM})\\d|\\d{1,2}(?:[:.]\\d{2}|${OC})|${NOON}`, 'i').test(left.slice(0, m.index))) return false;
        end = stopAt(m, 2);
        if (end) end.only = /^(?:until|bis|hasta|jusqu|tot|fino|t\/m|t\.?o\.?m)/i.test(m[1]) || (/^til/i.test(m[1]) && !MOVE.test(prose)); // "flytt møtet til 16", but "barnehage til 16"
        return !!end;
      });
      if (single()) {
        const first = out.tokens[out.tokens.length - 1]; // what single() has just taken
        const m = end ? null : at(`\\s*[-–—]\\s*${TILL}${E}`, first.to);
        const more = m && stopAt(m, 1);
        if (m && more) take('time', first.to, m.index + m[0].length);
        const e = end ?? more;
        if (e) out.end = endAfter(out.start!, e.v, e.h, e.ap);
        if (end && !end.sure && out.end! - out.start! > 600) {
          // Food "til 5" on Friday at 18:30 is for five people.
          const t = out.tokens.splice(end.token, 1)[0];
          left = left.slice(0, t.from) + seen.slice(t.from, t.to) + left.slice(t.to);
          out.end = null;
        }
      } else if (end) {
        const v = end.ap ? end.v : guess(end.h, undefined, end.v);
        if (!end.only) out.start = v; // "move the meeting to 3pm"
        else {
          // From now, or from the morning of another day.
          out.day ??= ctx.on ?? (ctx.now < v ? today : today + 1);
          out.end = v;
          out.start = out.day === today && ctx.now < v ? Math.floor(ctx.now / 5) * 5 : Math.max(0, Math.min(540, v - 60));
        }
      }
    }
    out.start ??= said;
    // "Abends" beside an hour belongs to it. Where no hour was found after all, the words are only words again.
    for (const t of out.tokens.filter((t) => t.kind === 'time')) {
      const m = rx(`[${AM}-${EVE}]+(?=[\\s,]*$)`, '').exec(left.slice(0, t.from));
      if (m) take('time', m.index, m.index + m[0].length);
    }
  }
  for (const j of joined) if (left[j.from - 1] === GONE && left[j.from] !== GONE) take('date', j.from, j.to);
  left = left.replace(rx(`[${AM}-${EVE}]`, 'g'), (_, i: number) => input[i]);

  // "in 2 hours" is a moment, not a length, so it goes first.
  find('date', `(?:${any('wait')})\\s+(?:(${N})\\s*(?:(${HOUR})|(?:${MIN}))|${ONES}(${BIT}))(?!-[${L}])`, (m) => {
    const r = Math.ceil((ctx.now + (m[3] ? bit(m[3]) : num(m[1]) * (m[2] ? 60 : 1))) / 5) * 5;
    out.start = r % 1440;
    out.day = today + Math.floor(r / 1440);
    out.end = null;
  });

  // ---------------------------------------------------------------- lengths

  if (!out.length) lengths(`(?:(?:${any('span')}|${any('of')})\\s+)?`);
  if (!repeats && out.endDay === null)
    find('length', `(?:((?:${any('span')})\\s+)|((?:${any('of')})\\s+))?(${N})\\s+(?:(${any('nights')})|${UNIT})`, (m) => {
      const n = num(m[3]);
      const u = m[4] ? -1 : which(m, 5);
      // "Trip of three days", but not "baby of three months"
      if (n < 1 || (m[2] ? n * (u === 1 ? 7 : 1) > 21 || u > 1 : !m[1] && (out.day === null || u > 1 || !(ends(m.index + m[0].length) || rx(`^\\s+(?:${AWAY})${E}`, 'i').test(left.slice(m.index + m[0].length)))))) return false;
      const d = out.day ?? ctx.on ?? today;
      const last = u < 0 ? d + n : [d + n, d + 7 * n, addMonths(d, n), addMonths(d, 12 * n)][u] - 1;
      if (out.day === null) out.more = last - d;
      else if (last > d) out.endDay = last;
    }, titled);

  /** When a part of the day begins. "Film tonight", said at a quarter past eight, is at half past. */
  const begins = (part: Part): number => {
    const [from, to] = PARTS[part];
    return out.day === today && ctx.now > from && ctx.now < to - 30 ? Math.ceil(ctx.now / 30) * 30 : from;
  };
  // A part of the day only counts next to a date, so "Morning coffee" keeps its name.
  find('time', `(in\\s+the\\s+|this\\s+|på\\s+|om\\s+|am\\s+|i\\s+|por\\s+la\\s+|de\\s+la\\s+)?(?:(${MORNING})|(${NOONISH})|(${EVENING})|(${NIGHT}))`, (m) => {
    if (m[1] && !KIND.test(m[1]) ? !/^this/i.test(m[1]) && out.day === null && ctx.on === undefined : !after(m.index)) return false;
    // "Friday morning run" is a run; "Friday 18:30 evening class" and "Friday Morning run" keep the word.
    if (!m[1] && noun(m.index + m[0].length) && (out.tokens.some((t) => t.kind === 'time' && t.to <= m.index && !/[^\s,]/.test(left.slice(t.to, m.index))) || (/^\p{Lu}/u.test(input.slice(m.index)) && opens(m.index) && !talk.includes(TALK.de)))) return false;
    out.day ??= /^this/i.test(m[1] ?? '') ? today : (ctx.on ?? today);
    out.start ??= /^night/i.test(m[4]) ? 1200 : begins(which(m, 2) as Part);
  }) ||
    // Friday in the morning, vrijdag ’s avonds
    (out.day !== null && find('time', [0, 1, 2].map((i) => `(${part('ofday', i)})`).join('|'), (m) => {
      if (KIND.test(m[0]) && !after(m.index)) return false;
      out.start ??= begins(which(m, 1, 3) as Part);
    }));
  if (partOf !== null) out.start ??= begins(partOf);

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
  /** Whether anything but this is left to call it by. */
  const titledWithout = (from: number, to: number) => /[\p{L}\p{N}]/u.test((left.slice(0, from) + left.slice(to)).replace(/\ue000/g, 'x'));
  const there = (m: RegExpExecArray | null, name: string): void => {
    if (!m || out.place || !titledWithout(m.index, m.index + m[0].length)) return;
    out.place = name.trim().replace(/[,;.]+$/, '');
    take('place', m.index, m.index + m[0].length);
  };
  if (!out.place && ctx.places?.length) {
    const k = new RegExp(`(?<![\\p{L}\\p{N}\\u0000])(?:${KNOWN_AT})\\s*(?<=[\\s@])(${alt(ctx.places)})(?![\\p{L}\\p{N}])`, 'iu').exec(left);
    // "På skolen" is also what it says; "på Skolen" and "ekeberg stadion" are only where.
    if (k && (/^\p{Lu}/u.test(k[1]) || /\s/.test(k[1]))) there(k, ctx.places.find((p) => low(p) === low(k[1])) ?? k[1]);
  }
  const pl = !out.place && /(?<![\p{L}\p{N}\u0000]|\b(?:look|looking|good|laugh|aim)\s)(?:at\s+|@\s*)(?=[\p{L}\p{N}])([^\u0000\ue000]+?)(?=\s*(?:[\u0000\ue000]|$|\s(?:with|on|for|from|by)\s))/iu.exec(left);
  if (pl && !/^(?:the\s+)?(?:end|start|beginning|least|last|once|all)\b/i.test(pl[1])) {
    const s = input.slice(pl.index + pl[0].length - pl[1].length, pl.index + pl[0].length).trim().replace(/[,;.]+$/, '');
    if (s) {
      out.place = s;
      take('place', pl.index, pl.index + pl[0].length);
    }
  }
  if (!out.place && talk.some((t) => t === TALK.nb || t === TALK.sv || t === TALK.da)) {
    const m = THERE.exec(left);
    // A whole day or several are named after where they go: "Ferie i Spania", "Hyttetur på Geilo".
    const long = out.endDay !== null || out.more > 0 || (m?.[1] !== 'på' && out.start === null);
    if (m && !long && !SCREEN.test(m[2]) && !(m[1] === 'i' && COURSE.test(left.slice(0, m.index)))) there(m, m[2]);
  }

  // "New Year’s Eve 18:00 dentist" says when, "New Year’s Eve with Nana" is what it is called.
  if (name) {
    const [from, to] = name as [number, number];
    const rest = /^[\s,]*\u0000[\s\u0000,]*(?=[\p{L}\p{N}\ue000])/u.exec(left.slice(to));
    if (rest && opens(from) && !rx(`^${NEXT}`, 'i').test(left.slice(to + rest[0].length))) left = left.slice(0, from) + GONE.repeat(to - from) + left.slice(to);
  }

  const TRIM = /^[\s,;:·|–—-]+|[\s,;:·|–—-]+$/g;
  out.title = left
    // A full stop after a day or a time ends the sentence, and phones make one of two spaces. "Kim Jr. at 7." keeps the other.
    .replace(/(?<=\u0000\s*)\.\s*$/, '')
    .replace(/[\ue000\ue010-\ue016]/g, (_, i: number) => input[i])
    .replace(/\u0000+/g, ' ')
    .replace(/[([{][\s,;–-]*[)\]}]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?: [-–—·|])+(?= [-–—·|] )/g, '')
    .replace(TRIM, '')
    .replace(rx(`(?:\\s+(?:on|at|from|for|in|the|by|and|kl\\.?|${any('from')}|${TO}|${any('span')}))+$`, 'i'), '')
    .replace(out.alert !== null ? /^(?:to|about|that|å|at|att)\s+/i : /^of\s+/i, '')
    .replace(/\s+([,;.])(?=\s|$)/g, '$1')
    .replace(TRIM, '');
  // What was split belongs together again.
  const found = out.tokens.sort((a, b) => a.from - b.from);
  out.tokens = [];
  for (const t of found) {
    const last = out.tokens[out.tokens.length - 1];
    if (last?.kind === t.kind && last.to === t.from) last.to = t.to;
    else out.tokens.push(t);
  }
  // "Friday with Nana", "lørdagskveld med gutta": without the day that would not be a name.
  const lead = out.tokens[0];
  if (lead?.kind === 'date' && /^(?:with|med|mit|avec|con|met|hos|bei|chez|bij|in|i|på|im|en|à)\s/i.test(out.title) && opens(lead.from) && rx(`^(?:${DAYS}|${w.joined})$`, 'i').test(seen.slice(lead.from, lead.to)) && low(input.slice(lead.to).trim()).startsWith(low(out.title.split(' ')[0])))
    out.title = `${input.slice(lead.from, lead.to)} ${out.title.charAt(0).toLowerCase()}${out.title.slice(1)}`;
  // A link and nothing else is called after where it leads.
  if (!out.title && out.url) out.title = out.url.replace(/^https?:\/\/(?:www\.)?|[/?#].*$/gi, '');
  else if (out.title) out.title = out.title.charAt(0).toLocaleUpperCase() + out.title.slice(1);

  // ---------------------------------------------------------------- filling the gaps

  if (out.endDay !== null && out.day !== null && out.start !== null) {
    // "Work Mon-Fri 9-17" is not one event of five days, nor is "Pick up Max Mon-Thu 15:30". A trip is, and so is a cabin from Friday to Sunday.
    if (out.end !== null || (byName && dow(out.day) + out.endDay - out.day < 5 && !JOURNEY.test(out.title))) {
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
      const late = out.day === null && ctx.on === undefined && out.start !== null && out.start <= ctx.now;
      const from = (out.day ?? ctx.on ?? today) + (late ? 1 : 0);
      out.day = firstOn(r, from);
    }
    if (lasts) {
      const { n, unit } = lasts as { n: number; unit: number };
      out.day ??= ctx.on ?? today;
      if (FREQ[unit] === r.freq && r.byday.length < 2) r.count = Math.max(1, Math.ceil(n / r.interval));
      else out.until = [out.day + n, out.day + 7 * n, addMonths(out.day, n), addMonths(out.day, 12 * n)][unit] - 1;
    }
    // "From 5 January 2028 until 30 June" ends that year, not the one before.
    for (let i = 0; i < 4 && out.until !== null && out.day !== null && out.until < out.day; i++) out.until = addMonths(out.until, 12);
    if (out.until !== null) delete r.count;
  }
  if (out.start !== null && out.start >= 1440) {
    out.start -= 1440;
    if (out.end !== null) out.end -= 1440;
    // It is the next day by then, and "every Friday at midnight" every Saturday. The day after a first Friday cannot be written down.
    if (!r || !(r.bymonthday.length || r.byday.some((b) => b.n))) {
      out.day = (out.day ?? ctx.on ?? today) + 1;
      if (r) r.byday = r.byday.map((b) => ({ n: 0, wd: (b.wd + 1) % 7 })).sort((a, b) => a.wd - b.wd);
      if (out.until !== null) out.until++;
    }
  }
  if (out.start !== null && out.end === null && out.length) out.end = out.start + out.length;
  // With no date, a time that has already passed today means tomorrow. (With only a length, the caller picks the time.)
  if (out.day === null && out.start !== null) out.day = ctx.on ?? (out.start <= ctx.now ? today + 1 : today);
  if (out.start !== null) out.whole = false;
  else if (out.whole || out.endDay !== null || (out.day !== null && !out.length)) out.allDay = true;
  // "Remind me to buy milk" names no hour: that is something to get done.
  if (out.alert === 0 && out.start === null && !out.rule && !out.length && out.endDay === null && !out.more && !out.whole) out.todo = true;
  if (!out.rule && out.allDay && out.day !== null && out.endDay === null && !out.todo && isBirthday(out.title)) out.rule = rule({ freq: 'YEARLY' });
  return out;
}

/** Once, every second time, every so many times. */
export const EVERY = {
  day: ['Every day', 'Every other day', 'Every {0} days'],
  week: ['Every week', 'Every other week', 'Every {0} weeks'],
  month: ['Every month', 'Every other month', 'Every {0} months'],
  year: ['Every year', 'Every other year', 'Every {0} years'],
  // From other calendars.
  hour: ['Every hour', 'Every other hour', 'Every {0} hours'],
  minute: ['Every minute', 'Every other minute', 'Every {0} minutes'],
  second: ['Every second', 'Every other second', 'Every {0} seconds'],
};
const UNIT: Record<RRule['freq'], keyof typeof EVERY> = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year', HOURLY: 'hour', MINUTELY: 'minute', SECONDLY: 'second' };
export const NTH = ['', 'first', 'second', 'third', 'fourth', 'fifth'];

/** A repeat rule in words. `last` is its last day, already in words. */
export function describeRule(r: RRule, names: (i: number, w?: 'long' | 'short') => string, last = ''): string {
  let s = tr(EVERY[UNIT[r.freq]][Math.min(r.interval, 3) - 1], r.interval);
  const wds = r.byday.map((b) => b.wd).sort((a, b) => a - b);
  const listed = () => andList(wds.map((i) => within(names(i, wds.length > 2 ? 'short' : 'long'))));
  if (r.freq === 'WEEKLY' && wds.length) {
    if (wds.length > 1 && r.count === wds.length && r.interval === 1) return cap(listed());
    if (wds.join() === '0,1,2,3,4' && r.interval === 1) s = tr`Every weekday`;
    else if (wds.length === 1 && r.interval <= 2) s = r.interval === 1 ? tr`Every ${listed()}` : tr`Every other ${listed()}`;
    else s = r.interval === 1 ? tr`Every week on ${listed()}` : tr`${s} on ${listed()}`;
  } else if (r.freq === 'MONTHLY') {
    if (r.byday.length === 1 && r.byday[0].n) s = tr`${s} on the ${ordinal(r.byday[0].n)} ${within(names(r.byday[0].wd, 'long'))}`;
    else if (r.bymonthday.length) s = tr`${s} on the ${andList(r.bymonthday.map((d) => (d > 0 ? numbered(d) : tr`${ordinal(d)} day`)))}`;
  }
  if (r.count) return r.count === 1 ? tr`${s}, once` : tr`${s}, ${r.count} times`;
  return last ? tr`${s}, until ${last}` : s;
}
const cap = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
/** "every other week", inside a sentence. */
export const everySo = (n: number, unit: keyof typeof EVERY): string => {
  const s = tr(EVERY[unit][Math.min(n, 3) - 1], n);
  return s.charAt(0).toLowerCase() + s.slice(1);
};
const numbered = (n: number): string => (lang.value === 'en' ? `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}` : `${n}.`);
const ordinal = (n: number): string => (n === -1 ? tr`last` : n === -2 ? tr`second last` : n < 0 ? tr`${ordinal(-n)} last` : NTH[n] ? tr(NTH[n]) : numbered(n));
