/**
 * The small words around a date, in the languages quick entry understands. Weekdays and months are not here: those come
 * from the browser. Each entry is a piece of a regular expression, matched without regard to case.
 */
export interface Talk {
  at: string;
  from: string;
  to: string;
  between: string;
  and: string;
  on: string;
  next: string;
  last: string;
  every: string;
  /** "Every other", where that is not simply "every" and "other". */
  other?: string;
  /** Day, week, month, year. */
  units: [string, string, string, string];
  nights: string;
  hour: string;
  min: string;
  /** Before a length: "for two hours". */
  span: string;
  /** Also before a length, and part of what is described: "a meeting of two hours". */
  of: string;
  /** Before a wait: "in two hours". */
  wait: string;
  /** This evening. */
  tonight: string;
  /** Night, where it is another word than evening, and "tonight" said with it. */
  night?: [string, string];
  /** Morning, afternoon, evening. */
  parts: [string, string, string];
  weekend: string;
  allday: string;
  workday: string;
  /** What turns a weekday into "every": Mondays, mandager, montags. */
  many: string;
  /** "Halv åtte" is half past seven, "half eight" half an hour after eight. */
  half?: string;
  /** A quarter past, a quarter to. English is handled with "ten past" and the like. */
  quarter?: [string, string];
  /** Between the minutes and the hour: "fem over ti", "zehn vor acht". English is handled with "ten past" and the like. */
  minutes?: [string, string];
  /** Said after the hour instead: half past, a quarter past and a quarter to it. */
  past?: [string, string, string];
  /** What follows an hour of the clock. In some languages a length ends with the same word. */
  oclock?: string;
  /** Between the hour and the minutes: 18h30. */
  mark?: string;
  /** In the morning, in the afternoon, in the evening or at night: which seven is meant. */
  ofday: [string, string, string];
  halfhour: string;
  /** A quarter of an hour, three quarters of one. */
  quarters: [string, string];
  noon?: string;
  midnight: string;
  times: string;
  /** One to twelve. */
  num: string[];
  /** First, second, third, fourth, last. */
  ord: [string, string, string, string, string];
  /** After "the first Tuesday": of every month. */
  monthly: string;
  /** After a stretch of time: "ten minutes before". */
  before: string;
  /** Before a day or an hour: "before Friday", "after five". */
  ere: string;
  after: string;
  /** "Remind me the day before". */
  eve: string;
  /** The word that stands between "at" and the hour, where there is one: "las" ocho. */
  the?: string;
  /** Part of a day and the day itself in one: "vanmiddag", "this morning". The words, days from today, and which part. */
  joint?: [string, number, 0 | 1 | 2][];
  /** Daily, weekly, every two weeks, monthly, yearly. */
  often: [string, string, string, string, string];
}

const w = (s: string) => s.split(' ');

export const BIRTHDAY = 'birthday|anniversary|bursdag(?:en)?|fødselsdag(?:en)?|födelsedag(?:en)?|geburtstag|hochzeitstag|verjaardag|anniversaire|cumpleaños|compleanno|fyll?er år|fylder år|is jarig';
/** What stands before the name of someone you meet. */
export const WITH = 'with|call|meet|see|visit|med|ring|møte?|møt|träffa|hos|mit|bei|treffen|anrufen|avec|chez|voir|con|da|met|bij|bellen';

