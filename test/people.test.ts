import { describe, expect, it } from 'vitest';
import { DAY_MS, toDay } from '../src/core/cal.ts';
import { contrast, hexToRgb, inkOn } from '../src/core/color.ts';
import { createIcs, setHomeZone } from '../src/core/event.ts';
import { finder, lettersOf, suggestFamily, whose } from '../src/core/people.ts';
import { parseRule } from '../src/core/rrule.ts';
import { Store } from '../src/core/store.ts';
import { zoneFor } from '../src/core/tz.ts';
import { COLORS } from '../src/data/library.ts';

describe('letters for the family', () => {
  it('are one letter where that is enough, and two that differ where it is not', () => {
    expect(lettersOf(['Emma', 'Jonas'])).toEqual(['E', 'J']);
    expect(lettersOf(['Emma', 'Emil', 'Jonas'])).toEqual(['Em', 'Ei', 'J']);
    expect(new Set(lettersOf(['Emma', 'Emil', 'Ella'])).size).toBe(3);
    expect(lettersOf(['åse', 'Øyvind'])).toEqual(['Å', 'Ø']);
    expect(lettersOf(['Ida', 'ida'])).toHaveLength(2);
  });
  it('are found wherever the name stands, and nowhere else', () => {
    const who = finder(['Emma', 'Jonas']);
    expect(who('Fotballtrening Emma')).toEqual(['E']);
    expect(who('Tannlege: jonas')).toEqual(['J']);
    expect(who('Emmas bursdag')).toEqual(['E']);
    expect(who('Jonas’ korps')).toEqual(['J']);
    expect(who('Hente Jonas og Emma')).toEqual(['J', 'E']);
    expect(who('Emmanuel kommer')).toEqual([]);
    expect(who('Middag')).toEqual([]);
  });
  it('take a word for a name only with its capital', () => {
    const who = finder(['Dag', 'Liv']);
    expect(who('Første dag på skolen')).toEqual([]);
    expect(who('Tannlege Dag')).toEqual(['D']);
  });
  it('are left out when it is about everybody', () => {
    expect(finder(['Emma', 'Jonas'])('Emma og Jonas')).toEqual(['E', 'J']);
    expect(finder(['Emma', 'Jonas', 'Ola'])('Emma, Jonas og Ola til tannlegen')).toEqual([]);
  });
  it('can be read on every colour a calendar may have', () => {
    for (const c of [...COLORS, '#34AADC', '#FF2968', '#CC73E1', '#1D3B6F', '#000000', '#ffffff']) expect(contrast(hexToRgb(inkOn(c)), hexToRgb(c)), c).toBeGreaterThan(4.5);
  });
});

describe('who seems to live here', () => {
  const zone = zoneFor('Europe/Oslo')!;
  const today = toDay(2026, 12, 24);
  const withTitles = (list: [string, number, string?, string?][]) => {
    setHomeZone('Europe/Oslo');
    const s = new Store();
    s.zone = zone;
    s.reset(
      [{ id: 'a', name: 'Familien', color: '#34aadc', source: 'icloud', readOnly: false, shared: true, order: 0 }],
      list.map(([title, off, rule, place], i) => {
        const start = (today + off) * DAY_MS + 17 * 3_600_000;
        return { calId: 'a', href: `/a/${i}.ics`, ics: createIcs({ title, calId: 'a', allDay: false, tz: 'Europe/Oslo', start, end: start + 3_600_000, place: place ?? '', geo: null, notes: '', url: '', alarms: [], travel: 0, rule: rule ? parseRule(rule) : null }, 0, `t${i}`).ics };
      }),
    );
    return s;
  };
  it('is worked out from names that stand by themselves and come back', () => {
    const s = withTitles([
      ['Fotballtrening Emma', -60, 'FREQ=WEEKLY'], ['Korps Jonas', -58, 'FREQ=WEEKLY'], ['Tannlege Jonas', 14], ['Emma på besøk', 3],
      ['Middag med Kari', 1], ['Middag med Kari', 8], ['Møte Per Hansen', 2], ['Kamp Per Hansen', 5], ['Tur til Bergen', 4], ['Reise til Bergen', 40],
      ['Handle mat', 6], ['Handle gaver', 7], ['Møte Trysil', 9, undefined, 'Trysil'], ['Helg Trysil', 19, undefined, 'Trysil'], ['Kino Oslo', 12],
    ]);
    expect(suggestFamily(s, [], today).sort()).toEqual(['Emma', 'Jonas']);
    expect(suggestFamily(s, ['emma'], today)).toEqual(['Jonas']);
  });
  it('is nobody in an empty calendar', () => {
    expect(suggestFamily(withTitles([]), [], today)).toEqual([]);
  });
});

describe('whose birthday it is', () => {
  it('is told by the title, however it is written', () => {
    for (const [title, name] of [
      ['Mia’s birthday', 'Mia'], ["James' birthday", 'James'], ['James’s birthday', 'James'], ['Birthday of Mia', 'Mia'],
      ['Mayas bursdag', 'Maya'], ['Mormors bursdag', 'Mormor'], ['Bursdag mormor', 'mormor'], ['Bursdagen til Maya', 'Maya'], ['Kari Nordmanns fødselsdag', 'Kari Nordmann'],
      ['Annas födelsedag', 'Anna'], ['Omas Geburtstag', 'Oma'], ['Geburtstag von Oma', 'Oma'],
    ])
      expect(whose(title), title).toBe(name);
  });
  it('leaves the s to those whose own it is', () => {
    for (const name of ['Jonas', 'Lars', 'Tobias', 'Agnes', 'Mathias', 'Lukas', 'Ole Magnus']) expect([whose(`${name} bursdag`), whose(`${name}' bursdag`)], name).toEqual([name, name]);
  });
  it('is the title as it stands where nobody can be told', () => {
    expect(['Bursdag', 'Maya 10 år', 'Middag'].map(whose)).toEqual(['Bursdag', 'Maya 10 år', 'Middag']);
  });
});
