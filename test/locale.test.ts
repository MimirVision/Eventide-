import { describe, expect, it } from 'vitest';
import { toDay } from '../src/core/cal.ts';
import { detectLocale, distant, homeAfter, Names } from '../src/core/locale.ts';

const DAY = 86_400_000;

describe('where someone lives', () => {
  it('is where the app was first opened', () => {
    expect(homeAfter(null, 'Europe/Oslo', 0)).toEqual({ zone: 'Europe/Oslo' });
  });
  it('does not change on a trip', () => {
    let h = homeAfter(null, 'Europe/Oslo', 0);
    h = homeAfter(h, 'America/New_York', 10 * DAY);
    expect(h.zone).toBe('Europe/Oslo');
    h = homeAfter(h, 'America/New_York', 24 * DAY);
    expect(h.zone).toBe('Europe/Oslo');
    h = homeAfter(h, 'Europe/Oslo', 25 * DAY);
    expect(h).toEqual({ zone: 'Europe/Oslo' });
    // Another trip counts from its own beginning.
    h = homeAfter(h, 'America/New_York', 75 * DAY);
    expect(homeAfter(h, 'America/New_York', 100 * DAY).zone).toBe('Europe/Oslo');
  });
  it('follows someone who has moved', () => {
    const h = homeAfter({ zone: 'Europe/Oslo' }, 'America/New_York', 0);
    expect(homeAfter(h, 'America/New_York', 61 * DAY)).toEqual({ zone: 'America/New_York' });
  });
  it('starts again when the way back leads through a third place', () => {
    let h = homeAfter({ zone: 'Europe/Oslo' }, 'Asia/Tokyo', 0);
    h = homeAfter(h, 'Asia/Dubai', 59 * DAY);
    expect(homeAfter(h, 'Asia/Dubai', 62 * DAY).zone).toBe('Europe/Oslo');
  });
  it('survives a broken entry', () => {
    expect(homeAfter({} as never, 'Europe/Oslo', 0)).toEqual({ zone: 'Europe/Oslo' });
  });
});

describe('habits', () => {
  it('come from the place, not from an English phone', () => {
    const no = detectLocale('en-US', 'Europe/Oslo');
    expect([no.region, no.weekStart, no.h12, no.fahrenheit, no.dayFirst]).toEqual(['NO', 0, false, false, true]);
    const us = detectLocale('en-US', 'America/New_York');
    expect([us.region, us.weekStart, us.h12, us.fahrenheit, us.dayFirst]).toEqual(['US', 6, true, true, false]);
  });
});

describe('from when to when', () => {
  const at = (h: number, m = 0) => h * 60 + m;
  it('is short where there is little room', () => {
    const no = new Names('nb-NO', false);
    expect([no.tight(at(10), at(11, 30)), no.tight(at(22), at(1)), no.tight(at(8), at(20))]).toEqual(['10:00–11:30', '22:00–01:00', '08:00–20:00']);
  });
  it('says am or pm once, and leaves out an end that would need both', () => {
    const us = new Names('en-US', true);
    expect([us.tight(at(10), at(11, 30)), us.tight(at(11), at(13)), us.tight(at(22), at(1)), us.tight(at(8), at(20))]).toEqual(['10–11:30\u202fam', '11–1\u202fpm', '10–1\u202fam', '8\u202fam']);
  });
});

describe('a date', () => {
  const today = toDay(2026, 12, 22);
  const n = new Names('en-GB', false);
  it('that comes next needs no year', () => {
    expect(n.date(toDay(2026, 12, 29), today)).toBe('Tue 29 Dec');
    expect(n.date(toDay(2027, 3, 28), today, 'long')).toBe('Sunday 28 Mar');
    expect(n.date(toDay(2026, 10, 1), today)).toBe('Thu 1 Oct');
  });
  it('has one where another year could be meant', () => {
    expect(n.date(toDay(2027, 12, 21), today)).toBe('Tue, 21 Dec 2027');
    expect(n.date(toDay(2025, 12, 24), today)).toBe('Wed, 24 Dec 2025');
    // In December the tenth of January is the next one, unless it says otherwise.
    expect(distant(toDay(2026, 1, 10), today)).toBe(true);
    expect(distant(toDay(2027, 1, 10), today)).toBe(false);
    // And just after New Year the end of December is the one that was.
    expect(distant(toDay(2026, 12, 29), toDay(2026, 1, 3))).toBe(true);
    expect(distant(toDay(2025, 12, 29), toDay(2026, 1, 3))).toBe(false);
  });
});
