import { describe, expect, it } from 'vitest';
import { fromDay, toDay } from '../src/core/cal.ts';
import { describeRule, parseQuick, type ParseContext } from '../src/core/nlp.ts';
import { formatRule } from '../src/core/rrule.ts';

// Tuesday 22 December 2026, 11:30
const ctx: ParseContext = { today: toDay(2026, 12, 22), now: 690, locale: 'en-GB', dayFirst: true, calendars: ['Family', 'Work', 'Personal'] };
const hm = (m: number | null) => (m === null ? '-' : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`);
const dt = (d: number | null) => (d === null ? '-' : `${fromDay(d).y}-${fromDay(d).m}-${fromDay(d).d}`);
const run = (s: string, c: Partial<ParseContext> = {}) => {
  const p = parseQuick(s, { ...ctx, ...c });
  return [p.title, dt(p.day) + (p.endDay ? `..${dt(p.endDay)}` : ''), p.allDay ? 'all day' : `${hm(p.start)}-${hm(p.end)}`, p.place, p.calendar, p.rule && formatRule(p.rule), p.alert].filter((x) => x !== '' && x !== null).join(' | ');
};

const cases: [string, string][] = [
  ['Dinner with Maya at Trattoria Uno friday 7-9pm', 'Dinner with Maya | 2026-12-25 | 19:00-21:00 | Trattoria Uno'],
  ['Lunch with Theo tomorrow at 12', 'Lunch with Theo | 2026-12-23 | 12:00--'],
  ['Dentist 14 jan 08:30 for 45 min /personal', 'Dentist | 2027-1-14 | 8:30-9:15 | Personal'],
  ['Dinner at 7', 'Dinner | 2026-12-22 | 19:00--'],
  ['Dinner at 7. ', 'Dinner | 2026-12-22 | 19:00--'],
  ['Dinner tomorrow at 7…', 'Dinner | 2026-12-23 | 19:00--'],
  ['Dinner with Kim Jr. tomorrow at 7.', 'Dinner with Kim Jr. | 2026-12-23 | 19:00--'],
  ['Tomorrow lunch, cake etc.', 'Lunch, cake etc. | 2026-12-23 | all day'],
  ['Run at 7', 'Run | 2026-12-23 | 7:00--'],
  ['Meeting at 9', 'Meeting | 2026-12-23 | 9:00--'],
  ['Standup every weekday 9:15 for 15 minutes', 'Standup | 2026-12-23 | 9:15-9:30 | FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'],
  ['Choir every tuesday 18:00-20:00 at Town Hall', 'Choir | 2026-12-22 | 18:00-20:00 | Town Hall | FREQ=WEEKLY;BYDAY=TU'],
  ['Book club every first monday 19:00', 'Book club | 2027-1-4 | 19:00-- | FREQ=MONTHLY;BYDAY=1MO'],
  ['Water plants every 3 days', 'Water plants | - | --- | FREQ=DAILY;INTERVAL=3'],
  ['Cabin 27-30 dec', 'Cabin | 2026-12-27..2026-12-30 | all day'],
  ['Skiing 28 dec - 2 jan', 'Skiing | 2026-12-28..2027-1-2 | all day'],
  ['Lisbon jan 12-15', 'Lisbon | 2027-1-12..2027-1-15 | all day'],
  ['Conference friday to sunday', 'Conference | 2026-12-25..2026-12-27 | all day'],
  ['Pick up tree today 16:00 remind me 30 min before', 'Pick up tree | 2026-12-22 | 16:00-- | 30'],
  ['Flight to Rome 3 feb 06:45', 'Flight to Rome | 2027-2-3 | 6:45--'],
  ['Call mum tomorrow morning', 'Call mum | 2026-12-23 | 9:00--'],
  ['Morning coffee with Nora', 'Morning coffee with Nora | - | ---'],
  ['Movie night friday 8pm', 'Movie night | 2026-12-25 | 20:00--'],
  ['Party saturday 9pm until 1am', 'Party | 2026-12-26 | 21:00-25:00'],
  ['Meeting 11-1pm', 'Meeting | 2026-12-23 | 11:00-13:00'],
  ['Payday on the 25th', 'Payday | 2026-12-25 | all day'],
  ['Anna’s birthday 5 march every year', 'Anna’s birthday | 2027-3-5 | all day | FREQ=YEARLY'],
  ['Gym in 2 hours', 'Gym | 2026-12-22 | 13:30--'],
  ['Review 1/2 15:00', 'Review | 2027-2-1 | 15:00--'],
  ['Yoga tonight', 'Yoga | 2026-12-22 | 19:00--'],
  ['Picnic this weekend', 'Picnic | 2026-12-26..2026-12-27 | all day'],
  ['Coffee @ Blue Bottle 15:00', 'Coffee | 2026-12-22 | 15:00-- | Blue Bottle'],
  ['Trip to Bergen for 3 days on 4 january', 'Trip to Bergen | 2027-1-4..2027-1-6 | all day'],
  ['Read chapter 7', 'Read chapter 7 | - | ---'],
  ['May I borrow 2 chairs', 'May I borrow 2 chairs | - | ---'],
  ['Team lunch noon thursday', 'Team lunch | 2026-12-24 | 12:00--'],
  ['Board games tomorrow at 19 in Family', 'Board games | 2026-12-23 | 19:00-- | Family'],
  ['Review friday 10:00 on the work calendar', 'Review | 2026-12-25 | 10:00-- | Work'],
  ['Dentist in personal friday 9:00 at Harbour Street', 'Dentist | 2026-12-25 | 9:00-- | Harbour Street | Personal'],
  ['Pizza friday #fam', 'Pizza | 2026-12-25 | all day | Family'],
  ['Lunch in Family House friday 12:00', 'Lunch in Family House | 2026-12-25 | 12:00--'],
  ['Presentation on work culture friday 12:00', 'Presentation on work culture | 2026-12-25 | 12:00--'],
];

describe('quick entry', () => {
  for (const [input, want] of cases) it(input, () => expect(run(input)).toBe(want));

  it('reads a bare hour range when a word says it is a time', () => {
    expect(run('Workshop next friday from 10 to 12')).toBe('Workshop | 2027-1-1 | 10:00-12:00');
    expect(run('Workshop next friday 10:00-12:00')).toBe('Workshop | 2027-1-1 | 10:00-12:00');
  });
  it('understands month-first dates when the region uses them', () => {
    expect(run('Review 1/2 3pm', { dayFirst: false, locale: 'en-US' })).toBe('Review | 2027-1-2 | 15:00--');
  });
  it('picks up day and month names in other languages from the phone', () => {
    expect(run('Middag fredag kl 18', { locale: 'nb-NO' })).toBe('Middag | 2026-12-25 | 18:00--');
    expect(run('Tannlege i morgen 08:30', { locale: 'nb-NO' })).toBe('Tannlege | 2026-12-23 | 8:30--');
    expect(run('Zahnarzt morgen um 9', { locale: 'de-DE' })).toBe('Zahnarzt | 2026-12-23 | 9:00--');
    expect(run('Déjeuner vendredi 12:30', { locale: 'fr-FR' })).toBe('Déjeuner | 2026-12-25 | 12:30--');
    expect(run('Möte 14 januari 10:00', { locale: 'sv-SE' })).toBe('Möte | 2027-1-14 | 10:00--');
  });
  it('marks to-dos', () => {
    const p = parseQuick('todo buy candles friday', ctx);
    expect([p.todo, p.title, dt(p.day)]).toEqual([true, 'Buy candles', '2026-12-25']);
  });
  it('reports where each part was found, for highlighting', () => {
    const s = 'Dinner at Luigi friday 19:00';
    expect(parseQuick(s, ctx).tokens.map((t) => [t.kind, s.slice(t.from, t.to)])).toEqual([['place', 'at Luigi'], ['date', 'friday'], ['time', '19:00']]);
  });
  it('never throws or returns nonsense on odd input', () => {
    for (const s of ['', ' ', '@', 'at', '99:99', '32 jan', '30 feb', '13/13', '/', '/nope thing', '24:00', '\u0000', '🎂 every', 'a'.repeat(3000)]) {
      const p = parseQuick(s, ctx);
      if (p.start !== null) expect(p.start).toBeLessThan(1440);
    }
  });
  it('describes rules in words', () => {
    const wd = (i: number, w: 'long' | 'short' = 'long') => (w === 'long' ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])[i];
    const say = (s: string) => describeRule(parseQuick(s, ctx).rule!, wd as any);
    expect(say('x every weekday')).toBe('Every weekday');
    expect(say('x every other tuesday')).toBe('Every other Tuesday');
    expect(say('x every first monday')).toBe('Every month on the first Monday');
    expect(say('x every mon, wed and fri')).toBe('Every week on Mon, Wed and Fri');
  });
});
