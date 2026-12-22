/** Public holidays, computed so they work offline. Checked against the date-holidays data set. */
import { dow, fromDay, toDay, type Day } from './cal.ts';

export interface Holiday {
  day: Day;
  name: string;
}

/** Easter Sunday (Gregorian). */
export function easter(y: number): Day {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return toDay(y, Math.floor(n / 31), (n % 31) + 1);
}

/** n-th weekday of a month; n = -1 for the last. */
const nth = (y: number, m: number, wd: number, n: number): Day => {
  if (n < 0) {
    const last = toDay(y, m + 1, 1) - 1;
    return last - ((dow(last) - wd + 7) % 7);
  }
  const first = toDay(y, m, 1);
  return first + ((wd - dow(first) + 7) % 7) + (n - 1) * 7;
};
/** First given weekday on or after a date. */
const onOrAfter = (d: Day, wd: number) => d + ((wd - dow(d) + 7) % 7);

type Rule = [string, (y: number) => Day | Day[]];
const fix = (name: string, m: number, d: number): Rule => [name, (y) => toDay(y, m, d)];
const est = (name: string, off: number): Rule => [name, (y) => easter(y) + off];
const monday = (d: Day) => (dow(d) === 5 ? d + 2 : dow(d) === 6 ? d + 1 : d);

/** The day itself, plus the weekday off in lieu when it lands on a weekend. */
const withSub = (name: string, m: number, d: number, move: (d: Day) => Day, tag = 'substitute day'): Rule[] => [
  fix(name, m, d),
  [`${name} (${tag})`, (y) => [toDay(y, m, d), toDay(y + 1, m, d)].map((x) => [x, move(x)]).filter(([x, to]) => to !== x && fromDay(to).y === y).map(([, to]) => to)],
];
/** One of two back-to-back holidays: both move two days on. */
const pair = (d: Day) => (dow(d) >= 5 ? d + 2 : d);
/** US style: Saturday is observed on Friday, Sunday on Monday. */
const usa = (d: Day) => (dow(d) === 5 ? d - 1 : dow(d) === 6 ? d + 1 : d);

/** Matariki follows the Māori lunar calendar; dates are set in New Zealand law. */
const MATARIKI = '0628 0620 0710 0625 0714 0706 0621 0711 0702 0624 0707 0629 0718 0710 0625 0715 0706 0719 0711 0703 0624 0707 0629 0719 0703 0625 0715'.split(' ');

const MON = 0;
const THU = 3;
const FRI = 4;
const SAT = 5;

