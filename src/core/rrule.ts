/** Recurrence rules (RFC 5545) on day numbers, able to jump straight to a window. */
import { daysInMonth, dow, fromDay, isLeap, toDay, type Day } from './cal.ts';

export type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'HOURLY' | 'MINUTELY' | 'SECONDLY';
export interface ByDay {
  n: number; // 0 = every, 2 = second, -1 = last
  wd: number; // Monday = 0
}
export interface RRule {
  freq: Freq;
  interval: number;
  count?: number;
  /** Raw UNTIL value; compared by the caller, who knows the event's time zone. */
  until?: string;
  byday: ByDay[];
  bymonthday: number[];
  bymonth: number[];
  bysetpos: number[];
  byyearday: number[];
  byweekno: number[];
  wkst: number;
}

export const WD = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

export function parseRule(s: string): RRule | null {
  const kv: Record<string, string> = {};
  for (const part of s.trim().split(';')) {
    const [k, v] = part.split('=');
    if (k && v) kv[k.toUpperCase()] = v.toUpperCase();
  }
  const freq = kv.FREQ as Freq;
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY', 'HOURLY', 'MINUTELY', 'SECONDLY'].includes(freq)) return null;
  const nums = (k: string) => (kv[k] ? kv[k].split(',').map(Number).filter((n) => Number.isFinite(n)) : []);
  return {
    freq,
    interval: Math.max(1, Number(kv.INTERVAL) || 1),
    count: kv.COUNT ? Number(kv.COUNT) : undefined,
    until: kv.UNTIL,
    byday: (kv.BYDAY ?? '')
      .split(',')
      .map((x) => /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(x))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ n: Number(m[1] ?? 0), wd: WD.indexOf(m[2]) })),
    bymonthday: nums('BYMONTHDAY'),
    bymonth: nums('BYMONTH'),
    bysetpos: nums('BYSETPOS'),
    byyearday: nums('BYYEARDAY'),
    byweekno: nums('BYWEEKNO'),
    wkst: Math.max(0, WD.indexOf(kv.WKST ?? 'MO')),
  };
}

export function formatRule(r: RRule): string {
  const p = [`FREQ=${r.freq}`];
  if (r.interval > 1) p.push(`INTERVAL=${r.interval}`);
  if (r.count) p.push(`COUNT=${r.count}`);
  else if (r.until) p.push(`UNTIL=${r.until}`);
  if (r.bymonth.length) p.push(`BYMONTH=${r.bymonth}`);
  if (r.byweekno.length) p.push(`BYWEEKNO=${r.byweekno}`);
  if (r.byyearday.length) p.push(`BYYEARDAY=${r.byyearday}`);
  if (r.bymonthday.length) p.push(`BYMONTHDAY=${r.bymonthday}`);
  if (r.byday.length) p.push(`BYDAY=${r.byday.map((d) => `${d.n || ''}${WD[d.wd]}`)}`);
  if (r.bysetpos.length) p.push(`BYSETPOS=${r.bysetpos}`);
  if (r.wkst) p.push(`WKST=${WD[r.wkst]}`);
  return p.join(';');
}

const uniq = (a: Day[]) => [...new Set(a)].sort((x, y) => x - y);

function pick(set: Day[], pos: number[]): Day[] {
  if (!pos.length) return set;
  return uniq(pos.map((p) => set[p > 0 ? p - 1 : set.length + p]).filter((v) => v !== undefined));
}

function nthDays(first: Day, len: number, by: ByDay[]): Day[] {
  const out: Day[] = [];
  for (const { n, wd } of by) {
    const start = first + ((wd - dow(first) + 7) % 7);
    if (n === 0) for (let d = start; d < first + len; d += 7) out.push(d);
    else {
      const total = Math.floor((first + len - 1 - start) / 7) + 1;
      const i = n > 0 ? n - 1 : total + n;
      if (i >= 0 && i < total) out.push(start + i * 7);
    }
  }
  return uniq(out);
}

const monthDays = (first: Day, len: number, by: number[]) =>
  uniq(by.map((d) => (d > 0 ? d : len + d + 1)).filter((d) => d >= 1 && d <= len).map((d) => first + d - 1));

