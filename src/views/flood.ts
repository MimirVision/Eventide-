/** How a day opens: the water of the place it was tapped rises until it fills the page, and sinks back to where the day belongs. */
import type { Day } from '../core/cal.ts';
import { crest, PERIOD } from '../ui/Crest.tsx';
import { calm, drop, EASE, halt, leave, run } from '../ui/motion.ts';
import { wave as swell } from '../ui/sizes.ts';
import { dayBg, numeralIn, view, type Numeral, type OpenDay, type View } from '../state.ts';

const UP = 620;
const DOWN = 460;
/** How high the waves are where the place has none of its own. */
const high = () => swell(12, 14);
const PAGE = '.page:not([inert])';
type Point = [x: number, y: number];
const to = ([x, y]: Point): Keyframe => ({ transform: `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)` });
const at = (el: Element): Point => {
  const m = new DOMMatrix(getComputedStyle(el).transform);
  return [m.e, m.f];
};
/** The waves along the edges of a page, and the pages that are on their way out. */
const waves = new WeakMap<HTMLElement, HTMLElement[]>();
const going = new WeakSet<HTMLElement>();

/**
 * Three frames, one in the other. The first cuts off what is above and to the left, the second what is below and to the right,
 * and the third moves the other way, so that what is written stands still. Unlike a clip that grows, this needs no painting,
 * and everything stays in step.
 */
const frames = (el: Element): Element[] => [el, el.firstElementChild!, el.firstElementChild!.firstElementChild!];
/**
 * Water spreads before it rises, and sinks before it draws together: the sides, which have no waves, are out of sight most of the
 * time, and the lower edge has left before the layers below come up. This is where the frames are in between.
 */
function between(from: Point[], goal: Point[], back: boolean): Point[] {
  const now = back ? from : goal;
  const [a, c]: Point[] = [[now[0][0], from[0][1] + (goal[0][1] - from[0][1]) * turn(back)], now[2]];
  return [a, [-a[0] - c[0], -a[1] - c[1]], c];
}
const turn = (back: boolean) => (back ? 0.3 : 0.7);
const move = (el: Element, from: Point[], mid: Point[], goal: Point[], back: boolean) =>
  Promise.all(frames(el).map((x, i) => run(x, [to(from[i]), { ...to(mid[i]), offset: turn(back) }, to(goal[i])], back ? DOWN : UP, EASE.glide, 0, back)));

/** A wave along the upper edge of the water or, upside down, along the lower one. It is the one of the place itself where that has one from side to side. */
function wave(room: HTMLElement, day: Day, own: SVGSVGElement | null, down: boolean): HTMLElement {
  const out = document.createElement('div');
  const n = Math.ceil(room.clientWidth / PERIOD) + 1;
  out.className = 'edge';
  out.setAttribute('aria-hidden', 'true');
  out.style.setProperty('--bg', dayBg(day));
  out.innerHTML = `<div><div><div${down ? ' style="transform:scaleY(-1)"' : ''}></div></div></div>`;
  const inner = out.querySelector(':scope > div > div > div')!;
  if (own) {
    const same = own.cloneNode(true) as SVGSVGElement;
    same.style.transform = getComputedStyle(own).transform;
    same.style.animation = 'none';
    inner.append(same);
  } else inner.innerHTML = `<svg class="crest" width="${n * PERIOD}" height="${high() + 2}" style="top:${-high()}px"><path d="${crest(high(), day, n)}"/></svg>`;
  // The upper one lies below the page, and so below the next day as well, should one be opened meanwhile. The lower one is part of it: they fade as one.
  if (down) room.append(out);
  else room.before(out);
  return out;
}

