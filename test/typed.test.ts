import { describe, expect, it } from 'vitest';
import { isoDate, isoTime, toDay } from '../src/core/cal.ts';
import { readDate, readTime } from '../src/core/typed.ts';

const today = toDay(2026, 12, 22); // a Tuesday
const nb = { today, now: 600, locale: 'nb-NO', region: 'NO', dayFirst: true, h12: false };
const us = { today, now: 600, locale: 'en-US', region: 'US', dayFirst: false, h12: true };
const gb = { ...nb, locale: 'en-GB', region: 'GB' };

describe('a time that is typed', () => {
  const time = (s: string, was: number | null = 810, k = nb) => {
    const v = readTime(s, was, k);
    return v === null ? null : isoTime(v);
  };
  it('is read however it is written', () => {
    for (const s of ['1330', '13:30', '13.30', '13,30', '13 30', '13h30', ' 13:30 ', '1:30pm', '1.30 p.m.', '130p', '1:30\u202fpm']) expect([s, time(s)]).toEqual([s, '13:30']);
    for (const s of ['9', '09', '9:', '900', '0900', '9am', '9 a']) expect([s, time(s)]).toEqual([s, '09:00']);
  });
  it('is read while it is on its way', () => {
    expect(['1', '13', '133', '1330'].map((s) => time(s))).toEqual(['01:00', '13:00', '01:33', '13:30']);
    expect(['13.', '13.3', '13.30'].map((s) => time(s))).toEqual(['13:00', '13:30', '13:30']);
  });
  it('knows midnight and noon', () => {
    expect(['24', '24:00', '0', '00:00', '12am', '12pm'].map((s) => time(s))).toEqual(['00:00', '00:00', '00:00', '00:00', '00:00', '12:00']);
  });
  it('is the nearer one where a day has two of each', () => {
    expect(time('3', 810, us)).toBe('15:00');
    expect(time('9', 810, us)).toBe('09:00');
    expect(time('9', 1200, us)).toBe('21:00');
    expect(time('12', 600, us)).toBe('12:00');
    expect(time('0900', 1200, us)).toBe('09:00');
    expect(time('15', 600, us)).toBe('15:00');
  });
  it('can be said in words', () => {
    expect(time('halv tre')).toBe('14:30');
    expect(time('half past two', 810, gb)).toBe('14:30');
    expect(time('noon', 810, gb)).toBe('12:00');
  });
  it('is nothing when it is none', () => {
    for (const s of ['', '25', '1360', '13:75', '24:30', '14pm', '0am', 'x', '12345']) expect([s, time(s)]).toEqual([s, null]);
  });
});

describe('a date that is typed', () => {
  const date = (s: string, was: number | null = today, k = nb) => {
    const v = readDate(s, was, k);
    return v === null ? null : isoDate(v);
  };
  it('is read in the order of the country', () => {
    for (const s of ['24.12', '24/12', '24.12.', '24.12.26', '24.12.2026', '24-12-2026', '2412', '241226', '24122026', '24. des', '24 desember', '2026-12-24']) expect([s, date(s)]).toEqual([s, '2026-12-24']);
    for (const s of ['12/24', '1224', '12/24/26', 'dec 24', '24 dec', '2026-12-24']) expect([s, date(s, today, us)]).toEqual([s, '2026-12-24']);
  });
  it('lies ahead unless it says otherwise', () => {
    expect(date('3.1')).toBe('2027-01-03');
    expect(date('0301')).toBe('2027-01-03');
    expect(date('3.1.2026')).toBe('2026-01-03');
  });
  it('may be a day of the month', () => {
    expect(['24', '24.', '22', '3', '31'].map((s) => date(s))).toEqual(['2026-12-24', '2026-12-24', '2026-12-22', '2027-01-03', '2026-12-31']);
    // Of the month it is in, also when that is long past or far ahead.
    expect(date('3', toDay(2027, 5, 17))).toBe('2027-05-03');
    expect(date('3', toDay(2026, 5, 17))).toBe('2026-05-03');
    expect(date('31', toDay(2027, 4, 17))).toBe('2027-05-31');
    expect(date('32')).toBe(null);
  });
  it('can be said in words', () => {
    expect(date('fre')).toBe('2026-12-25');
    expect(date('fredag')).toBe('2026-12-25');
    expect(date('i morgen')).toBe('2026-12-23');
    expect(date('i dag')).toBe('2026-12-22');
    expect(date('tomorrow', today, gb)).toBe('2026-12-23');
    expect(date('fri', today, gb)).toBe('2026-12-25');
    expect(date('om 2 uker')).toBe('2027-01-05');
  });
  it('is nothing when it is none', () => {
    for (const s of ['', '0', '30.2.2027', '99', 'lunsj', '13.13.2026']) expect([s, date(s)]).toEqual([s, null]);
  });
});