const RULES: Record<string, Rule[]> = {
  NO: [fix('Første nyttårsdag', 1, 1), est('Skjærtorsdag', -3), est('Langfredag', -2), est('Første påskedag', 0), est('Andre påskedag', 1), fix('Arbeidernes dag', 5, 1), fix('Grunnlovsdagen', 5, 17), est('Kristi himmelfartsdag', 39), est('Første pinsedag', 49), est('Andre pinsedag', 50), fix('Første juledag', 12, 25), fix('Andre juledag', 12, 26)],
  SE: [fix('Nyårsdagen', 1, 1), fix('Trettondedag jul', 1, 6), est('Långfredagen', -2), est('Påskdagen', 0), est('Annandag påsk', 1), fix('Första maj', 5, 1), est('Kristi himmelsfärdsdag', 39), est('Pingstdagen', 49), fix('Sveriges nationaldag', 6, 6), ['Midsommardagen', (y) => onOrAfter(toDay(y, 6, 20), SAT)], ['Alla helgons dag', (y) => onOrAfter(toDay(y, 10, 31), SAT)], fix('Juldagen', 12, 25), fix('Annandag jul', 12, 26)],
  DK: [fix('Nytårsdag', 1, 1), est('Skærtorsdag', -3), est('Langfredag', -2), est('Påskesøndag', 0), est('2. påskedag', 1), est('Kristi himmelfartsdag', 39), est('Pinsesøndag', 49), est('2. pinsedag', 50), fix('1. juledag', 12, 25), fix('2. juledag', 12, 26)],
  FI: [fix('Uudenvuodenpäivä', 1, 1), fix('Loppiainen', 1, 6), est('Pitkäperjantai', -2), est('Pääsiäispäivä', 0), est('2. pääsiäispäivä', 1), fix('Vappu', 5, 1), est('Helatorstai', 39), est('Helluntaipäivä', 49), ['Juhannuspäivä', (y) => onOrAfter(toDay(y, 6, 20), SAT)], ['Pyhäinpäivä', (y) => onOrAfter(toDay(y, 10, 31), SAT)], fix('Itsenäisyyspäivä', 12, 6), fix('Joulupäivä', 12, 25), fix('2. joulupäivä', 12, 26)],
  IS: [fix('Nýársdagur', 1, 1), est('Skírdagur', -3), est('Föstudagurinn langi', -2), est('Páskadagur', 0), est('Annar í páskum', 1), ['Sumardagurinn fyrsti', (y) => onOrAfter(toDay(y, 4, 19), THU)], fix('Verkalýðsdagurinn', 5, 1), est('Uppstigningardagur', 39), est('Hvítasunnudagur', 49), est('Annar í hvítasunnu', 50), fix('Íslenski þjóðhátíðardagurinn', 6, 17), ['Frídagur verslunarmanna', (y) => nth(y, 8, MON, 1)], fix('Aðfangadagur', 12, 24), fix('Jóladagur', 12, 25), fix('Annar í jólum', 12, 26), fix('Gamlársdagur', 12, 31)],
  GB: [...withSub('New Year’s Day', 1, 1, monday), est('Good Friday', -2), est('Easter Monday', 1), ['Early May bank holiday', (y) => nth(y, 5, MON, 1)], ['Spring bank holiday', (y) => nth(y, 5, MON, -1)], ['Summer bank holiday', (y) => nth(y, 8, MON, -1)], ...withSub('Christmas Day', 12, 25, pair), ...withSub('Boxing Day', 12, 26, pair)],
  IE: [fix('New Year’s Day', 1, 1), ['St Brigid’s Day', (y) => (dow(toDay(y, 2, 1)) === FRI ? toDay(y, 2, 1) : nth(y, 2, MON, 1))], fix('St Patrick’s Day', 3, 17), est('Easter Monday', 1), ['May Day', (y) => nth(y, 5, MON, 1)], ['June bank holiday', (y) => nth(y, 6, MON, 1)], ['August bank holiday', (y) => nth(y, 8, MON, 1)], ['October bank holiday', (y) => nth(y, 10, MON, -1)], fix('Christmas Day', 12, 25), fix('St Stephen’s Day', 12, 26)],
  US: [...withSub('New Year’s Day', 1, 1, usa, 'observed'), ['Martin Luther King Jr. Day', (y) => nth(y, 1, MON, 3)], ['Presidents’ Day', (y) => nth(y, 2, MON, 3)], ['Memorial Day', (y) => nth(y, 5, MON, -1)], ...withSub('Juneteenth', 6, 19, usa, 'observed'), ...withSub('Independence Day', 7, 4, usa, 'observed'), ['Labor Day', (y) => nth(y, 9, MON, 1)], ['Columbus Day', (y) => nth(y, 10, MON, 2)], ...withSub('Veterans Day', 11, 11, usa, 'observed'), ['Thanksgiving', (y) => nth(y, 11, THU, 4)], ...withSub('Christmas Day', 12, 25, usa, 'observed')],
  CA: [fix('New Year’s Day', 1, 1), est('Good Friday', -2), ['Victoria Day', (y) => toDay(y, 5, 24) - dow(toDay(y, 5, 24))], fix('Canada Day', 7, 1), ['Labour Day', (y) => nth(y, 9, MON, 1)], ['Thanksgiving', (y) => nth(y, 10, MON, 2)], fix('Christmas Day', 12, 25)],
  DE: [fix('Neujahr', 1, 1), est('Karfreitag', -2), est('Ostermontag', 1), fix('Tag der Arbeit', 5, 1), est('Christi Himmelfahrt', 39), est('Pfingstmontag', 50), fix('Tag der Deutschen Einheit', 10, 3), fix('1. Weihnachtstag', 12, 25), fix('2. Weihnachtstag', 12, 26)],
  AT: [fix('Neujahr', 1, 1), fix('Heilige Drei Könige', 1, 6), est('Ostermontag', 1), fix('Staatsfeiertag', 5, 1), est('Christi Himmelfahrt', 39), est('Pfingstmontag', 50), est('Fronleichnam', 60), fix('Mariä Himmelfahrt', 8, 15), fix('Nationalfeiertag', 10, 26), fix('Allerheiligen', 11, 1), fix('Mariä Empfängnis', 12, 8), fix('Christtag', 12, 25), fix('Stefanitag', 12, 26)],
  FR: [fix('Jour de l’an', 1, 1), est('Lundi de Pâques', 1), fix('Fête du Travail', 5, 1), fix('Victoire 1945', 5, 8), est('Ascension', 39), est('Lundi de Pentecôte', 50), fix('Fête nationale', 7, 14), fix('Assomption', 8, 15), fix('Toussaint', 11, 1), fix('Armistice 1918', 11, 11), fix('Noël', 12, 25)],
  NL: [fix('Nieuwjaar', 1, 1), est('Eerste paasdag', 0), est('Tweede paasdag', 1), ['Koningsdag', (y) => (dow(toDay(y, 4, 27)) === 6 ? toDay(y, 4, 26) : toDay(y, 4, 27))], est('Hemelvaartsdag', 39), est('Eerste pinksterdag', 49), est('Tweede pinksterdag', 50), fix('Eerste kerstdag', 12, 25), fix('Tweede kerstdag', 12, 26)],
  BE: [fix('Nieuwjaar / Nouvel An', 1, 1), est('Paasmaandag / Lundi de Pâques', 1), fix('Dag van de Arbeid / Fête du Travail', 5, 1), est('Hemelvaart / Ascension', 39), est('Pinkstermaandag / Lundi de Pentecôte', 50), fix('Nationale feestdag / Fête nationale', 7, 21), fix('Hemelvaart van Maria / Assomption', 8, 15), fix('Allerheiligen / Toussaint', 11, 1), fix('Wapenstilstand / Armistice', 11, 11), fix('Kerstmis / Noël', 12, 25)],
  ES: [fix('Año Nuevo', 1, 1), fix('Día de Reyes', 1, 6), est('Viernes Santo', -2), fix('Fiesta del Trabajo', 5, 1), fix('Asunción', 8, 15), fix('Fiesta Nacional', 10, 12), fix('Todos los Santos', 11, 1), fix('Día de la Constitución', 12, 6), fix('Inmaculada Concepción', 12, 8), fix('Navidad', 12, 25)],
  PT: [fix('Ano Novo', 1, 1), est('Sexta-Feira Santa', -2), est('Páscoa', 0), fix('Dia da Liberdade', 4, 25), fix('Dia do Trabalhador', 5, 1), est('Corpo de Deus', 60), fix('Dia de Portugal', 6, 10), fix('Assunção', 8, 15), fix('Implantação da República', 10, 5), fix('Todos os Santos', 11, 1), fix('Restauração da Independência', 12, 1), fix('Imaculada Conceição', 12, 8), fix('Natal', 12, 25)],
  IT: [fix('Capodanno', 1, 1), fix('Epifania', 1, 6), est('Pasqua', 0), est('Lunedì dell’Angelo', 1), fix('Festa della Liberazione', 4, 25), fix('Festa del Lavoro', 5, 1), fix('Festa della Repubblica', 6, 2), fix('Ferragosto', 8, 15), ['San Francesco d’Assisi', (y) => (y >= 2026 ? toDay(y, 10, 4) : [])], fix('Ognissanti', 11, 1), fix('Immacolata Concezione', 12, 8), fix('Natale', 12, 25), fix('Santo Stefano', 12, 26)],
  PL: [fix('Nowy Rok', 1, 1), fix('Trzech Króli', 1, 6), est('Wielkanoc', 0), est('Poniedziałek Wielkanocny', 1), fix('Święto Pracy', 5, 1), fix('Święto Konstytucji 3 Maja', 5, 3), est('Zielone Świątki', 49), est('Boże Ciało', 60), fix('Wniebowzięcie NMP', 8, 15), fix('Wszystkich Świętych', 11, 1), fix('Święto Niepodległości', 11, 11), ['Wigilia', (y) => (y >= 2025 ? toDay(y, 12, 24) : [])], fix('Boże Narodzenie', 12, 25), fix('Drugi dzień Bożego Narodzenia', 12, 26)],
  AU: [...withSub('New Year’s Day', 1, 1, monday), ['Australia Day', (y) => monday(toDay(y, 1, 26))], est('Good Friday', -2), est('Easter Saturday', -1), est('Easter Sunday', 0), est('Easter Monday', 1), fix('Anzac Day', 4, 25), ...withSub('Christmas Day', 12, 25, pair), ...withSub('Boxing Day', 12, 26, pair)],
  NZ: [...withSub('New Year’s Day', 1, 1, pair), ...withSub('Day after New Year’s Day', 1, 2, pair), ...withSub('Waitangi Day', 2, 6, monday), est('Good Friday', -2), est('Easter Monday', 1), ...withSub('Anzac Day', 4, 25, monday), ['King’s Birthday', (y) => nth(y, 6, MON, 1)], ['Matariki', (y) => { const m = MATARIKI[y - 2024]; return m ? toDay(y, +m.slice(0, 2), +m.slice(2)) : []; }], ['Labour Day', (y) => nth(y, 10, MON, 4)], ...withSub('Christmas Day', 12, 25, pair), ...withSub('Boxing Day', 12, 26, pair)],
};

