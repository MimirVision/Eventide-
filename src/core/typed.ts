/** What is typed into a field for a date or a time, where nothing else can be meant: "930", "13.30", "3pm" and "24", "3/1", "fri", "2412". */
import { fromDay, parseIsoDate, toDay, type Day } from './cal.ts';
import { goal } from './goal.ts';
import { parseQuick, type ParseContext } from './nlp.ts';

type Known = Omit<ParseContext, 'calendars'>;
const read = (text: string, k: Known) => parseQuick(text, { ...k, calendars: [] });

/** Minutes since midnight. `was`: the time it had. Of two that could be meant on a clock with twelve hours it is the one nearer to that. */
export function readTime(text: string, was: number | null, k: Known): number | null {
  const s = text.trim().toLowerCase().replace(/\u202f/g, ' ');
  const m = /^(\d{1,2})(?:\s*[:.,h ]\s*(\d{0,2}))?\s*(?:([ap])\.?\s?m?\.?)?$/.exec(s) ?? /^(\d{1,2})(\d\d)\s*(?:([ap])\.?\s?m?\.?)?$/.exec(s);
  if (!m) return s ? read(s, k).start : null;
  const [, hh, mm = '', half] = m;
  let h = Number(hh);
  const min = Number(mm.padEnd(2, '0'));
  if (h > 24 || min > 59 || (h === 24 && min) || (half && (h > 12 || !h))) return null;
  if (half) h = (h % 12) + (half === 'p' ? 12 : 0);
  else if (k.h12 && h && h <= 12 && was !== null && hh.length + mm.length < 4) {
    const [a, b] = [(h % 12) * 60 + min, (h % 12) * 60 + min + 720];
    return Math.abs(a - was) < Math.abs(b - was) ? a : b;
  }
  return (h % 24) * 60 + min;
}

const real = (y: number, m: number, d: number): Day | null => {
  const day = toDay(y, m, d);
  const f = fromDay(day);
  return f.m === m && f.d === d ? day : null;
};

/** `was`: the day it had. A number by itself is a day of that month, or of the next one when it would be over by now. */
export function readDate(text: string, was: Day | null, k: Known): Day | null {
  const s = text.trim();
  const iso = parseIsoDate(s);
  if (iso !== null) return iso;
  const t = fromDay(k.today);
  const from = fromDay(was ?? k.today);
  if (/^\d{1,2}\.?$/.test(s)) {
    const d = parseInt(s, 10);
    const here = real(from.y, from.m, d);
    if (here !== null && (here >= k.today || (was ?? k.today) < k.today)) return here;
    return real(from.m === 12 ? from.y + 1 : from.y, (from.m % 12) + 1, d) ?? here;
  }
  const run = /^(\d\d)(\d\d)(\d\d|\d{4})?$/.exec(s) ?? /^(\d{1,2})[./\-\s](\d{1,2})[./\-\s](\d\d|\d{4})$/.exec(s);
  if (run) {
    const [d, m] = k.dayFirst ? [run[1], run[2]] : [run[2], run[1]];
    const y = run[3] ? Number(run[3]) + (run[3].length < 4 ? 2000 : 0) : null;
    const day = real(y ?? t.y, Number(m), Number(d));
    return y === null && day !== null && day < k.today ? real(t.y + 1, Number(m), Number(d)) : day;
  }
  return s ? (goal(s, read(s, k), k.today, [k.locale, 'en'])?.day ?? null) : null;
}
