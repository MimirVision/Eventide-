/** What people really type, language by language. */
import { describe, expect, it } from 'vitest';
import { fromDay, toDay } from '../src/core/cal.ts';
import { parseQuick, type ParseContext } from '../src/core/nlp.ts';
import { formatRule } from '../src/core/rrule.ts';

// Wednesday 23 December 2026, 11:35
const base: ParseContext = { today: toDay(2026, 12, 23), now: 695, locale: 'en-GB', region: 'GB', holidays: 'GB', dayFirst: true, h12: false, calendars: ['Family', 'Work', 'Personal'] };
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const dt = (d: number) => {
  const f = fromDay(d);
  return `${f.d}.${f.m}.${f.y}`;
};
const read = (s: string, c: Partial<ParseContext> = {}): string => {
  const p = parseQuick(s, { ...base, ...c });
  return [
    p.title || '–',
    p.day !== null && dt(p.day) + (p.endDay !== null ? `–${dt(p.endDay)}` : ''),
    p.more > 0 && `+${p.more} days`,
    p.start !== null ? hm(p.start) + (p.end !== null ? `–${hm(p.end)}` : '') : p.length ? `${p.length} min` : p.whole && 'all day',
    p.place && `at ${p.place}`,
    p.url && `<${p.url}>`,
    p.calendar && `in ${p.calendar}`,
    p.rule && formatRule(p.rule).replace('FREQ=', ''),
    p.until !== null && `until ${dt(p.until)}`,
    p.alert !== null && `alert ${p.alert}`,
    p.todo && 'to-do',
  ]
    .filter(Boolean)
    .join(', ');
};

