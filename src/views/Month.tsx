/** A month as a sea: every week is a wave, and full days ride higher. */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { daysInMonth, dow, fromDay, monthIndex, monthStart, startOfWeek, weekNumber, type Day } from '../core/cal.ts';
import { relativeDay, within } from '../core/locale.ts';
import { smooth } from '../core/waves.ts';
import type { Occ } from '../core/types.ts';
import { showTemp } from '../core/weather.ts';
import { tr } from '../core/words.ts';
import { At, Chip, Seg } from '../ui/bits.tsx';
import { away } from '../ui/Dock.tsx';
import { HeadActions, Heading, Title, Turn } from '../ui/Head.tsx';
import { linesIn, oneLine } from '../ui/fit.ts';
import { safe, useSize } from '../ui/hooks.ts';
import { Icon, WxIcon } from '../ui/Icon.tsx';
import { byKeys, handTo } from '../ui/keyboard.ts';
import { Pager } from '../ui/Pager.tsx';
import { clamp, desk, low, mouse } from '../ui/motion.ts';
import { wave } from '../ui/sizes.ts';
import { onPinch } from '../ui/pinch.ts';
import { onHold } from '../ui/press.ts';
import { Swell } from '../ui/swell.ts';
import { Tide } from '../ui/Tide.tsx';
import { toHex } from '../core/color.ts';
import { canEdit, dayBg, dayInk, fahrenheit, focus, forecast, landing, names, openDay, openedDay, push, set, settings, show, store, tintChrome, today, view, weekStart } from '../state.ts';
import { dayMenu, eventMenu } from './actions.ts';
import { carried, carriedFrom, carry, dayUnder, dropDay, holdEvents, newOn, planned, type Trip } from './drop.ts';
import { Cake, Crumb, Dot } from './Dot.tsx';
import { colorOf, firstLines, foremost, inLines, isBar, rowsFor, tint, type Row } from './rows.ts';
import { sky, skyVars, Stars } from './Sky.tsx';

/** One calendar on its own, or null for all. Shared with the year view. */
export const only = signal<string | null>(null);
const RANGE = 100 * 12;

export function dayInMonth(index: number, near: Day): Day {
  const t = today.value;
  if (monthIndex(t) === index) return t;
  const first = monthStart(index);
  const { y, m } = fromDay(first);
  return first + Math.min(fromDay(near).d, daysInMonth(y, m)) - 1;
}

export function CalendarChips() {
  const cals = store.calendars.value.filter((c) => !settings.value.hidden.includes(c.id));
  // The wheel of a mouse moves the row sideways when there are more calendars than fit.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current!;
    const turn = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', turn, { passive: false });
    return () => el.removeEventListener('wheel', turn);
  }, []);
  return (
    <div class="chips" ref={row} role="group" aria-label={tr`Show one calendar`}>
      <Chip on={!only.value} onClick={() => (only.value = null)}>{tr`All`}</Chip>
      {cals.map((c) => (
        <Chip key={c.id} on={only.value === c.id} color={c.color} onClick={() => (only.value = only.value === c.id ? null : c.id)}>
          {c.name}
        </Chip>
      ))}
    </div>
  );
}