/** Lets the water move between a rectangle on the screen and the whole page. On the way back it starts from wherever it is. */
function flood(room: HTMLElement, day: Day, box: DOMRect, r: DOMRect, place: Element | null | undefined, back: boolean): Promise<unknown> {
  const across = r.left <= box.left + 1 && r.right >= box.right - 1;
  const own = across ? (place?.querySelector<SVGSVGElement>('.crest') ?? null) : null;
  const up = own ? own.height.baseVal.value - 2 : high();
  const left = Math.max(0, r.left - box.left);
  const right = Math.max(0, box.right - r.right);
  const top = Math.max(0, r.top - box.top);
  const under = Math.max(0, box.bottom - r.bottom);
  // The lower wave hangs below the edge, so the edge starts that much higher.
  const bottom = under ? Math.min(under + up, box.height - top) : 0;
  const shut: Point[] = [[left, top], [-left - right, -top - bottom], [right, bottom]];
  const full: Point[] = [[0, 0], [0, 0], [0, 0]];
  const [from, goal] = back ? [frames(room).map(at), shut] : [shut, full];
  const mid = between(from, goal, back);
  frames(room).forEach(halt);
  waves.get(room)?.forEach((e) => e.remove());
  const edges: HTMLElement[] = [];
  const edge = (down: boolean) => {
    const line = (p: Point[]): Point[] => [down ? [0, box.height + p[1][1]] : p[0], [p[1][0], 0], [p[2][0], 0]];
    const e = wave(room, day, own, down);
    edges.push(e);
    if (!back && !down) void run(e.querySelector('path'), [{ transform: 'none' }, { transform: 'scaleY(1.9)', offset: 0.3 }, { transform: 'scaleY(1.2)' }], UP, 'ease-out');
    return move(e, line(from), line(mid), line(goal), back);
  };
  if (top) void edge(false);
  if (bottom) void edge(true);
  waves.set(room, edges);
  return move(room, from, mid, goal, back).then(() => edges.forEach((e) => e.remove()));
}

/** The layers below the first one come up out of the depth after it, or go back down there. Until then it is all the water of the day itself. */
function deeper(room: HTMLElement, box: DOMRect, back: boolean): void {
  const first = room.querySelector<HTMLElement>(`${PAGE} .mod`);
  const rest = [...room.querySelectorAll(`${PAGE} :is(.mod:not(:first-child), .dfoot)`)];
  if (!first || !rest.length) return;
  const far = at(rest[0])[1] + box.bottom + 16 - rest[0].getBoundingClientRect().top;
  if (far <= 0) return;
  first.style.setProperty('--floor', `${Math.ceil(box.bottom - first.getBoundingClientRect().bottom)}px`);
  room.classList.add('moving');
  if (back) rest.forEach((x) => void leave(x, to([0, far]), DOWN / 2, EASE.glide)); // gone before the lower edge comes up
  else void Promise.all(rest.map((x) => run(x, [to([0, far]), to([0, 0])], UP, EASE.glide, 90))).then(() => going.has(room) || room.classList.remove('moving'));
}

/** The large date laid over a small one: the same middle, the same size. */
function flight(num: Element, small: Numeral): Keyframe {
  halt(num);
  const r = num.getBoundingClientRect();
  const own = numeralIn(num)!;
  const s = small.size / own.size;
  return { transform: `translate(${(small.x - r.left - (own.x - r.left) * s).toFixed(1)}px,${(small.y - r.top - (own.y - r.top) * s).toFixed(1)}px) scale(${s.toFixed(4)})` };
}

/** What was written there, fading while the water rises over it. */
function echo(room: HTMLElement, place: Element, box: DOMRect, r: DOMRect): void {
  const old = place.cloneNode(true) as HTMLElement;
  old.querySelectorAll('[inert], .sways, .crest, .clip').forEach((x) => x.remove());
  old.querySelectorAll<HTMLElement>('.water').forEach((x) => (x.style.background = 'none'));
  old.querySelectorAll<HTMLElement>('[data-num]').forEach((x) => (x.style.visibility = 'hidden'));
  old.style.cssText += `;position:absolute;left:${r.left - box.left}px;top:${r.top - box.top}px;right:auto;bottom:auto;width:${r.width}px;height:${r.height}px;margin:0;background:none;transition:none`;
  const frame = document.createElement('div');
  frame.className = 'echo';
  frame.inert = true;
  frame.setAttribute('aria-hidden', 'true');
  frame.append(old);
  frames(room)[2].append(frame);
  void run(frame, [{ opacity: 1 }, { opacity: 0 }], 150, 'linear').then(() => frame.remove());
}

