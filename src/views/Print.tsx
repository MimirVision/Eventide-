/** What is on show, on paper: a month or a week as a table, a day as a list, a year as twelve small months. */
import { render, type ComponentChildren } from 'preact';
import { daysInMonth, dow, fromDay, monthIndex, startOfWeek, toDay, weekNumber, type Day } from '../core/cal.ts';
import { toHex } from '../core/color.ts';
import { holidayOn } from '../core/holidays.ts';
import { onPaper } from '../core/notes.ts';
import type { Occ } from '../core/types.ts';
import { smooth, seeded } from '../core/waves.ts';
import { tr } from '../core/words.ts';
import { desk } from '../ui/motion.ts';
import { focus, holidayCountry, names, only, openedDay, palette, popAll, store, view, weekStart } from '../state.ts';
import { called, colorOf, isBar, rowsFor, whereOf, type Row } from './rows.ts';
import { pageWith } from './Week.tsx';

/** What is on show: the page of a day, or else the view. */
export function heading(): string {
  const n = names.value;
  if (openedDay.value) return n.full(openedDay.value.day, true);
  const { y } = fromDay(focus.value);
  if (view.value === 'year') return String(y);
  if (view.value !== 'week') return `${n.month(focus.value)} ${y}`;
  const { first, days } = pageWith(focus.value);
  return `${tr`Week ${weekNumber(first, weekStart.value)}`}, ${n.days(first, first + days - 1, true)}`;
}

/** Two lines of water under the heading. */
function Water({ seed }: { seed: number }) {
  const line = (k: number) => smooth(Array.from({ length: 21 }, (_, i): [number, number] => [i * 50, 4 + k * 3 + (seeded(seed + i, k) - 0.5) * 7]));
  return (
    <svg class="pwater" viewBox="0 0 1000 14" preserveAspectRatio="none">
      {[0, 1].map((k) => <path key={k} d={line(k)} style={`stroke:${toHex(palette.value.days[1 + k * 3])}`} />)}
    </svg>
  );
}

/** The heading, and whose colours these are when there is more than one. */
function Top({ rows, seed, children }: { rows: Row[]; seed: number; children?: ComponentChildren }) {
  const seen = new Set(rows.flatMap((r) => (r.occ ? [r.occ.ev.calId] : [])));
  const cals = store.calendars.value.filter((c) => seen.has(c.id));
  return (
    <>
      <header class="ptop">
        {children ?? <h1>{heading()}</h1>}
        {cals.length > 1 && <ul>{cals.map((c) => <li key={c.id} style={`--c:${c.color}`}>{c.name}</li>)}</ul>}
      </header>
      <Water seed={seed} />
    </>
  );
}

/** From when until when it lasts on this day. */
const hours = (o: Occ, d: Day) => names.value.range(o.day < d ? 0 : o.startMin, o.endDay > d ? 1440 : o.endMin);

function Line({ r, d, large }: { r: Row; d: Day; large?: boolean }) {
  const where = large && r.occ && r.kind === 'event' ? whereOf(r.occ) : '';
  return (
    <li class={`${r.kind}${r.done ? ' done' : ''}`} style={r.occ && `--c:${colorOf(r.occ)}`}>
      {r.time && large && <time class="until">{hours(r.occ!, d)}</time>}
      {r.time && <time>{r.time}</time>}{' '}
      <span>{called(r)}</span>
      {where && <small>{where}</small>}
    </li>
  );
}

interface Bar {
  r: Row;
  from: number;
  to: number;
  lane: number;
}
/** The stays of a week, each in a lane of its own. */
function barsOf(days: Row[][]): Bar[] {
  const bars = new Map<string, Bar>();
  days.forEach((rows, i) => {
    const here = rows.filter(isBar);
    const held = new Set(here.map((r) => bars.get(r.key)?.lane));
    for (const r of here) {
      const b = bars.get(r.key);
      if (b) {
        b.to = i;
        continue;
      }
      let lane = 0;
      while (held.has(lane)) lane++;
      held.add(lane);
      bars.set(r.key, { r, from: i, to: i, lane });
    }
  });
  return [...bars.values()];
}

