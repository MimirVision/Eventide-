/** A search that is a date: "12 march", "next friday", "june 2027". */
import { fromDay, toDay, type Day } from './cal.ts';
import type { Parse } from './nlp.ts';

export interface Goal {
  day: Day;
  /** Only a month was named. */
  month: boolean;
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\p{M}.]/gu, '');
const named = new Map<string, string[]>();
function months(tag: string): string[] {
  let m = named.get(tag);
  if (!m) {
    const f = new Intl.DateTimeFormat(tag, { month: 'long', timeZone: 'UTC' });
    named.set(tag, (m = Array.from({ length: 12 }, (_, i) => fold(f.format(Date.UTC(2026, i, 1))))));
  }
  return m;
}

/** `read`: what the quick field makes of the same words. */
export function goal(q: string, read: Parse, today: Day, tags: string[]): Goal | null {
  const words = fold(q.trim()).split(/\s+/);
  const { y, m } = fromDay(today);
  const year = words.length > 1 && /^(?:19|20)\d\d$/.test(words[words.length - 1]) ? Number(words.pop()) : null;
  if (words.length === 1 && words[0].length > 2)
    for (const tag of tags) {
      const hits = months(tag).map((name, i) => (name.startsWith(words[0]) ? i + 1 : 0)).filter(Boolean);
      // Without a year it is the one coming up, this month included.
      if (hits.length === 1) return { day: toDay(year ?? (hits[0] < m ? y + 1 : y), hits[0], 1), month: true };
    }
  if (read.day === null || read.title.trim() || read.start !== null || read.rule || read.place || read.url || read.calendar) return null;
  return { day: read.day, month: false };
}
