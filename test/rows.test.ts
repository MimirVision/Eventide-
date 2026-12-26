import { describe, expect, it } from 'vitest';
import type { Occ } from '../src/core/types.ts';
import { now } from '../src/state.ts';
import { firstLines, type Row } from '../src/views/rows.ts';

const HOUR = 3_600_000;
const row = (kind: Row['kind'], i: number, from = i + 1): Row => ({
  key: `${kind}${i}`,
  kind,
  text: `${kind}${i}`,
  time: '',
  // Hours from now: a negative one is over.
  occ: { id: `${kind}${i}`, allDay: kind !== 'event', start: now.value + from * HOUR, end: now.value + (from + 0.5) * HOUR } as Occ,
});
const day = (whole: number, todos: number, events: number): Row[] => [
  ...Array.from({ length: whole }, (_, i) => row('allday', i)),
  ...Array.from({ length: todos }, (_, i) => row('todo', i)),
  ...Array.from({ length: events }, (_, i) => row('event', i)),
];
const names = (x: { show: Row[] }) => x.show.map((r) => r.text);

describe('the first lines of a day', () => {
  it('shows a day as it is when there is room for it', () => {
    expect(firstLines(day(2, 1, 2), 5, false)).toEqual({ show: day(2, 1, 2), more: 0 });
    expect(firstLines([], 3, true)).toEqual({ show: [], more: 0 });
  });

  it('leaves half of the lines to what has an hour', () => {
    const { show, more } = firstLines(day(3, 0, 6), 4, false);
    expect(names({ show })).toEqual(['allday0', 'allday1', 'event0', 'event1']);
    expect(more).toBe(5);
    expect(names(firstLines(day(1, 4, 5), 5, false))).toEqual(['allday0', 'todo0', 'todo1', 'event0', 'event1']);
    expect(names(firstLines(day(3, 2, 2), 1, false))).toEqual(['event0']);
  });

  it('puts what lasts all day on one line below the month', () => {
    const { show, more } = firstLines(day(3, 0, 6), 5, false, true);
    expect(names({ show })).toEqual(['allday0 · allday1 · allday2', 'event0', 'event1', 'event2', 'event3']);
    expect(more).toBe(2);
  });

  it('puts together only as many as it has to', () => {
    expect(firstLines(day(5, 0, 1), 4, false, true)).toMatchObject({ show: [{ text: 'allday0' }, { text: 'allday1' }, { text: 'allday2 · allday3 · allday4' }, { text: 'event0' }], more: 0 });
    expect(names(firstLines(day(7, 0, 0), 5, false, true))).toEqual(['allday0', 'allday1', 'allday2', 'allday3', 'allday4 · allday5 · allday6']);
    expect(names(firstLines(day(4, 0, 3), 1, false, true))).toEqual(['event0']);
  });

  it('leaves out today what is over, unless all of it fits', () => {
    const rows = [row('allday', 0), { ...row('todo', 0), done: true }, row('event', 0, -4), row('event', 1, -2), row('event', 2, 1), row('event', 3, 2)];
    expect(firstLines(rows, 3, true)).toMatchObject({ show: [{ text: 'allday0' }, { text: 'event2' }, { text: 'event3' }], more: 3 });
    expect(names(firstLines(rows, 3, false))).toEqual(['allday0', 'todo0', 'event0']);
    expect(firstLines(rows, 6, true).show).toHaveLength(6);
  });

  it('never leaves a line empty while something waits, and counts everything', () => {
    for (let whole = 0; whole < 7; whole++)
      for (let todos = 0; todos < 6; todos++)
        for (let events = 0; events < 7; events++)
          for (let max = 1; max < 8; max++)
            for (const merge of [false, true]) {
              const rows = day(whole, todos, events);
              const { show, more } = firstLines(rows, max, false, merge);
              const said = show.flatMap((r) => r.text.split(' · '));
              const what = `${whole} ${todos} ${events} in ${max}${merge ? ' together' : ''}`;
              expect(show.length, what).toBe(Math.min(max, rows.length));
              expect(said.length + more, what).toBe(rows.length);
              expect(new Set(said).size, what).toBe(said.length);
              // Of the lines left by the whole day at least half are for what has an hour.
              const timed = show.filter((r) => r.kind === 'event').length;
              expect(timed, what).toBeGreaterThanOrEqual(Math.min(events, Math.ceil((max - show.filter((r) => r.kind === 'allday').length) / 2)));
            }
  });
});
