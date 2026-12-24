/** Birthdays from the contacts: what cards look like, and the day that comes round every year. */
import { describe, expect, it } from 'vitest';
import { isoDate, toDay } from '../src/core/cal.ts';
import { asking, bornIn, bornOf, isBorn, yearly } from '../src/core/cards.ts';
import { ageOf, isBirthday, titled, whose } from '../src/core/people.ts';
import { Store } from '../src/core/store.ts';

const card = (...lines: string[]) => ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD', ''].join('\r\n');

describe('a card', () => {
  it.each([
    ['as an iPhone writes it', ['N:Berg;Kari;;;', 'FN:Kari Berg', 'BDAY;value=date:1985-04-12'], 'Kari Berg 1985-04-12'],
    ['without a year', ['N:Lund;Ola;;;', 'FN:Ola Lund', 'BDAY;X-APPLE-OMIT-YEAR=1604;VALUE=date:1604-02-29'], 'Ola Lund 02-29'],
    ['without a year, as newer cards have it', ['FN:Ola Lund', 'BDAY:--0412'], 'Ola Lund 04-12'],
    ['without dashes, or with a time after it', ['FN:Ola Lund', 'BDAY:19790101T120000Z'], 'Ola Lund 1979-01-01'],
    ['with a label in front, and folded', ['FN:Anne-Grete Marie Solb', ' akken', 'item1.BDAY;type=pref:2001-12-', ' 24'], 'Anne-Grete Marie Solbakken 2001-12-24'],
    ['with signs that have to be escaped', ['FN:Berg\\, Kari \\\\ "K"', 'BDAY:1985-04-12'], 'Berg, Kari \\ "K" 1985-04-12'],
    ['with nothing but the parts of the name', ['N:Berg;Kari;Louise;;', 'BDAY:1985-04-12'], 'Kari Louise Berg 1985-04-12'],
    ['of a company', ['FN:', 'N:;;;;', 'ORG:Tide\\; Sons;Sales', 'BDAY:1985-04-12'], 'Tide; Sons 1985-04-12'],
    ['with other dates beside it', ['FN:Kari', 'item2.X-ABDATE;type=pref:2010-06-12', 'item2.X-ABLabel:_$!<Anniversary>!$_', 'BDAY:1985-04-12', 'NOTE:BDAY:1999-01-01'], 'Kari 1985-04-12'],
  ])('%s', (_, lines, out) => {
    const b = bornIn(card(...lines));
    expect(b && `${b.name} ${b.date}`).toBe(out);
    expect(isBorn(b!.date)).toBe(true);
  });
  it.each([[['FN:Kari']], [['BDAY:1985-04-12']], [['FN:Kari', 'BDAY:soon']], [['FN:Kari', 'BDAY:1985-13-12']], [['FN:Kari', 'BDAY:1985-02-30']], [['FN:Kari', 'BDAY:']]])('no birthday in %j', (lines) => {
    expect(bornIn(card(...lines))).toBeNull();
  });
  it('is there once, however many address books it is in', () => {
    const list = bornOf([card('FN:Ola', 'BDAY:--0412'), card('FN:Kari', 'BDAY:1985-01-02'), card('FN:Ola', 'BDAY:1980-04-12'), card('FN:Kari', 'BDAY:1985-01-02'), card('FN:Nobody')]);
    expect(list).toEqual([{ name: 'Kari', date: '1985-01-02' }, { name: 'Ola', date: '1980-04-12' }]);
  });
  it('is asked for by addresses that may hold any sign', () => {
    expect(asking.some(['/a&b/<c>.vcf'])).toContain('<d:href>/a&amp;b/&lt;c></d:href>'.replace('c></d', 'c>.vcf</d'));
  });
});

describe('the day itself', () => {
  const shelf = (...list: [string, string][]) => {
    const s = new Store();
    s.reset([{ id: 'contacts', name: '', color: '#888888', source: 'birthdays', readOnly: true, shared: false, order: 1 }], list.map(([t, d]) => yearly('contacts', t, d)));
    return s;
  };
  it('comes round every year, with the age where that is known', () => {
    const s = shelf(['Kari’s birthday', '1985-04-12'], ['Bursdag Ola', '04-12']);
    const day = s.day(toDay(2027, 4, 12));
    expect(day.map((o) => titled(s, o)).sort()).toEqual(['Bursdag Ola', 'Kari’s birthday, 42']);
    expect(day.map((o) => whose(o.ev.title)).sort()).toEqual(['Kari', 'Ola']);
    expect(day.every((o) => isBirthday(s, o) && o.allDay && o.ev.free)).toBe(true);
    expect(s.day(toDay(2027, 4, 13))).toEqual([]);
  });
  it('is on the last of February for whoever was born on the 29th', () => {
    const s = shelf(['Leap', '2000-02-29']);
    const days = s.range(toDay(2026, 1, 1), toDay(2029, 1, 1));
    expect(days.map((o) => `${isoDate(o.day)} ${ageOf(s, o)}`)).toEqual(['2026-02-28 26', '2027-02-28 27', '2028-02-29 28']);
  });
  it('has no age on the day of birth itself', () => {
    const s = shelf(['New', '2027-04-12']);
    expect(titled(s, s.day(toDay(2027, 4, 12))[0])).toBe('New');
    expect(titled(s, s.day(toDay(2028, 4, 12))[0])).toBe('New, 1');
  });
});