/** All candidate days in the k-th period counted from the start of the series. */
function period(r: RRule, start: Day, k: number): { days: Day[]; begin: Day } {
  const s = fromDay(start);
  if (r.freq === 'DAILY') {
    const d = start + k * r.interval;
    const { m, d: md, y } = fromDay(d);
    const ok =
      (!r.bymonth.length || r.bymonth.includes(m)) &&
      (!r.bymonthday.length || r.bymonthday.some((x) => (x > 0 ? x : daysInMonth(y, m) + x + 1) === md)) &&
      (!r.byday.length || r.byday.some((x) => x.wd === dow(d)));
    return { days: ok ? [d] : [], begin: d };
  }
  if (r.freq === 'WEEKLY') {
    const week = start - ((dow(start) - r.wkst + 7) % 7) + k * r.interval * 7;
    const wds = r.byday.length ? r.byday.map((x) => x.wd) : [dow(start)];
    let days = uniq(wds.map((wd) => week + ((wd - r.wkst + 7) % 7)));
    if (r.bymonth.length) days = days.filter((d) => r.bymonth.includes(fromDay(d).m));
    return { days: pick(days, r.bysetpos), begin: week };
  }
  if (r.freq === 'MONTHLY') {
    const first = toDay(s.y, s.m + k * r.interval, 1);
    const { y, m } = fromDay(first);
    const len = daysInMonth(y, m);
    if (r.bymonth.length && !r.bymonth.includes(m)) return { days: [], begin: first };
    let days: Day[];
    if (r.byday.length) {
      days = nthDays(first, len, r.byday);
      if (r.bymonthday.length) {
        const md = new Set(monthDays(first, len, r.bymonthday));
        days = days.filter((d) => md.has(d));
      }
    } else days = monthDays(first, len, r.bymonthday.length ? r.bymonthday : [s.d]);
    return { days: pick(days, r.bysetpos), begin: first };
  }
  // YEARLY
  const y = s.y + k * r.interval;
  const jan1 = toDay(y, 1, 1);
  const len = isLeap(y) ? 366 : 365;
  let days: Day[] = [];
  if (r.byyearday.length) {
    days = monthDays(jan1, len, r.byyearday);
    if (r.bymonth.length) days = days.filter((d) => r.bymonth.includes(fromDay(d).m));
    if (r.byday.length) days = days.filter((d) => r.byday.some((x) => x.wd === dow(d)));
  } else if (r.byweekno.length) {
    // Week 1 is the first with at least four days in the year.
    const w0 = jan1 - ((dow(jan1) - r.wkst + 7) % 7);
    const week1 = jan1 - w0 >= 4 ? w0 + 7 : w0;
    const n0 = toDay(y + 1, 1, 1);
    const nw = n0 - ((dow(n0) - r.wkst + 7) % 7);
    const next1 = n0 - nw >= 4 ? nw + 7 : nw;
    const weeks = (next1 - week1) / 7;
    const wds = r.byday.length ? r.byday.map((x) => x.wd) : [dow(start)];
    for (const w of r.byweekno) {
      const i = w > 0 ? w : weeks + w + 1;
      if (i >= 1 && i <= weeks) for (const wd of wds) days.push(week1 + (i - 1) * 7 + ((wd - r.wkst + 7) % 7));
    }
    days = uniq(days);
  } else if (r.byday.length && !r.bymonth.length && !r.bymonthday.length) {
    days = nthDays(jan1, len, r.byday);
  } else {
    const months = r.bymonth.length ? r.bymonth : r.bymonthday.length ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [s.m];
    for (const m of months) {
      const first = toDay(y, m, 1);
      const ml = daysInMonth(y, m);
      if (r.byday.length) {
        let ds = nthDays(first, ml, r.byday);
        if (r.bymonthday.length) {
          const md = new Set(monthDays(first, ml, r.bymonthday));
          ds = ds.filter((d) => md.has(d));
        }
        days.push(...ds);
      } else days.push(...monthDays(first, ml, r.bymonthday.length ? r.bymonthday : [s.d]));
    }
    days = uniq(days);
  }
  return { days: pick(days, r.bysetpos), begin: jan1 };
}

const SPAN: Record<string, number> = { DAILY: 1, WEEKLY: 7, MONTHLY: 28, YEARLY: 365 };

/**
 * Days on which the series falls between `from` and `to` (inclusive). `accept` lets the
 * caller apply UNTIL precisely; returning false ends the series.
 */
export function expandRule(r: RRule, start: Day, from: Day, to: Day, accept: (d: Day) => boolean = () => true): Day[] {
  if (!(r.freq in SPAN)) return start >= from && start <= to && accept(start) ? [start] : [];
  const out: Day[] = [];
  let left = r.count ?? Infinity;
  // DTSTART is always the first occurrence, whether or not it fits the rule.
  if (!accept(start)) return out;
  if (start > to) return out;
  if (start >= from) out.push(start);
  if (--left <= 0) return out;
  let k = 0;
  if (r.count === undefined && from > start) {
    // Nothing to count, so skip whole periods. Longest month/year keeps this conservative.
    const longest = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 }[r.freq as 'DAILY'];
    k = Math.max(0, Math.floor((from - start) / (longest * r.interval)) - 2);
  }
  let empty = 0;
  for (; ; k++) {
    const { days, begin } = period(r, start, k);
    if (begin > to + 7) break;
    empty = days.length ? 0 : empty + 1;
    if (empty > 2000) break; // rules like "30 February" never match
    for (const d of days) {
      if (d <= start) continue;
      if (d > to) return out;
      if (!accept(d)) return out;
      if (d >= from) out.push(d);
      if (--left <= 0) return out;
    }
  }
  return out;
}

/**
 * The first day from `day` on that fits the rule. A series always shows the day it starts on, here as in Apple's
 * calendar, so "Mondays" had better not start on a Thursday.
 */
export function firstOn(r: RRule, day: Day): Day {
  const fixed = r.byday.length > 0 || r.bymonthday.length > 0;
  if (!fixed || !(r.freq in SPAN) || r.byweekno.length || r.byyearday.length) return day;
  const free = { ...r, interval: 1, count: undefined, until: undefined };
  return expandRule(free, day - 1, day, day + (r.freq === 'YEARLY' ? 1500 : 400))[0] ?? day;
}

/** Number of occurrences strictly before `day`, needed when a counted series is split. */
export function countBefore(r: RRule, start: Day, day: Day): number {
  return expandRule({ ...r }, start, start, day - 1).length;
}
