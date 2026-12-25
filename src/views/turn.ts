/** One step back or on in whatever is on show, for the arrows on the keyboard and at the top. */
import { fromDay, monthIndex } from '../core/cal.ts';
import { tr } from '../core/words.ts';
import { sideways } from '../ui/motion.ts';
import { focus, goTo, openedDay, today, view } from '../state.ts';
import { dayInMonth } from './Month.tsx';
import { stride } from './Week.tsx';

type Stride = 'day' | 'three days' | 'week' | 'month' | 'year';
export function strideNow(): Stride {
  if (openedDay.value) return 'day';
  if (view.value === 'week' || sideways.value) return stride() === 3 ? 'three days' : 'week';
  return view.value === 'month' || view.value === 'year' ? view.value : 'day';
}

/** What the arrows are called, back and on. */
export const strideNames = (s: Stride): string[] =>
  ({
    day: [tr`Previous day`, tr`Next day`],
    'three days': [tr`Previous three days`, tr`Next three days`],
    week: [tr`Previous week`, tr`Next week`],
    month: [tr`Previous month`, tr`Next month`],
    year: [tr`Previous year`, tr`Next year`],
  })[s];

export function turn(by: 1 | -1): void {
  const page = openedDay.peek();
  if (page) {
    openedDay.value = { day: page.day + by, from: null, num: null };
    return goTo(page.day + by);
  }
  const at = focus.peek();
  const s = strideNow();
  if (s === 'day') return goTo(at + by);
  if (s === 'week' || s === 'three days') return goTo(at + by * stride());
  // The month and the year of today have today chosen in them.
  const { y, m } = fromDay(at);
  const to = s === 'month' ? monthIndex(at) + by : (y + by) * 12 + m - 1;
  goTo(s === 'year' && y + by === fromDay(today.peek()).y ? today.peek() : dayInMonth(to, at));
}