/** Weeks as the rows of a table. One that holds more is higher. */
function Table({ first, weeks, cols, month, one, large }: { first: Day; weeks: number; cols: number; month?: number; one: string | null; large?: boolean }) {
  const n = names.value;
  const all = Array.from({ length: weeks }, (_, w) => Array.from({ length: cols }, (_, i) => first + w * 7 + i));
  const rows = new Map(all.flat().map((d) => [d, rowsFor(d, one).filter((r) => !r.late)]));
  const out = (d: Day) => (month !== undefined && monthIndex(d) !== month ? ' out' : '');
  return (
    <>
      <Top rows={[...rows.values()].flat()} seed={first} />
      <div class={`ptable${large ? ' large' : ''}`} style={`--n:${cols};--w:${weeks}`}>
        <div class="pdays">
          <i />
          {all[0].map((d) => <b key={d}>{large ? n.day(d, { weekday: 'long', day: 'numeric' }) : n.weekday(d)}</b>)}
        </div>
        {all.map((days) => {
          const bars = barsOf(days.map((d) => rows.get(d)!));
          const lanes = Math.max(0, ...bars.map((b) => b.lane + 1));
          return (
            <section key={days[0]} style={`grid-template-rows:auto ${'1.7em '.repeat(lanes)}1fr`}>
              <i>{weekNumber(days[0], weekStart.value)}</i>
              {days.map((d, i) => {
                const hol = holidayOn(holidayCountry.value, d);
                return (
                  <>
                    <div class={`pcell${dow(d) > 4 ? ' rest' : ''}`} style={`grid-column:${i + 2}`} />
                    <h2 class={`${hol || dow(d) === 6 ? 'red' : ''}${out(d)}`} style={`grid-column:${i + 2}`}>
                      {!large && <>{fromDay(d).d}<small>{n.weekday(d, 'short')}</small></>}
                      {hol && <em>{hol}</em>}
                    </h2>
                    <ul class={out(d)} style={`grid-column:${i + 2};grid-row:${2 + Math.max(0, ...bars.filter((b) => b.from <= i && b.to >= i).map((b) => b.lane + 1))}/-1`}>
                      {rows.get(d)!.filter((r) => !isBar(r) && r.kind !== 'holiday').map((r) => <Line key={r.key} r={r} d={d} large={large} />)}
                    </ul>
                  </>
                );
              })}
              {bars.map((b) => (
                <p key={b.r.key} class={`${b.r.part![0] > 1 ? 'came' : ''}${b.r.occ!.endDay > days[b.to] ? ' goes' : ''}`} style={`grid-row:${b.lane + 2};grid-column:${b.from + 2}/${b.to + 3};--c:${colorOf(b.r.occ!)}`}>{b.r.text}</p>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}

function DayPage({ d }: { d: Day }) {
  const n = names.value;
  const rows = rowsFor(d);
  const hol = holidayOn(holidayCountry.value, d);
  const part = (kinds: Row['kind'][]) => rows.filter((r) => kinds.includes(r.kind));
  const todos = part(['todo']);
  return (
    <>
      <Top rows={rows} seed={d}>
        <b class="pnum">{fromDay(d).d}</b>
        <h1>
          {n.weekday(d)}
          <small>{[`${n.month(d)} ${fromDay(d).y}`, tr`week ${weekNumber(d, weekStart.value)}`, hol].filter(Boolean).join(', ')}</small>
        </h1>
      </Top>
      <ul class="pday">
        {part(['birthday', 'allday', 'event']).map((r) => (
          <li key={r.key} class={r.occ!.ev.notes.length > 400 ? 'much' : undefined} style={`--c:${colorOf(r.occ!)}`}>
            <time>{r.kind === 'event' ? hours(r.occ!, d) : tr`All day`}</time>
            <div>
              <b>{called(r)}</b>
              {r.occ!.ev.place && <span>{/https?:/i.test(r.occ!.ev.place) ? whereOf(r.occ!) : r.occ!.ev.place}</span>}
              {r.occ!.ev.notes.trim() && <small>{onPaper(r.occ!.ev.notes, 900)}</small>}
            </div>
          </li>
        ))}
      </ul>
      {todos.length > 0 && (
        <>
          <h3>{tr`To-dos`}</h3>
          <ul class="ptodos">{todos.map((r) => <Line key={r.key} r={r} d={d} />)}</ul>
        </>
      )}
      {!rows.some((r) => r.kind !== 'holiday') && <p class="pnone">{tr`Nothing planned`}</p>}
    </>
  );
}

/** The more there is on a day, the darker it is. */
function YearPage({ y, one }: { y: number; one: string | null }) {
  const n = names.value;
  const deep = toHex(palette.value.days[2]);
  return (
    <>
      <Top rows={[]} seed={y} />
      <div class="pyear">
        {Array.from({ length: 12 }, (_, m) => {
          const first = toDay(y, m + 1, 1);
          const lead = (dow(first) - weekStart.value + 7) % 7;
          return (
            <section key={m}>
              <h2>{n.month(first)}</h2>
              <div>
                {Array.from({ length: 7 }, (_, i) => <i key={`w${i}`}>{n.wd((i + weekStart.value) % 7, 'narrow')}</i>)}
                {Array.from({ length: daysInMonth(y, m + 1) }, (_, k) => {
                  const d = first + k;
                  return <b key={k} class={holidayOn(holidayCountry.value, d) || dow(d) === 6 ? 'red' : undefined} style={`${k ? '' : `grid-column-start:${lead + 1};`}background:color-mix(in srgb, ${deep} ${Math.round(store.load(d, one) * 62)}%, #fff)`}>{k + 1}</b>;
                })}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}

function Paper() {
  const one = only.value;
  if (openedDay.value) return <DayPage d={openedDay.value.day} />;
  const d = focus.value;
  if (view.value === 'year') return <YearPage y={fromDay(d).y} one={one} />;
  if (view.value === 'week') {
    const { first, days } = pageWith(d);
    return <Table first={first} weeks={1} cols={days} one={desk.value ? one : null} large />;
  }
  const { y, m } = fromDay(d);
  const first = startOfWeek(toDay(y, m, 1), weekStart.value);
  const weeks = Math.ceil((toDay(y, m, daysInMonth(y, m)) - first + 1) / 7);
  return <Table first={first} weeks={weeks} cols={7} month={monthIndex(d)} one={one} />;
}

const box = () => document.getElementById('paper');

/** From roomy to tight. `run`: the time, the title and the place run on. `bare`: without the place and when it ends. `two`, `cut`: two lines or one for each. */
const WEEK: [string, number][] = [['', 1.15], ['', 1.08], ['', 1], ['', 0.92], ['', 0.84], ['run', 0.92], ['run', 0.84], ['run bare', 0.92], ['run bare', 0.84], ['run bare', 0.76], ['run bare two', 0.92], ['run bare two', 0.84], ['run bare two', 0.76], ['run bare cut', 0.84], ['run bare cut', 0.76], ['run bare cut', 0.7]];
const MONTH: [string, number][] = [['', 1], ['', 0.94], ['', 0.88], ['', 0.82], ['two', 0.88], ['two', 0.82], ['two', 0.76], ['cut', 0.88], ['cut', 0.82], ['cut', 0.76], ['cut', 0.7]];
/** What both A4 and Letter have room for within the margins. */
const [SHORT, LONG] = [192, 261].map((mm) => (mm * 96) / 25.4);

/** Laid out unseen, at the size of the paper, tighter and tighter until nothing falls off the page. */
function lay(): void {
  clear();
  const el = document.createElement('div');
  el.id = 'paper';
  el.classList.toggle('upright', !!openedDay.value);
  document.body.append(el);
  render(
    <>
      {/* A day is a list and stands upright; the others are wide. */}
      <style>{`@page{size:${openedDay.value ? 'portrait' : 'landscape'};margin:9mm}`}</style>
      <Paper />
    </>,
    el,
  );
  const size = (s: number) => el.style.setProperty('--s', String(s));
  const table = el.querySelector<HTMLElement>('.ptable');
  if (!table) {
    // A day that all but fits on one page is made to.
    if (openedDay.value && ![1, 0.93, 0.86, 0.8].some((s) => (size(s), el.scrollHeight <= LONG))) size(1);
    return;
  }
  const week = table.matches('.large');
  const set = ([how, s]: [string, number]) => {
    size(s);
    table.className = `ptable${week ? ' large' : ''} ${how}`;
    return table.scrollHeight <= table.clientHeight + 1;
  };
  if ((week ? WEEK : MONTH).some(set)) return;
  // More than one page can hold in letters that can be read. A week is not divided if that can be helped.
  el.classList.add('long');
  if (week) return void set(['run', 0.84]);
  const pages = () => [...table.querySelectorAll('section')].reduce(([n, left], x) => (x.offsetHeight <= left ? [n, left - x.offsetHeight] : [n + 1, SHORT - x.offsetHeight]), [1, SHORT - table.offsetTop])[0];
  if (!MONTH.slice(2).some((x) => (set(x), pages() < 3))) set(['', 0.82]);
}
function clear(): void {
  const el = box();
  if (!el) return;
  render(null, el);
  el.remove();
}

/** The browser's own way to print works as well as the one in the menu. */
export function watchPrint(): () => void {
  addEventListener('beforeprint', lay);
  addEventListener('afterprint', clear);
  return () => {
    removeEventListener('beforeprint', lay);
    removeEventListener('afterprint', clear);
  };
}

export function print(): void {
  popAll();
  // Everything stands still while the browser asks about it, so what was open goes first.
  setTimeout(() => window.print(), 420);
}