export function MonthView({ bare = false }: { bare?: boolean }) {
  const here = view.value === 'month';
  const picked = here || bare ? focus.value : focus.peek();
  const index = monthIndex(picked);
  const t = today.value;
  const base = monthIndex(t);
  // Beside the list of days there is room for titles and no need for the panel.
  const detail = bare || (settings.value.month === 'detail' && !low.value); // low rows have no line to spare
  const n = names.value;
  const { y } = fromDay(picked);
  const from = carriedFrom.value;
  const wrap = useRef<HTMLDivElement>(null);
  const gut = settings.value.weekNumbers ? (bare ? 30 : 15) : 0;
  const pick = (d: Day) => {
    if (focus.peek() !== d) focus.value = d;
  };
  useEffect(() => {
    away.month.value = Math.sign(index - base);
  }, [index, base]);
  useEffect(() => {
    if (here) tintChrome(toHex(sky.value.top));
  }, [here, sky.value]);

  // Two fingers apart bring out the titles, together they sink again.
  useEffect(() => {
    let done = false;
    return onPinch(wrap.current!, {
      start: () => (done = bare),
      move: (k) => {
        const next = k > 1.3 ? 'detail' : k < 0.77 ? 'swell' : null;
        if (done || !next) return;
        done = true;
        if (settings.peek().month !== next) set({ month: next });
      },
      end: () => undefined,
    });
  }, []);

  // Rest a finger, then slide across the days. Where events can be told apart, they are what is held.
  const plain = detail && !bare; // titles over the whole screen, with nothing beside them to follow the finger
  useEffect(() => {
    let trip: Trip | null = null;
    /** Drawn with a mouse across several days: from where, to where. */
    let drawn: { a: Day; b: Day; node: Element } | null = null;
    const mark = () => (planned.value = drawn && { day: Math.min(drawn.a, drawn.b), last: Math.max(drawn.a, drawn.b), from: null, to: 0, text: '' });
    const slide = (d: Day) => {
      pick(d);
      scrubbing.value = true;
    };
    const stop = () => {
      trip = null;
      scrubbing.value = false;
    };
    return onHold<{ d: Day; occ: Occ | null; node: Element }>(wrap.current!, {
      ms: plain ? 360 : bare ? 320 : 170,
      mouseDrag: true,
      pick: (el) => {
        const c = el.closest<HTMLElement>('.page:not([inert]) [data-day]');
        if (!c) return null;
        const d = Number(c.dataset.day);
        const node = detail ? el.closest<HTMLElement>('[data-occ]') : null;
        return { d, occ: (node && store.occurrence(node.dataset.occ!, d)) || null, node: node ?? c };
      },
      menu: ({ d, occ, node }, p) => (occ ? eventMenu(occ, p, node) : dayMenu(d, p, node, (todo) => newOn(d, node, { todo }))),
      hold: ({ d, occ, node }, p) => (occ ? eventMenu(occ, p, node) : plain ? push({ kind: 'quick', day: d }) : slide(d)),
      release: stop,
      drag: {
        start: ({ d, occ, node }, p) => {
          if (!occ && bare && mouse.peek()) {
            drawn = { a: d, b: d, node };
            return void mark();
          }
          if (!occ && !plain) return slide(d);
          if (!occ || !canEdit(occ)) return false;
          eventMenu(null);
          trip = carry(occ, d, p);
        },
        move: (p) => {
          if (trip) return trip.move(p);
          if (drawn) {
            const over = dayUnder(p.x, p.y);
            if (over && wrap.current!.contains(over)) drawn.b = Number(over.dataset.day);
            return void mark();
          }
          const d = dayAt(wrap.current!, p.x, p.y);
          if (d !== null) pick(d);
        },
        end: () => {
          trip?.end();
          stop();
          if (!drawn) return;
          const { a, b, node } = drawn;
          drawn = null;
          if (a !== b) return newOn(Math.min(a, b), node, { last: Math.max(a, b) });
          mark();
          pick(a);
        },
        cancel: () => {
          trip?.cancel();
          stop();
          if (!drawn) return;
          drawn = null;
          mark();
        },
      },
    });
  }, [plain]);

  // Tab comes to one day of the month, and from there the arrows go to the others.
  const step = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const cell = (e.target as Element).closest<HTMLElement>('.cell');
    if (!by || !cell || !byKeys.on || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const d = Number(cell.dataset.day) + by;
    pick(d);
    handTo(() => wrap.current?.querySelector<HTMLElement>(`.page:not([inert]) .cell[data-day="${d}"]:not(.out)`));
  };

  return (
    <div class={`month${detail ? ' detail' : ''}${bare ? ' bare' : ''}`} style={`${skyVars.value};--gut:${gut}px`}>
      <Stars h={150} />
      <header class="head">
        <Heading open={() => show('year')} label={tr`${n.month(picked)} ${y}, open year view`}>
          <Title text={n.month(picked)} order={index} small={y !== fromDay(t).y && String(y)} />
        </Heading>
        <Turn what="month" by={(x) => pick(dayInMonth(index + x, focus.peek()))} />
        <HeadActions />
      </header>
      <div class="tools">
        <CalendarChips />
        {!bare && !low.value && <Seg small label={tr`Month layout`} value={settings.value.month} options={[['swell', tr`Dots`], ['detail', tr`Titles`]]} onChange={(v) => set({ month: v })} />}
      </div>
      <div class="wds" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i}>{n.wd((i + weekStart.value) % 7, 'short')}</span>
        ))}
      </div>
      <div class="month-pages" ref={wrap} onKeyDown={step}>
        <Pager axis="y" index={index} min={base - RANGE} max={base + RANGE} keep={from === null ? null : monthIndex(from)} onNear={(i) => pick(dayInMonth(i, focus.peek()))} onIndex={() => undefined} deep={60} label={tr`Months`}>
          {(i, size) => <Sea key={i} index={i} rel={i - base} w={size.w} h={size.h} gut={gut} picked={picked} detail={detail} bare={bare} />}
        </Pager>
      </div>
      {!detail && !low.value && <Panel d={from ?? picked} />}
    </div>
  );
}