export const TALK: Record<string, Talk> = {
  en: {
    at: 'at|around|about|circa|ca\\.?|by', from: 'from|starting(?: on| from)?|beginning', to: 'to|until|till|til|through|thru|ending(?: on)?', between: 'between', and: 'and', on: 'on|the|this|coming', next: 'next', last: 'last',
    every: 'every|each', often: ['daily', 'weekly', 'fortnightly|bi-?weekly', 'monthly', 'yearly|annually'], units: ['days?', 'weeks?', 'months?', 'years?'], nights: 'nights?', hour: 'h|hrs?|hours?', min: 'm|mins?|minutes?', span: 'for', of: '(?<!quarters? )of', wait: 'in', tonight: 'tonight', parts: ['morning', 'afternoon', 'evening|night'],
    weekend: 'weekend', allday: 'all[ -]day', workday: 'week ?days?|work(?:ing)? ?days?', many: 's', noon: 'noon|midday', midnight: 'midnight', times: 'times', num: w('one two three four five six seven eight nine ten eleven twelve'),
    ord: ['first|1st', 'second|2nd', 'third|3rd', 'fourth|4th', 'last'], monthly: '(?:of|in)?\\s*(?:the|each|every)\\s+month', before: 'before(?:hand)?', ere: 'before', after: 'after', quarters: ['(?:a )?quarter(?: of an |[- ])hour', 'three[- ]quarters? (?:of an )?hour'], halfhour: 'half(?: an?)? hour', half: 'half',
    ofday: ['in the (?:early )?morning|in the am', 'in the afternoon|in the pm', 'in the evening|at night'], eve: '(?:the|a|one) day before', oclock: 'o’?\\s?clock', joint: [['this morning', 0, 0], ['this afternoon', 0, 1]],
  },
  nb: {
    at: 'kl\\.?|klokk[ea]n?|ca\\.?|rundt', from: 'fra(?: og med)?|f\\.?o\\.?m\\.?', to: 'til(?: og med)?|t\\.?o\\.?m\\.?', between: 'mellom', and: 'og', on: 'på|den|førstkommende', next: 'neste', last: 'forrige|sist',
    every: 'hver|hvert', often: ['daglige?n?', 'ukentlige?', '', 'månedlige?', 'årlige?n?'], other: 'annenhver|annethvert', units: ['dag(?:er)?|døgn', 'uk[ea]r?', 'måned(?:er)?', 'år'], nights: 'netter|natt', hour: 't|timer?', min: 'min|minutt(?:er)?', span: 'i', of: 'på', wait: 'om', tonight: 'i kveld', night: ['natt(?:en|a)?', 'i natt'],
    parts: ['morgen(?:en)?|formiddag(?:en)?|tidlig', 'ettermiddag(?:en)?', 'kveld(?:en)?'], weekend: 'helg(?:en|a)?', allday: 'hele dagen', workday: 'hverdag(?:er)?|ukedag(?:er)?|virkedag(?:er)?', many: 'er|ene', half: 'halv', midnight: 'midnatt', times: 'ganger',
    num: w('ett to tre fire fem seks sju åtte ni ti elleve tolv'),
    ord: ['første|fyrste', 'andre|annen', 'tredje', 'fjerde', 'siste'], monthly: '(?:i|hver)\\s+(?:hver\\s+)?måned(?:en)?', before: 'før(?:e)?|i forveien', ere: 'før', after: 'etter', quarters: ['kvarter', 'tre ?kvarter'], minutes: ['over', 'på'], halfhour: 'halvtime|halv time', quarter: ['kvart over', 'kvart på'],
    ofday: ['(?:om|på) (?:morgenen|morran|formiddagen)', '(?:om|på) ettermiddagen', '(?:om|på) (?:kvelden|natt(?:en|a))'], eve: '(?:dagen|en dag) før(?:e)?', joint: [['i formiddag', 0, 0], ['i ettermiddag', 0, 1]],
  },
  da: {
    at: 'kl\\.?|klokken|ca\\.?|omkring', from: 'fra(?: og med)?', to: 'til(?: og med)?', between: 'mellem', and: 'og', on: 'på|den|d\\.', next: 'næste', last: 'sidste',
    every: 'hver|hvert', often: ['dagligt?', 'ugentligt?', '', 'månedligt?', 'årligt?'], other: 'hver anden|hvert andet', units: ['dage?|døgn', 'uger?', 'måned(?:er)?', 'år'], nights: 'nætter|nat', hour: 't|timer?', min: 'min|minut(?:ter)?', span: 'i', of: 'på', wait: 'om', tonight: 'i aften', night: ['nat(?:ten)?', 'i nat'],
    parts: ['morgen(?:en)?|formiddag(?:en)?|tidlig', 'eftermiddag(?:en)?', 'aften(?:en)?'], weekend: 'weekend(?:en)?', allday: 'hele dagen', workday: 'hverdage?', many: 'e|ene', half: 'halv', midnight: 'midnat', times: 'gange',
    num: w('et to tre fire fem seks syv otte ni ti elleve tolv'),
    ord: ['første', 'anden', 'tredje', 'fjerde', 'sidste'], monthly: '(?:i|hver)\\s+(?:hver\\s+)?måned(?:en)?', before: 'før|i forvejen', ere: 'før', after: 'efter', quarters: ['kvarter', 'tre ?kvarter'], minutes: ['over', 'i'], halfhour: 'halv time|halve time', quarter: ['kvart over', 'kvart i'],
    ofday: ['om (?:morgenen|formiddagen)', 'om eftermiddagen', 'om (?:aftenen|natten)'], eve: '(?:dagen|en dag) før', joint: [['i formiddag', 0, 0], ['i eftermiddag', 0, 1]],
  },
  sv: {
    at: 'kl\\.?|klockan|ca\\.?|runt', from: 'från(?: och med)?|fr\\.?o\\.?m\\.?', to: 'till(?: och med)?|t\\.?o\\.?m\\.?', between: 'mellan', and: 'och', on: 'på|den', next: 'nästa', last: 'förra',
    every: 'varje|vart?', often: ['dagligen|dagligt', 'veckovis|veckovisa', '', 'månadsvis|månatligen', 'årligen|årligt|årsvis'], other: 'varannan|vartannat', units: ['dag(?:ar)?|dygn', 'veck(?:a|or)', 'månad(?:er)?', 'år'], nights: 'nätter|natt', hour: 'h|tim|timm(?:e|ar)', min: 'min|minut(?:er)?', span: 'i', of: 'på', wait: 'om', tonight: 'i ?kväll', night: ['natt(?:en)?', 'i natt'],
    parts: ['morgon(?:en)?|förmiddag(?:en)?|bitti', 'eftermiddag(?:en)?', 'kväll(?:en)?'], weekend: 'helg(?:en)?', allday: 'hela dagen|heldag', workday: 'vardag(?:ar)?', many: 'ar|arna', half: 'halv', midnight: 'midnatt', times: 'gånger',
    num: w('ett två tre fyra fem sex sju åtta nio tio elva tolv'),
    ord: ['första', 'andra', 'tredje', 'fjärde', 'sista'], monthly: '(?:i|varje)\\s+(?:varje\\s+)?månad(?:en)?', before: 'innan|före|i förväg', ere: 'före|innan', after: 'efter', quarters: ['kvart(?! (?:över|i) )', 'tre ?kvart'], minutes: ['över', 'i'], halfhour: 'halvtimme|halv timme', quarter: ['kvart över', 'kvart i'],
    ofday: ['på (?:morgonen|förmiddagen)|på fm', 'på eftermiddagen|på em', 'på (?:kvällen|natten)'], eve: '(?:dagen|en dag) (?:före|innan)', joint: [['i förmiddag', 0, 0], ['i eftermiddag', 0, 1]],
  },
  de: {
    at: 'um|gegen|ca\\.?', from: 'vo[nm]|ab', to: 'bis(?: zum)?', between: 'zwischen', and: 'und', on: 'am|den|dem|der|diese[nrsm]?|kommende[nrsm]?', next: 'nächste[nrsm]?', last: 'letzte[nrsm]?',
    every: 'jede[nrsm]?|alle', often: ['täglich(?:e[nrsm]?)?', 'wöchentlich(?:e[nrsm]?)?', '(?:zweiwöchentlich|vierzehntägig|14-tägig)(?:e[nrsm]?)?', 'monatlich(?:e[nrsm]?)?', 'jährlich(?:e[nrsm]?)?'], other: 'jede[nrsm]? zweite[nrsm]?', units: ['tag(?:e[ns]?)?', 'wochen?', 'monat(?:e[ns]?|s)?', 'jahr(?:e[ns]?)?'], nights: 'nächten?|nacht', hour: 'h|std\\.?|stunden?', min: 'min\\.?|minuten?', span: 'für', of: 'von', wait: 'in', tonight: 'heute abend', night: ['nachts?', 'heute nacht'],
    parts: ['früh|morgens|vormittags?', 'nachmittags?', 'abends?'], weekend: 'wochenende', allday: 'ganztägig|ganztags|den ganzen tag', workday: 'werktage?s?|wochentage?s?', many: 's', half: 'halb', noon: 'mittags?', midnight: 'mitternacht', times: 'mal',
    num: w('eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf'),
    ord: ['erste[nrs]?', 'zweite[nrs]?', 'dritte[nrs]?', 'vierte[nrs]?', 'letzte[nrs]?'], monthly: '(?:im|des|jede[nms]?)\\s+monats?', before: 'vorher|davor|zuvor', ere: 'vor', after: '(?<!(?:viertel|minuten|min|fünf|zehn|zwanzig|\\d) )nach', quarters: ['viertelstunde', 'dreiviertelstunde'], minutes: ['nach', 'vor'], halfhour: 'halbe[nr]? stunde', quarter: ['viertel nach', 'viertel vor'],
    ofday: ['morgens|früh|vormittags|(?:am|in der) (?:morgen|vormittag|früh)', 'mittags|nachmittags|am (?:nach)?mittag', 'abends|nachts|am abend|in der nacht'], eve: '(?:am|einen) tag (?:vorher|davor|zuvor)|am vortag|tags zuvor', oclock: 'uhr|h', joint: [['heute (?:morgen|früh|vormittag)', 0, 0], ['heute (?:nach)?mittag', 0, 1]],
  },
  nl: {
    at: 'om|rond|ca\\.?', from: 'van(?:af)?', to: 'tot(?: en met)?|t/m', between: 'tussen', and: 'en', on: 'op|de|deze|aanstaande', next: 'volgende', last: 'vorige|afgelopen',
    every: 'elke?|iedere?', often: ['dagelijkse?', 'wekelijkse?', 'tweewekelijkse?', 'maandelijkse?', 'jaarlijkse?'], other: 'om de', units: ['dag(?:en)?', 'week|weken', 'maand(?:en)?', 'jaar|jaren'], nights: 'nacht(?:en)?', hour: 'u|uur|uren', min: 'min|minuut|minuten', span: 'voor', of: 'van', wait: 'over', tonight: 'vanavond', night: ['nacht', 'vannacht'],
    parts: ['ochtend', 'middag', 'avond'], weekend: 'weekend', allday: '(?:de )?hele dag', workday: 'werkdag(?:en)?', many: 'en|s', half: 'half', midnight: 'middernacht', times: 'keer',
    num: w('een twee drie vier vijf zes zeven acht negen tien elf twaalf'),
    ord: ['eerste', 'tweede', 'derde', 'vierde', 'laatste'], monthly: '(?:van de|van elke|elke)\\s+maand', before: 'van tevoren|vooraf|ervoor', ere: 'vóór', after: '(?<!(?:kwart|minuten|min|vijf|tien|twintig|\\d) )na', quarters: ['kwartier(?:tje)?', 'drie ?kwartier'], minutes: ['over', 'voor'], halfhour: 'half ?uur(?:tje)?', quarter: ['kwart (?:over|na)', 'kwart voor'],
    ofday: ['(?:’s|in de) (?:ochtends?|morgens?)', '(?:’s|in de) middags?', '(?:’s|in de) (?:avonds?|nachts?)'], eve: '(?:de|een) dag (?:ervoor|tevoren|van tevoren|vooraf)', oclock: 'uur|u', mark: 'u',
    joint: [['vanochtend|vanmorgen', 0, 0], ['vanmiddag', 0, 1], ['morgen(?:ochtend|morgen|vroeg)', 1, 0], ['morgenmiddag', 1, 1], ['morgenavond', 1, 2], ['overmorgenavond', 2, 2]],
  },
  fr: {
    at: 'à|vers', from: 'du|de|dès(?: le)?|à partir d[ue]', to: 'à|au|jusqu[’\']?(?:à|au)', between: 'entre', and: 'et', on: 'le|ce|cette', next: 'prochaine?', last: 'derni(?:er|ère)',
    every: 'chaque|tous les|toutes les', often: ['quotidien(?:ne)?', 'hebdomadaire|hebdo', 'bimensuel(?:le)?', 'mensuel(?:le)?', 'annuel(?:le)?'], units: ['jours?', 'semaines?', 'mois', 'ans?|années?'], nights: 'nuits?', hour: 'h|heures?', min: 'mn|min|minutes?', span: 'pendant', of: '(?<!partir )de|d[’\']', wait: 'dans', tonight: 'ce soir', night: ['nuit', 'cette nuit'],
    parts: ['matin', 'après[- ]midi', 'soir'], weekend: 'week-?end', allday: 'toute la journée', workday: 'jours? ouvrables?', many: 's', noon: '(?<!apr[èe]s[- ])midi', midnight: 'minuit', times: 'fois',
    num: w('une deux trois quatre cinq six sept huit neuf dix onze douze'),
    ord: ['premi(?:er|ère)', 'deuxième', 'troisième', 'quatrième', 'derni(?:er|ère)'], monthly: '(?:du|de chaque|chaque)\\s+mois', before: 'avant', ere: 'avant', after: 'après', quarters: ['quart d’heure', 'trois quarts d’heure'], halfhour: 'demi-heure',
    ofday: ['(?:du|le) matin', '(?:de )?l’après[- ]midi', '(?:du|le) soir|(?:de )?la nuit'], eve: 'la veille|le jour (?:d’)?avant|un jour avant', oclock: 'h|heures?', mark: 'h', joint: [['ce matin', 0, 0], ['cet(?:te)? après[- ]midi', 0, 1]],
    past: ['et demie?', 'et quart', 'moins (?:le )?quart'],
  },
  es: {
    at: 'a las?|sobre las?|al(?=\\s+mediod)|a(?=\\s+medianoche)', from: 'del?|de las?|desde(?: el| las?)?|a partir del?(?: las?)?', to: 'al?|hasta(?: el| las?)?', between: 'entre(?: las?)?', the: 'las?', and: 'y', on: 'el|este', next: 'pr[óo]xim[oa]|que viene', last: 'pasado',
    every: 'cada|todos los|todas las', often: ['diari[oa]|a diario|diariamente', 'semanal(?:mente)?', 'quincenal(?:mente)?', 'mensual(?:mente)?', 'anual(?:mente)?'], units: ['d[íi]as?', 'semanas?', 'mes(?:es)?', 'años?'], nights: 'noches?', hour: 'h|horas?', min: 'min|minutos?', span: 'durante', of: '(?<!partir )de', wait: 'en|dentro de', tonight: 'esta noche',
    parts: ['mañana', 'tarde', 'noche'], weekend: 'fin de semana|finde', allday: 'todo el d[íi]a', workday: 'd[íi]as? laborables?', many: 's', noon: 'mediod[íi]a', midnight: 'medianoche', times: 'veces',
    num: w('una dos tres cuatro cinco seis siete ocho nueve diez once doce'),
    ord: ['primer', 'segundo', 'tercer', 'cuarto', 'último'], monthly: '(?:del|de cada|cada)\\s+mes', before: 'antes', ere: 'antes(?: de(?:l| las?)?)?', after: 'después(?: de(?:l| las?)?)?', quarters: ['cuarto de hora', 'tres cuartos de hora'], halfhour: 'media hora',
    ofday: ['(?:de|por) la (?:mañana|madrugada)', '(?:de|por) la tarde', '(?:de|por) la noche'], eve: '(?:el|un) día (?:antes|anterior)', oclock: 'h|hrs?|horas?', mark: 'h', joint: [['esta mañana', 0, 0], ['esta tarde', 0, 1]],
    past: ['y media', 'y cuarto', 'menos cuarto'],
  },
  it: {
    at: 'alle(?: ore)?|all[’\']|ore|verso le|a(?=\\s+mezz)', from: 'dal(?:le)?|da|a partire da(?:l(?:le)?)?', to: 'al|alle|a|fino al(?:le)?|fino a', the: 'le', between: 'tra(?: le)?|fra(?: le)?', and: 'e', on: 'il|questo|questa', next: 'prossim[oa]', last: 'scors[oa]',
    every: 'ogni|tutti i|tutte le', often: ['giornalier[oa]|quotidian[oa]', 'settimanale?', 'quindicinale|bisettimanale', 'mensile?', 'annuale?'], units: ['giorn[oi]', 'settiman[ae]', 'mes[ei]', 'ann[oi]'], nights: 'nott[ei]', hour: 'h|or[ae]', min: 'min|minut[oi]', span: 'per', of: 'di', wait: 'tra|fra', tonight: 'stasera', night: ['notte', 'stanotte|questa notte'],
    parts: ['mattina', 'pomeriggio', 'sera'], weekend: 'fine settimana|weekend', allday: 'tutto il giorno', workday: 'giorn[oi] ferial[ei]', many: '', noon: 'mezzogiorno', midnight: 'mezzanotte', times: 'volte',
    num: w('una due tre quattro cinque sei sette otto nove dieci undici dodici'),
    ord: ['prim[oa]', 'second[oa]', 'terz[oa]', 'quart[oa]', 'ultim[oa]'], monthly: '(?:del|di ogni|ogni)\\s+mese', before: 'prima', ere: 'prima d(?:i|el(?:la)?|elle)', after: 'dopo(?: le)?', quarters: ['quarto d’ora', 'tre quarti d’ora'], halfhour: 'mezz[’\']ora',
    ofday: ['(?:di|della|la) mattina|(?:di|del) mattino', '(?:di|del|nel) pomeriggio', '(?:di|della|la) sera|di notte'], eve: '(?:il|un) giorno prima', oclock: 'h', joint: [['stamattina|stamani|questa mattina', 0, 0], ['questo pomeriggio', 0, 1]],
    past: ['e mezz[ao]', 'e un quarto', 'meno un quarto'],
  },
};
/** Without accents, as many people type: "manana", "venerdi", "fevrier". */
export const bare = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/ø/g, 'o');
/** … and with the two letters that stand for one in German: "uebermorgen". */
export const spelled = (s: string): string => s.replace(/[äöü]/g, (c) => `${bare(c)}e`);
// Phones write ’, keyboards '.
const loose = <T>(x: T): T => (typeof x === 'string' ? x.replace(/\[’'\]|’/g, "[’']") : Array.isArray(x) ? x.map(loose) : x) as T;
const eased = <T>(x: T, other: (s: string) => string): T =>
  (typeof x === 'string' ? x.replace(/\[[^\]]*\]|[à-ÿ]/g, (c) => (c.length > 1 || other(c) === c ? c : `(?:${c}|${other(c)})`)) : Array.isArray(x) ? x.map((y) => eased(y, other)) : x) as T;
for (const [k, t] of Object.entries(TALK)) for (const f of Object.keys(t) as (keyof Talk)[]) Object.assign(t, { [f]: loose(k === 'de' ? eased(t[f], spelled) : /^(?:fr|es|it)$/.test(k) ? eased(t[f], bare) : t[f]) });
TALK.nn = TALK.no = TALK.nb;

/** The phone's own language, the one of the country it lives in, and English. */
export function tongues(tag: string, region = ''): string[] {
  const out = [tag];
  try {
    if (region) out.push(new Intl.Locale(`und-${region}`).maximize().baseName);
  } catch {
    /* an unknown country adds nothing */
  }
  out.push('en-GB');
  const lang = (t: string) => t.toLowerCase().split('-')[0];
  return out.filter((t, i) => out.findIndex((x) => lang(x) === lang(t)) === i);
}