export const HOLIDAY_COUNTRIES: [string, string][] = [
  ['AU', 'Australia'], ['AT', 'Austria'], ['BE', 'Belgium'], ['CA', 'Canada'], ['DK', 'Denmark'], ['FI', 'Finland'], ['FR', 'France'], ['DE', 'Germany'],
  ['IS', 'Iceland'], ['IE', 'Ireland'], ['IT', 'Italy'], ['NL', 'Netherlands'], ['NZ', 'New Zealand'], ['NO', 'Norway'], ['PL', 'Poland'], ['PT', 'Portugal'],
  ['ES', 'Spain'], ['SE', 'Sweden'], ['GB', 'United Kingdom'], ['US', 'United States'],
];

const cache = new Map<string, Map<Day, string>>();

export function holidaysIn(country: string, year: number): Map<Day, string> {
  const key = country + year;
  let out = cache.get(key);
  if (!out) {
    out = new Map();
    for (const [name, at] of RULES[country] ?? [])
      for (const d of [at(year)].flat()) {
        const was = out.get(d);
        out.set(d, was ? `${was} · ${name}` : name);
      }
    cache.set(key, out);
  }
  return out;
}

export const holidayOn = (country: string, d: Day): string | undefined => (country ? holidaysIn(country, fromDay(d).y).get(d) : undefined);