const scrubbing = signal(false);

/** The day nearest the finger. Neighbouring weeks ride at different heights, so a slide along one week stays in it until the finger clearly leaves. */
function dayAt(root: HTMLElement, x: number, y: number): Day | null {
  const row = startOfWeek(focus.peek(), weekStart.peek());
  let best: Day | null = null;
  let near = Infinity;
  for (const c of root.querySelectorAll<HTMLElement>('.page:not([inert]) [data-day]:not(.out)')) {
    const r = c.getBoundingClientRect();
    const same = startOfWeek(Number(c.dataset.day), weekStart.peek()) === row;
    const d = Math.abs(r.left + r.width / 2 - x) * 1.3 + Math.abs(r.top + 18 - y) - (same ? 24 : 0);
    if (d < near) {
      near = d;
      best = Number(c.dataset.day);
    }
  }
  return best;
}

/** Inside a day with titles: down to the first line, from one line to the next, from the left edge to the words, and their size (see .tt). */
const SMALL = { top: 30, line: 15, pad: 9, text: 11 };
const LARGE = { top: 44, line: 18, pad: 19, text: 13 };
const HUGE = { top: 50, line: 21, pad: 20, text: 14.5 };
const SNUG = { ...LARGE, pad: 11 };
const SQUAT = { top: 28, line: 14, text: 11.5 };
/** From line to line in the day below the month (see --row there). */
const LINE = 30;

/** One event over several days of a week, drawn as a ribbon that follows the water. */
interface Ribbon {
  key: string;
  row: number;
  a: number;
  b: number;
  lane: number;
  color: string;
  text: string;
  starts: boolean;
  ends: boolean;
}
const filled = (rows: unknown[]) => rows.filter(Boolean).length;