/** A day without a place in the view behind: its water comes up from the bottom, and goes back down there. */
const below = (box: DOMRect) => new DOMRect(box.left, box.bottom + 2 * high(), box.width, 0);

export function rise(room: HTMLElement, { day, from, num: small, by: place }: OpenDay): Promise<unknown> {
  if (calm.value) return run(room, [{ opacity: 0 }, { opacity: 1 }], 140);
  const box = room.getBoundingClientRect();
  const num = room.querySelector(`${PAGE} .hnum`);
  if (num && small) void run(num, [flight(num, small), { transform: 'none' }], UP);
  room.querySelectorAll(small ? `${PAGE} .arrive` : `${PAGE} :is(.hnum, .arrive)`).forEach((x, i) => void run(x, [{ opacity: 0, transform: 'translateY(26px)' }, { opacity: 1, transform: 'none' }], UP, EASE.glide, 110 + i * 48));
  void run(room.querySelector('.dbar'), [{ opacity: 0 }, { opacity: 1 }], 400, 'linear', 160);
  if (from?.height && place?.matches('.band, .panel, .wcard, .wday') && from.right > box.left + 1) echo(room, place, box, from);
  deeper(room, box, false);
  return flood(room, day, box, from?.height ? from : below(box), place, false);
}

/** Where a day is to be seen in the view behind the page. */
const HOMES: Partial<Record<View, string[]>> = { timeline: ['.timeline .band'], month: ['.panel', `.month ${PAGE} .cell`], week: [`.week ${PAGE} .wday`, `.week ${PAGE} .wcard`] };
function home(day: Day): Element | null {
  for (const x of HOMES[view.peek()] ?? []) {
    const el = document.querySelector(`${x}[data-day="${day}"]`);
    if (el) return el;
  }
  return null;
}

const FADE: Keyframe[] = [{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }];

/** `pulled`: the speed it was let go of, if it was pulled down by hand. */
export function sink(room: HTMLElement, day: Day, pulled: number | null): Promise<unknown> {
  going.add(room);
  if (pulled !== null || calm.value) {
    waves.get(room)?.forEach((e) => e.remove());
    return drop(room, pulled ?? 0);
  }
  const box = room.getBoundingClientRect();
  let place = home(day);
  let r = place?.getBoundingClientRect();
  if (!r || r.bottom < box.top + 24 || r.top > box.bottom - 24) {
    place = null;
    r = below(box);
  }
  // The date goes back to where it came from. Everything else is gone before it lands, and what is written there comes through at the end.
  const num = room.querySelector(`${PAGE} .hnum`);
  const small = num && num.getBoundingClientRect().bottom > box.top + 60 ? numeralIn(place) : null;
  if (small) {
    const { transform } = getComputedStyle(num!);
    void run(num, [{ transform }, flight(num!, small)], 380, EASE.glide, 0, true);
  }
  room.querySelectorAll(`${small ? `${PAGE} .arrive` : `${PAGE} :is(.hnum, .arrive)`}, .dbar`).forEach((x) => {
    const { opacity, transform } = getComputedStyle(x);
    halt(x);
    void run(x, [{ opacity, transform }, { opacity: 0, transform, offset: 0.24 }, { opacity: 0, transform }], DOWN, 'linear', 0, true);
  });
  deeper(room, box, true);
  return Promise.all([flood(room, day, box, r, place, true), run(room, FADE, DOWN, 'linear', 0, true)]);
}
