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
  /** Before a wait: "in two hours". */
  wait: string;
  tonight: string;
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
  halfhour: string;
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
}

const w = (s: string) => s.split(' ');

export const BIRTHDAY = 'birthday|anniversary|bursdag|fødselsdag|födelsedag|geburtstag|hochzeitstag|verjaardag|anniversaire|cumpleaños|compleanno';
/** What stands before the name of someone you meet. */
export const WITH = 'with|call|meet|see|visit|med|ring|møte?|møt|träffa|hos|mit|bei|treffen|anrufen|avec|chez|voir|con|da|met|bij|bellen';

export const TALK: Record<string, Talk> = {
  en: {
    at: 'at|around|about|circa|ca\\.?|by', from: 'from|starting(?: on| from)?|beginning', to: 'to|until|till|til|through|thru|ending(?: on)?', between: 'between', and: 'and', on: 'on|the|this|coming', next: 'next', last: 'last',
    every: 'every|each', units: ['days?', 'weeks?', 'months?', 'years?'], nights: 'nights?', hour: 'h|hrs?|hours?', min: 'm|mins?|minutes?', span: 'for', wait: 'in', tonight: 'tonight', parts: ['morning', 'afternoon', 'evening|night'],
    weekend: 'weekend', allday: 'all[ -]day', workday: 'weekdays?|workdays?', many: 's', noon: 'noon|midday', midnight: 'midnight', times: 'times', num: w('one two three four five six seven eight nine ten eleven twelve'),
    ord: ['first|1st', 'second|2nd', 'third|3rd', 'fourth|4th', 'last'], monthly: '(?:of|in)?\\s*(?:the|each|every)\\s+month', before: 'before(?:hand)?', halfhour: 'half(?: an?)? hour', half: 'half',
  },
  nb: {
    at: 'kl\\.?|klokk[ea]n?|ca\\.?|rundt', from: 'fra(?: og med)?|f\\.?o\\.?m\\.?', to: 'til(?: og med)?|t\\.?o\\.?m\\.?', between: 'mellom', and: 'og', on: 'på|den|førstkommende', next: 'neste', last: 'forrige|sist',
    every: 'hver|hvert', other: 'annenhver|annethvert', units: ['dag(?:er)?|døgn', 'uk[ea]r?', 'måned(?:er)?', 'år'], nights: 'netter|natt', hour: 't|timer?', min: 'min|minutt(?:er)?', span: 'i', wait: 'om', tonight: 'i kveld|i natt',
    parts: ['morgen(?:en)?|formiddag(?:en)?', 'ettermiddag(?:en)?', 'kveld(?:en)?'], weekend: 'helg(?:en|a)?', allday: 'hele dagen', workday: 'hverdag(?:er)?|ukedag(?:er)?|virkedag(?:er)?', many: 'er', half: 'halv', midnight: 'midnatt', times: 'ganger',
    num: w('ett to tre fire fem seks sju åtte ni ti elleve tolv'),
    ord: ['første|fyrste', 'andre|annen', 'tredje', 'fjerde', 'siste'], monthly: '(?:i|hver)\\s+(?:hver\\s+)?måned(?:en)?', before: 'før(?:e)?|i forveien', halfhour: 'halvtime|halv time', quarter: ['kvart over', 'kvart på'],
  },
  da: {
    at: 'kl\\.?|klokken|ca\\.?|omkring', from: 'fra(?: og med)?', to: 'til(?: og med)?', between: 'mellem', and: 'og', on: 'på|den', next: 'næste', last: 'sidste',
    every: 'hver|hvert', other: 'hver anden|hvert andet', units: ['dage?|døgn', 'uger?', 'måned(?:er)?', 'år'], nights: 'nætter|nat', hour: 't|timer?', min: 'min|minut(?:ter)?', span: 'i', wait: 'om', tonight: 'i aften|i nat',
    parts: ['morgen(?:en)?|formiddag(?:en)?', 'eftermiddag(?:en)?', 'aften(?:en)?'], weekend: 'weekend(?:en)?', allday: 'hele dagen', workday: 'hverdage?', many: 'e', half: 'halv', midnight: 'midnat', times: 'gange',
    num: w('et to tre fire fem seks syv otte ni ti elleve tolv'),
    ord: ['første', 'anden', 'tredje', 'fjerde', 'sidste'], monthly: '(?:i|hver)\\s+(?:hver\\s+)?måned(?:en)?', before: 'før|i forvejen', halfhour: 'halv time|halve time', quarter: ['kvart over', 'kvart i'],
  },
  sv: {
    at: 'kl\\.?|klockan|ca\\.?|runt', from: 'från(?: och med)?|fr\\.?o\\.?m\\.?', to: 'till(?: och med)?|t\\.?o\\.?m\\.?', between: 'mellan', and: 'och', on: 'på|den', next: 'nästa', last: 'förra',
    every: 'varje', other: 'varannan|vartannat', units: ['dag(?:ar)?|dygn', 'veck(?:a|or)', 'månad(?:er)?', 'år'], nights: 'nätter|natt', hour: 'h|tim|timm(?:e|ar)', min: 'min|minut(?:er)?', span: 'i', wait: 'om', tonight: 'i ?kväll|i natt',
    parts: ['morgon(?:en)?|förmiddag(?:en)?', 'eftermiddag(?:en)?', 'kväll(?:en)?'], weekend: 'helg(?:en)?', allday: 'hela dagen|heldag', workday: 'vardag(?:ar)?', many: 'ar', half: 'halv', midnight: 'midnatt', times: 'gånger',
    num: w('ett två tre fyra fem sex sju åtta nio tio elva tolv'),
    ord: ['första', 'andra', 'tredje', 'fjärde', 'sista'], monthly: '(?:i|varje)\\s+(?:varje\\s+)?månad(?:en)?', before: 'innan|före|i förväg', halfhour: 'halvtimme|halv timme', quarter: ['kvart över', 'kvart i'],
  },
  de: {
    at: 'um|gegen|ca\\.?', from: 'vo[nm]|ab', to: 'bis(?: zum)?', between: 'zwischen', and: 'und', on: 'am|den|dem|diese[nrsm]?|kommende[nrsm]?', next: 'nächste[nrsm]?', last: 'letzte[nrsm]?',
    every: 'jede[nrsm]?|alle', other: 'jede[nrsm]? zweite[nrsm]?', units: ['tag(?:e[ns]?)?', 'wochen?', 'monat(?:e[ns]?|s)?', 'jahr(?:e[ns]?)?'], nights: 'nächten?|nacht', hour: 'h|std\\.?|stunden?', min: 'min\\.?|minuten?', span: 'für', wait: 'in', tonight: 'heute abend|heute nacht',
    parts: ['früh|morgens|vormittags?', 'nachmittags?', 'abends?'], weekend: 'wochenende', allday: 'ganztägig|ganztags|den ganzen tag', workday: 'werktage?s?|wochentage?s?', many: 's', half: 'halb', noon: 'mittags?', midnight: 'mitternacht', times: 'mal',
    num: w('eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf'),
    ord: ['erste[nrs]?', 'zweite[nrs]?', 'dritte[nrs]?', 'vierte[nrs]?', 'letzte[nrs]?'], monthly: '(?:im|des|jede[nms]?)\\s+monats?', before: 'vorher|davor|zuvor', halfhour: 'halbe[nr]? stunde', quarter: ['viertel nach', 'viertel vor'],
  },
  nl: {
    at: 'om|rond|ca\\.?', from: 'van(?:af)?', to: 'tot(?: en met)?|t/m', between: 'tussen', and: 'en', on: 'op|de|deze|aanstaande', next: 'volgende', last: 'vorige|afgelopen',
    every: 'elke|iedere?', other: 'om de', units: ['dag(?:en)?', 'week|weken', 'maand(?:en)?', 'jaar|jaren'], nights: 'nacht(?:en)?', hour: 'u|uur|uren', min: 'min|minuut|minuten', span: 'voor', wait: 'over', tonight: 'vanavond|vannacht',
    parts: ['ochtend', 'middag', 'avond'], weekend: 'weekend', allday: '(?:de )?hele dag', workday: 'werkdag(?:en)?', many: 'en', half: 'half', midnight: 'middernacht', times: 'keer',
    num: w('een twee drie vier vijf zes zeven acht negen tien elf twaalf'),
    ord: ['eerste', 'tweede', 'derde', 'vierde', 'laatste'], monthly: '(?:van de|van elke|elke)\\s+maand', before: 'van tevoren|vooraf|ervoor', halfhour: 'half ?uur(?:tje)?', quarter: ['kwart over', 'kwart voor'],
  },
  fr: {
    at: 'à|vers', from: 'du|de|dès(?: le)?|à partir du', to: 'à|au|jusqu[’\']?(?:à|au)', between: 'entre', and: 'et', on: 'le|ce|cette', next: 'prochaine?', last: 'derni(?:er|ère)',
    every: 'chaque|tous les|toutes les', units: ['jours?', 'semaines?', 'mois', 'ans?|années?'], nights: 'nuits?', hour: 'h|heures?', min: 'mn|min|minutes?', span: 'pendant', wait: 'dans', tonight: 'ce soir|cette nuit',
    parts: ['matin', 'après-midi', 'soir'], weekend: 'week-?end', allday: 'toute la journée', workday: 'jours? ouvrables?', many: 's', noon: 'midi', midnight: 'minuit', times: 'fois',
    num: w('une deux trois quatre cinq six sept huit neuf dix onze douze'),
    ord: ['premi(?:er|ère)', 'deuxième', 'troisième', 'quatrième', 'derni(?:er|ère)'], monthly: '(?:du|de chaque|chaque)\\s+mois', before: 'avant', halfhour: 'demi-heure',
  },
  es: {
    at: 'a las?|sobre las?', from: 'del?|desde(?: el)?', to: 'al?|hasta(?: el)?', between: 'entre(?: las)?', and: 'y', on: 'el|este', next: 'pr[óo]xim[oa]|que viene', last: 'pasado',
    every: 'cada|todos los|todas las', units: ['d[íi]as?', 'semanas?', 'mes(?:es)?', 'años?'], nights: 'noches?', hour: 'h|horas?', min: 'min|minutos?', span: 'durante', wait: 'en|dentro de', tonight: 'esta noche',
    parts: ['mañana', 'tarde', 'noche'], weekend: 'fin de semana|finde', allday: 'todo el d[íi]a', workday: 'd[íi]as? laborables?', many: 's', noon: 'mediod[íi]a', midnight: 'medianoche', times: 'veces',
    num: w('una dos tres cuatro cinco seis siete ocho nueve diez once doce'),
    ord: ['primer', 'segundo', 'tercer', 'cuarto', 'último'], monthly: '(?:del|de cada|cada)\\s+mes', before: 'antes', halfhour: 'media hora',
  },
  it: {
    at: 'alle(?: ore)?|all[’\']|ore|verso le', from: 'dal|dalle|da', to: 'al|alle|a|fino al?', between: 'tra(?: le)?|fra(?: le)?', and: 'e', on: 'il|questo|questa', next: 'prossim[oa]', last: 'scors[oa]',
    every: 'ogni|tutti i|tutte le', units: ['giorn[oi]', 'settiman[ae]', 'mes[ei]', 'ann[oi]'], nights: 'nott[ei]', hour: 'h|or[ae]', min: 'min|minut[oi]', span: 'per', wait: 'tra|fra', tonight: 'stasera|stanotte',
    parts: ['mattina', 'pomeriggio', 'sera'], weekend: 'fine settimana|weekend', allday: 'tutto il giorno', workday: 'giorn[oi] ferial[ei]', many: '', noon: 'mezzogiorno', midnight: 'mezzanotte', times: 'volte',
    num: w('una due tre quattro cinque sei sette otto nove dieci undici dodici'),
    ord: ['prim[oa]', 'second[oa]', 'terz[oa]', 'quart[oa]', 'ultim[oa]'], monthly: '(?:del|di ogni|ogni)\\s+mese', before: 'prima', halfhour: 'mezz[’\']ora',
  },
};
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