function Sea({ index, rel, w, h, gut, picked, detail, bare }: { index: number; rel: number; w: number; h: number; gut: number; picked: Day; detail: boolean; bare: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const t = today.value;
  const one = only.value;
  const first = monthStart(index);
  const { y, m } = fromDay(first);
  const count = daysInMonth(y, m);
  const lead = (dow(first) - weekStart.value + 7) % 7;
  const weeks = Math.ceil((lead + count) / 7);
  // The dock floats over the last week, where there is one.
  const foot = desk.value ? 8 : detail || low.value ? 98 : 0;
  const HEADROOM = bare ? 32 : low.value ? 24 : 46;
  const rowH = (h - HEADROOM - foot) / weeks;
  // Low rows get lower waves, or a busy day would ride into the one above it.
  const most = detail ? Math.min(26, rowH * 0.22) : clamp(rowH - 40, 9, Math.min(46, rowH * 0.5));
  const amp = wave(most, most);
  const tight = !detail && rowH < 52;
  const col = (w - gut) / 7;
  const roomy = bare && col > 98;
  const squat = bare && rowH < 64;
  const huge = bare && col > 190 && rowH > 128;
  const size = squat ? { ...SQUAT, pad: roomy ? 14 : 8 } : huge ? HUGE : roomy ? LARGE : bare ? SNUG : SMALL;
  // On a large screen its first and last week are whole weeks, with the days of the months beside it.
  const [from, to] = bare ? [0, weeks * 7] : [lead, lead + count];
  const isOut = (i: number) => i < lead || i >= lead + count;

  const levels = useMemo(() => Array.from({ length: weeks * 7 }, (_, i) => (i >= from && i < to ? store.load(first + i - lead, one) : 0)), [index, one, weeks, lead, bare, store.version.value, store.hidden.value]);

  const lines = detail ? Math.max(1, Math.floor((rowH - size.top) / size.line)) : 0;
  const all = useMemo(() => {
    if (!detail) return [];
    const days = Array.from({ length: weeks * 7 }, (_, i) => (i >= from && i < to ? rowsFor(first + i - lead, one) : []));
    return Array.from({ length: weeks }, (_, r) => inLines(days.slice(r * 7, r * 7 + 7))).flat();
  }, [detail, index, one, weeks, lead, bare, t, store.version.value, store.hidden.value]);
  // When there are more than fit: beside the list of days the number of the rest stands at the top, on a phone it takes the last line.
  const cells = useMemo(
    () =>
      all.map((rows) => {
        const show = foremost(rows, rows.length > lines && !bare ? lines - 1 : lines);
        return { show, more: filled(rows) - filled(show) };
      }),
    [all, lines, bare],
  );
  const ribbons = useMemo(() => {
    const out: Ribbon[] = [];
    cells.forEach(({ show }, i) => {
      const row = Math.floor(i / 7);
      const c = i % 7;
      show.forEach((r, lane) => {
        if (!r?.part || !isBar(r)) return;
        const ends = r.part[0] === r.part[1];
        const last = out.find((x) => x.key === r.key && x.row === row && x.b === c - 1);
        if (last) Object.assign(last, { b: c, ends });
        else out.push({ key: r.key, row, a: c, b: c, lane, color: colorOf(r.occ!), text: r.text, starts: r.part[0] === 1, ends });
      });
    });
    return out;
  }, [cells]);
  // Like a raft, a ribbon calms the water under it, so its name stays easy to read.
  const water = useMemo(() => {
    const out = [...levels];
    for (const b of ribbons) {
      const days = Array.from({ length: b.b - b.a + 1 }, (_, i) => b.row * 7 + b.a + i);
      const mean = days.reduce((a, i) => a + out[i], 0) / days.length;
      for (const i of days) out[i] = mean + (out[i] - mean) * 0.35;
    }
    return out;
  }, [levels, ribbons]);
  // Round where a ribbon begins and ends; off the edge of the screen where it goes on in another week.
  const reach = (b: Ribbon): [number, number] => {
    const cap = size.line / 2 + 1.5;
    return [b.starts ? gut + b.a * col + cap : b.a ? gut + b.a * col : -20, b.ends || b.b < 6 ? gut + (b.b + 1) * col - (b.ends ? cap : 0) : w + 20];
  };

  // Towards the edges the water falls a little, unless it is to lie flat.
  const ebb = (3 * amp) / most;
  const geo = useRef({ rowH, amp, ebb, col, gut, w, h, weeks, ribbons, reach, HEADROOM, size });
  geo.current = { rowH, amp, ebb, col, gut, w, h, weeks, ribbons, reach, HEADROOM, size };
  const swell = useMemo(
    () =>
      new Swell(weeks * 7, 7, () => {
        const el = root.current;
        if (!el) return;
        const g = geo.current;
        const x = swell.x;
        const paths = el.querySelectorAll<SVGPathElement>('.water');
        const at = (r: number, c: number) => g.HEADROOM + r * g.rowH - 5 - x[r * 7 + c] * g.amp;
        for (let r = 0; r < g.weeks; r++) {
          const pts: [number, number][] = [[-g.col * 0.6, at(r, 0) + g.ebb]];
          for (let c = 0; c < 7; c++) pts.push([g.gut + (c + 0.5) * g.col, at(r, c)]);
          pts.push([g.w + g.col * 0.6, at(r, 6) + g.ebb]);
          paths[r]?.setAttribute('d', `${smooth(pts, 1.1)}V${g.h}H${-g.col}Z`);
        }
        el.querySelectorAll<SVGPathElement>('.rib, .ribline').forEach((p) => {
          const b = g.ribbons[Number(p.dataset.k)];
          if (!b) return;
          // The line the words stand on lies a little below the middle.
          const mid = p.classList.contains('rib') ? 0 : g.size.text * 0.33;
          const y = (c: number) => at(b.row, c) + g.size.top + (b.lane + 0.5) * g.size.line - 0.5 + mid;
          const [x0, x1] = g.reach(b);
          const bend = g.col * 0.44;
          let d = `M${x0.toFixed(1)} ${y(b.a).toFixed(1)}`;
          for (let c = b.a + 1; c <= b.b; c++) {
            const e = g.gut + c * g.col;
            const [p0, p1] = [y(c - 1).toFixed(1), y(c).toFixed(1)];
            d += `H${(e - bend).toFixed(1)}C${e.toFixed(1)} ${p0} ${e.toFixed(1)} ${p1} ${(e + bend).toFixed(1)} ${p1}`;
          }
          p.setAttribute('d', `${d}H${x1.toFixed(1)}`);
        });
        for (const c of el.querySelectorAll<HTMLElement>('[data-i]')) {
          const i = Number(c.dataset.i); // week numbers ride along with the first day
          c.style.transform = `translate3d(${(g.gut + (i % 7) * g.col).toFixed(1)}px,${at(Math.floor(i / 7), i % 7).toFixed(1)}px,0)`;
        }
      }),
    [weeks],
  );
  const shown = useRef(false);
  useLayoutEffect(() => {
    // The first month is already up when the app opens; later ones rise as they arrive.
    swell.aim(shown.current ? water : water.map(() => 0), true);
    swell.aim(water, !shown.current && Math.abs(rel) > 0 && index !== monthIndex(picked));
    shown.current = true;
  }, [swell, water]);
  useLayoutEffect(() => swell.aim(water, true), [w, h, gut, detail, weeks, amp]);
  useLayoutEffect(() => swell.redraw(), [ribbons]);
  useEffect(() => () => swell.stop(), [swell]);

  // Touching a day makes a small wake; adding something makes a bigger one.
  const hit = picked - first + lead;
  const mine = picked >= first && picked < first + count;
  const seen = useRef(picked);
  useEffect(() => {
    if (mine && seen.current !== picked) swell.kick(hit, scrubbing.peek() ? 3.4 : 4.6);
    seen.current = picked;
  }, [picked]);
  const sp = landing();
  useEffect(() => {
    if (sp?.n && sp.day >= first && sp.day < first + count) swell.kick(sp.day - first + lead, 9);
  }, [sp?.n]);

  const tone = (r: number) => (weeks > 1 ? Math.round((r * 6) / (weeks - 1)) : 0);
  const plan = planned.value;
  const later = useRef(0);
  return (
    <div class={`sea${tight ? ' tight' : ''}${roomy ? ' roomy' : ''}${huge ? ' huge' : ''}${squat ? ' squat' : ''}`} ref={root}>
      <svg width={w} height={h} aria-hidden="true">
        {Array.from({ length: weeks }, (_, r) => (
          <path key={r} class="water" style={`fill:var(--d${tone(r)})`} />
        ))}
        {ribbons.map((b, k) => (
          <path key={`${b.key}${b.row}${b.a}`} class={`rib${isOut(b.row * 7 + b.a) && isOut(b.row * 7 + b.b) ? ' far' : ''}`} data-k={k} stroke-width={size.line - 1} stroke-linecap={b.starts || b.ends ? 'round' : 'butt'} style={`--c:${b.color}`} />
        ))}
        {ribbons.map((b, k) => {
          // Its name runs along it and over the days.
          const [x0, x1] = reach(b);
          const from = gut + b.a * col + size.pad;
          const id = `rib${index}-${k}`;
          return (
            <g key={`${b.key}${b.row}${b.a}t`}>
              <path class="ribline" id={id} data-k={k} />
              <text class={isOut(b.row * 7 + b.a) && isOut(b.row * 7 + b.b) ? 'far' : undefined} style={`fill:var(--i${tone(b.row)})`}><textPath href={`#${id}`} startOffset={(from - x0).toFixed(1)}>{oneLine(b.text, Math.min(x1, w - 4) - from, size.text)}</textPath></text>
            </g>
          );
        })}
      </svg>
      {settings.value.weekNumbers &&
        Array.from({ length: weeks }, (_, r) => (
          <span key={r} class="wkno" data-i={r * 7} style={`color:var(--i${tone(r)})`} aria-hidden="true">
            {weekNumber(first - lead + r * 7, weekStart.value)}
          </span>
        ))}
      {Array.from({ length: to - from }, (_, k) => {
        const i = from + k;
        const d = first + i - lead;
        const out = isOut(i);
        const list = store.day(d, one);
        const r = Math.floor(i / 7);
        const load = levels[i];
        const cls = `cell${out ? ' out' : ''}${d === t ? ' now' : ''}${d === picked && !out ? ' on' : ''}${dropDay.value === d ? ' drop' : ''}${bare && plan && d >= plan.day && d <= plan.last ? ' plan' : ''}`;
        return (
          <button key={d} class={cls} data-day={d} data-i={i} tabIndex={d === (mine ? picked : first) && !out ? undefined : -1} style={`width:${col}px;height:${rowH}px;color:var(--i${tone(r)})`} aria-label={`${names.value.full(d)}, ${list.length ? tr`${list.length} planned` : tr`open`}`} aria-pressed={d === picked}
            onClick={(e) => {
              const at = e.target as Element;
              const id = bare && at.closest<HTMLElement>('[data-occ]')?.dataset.occ;
              const occ = id && store.occurrence(id, d);
              if (occ) push({ kind: 'event', occ });
              else if (at.closest('.new')) newOn(d, e.currentTarget);
              // With a mouse the number leads to the day, and the room beside it is for something new.
              else if (bare && mouse.peek() && e.detail && !at.closest('[data-num], .over')) {
                clearTimeout(later.current);
                // Another month comes to the front only once it is clear that there is no second click.
                if (!out) focus.value = d;
                else if (e.detail === 1) later.current = window.setTimeout(() => (focus.value = d), 280);
              } else if ((bare && mouse.peek() && e.detail) || (detail && !bare) || low.value || focus.peek() === d) openDay(d, detail ? e.currentTarget : (document.querySelector('.panel') ?? e.currentTarget));
              else focus.value = d;
            }}
            onDblClick={(e) => {
              if (!bare || !mouse.peek() || (e.target as Element).closest('[data-occ], [data-num], .new, .over')) return;
              clearTimeout(later.current);
              newOn(d, e.currentTarget);
            }}>
            <b data-num style={`font-weight:${Math.round(420 + load * 280)}`}>{out ? fromDay(d).d : i - lead + 1}</b>
            {bare && <i class="new"><Icon name="plus" size={13} /></i>}
            {detail && bare && cells[i].more > 0 && <em class="over">{roomy ? tr`${cells[i].more} more` : `+${cells[i].more}`}</em>}
            {detail ? <Titles rows={cells[i].show} more={bare ? 0 : cells[i].more} times={bare && col >= 170} room={roomy && !squat ? { px: col - (huge ? 31.5 : 30.5), size: size.text, spare: lines - cells[i].show.length } : undefined} /> : rowH > 36 && <Dots colors={list.map(colorOf).slice(0, clamp(Math.floor((col - 4) / 10), 2, 4))} />}
          </button>
        );
      })}
    </div>
  );
}

function Dots({ colors }: { colors: string[] }) {
  return (
    <span class="dots">
      {colors.map((c, i) => (
        <s key={i} class="dot" style={`--c:${c}`} />
      ))}
    </span>
  );
}

/** Long titles take a second line where a day has one to spare. Not above a ribbon: that lies where its line is. */
function longOnes(rows: (Row | null)[], times: boolean, { px, size, spare }: Room): Set<Row> {
  const out = new Set<Row>();
  for (const r of rows.slice(rows.findLastIndex((x) => !x || isBar(x)) + 1) as Row[]) {
    if (out.size >= spare) break;
    const time = times && r.kind === 'event' && r.occ!.day === r.occ!.endDay ? r.time : '';
    if ((time.length + r.text.length) * size * 0.65 > px && linesIn(r.text, px, size, 540, time ? [time, 6] : undefined) > 1) out.add(r);
  }
  return out;
}
interface Room {
  px: number;
  size: number;
  /** Lines with nothing on them. */
  spare: number;
}

function Titles({ rows, more, times, room }: { rows: (Row | null)[]; more: number; times: boolean; room?: Room }) {
  const long = room && room.spare > 0 ? longOnes(rows, times, room) : null;
  return (
    <span class="titles">
      {rows.map((r, k) =>
        r ? (
          <i key={r.key} class={`tt ${r.kind}${isBar(r) ? ' bar' : ''}${long?.has(r) ? ' long' : ''}${r.done ? ' done' : ''}${r.occ && carried.value === r.occ.id ? ' lifted' : ''}`} data-occ={r.occ?.id} style={r.occ ? `${tint(r.occ)}` : undefined}>
            {times && r.kind === 'event' && r.occ!.day === r.occ!.endDay && <time>{r.time}</time>}
            {r.kind === 'birthday' && <Crumb o={r.occ!} />}
            {!isBar(r) && r.text}
          </i>
        ) : (
          <i key={k} class="tt gap" />
        ),
      )}
      {more > 0 && <i class="tt more">+{more}</i>}
    </span>
  );
}

function Panel({ d }: { d: Day }) {
  const el = useRef<HTMLElement>(null);
  const [ref, size] = useSize<HTMLElement>();
  const n = names.value;
  const t = today.value;
  const rows = rowsFor(d, only.value);
  const wx = forecast.value?.days.find((x) => x.day === d);
  const isToday = d === t;
  // Its heading takes 50 pixels, the bar with the views 60 and what lies below that (see .dock).
  const max = Math.max(1, Math.floor((size.h - 116 - Math.max(18, safe.value.bottom - 6)) / LINE));
  // An event can be carried from here up to a day of the month.
  useEffect(() => holdEvents(el.current!, { empty: true }), []);
  const { show, more } = firstLines(rows, max, isToday, true);
  return (
    <section class="panel" data-day={d} ref={(x) => { el.current = x; ref.current = x; }} onClick={(e) => {
      const node = (e.target as Element).closest<HTMLElement>('[data-occ]');
      const occ = node && store.occurrence(node.dataset.occ!, d);
      if (occ) push({ kind: 'event', occ });
      else if (!openedDay.value) openDay(d, el.current);
    }}>
      <Tide bg={dayBg(d)} ink={dayInk(d)} seed={4} width={size.w || 390}>
        <header>
          <button aria-label={tr`Open ${within(n.full(d))}`}>
            <b>{isToday ? tr`Today` : n.weekday(d)}</b>
            <span>{isToday ? n.dayMonth(d) : `${n.dayMonth(d, 'short')} · ${relativeDay(d, t).toLowerCase()}`}</span>
          </button>
          {wx && (
            <em>
              <WxIcon sky={wx.sky} size={19} />
              {showTemp(wx.hi, fahrenheit.value)}
            </em>
          )}
        </header>
        <ul>
          {show.map((r, i) => (
            <li key={r.key} class={`ln ${r.kind}${r.done ? ' done' : ''}${r.occ && carried.value === r.occ.id ? ' lifted' : ''}`} data-occ={r.occ?.id}>
              <At t={r.time} />
              {r.kind === 'birthday' ? <Cake o={r.occ!} /> : r.occ ? <Dot o={r.occ} /> : <s />}
              <button class="name">
                <span>{r.text}</span>
                {more > 0 && i === show.length - 1 && <em>+{more}</em>}
              </button>
            </li>
          ))}
          {!rows.length && <li class="ln rest"><span class="none">{tr`Nothing planned`}</span></li>}
        </ul>
      </Tide>
    </section>
  );
}
