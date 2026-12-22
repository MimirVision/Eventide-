import { describe, expect, it } from 'vitest';
import { detectLocale, homeAfter } from '../src/core/locale.ts';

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
