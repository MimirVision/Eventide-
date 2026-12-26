/** The app in more than one language: that nothing is missing from a book, and that it reads as it should. */
import { afterEach, describe, expect, it } from 'vitest';
import { moonName } from '../src/core/astro.ts';
import { toDay } from '../src/core/cal.ts';
import { andList, many, Names, relativeDay, span } from '../src/core/locale.ts';
import { PARTS } from '../src/core/merge.ts';
import { NB } from '../src/core/nb.ts';
import { describeRule, EVERY, everySo, NTH } from '../src/core/nlp.ts';
import { parseRule } from '../src/core/rrule.ts';
import { DEFAULT_MIX, mixedTheme, THEMES } from '../src/core/theme.ts';
import { CITIES, SKY_NAME } from '../src/core/weather.ts';
import { heard, lang, langOf, tr, trx } from '../src/core/words.ts';
import { keysIn } from './keys.ts';

/** What is looked up by way of a table. */
const TABLES = [
  ...THEMES.flatMap((t) => [t.name, t.group]),
  mixedTheme(DEFAULT_MIX).name,
  ...Object.values(SKY_NAME),
  ...Array.from({ length: 8 }, (_, i) => moonName(i / 8)),
  ...Object.values(EVERY).flat(),
  ...NTH.filter(Boolean),
  ...PARTS.map((p) => `${p}¦of an event`),
  // Most cities are called the same in every language.
  ...Object.entries(CITIES).flatMap(([tz, [name]]) => [name, tz.split('/')[0]]).filter((x) => NB[x]),
  'Apple\'s calendar server', 'The calendar server', 'the calendar server',
];
const found = keysIn().filter((f) => f.key !== 'denied'); // is turned into something better before anybody sees it
const holes = (s: string) => [...s.matchAll(/\{(\d)\}/g)].map((m) => m[1]).sort().join('');

afterEach(() => {
  lang.value = 'en';
});

describe('the Norwegian book', () => {
  it('has everything the app can say', () => {
    expect(found.length).toBeGreaterThan(800);
    expect([...found, ...TABLES.map((key) => ({ key, at: 'a table' }))].filter((f) => NB[f.key] === undefined).map((f) => `${f.at}  ${f.key}`)).toEqual([]);
  });
  it('has nothing the app never says', () => {
    const used = new Set([...found.map((f) => f.key), ...TABLES]);
    expect(Object.keys(NB).filter((k) => !used.has(k))).toEqual([]);
  });
  it('leaves room for the same things as the English', () => {
    expect(Object.entries(NB).filter(([k, v]) => holes(k) !== holes(v)).map(([k, v]) => `${k} → ${v}`)).toEqual([]);
  });
  it('is written the Norwegian way', () => {
    // No English quotation marks, no mark for the context, and no space or full stop that the English does not have either.
    const end = (s: string) => /[.?:]$/.exec(s.replace(/¦.*$/, ''))?.[0] ?? '';
    const odd = Object.entries(NB).filter(([k, v]) => /[“”‘¦]|\s\s|^\s|\s$/.test(v) || end(k) !== end(v));
    expect(odd.map(([k, v]) => `${k} → ${v}`)).toEqual([]);
  });
});

describe('sentences', () => {
  it('are said in the language chosen', () => {
    expect(tr`Leave by ${'14:00'}.`).toBe('Leave by 14:00.');
    lang.value = 'nb';
    expect(tr`Leave by ${'14:00'}.`).toBe('Dra senest kl. 14:00.');
    expect(tr`Set¦of calendars`).toBe('Utvalg');
    expect(tr`Something nobody ever wrote down`).toBe('Something nobody ever wrote down');
  });
  it('keep what is no text in them', () => {
    const link = { a: 1 };
    lang.value = 'nb';
    expect(trx`Open ${link} and choose ${'x'}.`).toEqual(['Åpne ', link, ' og velg ', 'x', '.']);
  });
  it('do not end twice', () => {
    lang.value = 'nb';
    expect(tr`Last read ${'3. jan.'}.`).toBe('Sist lest 3. jan.');
  });
  it('tell singular from plural', () => {
    lang.value = 'nb';
    expect([many(1, 'calendar'), many(3, 'calendar'), many(1, 'entry', 'entries'), many(2, 'week')]).toEqual(['1 kalender', '3 kalendere', '1 hendelse', '2 uker']);
    expect([andList(['mandag', 'tirsdag', 'fredag']), span(135), span(1500)]).toEqual(['mandag, tirsdag og fredag', '2 t 15 min', '1 dag 1 t']);
    const t = toDay(2026, 12, 24);
    expect([0, 1, -1, 3, -3, 21, -90].map((n) => relativeDay(t + n, t))).toEqual(['I dag', 'I morgen', 'I går', 'Om 3 dager', 'For 3 dager siden', 'Om 3 uker', 'For 3 måneder siden']);
  });
  it('put a repeat into words', () => {
    lang.value = 'nb';
    const n = new Names('nb-NO', false);
    const say = (r: string, last = '') => describeRule(parseRule(r)!, (i, w) => n.wd(i, w), last);
    expect(say('FREQ=DAILY')).toBe('Hver dag');
    expect(say('FREQ=WEEKLY;INTERVAL=2;BYDAY=TH')).toBe('Annenhver torsdag');
    expect(say('FREQ=WEEKLY;INTERVAL=3;BYDAY=TH')).toBe('Hver 3. uke, torsdag');
    expect(say('FREQ=WEEKLY;BYDAY=MO,WE')).toBe('Hver mandag og onsdag');
    expect(say('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')).toBe('Alle hverdager');
    expect(say('FREQ=MONTHLY;BYDAY=1MO')).toBe('Hver måned, første mandag');
    expect(say('FREQ=MONTHLY;BYDAY=-1FR')).toBe('Hver måned, siste fredag');
    expect(say('FREQ=MONTHLY;BYMONTHDAY=27')).toBe('Hver måned den 27.');
    expect(say('FREQ=MONTHLY;BYMONTHDAY=-1')).toBe('Hver måned den siste dagen');
    expect(say('FREQ=YEARLY;INTERVAL=4;COUNT=3')).toBe('Hvert 4. år, 3 ganger');
    expect(say('FREQ=WEEKLY;BYDAY=TU', '3. mars')).toBe('Hver tirsdag, til 3. mars');
    expect([everySo(1, 'week'), everySo(2, 'month'), everySo(3, 'week')]).toEqual(['hver uke', 'annenhver måned', 'hver 3. uke']);
  });
});

describe('what was said elsewhere', () => {
  it('is understood and said again', () => {
    expect(heard('That link did not answer.')).toBe('That link did not answer.');
    lang.value = 'nb';
    expect(heard('That link did not answer.')).toBe('Lenken svarte ikke.');
    expect(heard('That link answered with an error (404).')).toBe('Lenken svarte med en feil (404).');
    expect(heard('Apple\'s calendar server did not answer in time. Try again in a minute.')).toBe('Kalenderserveren til Apple svarte ikke i tide. Prøv igjen om et minutt.');
    expect(heard('Your server could not reach the calendar server. Try again in a minute.')).toBe('Serveren din fikk ikke kontakt med kalenderserveren. Prøv igjen om et minutt.');
    expect(heard('Something new from a newer server.')).toBe('Something new from a newer server.');
  });
});

it('Norwegian is what a Norwegian device speaks', () => {
  expect(['nb-NO', 'nn-NO', 'no', 'nb', 'en-GB', 'da-DK', 'nl-NL', 'noX'].map(langOf)).toEqual(['nb', 'nb', 'nb', 'nb', 'en', 'en', 'en', 'en']);
});
