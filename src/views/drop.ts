/**
 * Holding an event, and carrying it to another day. The list, the month, the hours of a week and the page
 * of a day all take part, so an event can go from any of them to any other that is on the screen.
 */
import { signal } from '@preact/signals';
import type { Day } from '../core/cal.ts';
import { plainTitle } from '../core/store.ts';
import type { Occ } from '../core/types.ts';
import { besideThis } from '../ui/beside.ts';
import { clamp, mouse, wide } from '../ui/motion.ts';
import { onHold, type Point } from '../ui/press.ts';
import { canEdit, moveOcc, push, store } from '../state.ts';
import { dayMenu, eventMenu } from './actions.ts';
import { colorOf } from './rows.ts';

/** The day it would land on, while no hour is chosen. */
export const dropDay = signal<Day | null>(null);
/** The id of the event on its way. */
export const carried = signal<string | null>(null);
/** The day it was picked up on. It has to stay on the page: a finger whose first touch has gone is not heard any more. */
export const carriedFrom = signal<Day | null>(null);
/** The event as a label at the pointer. */
export const ghost = signal<{ x: number; y: number; text: string; color: string } | null>(null);

/** A block over the hours: an event on its way, one that gets longer, or a new one. */
export interface Hover {
  grid: Element;
  day: Day;
  from: number;
  to: number;
  occ: Occ | null;
  kind: 'new' | 'move' | 'end';
}
export const hover = signal<Hover | null>(null);
/** What is being written on a card beside it: it already lies among the hours, or its day is marked. */
export const planned = signal<{ day: Day; last: Day; from: number | null; to: number; text: string; color?: string } | null>(null);
/** Every hour grid on the page, and how it reads a point. */
export const grids = new Map<Element, (p: Point) => { day: Day; min: number }>();

export const SNAP = 15;
export const snap = (m: number): number => Math.round(m / SNAP) * SNAP;

/**
 * Scrolls what lies under a pointer near its edge, the faster the nearer. Something picked up right there
 * stays where it is until it has been moved towards the edge. `y`: where the pointer began.
 */
export function nudger(y: number): (el: HTMLElement | null | undefined, y: number) => boolean {
  let [top, bottom] = [y, y];
  let t = performance.now();
  let owed = 0;
  return (el, y) => {
    const at = performance.now();
    const passed = Math.min(50, at - t);
    t = at;
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const [head, foot] = el.matches('.scroller') ? [110, 130] : [50, 120];
    const up = y < bottom - 8 ? Math.max(0, r.top + head - y) / head : 0;
    const down = y > top + 8 ? Math.max(0, y - r.bottom + foot) / foot : 0;
    if (!up && !down) return false;
    owed += (down ? 1 : -1) * Math.min(1, up || down) ** 1.5 * 0.7 * passed;
    const step = Math.trunc(owed);
    owed -= step;
    const was = el.scrollTop;
    if (step) el.scrollTop += step;
    return el.scrollTop !== was;
  };
}

/** Whatever floats above a day does not hide it. */
export const dayUnder = (x: number, y: number, under = document.elementsFromPoint(x, y)) => under.map((e) => e.closest<HTMLElement>('[data-day]')).find((e) => e && !e.closest('[inert]'));

/** Writes something new for a day, or several. On a large screen that is done beside the day, and beside another one once the text names it. */
export function newOn(day: Day, node?: Element | null, o: { todo?: boolean; last?: Day } = {}): void {
  const at = (d: Day) => (root: Element) => [...root.querySelectorAll<HTMLElement>(`[data-day="${d}"]`)].find((e) => !e.closest('[inert]')) ?? null;
  const by = wide.peek() ? besideThis(node, (root) => at(planned.peek()?.day ?? day)(root), node?.getBoundingClientRect(), (root) => at(planned.peek()?.last ?? o.last ?? day)(root)) : undefined;
  push({ kind: 'quick', day, ...o, by });
}

export interface Trip {
  move(p: Point): void;
  end(): void;
  cancel(): void;
}

