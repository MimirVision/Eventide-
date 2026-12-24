/** What has changed, in words. The same in the app and in a notification. */
import type { Day } from './cal.ts';
import { yearOf } from './find.ts';
import type { Names } from './locale.ts';
import type { Difference, Glimpse } from './news.ts';
import { tr } from './words.ts';

/** "Fri 8 Jan, 18:00 – 19:00". `brief`: the date is beside it already. */
export function whenOf(g: Glimpse, n: Names, today: Day, brief = false): string {
  const d = (x: number) => n.date(x, today);
  if (g.allDay && g.endDay > g.day) return `${d(g.day)} – ${d(g.endDay)}`;
  if (brief && yearOf(g.day) === yearOf(today)) return `${n.weekday(g.day, 'short')}${g.allDay ? '' : ` ${g.endDay > g.day ? n.time(g.startMin) : n.range(g.startMin, g.endMin)}`}`;
  if (g.allDay) return d(g.day);
  return `${d(g.day)}, ${g.endDay > g.day ? n.time(g.startMin) : n.range(g.startMin, g.endMin)}`;
}

/** What happened, in as few words as it takes. The day is said beside it. */
export function toldOf(e: Difference, n: Names, today: Day): string {
  const { was, now: g, parts } = e;
  if (e.kind === 'deleted') return e.series ? tr`Deleted, with all its dates` : tr`Deleted`;
  if (e.kind === 'added') return e.series ? tr`New, and it repeats` : tr`New`;
  if (parts.includes('cancelled')) return tr`Cancelled`;
  if (parts.includes('skipped')) return tr`Left out this once`;
  const out: string[] = [];
  if (parts.includes('time') && was) out.push(was.day !== g.day ? tr`moved from ${whenOf(was, n, today)}` : was.allDay !== g.allDay ? (g.allDay ? tr`now all day` : tr`now has a time`) : was.startMin !== g.startMin ? tr`moved from ${n.time(was.startMin)}` : tr`now until ${g.endDay > g.day ? n.date(g.endDay, today) : n.time(g.endMin)}`);
  if (parts.includes('title') && was) out.push(tr`was called ${was.title}`);
  if (parts.includes('place')) out.push(g.place ? tr`now at ${g.place}` : tr`no place any more`);
  if (parts.includes('repeat')) out.push(tr`repeats differently`);
  if (parts.includes('notes')) out.push(tr`new notes`);
  if (parts.includes('people')) out.push(tr`an answer to the invitation`);
  const s = out.join(', ') || tr`changed`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