const sets: [string, Partial<ParseContext>, [string, string][]][] = [
  ['English', {}, [
    ['Meeting 10-11 tomorrow', 'Meeting, 24.12.2026, 10:00–11:00'],
    ['Standup 9-9.15 tomorrow', 'Standup, 24.12.2026, 9:00–9:15'],
    ['Meeting 3pm-4:30', 'Meeting, 23.12.2026, 15:00–16:30'],
    ['Dentist tomorrow 9.30', 'Dentist, 24.12.2026, 9:30'],
    ['Flight to Oslo 28 Dec 0640', 'Flight to Oslo, 28.12.2026, 6:40'],
    ['Wake up at 5', 'Wake up, 24.12.2026, 5:00'],
    ['Pick up kids at quarter to four', 'Pick up kids, 23.12.2026, 15:45'],
    ['Lunch 12ish', 'Lunch, 23.12.2026, 12:00'],
    ['Appointment 14h30', 'Appointment, 23.12.2026, 14:30'],
    ['Garden 1.5 hours saturday', 'Garden, 26.12.2026, 90 min'],
    ['Garden 1/2 hour', 'Garden, 30 min'],
    ['Swimming sat 11', 'Swimming, 26.12.2026, 11:00'],
    ['Sat nav update', 'Sat nav update'],
    ['Buy sun cream', 'Buy sun cream'],
    ['Party friday 20 - 02', 'Party, 25.12.2026, 20:00–26:00'],
    ['Night shift 22-06', 'Night shift, 23.12.2026, 22:00–30:00'],
    ['Party friday 8pm to midnight', 'Party, 25.12.2026, 20:00–24:00'],
    ['Work until 5', 'Work, 23.12.2026, 11:35–17:00'],
    ['Kids at daycare until 16:00 friday', 'Kids, 25.12.2026, 9:00–16:00, at daycare'],
    ['Move the meeting to 3pm', 'Move the meeting, 23.12.2026, 15:00'],
    ['Midnight mass 24 dec', 'Midnight mass, 25.12.2026, 0:00'],
    ['Monday 10am - noon review', 'Review, 28.12.2026, 10:00–12:00'],
    ["12 o'clock lunch", 'Lunch, 23.12.2026, 12:00'],
    ['Holiday 1.7-14.7', 'Holiday, 1.7.2027–14.7.2027'],
    ['Holiday 1st - 14th of July 2027', 'Holiday, 1.7.2027–14.7.2027'],
    ['Holiday week 28', 'Holiday, 12.7.2027–18.7.2027'],
    ['Cabin for three days', 'Cabin, +2 days'],
    ['Cabin friday 16:00 to sunday 15:00', 'Cabin, 25.12.2026, 16:00–63:00'],
    ['Friday the 8th dentist', 'Dentist, 8.1.2027'],
    ['Dinner monday next week', 'Dinner, 28.12.2026'],
    ['Friday in two weeks lunch', 'Lunch, 8.1.2027'],
    ['Lunch good friday', 'Lunch, 26.3.2027'],
    ['New Year’s Eve party 31 dec 8pm', 'New Year’s Eve party, 31.12.2026, 20:00'],
    ['Leave 1 hour before concert friday', 'Leave 1 hour before concert, 25.12.2026'],
    ['Remind me to call Anna tomorrow at 5', 'Call Anna, 24.12.2026, 17:00, alert 0'],
    ['Remind me to buy milk', 'Buy milk, alert 0, to-do'],
    ['Read “Friday Night Lights” sunday', 'Read “Friday Night Lights”, 27.12.2026'],
    ['Conference all day tomorrow', 'Conference, 24.12.2026, all day'],
    ['Choir every Thursday at 7 until 17 June', 'Choir, 24.12.2026, 7:00, WEEKLY;BYDAY=TH, until 17.6.2027'],
    ['Yoga every tuesday for 10 weeks', 'Yoga, 29.12.2026, WEEKLY;COUNT=10;BYDAY=TU'],
    ['Swimming every saturday 10:00 10 times', 'Swimming, 26.12.2026, 10:00, WEEKLY;COUNT=10;BYDAY=SA'],
    ['Book club first tuesday of every month 19:00', 'Book club, 5.1.2027, 19:00, MONTHLY;BYDAY=1TU'],
    ['Pay rent on the 1st every month', 'Pay rent, 1.1.2027, MONTHLY'],
    ['Work 9-17 mon-fri', 'Work, 28.12.2026, 9:00–17:00, DAILY, until 1.1.2027'],
    ['Yoga sat & sun', 'Yoga, 26.12.2026, WEEKLY;COUNT=2;BYDAY=SA,SU'],
    ['Weekly review', 'Weekly review, WEEKLY'],
    ['Mia’s birthday 5 May', 'Mia’s birthday, 5.5.2027, YEARLY'],
    ['Birthday party Saturday 3pm', 'Birthday party, 26.12.2026, 15:00'],
    ['Pay rent on the last day of the month', 'Pay rent, 31.12.2026, MONTHLY;BYMONTHDAY=-1'],
    ['Party new years eve 20:00', 'Party, 31.12.2026, 20:00'],
    ['Brunch easter sunday', 'Brunch, 28.3.2027'],
    ['Easter egg hunt', 'Easter egg hunt, 28.3.2027'],
    ['Easter shopping friday', 'Easter shopping, 25.12.2026'],
    ['Lunch good friday', 'Lunch, 26.3.2027'],
    ['Ash wednesday service 18:00', 'Ash wednesday service, 10.2.2027, 18:00'],
    ['1/2 day off friday', '1/2 day off, 25.12.2026'],
    ['1/2 marathon sunday 10:00', '1/2 marathon, 27.12.2026, 10:00'],
    ['Dentist 1/2', 'Dentist, 1.2.2027'],
    ['Call https://zoom.us/j/12345678 tomorrow at 10', 'Call, 24.12.2026, 10:00, <https://zoom.us/j/12345678>'],
    ['Talk (https://ex.com/2026/12/24/party?at=9:30) friday 10', 'Talk, 25.12.2026, 10:00, <https://ex.com/2026/12/24/party?at=9:30>'],
    ['Call with Ann at https://zoom.us/j/12345678 friday 10', 'Call with Ann, 25.12.2026, 10:00, <https://zoom.us/j/12345678>'],
    ['https://www.ex.com/a/b tomorrow 9', 'ex.com, 24.12.2026, 9:00, <https://www.ex.com/a/b>'],
  ]],
  ['Norwegian', { locale: 'nb-NO', region: 'NO', holidays: 'NO' }, [
    ['Middag med Tor fredag kl 18', 'Middag med Tor, 25.12.2026, 18:00'],
    ['Tannlege torsdag 10.15', 'Tannlege, 24.12.2026, 10:15'],
    ['Møte halv tre i morgen', 'Møte, 24.12.2026, 14:30'],
    ['Kvart på ni barnehage', 'Barnehage, 24.12.2026, 8:45'],
    ['Husleie den 1. i hver måned', 'Husleie, 1.1.2027, MONTHLY'],
    ['Bokklubb hver andre uke på tirsdag', 'Bokklubb, 29.12.2026, WEEKLY;INTERVAL=2;BYDAY=TU'],
    ['Trening hver tirsdag og torsdag 18-19 til 17. juni', 'Trening, 24.12.2026, 18:00–19:00, WEEKLY;BYDAY=TU,TH, until 17.6.2027'],
    ['Ferie uke 28', 'Ferie, 12.7.2027–18.7.2027'],
    ['Hytta fredag til søndag', 'Hytta, 25.12.2026–27.12.2026'],
    ['Møte mandag neste uke', 'Møte, 28.12.2026'],
    ['Middag julaften kl 17', 'Middag, 24.12.2026, 17:00'],
    ['Lunsj andre påskedag kl 13', 'Lunsj, 29.3.2027, 13:00'],
    ['Minn meg på å ringe Anna fredag', 'Ringe Anna, 25.12.2026, alert 0, to-do'],
    ['Bursdag Mia 5. mai', 'Bursdag Mia, 5.5.2027, YEARLY'],
    ['Møte om 2 timer', 'Møte, 23.12.2026, 13:35'],
    ['Foreldresamtale 1/2 time torsdag 15:00', 'Foreldresamtale, 24.12.2026, 15:00–15:30'],
    ['Kjøpe t-skjorte lørdag', 'Kjøpe t-skjorte, 26.12.2026'],
    ['Fri fredag', 'Fri, 25.12.2026'],
    ['Skolen har fri i morgen', 'Skolen har fri, 24.12.2026'],
    ['Fri 27. des til 3. jan', 'Fri, 27.12.2026–3.1.2027'],
    ['1/2 dag fri fredag', '1/2 dag fri, 25.12.2026'],
    ['Selskap 2. juledag 17', 'Selskap, 26.12.2026, 17:00'],
    ['Lunsj 1. påskedag', 'Lunsj, 28.3.2027'],
    ['Betale husleie siste dag i måneden', 'Betale husleie, 31.12.2026, MONTHLY;BYMONTHDAY=-1'],
  ]],
  ['An English phone in Norway', { locale: 'en-GB', region: 'NO', holidays: 'NO' }, [
    ['Dinner fredag kl 19', 'Dinner, 25.12.2026, 19:00'],
    ['Dentist at 10 tomorrow', 'Dentist, 24.12.2026, 10:00'],
    ['Dinner with Tor tomorrow at 7', 'Dinner with Tor, 24.12.2026, 19:00'],
    ['Middag i morgen 18-20', 'Middag, 24.12.2026, 18:00–20:00'],
    ['Dugnad lørdag 10.00', 'Dugnad, 26.12.2026, 10:00'],
    ['Har fri i morgen', 'Har fri, 24.12.2026'],
    ['Fri fredag', 'Fri, 25.12.2026'],
    ['Dentist fri at 9', 'Dentist, 25.12.2026, 9:00'],
    ['Fri dinner with Ann 19:00', 'Dinner with Ann, 25.12.2026, 19:00'],
  ]],
  ['Danish', { locale: 'da-DK', region: 'DK', holidays: 'DK' }, [
    ['Middag i aften kl 19', 'Middag, 23.12.2026, 19:00'],
    ['Møde halv ti på mandag', 'Møde, 28.12.2026, 9:30'],
    ['Ferie uge 28', 'Ferie, 12.7.2027–18.7.2027'],
    ['Tandlæge i overmorgen kl. 9.30', 'Tandlæge, 25.12.2026, 9:30'],
  ]],
  ['Swedish', { locale: 'sv-SE', region: 'SE', holidays: 'SE' }, [
    ['Middag med Eva på lördag kl 19', 'Middag med Eva, 26.12.2026, 19:00'],
    ['Möte imorgon 9-10', 'Möte, 24.12.2026, 9:00–10:00'],
    ['Städa varannan fredag', 'Städa, 25.12.2026, WEEKLY;INTERVAL=2;BYDAY=FR'],
    ['Tandläkare den 14 januari kl 10.15', 'Tandläkare, 14.1.2027, 10:15'],
    ['Hyra sista dagen i månaden', 'Hyra, 31.12.2026, MONTHLY;BYMONTHDAY=-1'],
  ]],
  ['German', { locale: 'de-DE', region: 'DE', holidays: 'DE' }, [
    ['Zahnarzt morgen um 9', 'Zahnarzt, 24.12.2026, 9:00'],
    ['Abendessen mit Anna am Freitag um 19 Uhr', 'Abendessen mit Anna, 25.12.2026, 19:00'],
    ['Besprechung halb drei', 'Besprechung, 23.12.2026, 14:30'],
    ['Chor jeden Dienstag 18:00-20:00 bis 17. Juni', 'Chor, 29.12.2026, 18:00–20:00, WEEKLY;BYDAY=TU, until 17.6.2027'],
    ['Urlaub vom 1.7. bis 14.7.', 'Urlaub, 1.7.2027–14.7.2027'],
    ['Müll alle zwei Wochen am Mittwoch', 'Müll, 23.12.2026, WEEKLY;INTERVAL=2;BYDAY=WE'],
    ['Miete am 1. jedes Monats', 'Miete, 1.1.2027, MONTHLY'],
  ]],
  ['Dutch', { locale: 'nl-NL', region: 'NL', holidays: 'NL' }, [
    ['Tandarts morgen om 9:30', 'Tandarts, 24.12.2026, 9:30'],
    ['Eten met Jan vrijdag om 19:00', 'Eten met Jan, 25.12.2026, 19:00'],
    ['Sporten elke dinsdag om half acht', 'Sporten, 29.12.2026, 7:30, WEEKLY;BYDAY=TU'],
  ]],
  ['French', { locale: 'fr-FR', region: 'FR', holidays: 'FR' }, [
    ['Dîner avec Marie vendredi à 20h', 'Dîner avec Marie, 25.12.2026, 20:00'],
    ['Dentiste demain à 9h30', 'Dentiste, 24.12.2026, 9:30'],
    ['Yoga tous les mardis à 18h', 'Yoga, 29.12.2026, 18:00, WEEKLY;BYDAY=TU'],
    ['Vacances du 1er au 14 juillet', 'Vacances, 1.7.2027–14.7.2027'],
    ['Appeler mon père demain', 'Appeler mon père, 24.12.2026'],
    ['Anniversaire de mon père', 'Anniversaire de mon père'],
  ]],
  ['Spanish', { locale: 'es-ES', region: 'ES', holidays: 'ES' }, [
    ['Cena con Ana el viernes a las 21', 'Cena con Ana, 25.12.2026, 21:00'],
    ['Dentista mañana a las 9:30', 'Dentista, 24.12.2026, 9:30'],
    ['Yoga todos los martes a las 18:00', 'Yoga, 29.12.2026, 18:00, WEEKLY;BYDAY=TU'],
    ['Vacaciones del 1 al 14 de julio', 'Vacaciones, 1.7.2027–14.7.2027'],
  ]],
  ['Italian', { locale: 'it-IT', region: 'IT', holidays: 'IT' }, [
    ['Cena con Marta venerdì alle 20', 'Cena con Marta, 25.12.2026, 20:00'],
    ['Dentista domani alle 9:30', 'Dentista, 24.12.2026, 9:30'],
  ]],
  ['American English', { locale: 'en-US', region: 'US', holidays: 'US', dayFirst: false, h12: true }, [
    ['Dentist 1/14 at 9:30', 'Dentist, 14.1.2027, 9:30'],
    ['Lunch jan 8 noon', 'Lunch, 8.1.2027, 12:00'],
    ['Party 7/4 5pm', 'Party, 4.7.2027, 17:00'],
    ['Dinner thanksgiving 4pm', 'Dinner, 25.11.2027, 16:00'],
  ]],
];