/** `day`: where it was taken from, which for a longer stay need not be its first. `home`: the hours it was taken from, and how far below its start. */
export function carry(occ: Occ, day: Day, p: Point, home?: { grid: Element; grab: number }): Trip {
  const label = { text: plainTitle(occ.ev.title), color: colorOf(occ) };
  // Only something with a time that ends the same day can go to an hour.
  const len = occ.allDay || occ.day !== occ.endDay ? null : occ.endMin - occ.startMin;
  const grab = home?.grab ?? Math.min((len ?? 0) / 2, 20);
  // Taken by its third day, a stay has its third day where it is dropped. A to-do from last week goes there itself.
  const lead = day >= occ.day && day <= occ.endDay ? day - occ.day : 0;
  let last = p;
  let to: { day: Day; from?: number } | null = null;
  let scroller: HTMLElement | null = null;
  let raf = 0;
  const nudge = nudger(p.y);
  // Held at the side of a week, a month or a day, the page turns, and goes on doing so. As above, not where it was picked up.
  let [left, right] = [p.x, p.x];
  let side: { pages: Element; by: number } | null = null;
  let since = 0;
  let turning = 0;
  const lean = (under: Element | undefined) => {
    const pages = under?.closest('.pages');
    const r = pages?.getBoundingClientRect();
    left = Math.min(left, last.x);
    right = Math.max(right, last.x);
    const near = mouse.peek() ? 26 : 18;
    const by = !r ? 0 : last.x < r.left + near && last.x < right - 8 ? -1 : last.x > r.right - near && last.x > left + 8 ? 1 : 0;
    if (by !== (side?.by ?? 0)) since = performance.now();
    side = by ? { pages: pages!, by } : null;
  };
  const aim = () => {
    const under = document.elementsFromPoint(last.x, last.y);
    lean(under[0]);
    let cell = dayUnder(last.x, last.y, under);
    if (home && cell?.contains(home.grid)) cell = undefined;
    const grid = cell ? cell.closest('.hgrid') : home?.grid;
    const at = len !== null && grid ? grids.get(grid)?.(last) : undefined;
    if (at) {
      const from = clamp(snap(at.min - grab), 0, 1440 - len!);
      to = { day: at.day, from };
      hover.value = { grid: grid!, kind: 'move', day: at.day, from, to: from + len!, occ };
      ghost.value = null;
      dropDay.value = null;
    } else {
      to = cell ? { day: Number(cell.dataset.day) - lead } : null;
      hover.value = null;
      ghost.value = { ...label, ...last };
      dropDay.value = cell ? Number(cell.dataset.day) : null;
    }
    // The sky is no day, but held up there the list still goes back to the days before.
    const on = grid ?? cell ?? under.find((e) => e.closest('.scroller') && !e.closest('[inert]'));
    scroller = on?.closest<HTMLElement>('.scroller, .vscroll, .dscroll') ?? null;
  };
  const tick = () => {
    const t = performance.now();
    if (side && t - since > 650) {
      side.pages.dispatchEvent(new CustomEvent('turn', { detail: side.by }));
      since = t + 250;
      turning = t + 900;
    }
    if (nudge(scroller, last.y) || t < turning) aim();
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    carried.value = null;
    carriedFrom.value = null;
    hover.value = null;
    ghost.value = null;
    dropDay.value = null;
  };
  carried.value = occ.id;
  carriedFrom.value = day;
  aim();
  raf = requestAnimationFrame(tick);
  return {
    move(q) {
      last = q;
      aim();
    },
    end() {
      stop();
      if (!to || (to.day === occ.day && (to.from ?? occ.startMin) === occ.startMin)) return;
      moveOcc(occ, to.day, to.from === undefined ? undefined : [to.from, to.from + len!]);
    },
    cancel: stop,
  };
}

/** Hold an event for its menu, keep moving to carry it off. On a day, beside its events, a hold begins something new. */
export function holdEvents(el: HTMLElement, o: { find?(id: string, day: Day): Occ | null | undefined; empty?: boolean } = {}): () => void {
  let trip: Trip | null = null;
  const find = o.find ?? ((id, day) => store.occurrence(id, day));
  return onHold<{ occ: Occ | null; day: Day; node: Element }>(el, {
    mouseDrag: true,
    pick: (x, e) => {
      if (x.closest('.tick, .hgrid')) return null;
      // The bar of a stay lies across several days: the one under the finger counts.
      const home = x.closest<HTMLElement>('[data-day]') ?? dayUnder(e.clientX, e.clientY);
      if (!home) return null;
      const node = x.closest<HTMLElement>('[data-occ]');
      const day = Number(home.dataset.day);
      const occ = (node && find(node.dataset.occ!, day)) || null;
      return occ || o.empty ? { occ, day, node: node ?? home } : null;
    },
    hold: ({ occ, day, node }, p) => (occ ? eventMenu(occ, p, node) : newOn(day, node)),
    menu: ({ occ, day, node }, p) => (occ ? eventMenu(occ, p, node) : dayMenu(day, p, node, (todo) => newOn(day, node, { todo }))),
    drag: {
      start: ({ occ, day }, p) => {
        if (!occ || !canEdit(occ)) return false;
        eventMenu(null);
        trip = carry(occ, day, p);
      },
      move: (p) => trip?.move(p),
      end: () => trip?.end(),
      cancel: () => trip?.cancel(),
    },
  });
}