for (const [name, where, phrases] of sets)
  describe(name, () => {
    for (const [input, want] of phrases) it(input, () => expect(read(input, where)).toBe(want));
  });

describe('quick entry, by hand', () => {
  it('gives back what was only a name', () => {
    expect(read('Lunch at The Red Lion friday')).toBe('Lunch, 25.12.2026, at The Red Lion');
    expect(read('Lunch at The Red Lion friday', { words: ['at The Red Lion'] })).toBe('Lunch at The Red Lion, 25.12.2026');
  });
  it('leaves a link where it was', () => {
    const s = 'Read https://ex.com/2026/12/24 friday';
    expect(read(s)).toBe('Read, 25.12.2026, <https://ex.com/2026/12/24>');
    expect(read(s, { words: ['https://ex.com/2026/12/24'] })).toBe('Read https://ex.com/2026/12/24, 25.12.2026');
  });
  it('keeps up with typing', () => {
    const s = 'Dinner with Maya and her two brothers at Trattoria Uno every second friday from 8 january 19:00-21:30 until 30 june remind me 1 hour before';
    parseQuick(s, base);
    const t = performance.now();
    for (let i = 1; i <= s.length; i++) parseQuick(s.slice(0, i), base);
    expect((performance.now() - t) / s.length).toBeLessThan(12); // about 1 ms on a slow laptop
  });
});
