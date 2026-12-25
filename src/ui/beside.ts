/** On large screens a card stands beside what it is about, and everything else stays in reach. */
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { clamp } from './motion.ts';

/** What a card stands beside. Views draw their days anew all the time, so it is looked for each time. */
export interface Anchor {
  /** The view it is in. Once that has gone, so has the reason for the card. */
  root: Element;
  find(): Element | null;
  /** Where the pointer was: beside something as wide as the view there is no room, so the card goes above or below that point. */
  x: number;
  /** Where it is to begin with, when it is about to be drawn. */
  at?: DOMRect;
}

const VIEWS = '.timeline, .month, .week, .year, .dayroom';
let hit: { el: Element; x: number } | null = null;
/** Remembers what was pressed last. */
export function watchHits(): void {
  for (const k of ['pointerdown', 'pointerup', 'contextmenu'] as const) addEventListener(k, (e) => e.target instanceof Element && (hit = { el: e.target, x: e.clientX }), true);
  addEventListener('keydown', () => (hit = null), true);
}

const box = (el: Element) => el.getBoundingClientRect();
const awake = (el: Element) => !el.closest('[inert]');

/** An event as it stands in a view, on this day when it is there on several. */
export function besideEvent(id: string, from: Element | null = hit?.el ?? document.activeElement, day?: number): Anchor | undefined {
  const el = from?.closest('[data-occ]');
  const root = (el ?? from)?.closest(VIEWS);
  if (!root || from!.closest('.layerwrap')) return undefined;
  const own = day ?? (el?.closest<HTMLElement>('[data-day]')?.dataset.day || undefined);
  const x = hit?.x ?? (el ? box(el).left + Math.min(120, box(el).width / 2) : innerWidth / 2);
  return {
    root,
    x,
    find: () => {
      const all = [...root.querySelectorAll<HTMLElement>(`[data-occ="${CSS.escape(id)}"]`)].filter(awake);
      return all.find((e) => e.closest<HTMLElement>('[data-day]')?.dataset.day === String(own)) ?? all[0] ?? null;
    },
  };
}

/** Something that has no event yet: hours that were drawn, or a day. */
export function besideThis(el: Element | null | undefined, find: (root: Element) => Element | null, at?: DOMRect): Anchor | undefined {
  const root = el?.closest(VIEWS);
  return root ? { root, x: hit?.x ?? innerWidth / 2, find: () => find(root), at } : undefined;
}

const EDGE = 12;
const GAP = 10;
/** Puts the card where it hides least: to the right, else to the left, else below or above. */
function put(card: HTMLElement, a: DOMRect, x: number): void {
  const [w, h] = [card.offsetWidth, card.offsetHeight];
  const right = a.right + GAP + w <= innerWidth - EDGE;
  const left = !right && a.left - GAP - w >= EDGE;
  const below = a.bottom + GAP + h <= innerHeight - EDGE || innerHeight - a.bottom > a.top;
  const to = right || left ? [right ? a.right + GAP : a.left - GAP - w, a.top - 14] : [x - w / 2, below ? a.bottom + GAP : a.top - GAP - h];
  const [l, t] = [clamp(to[0], EDGE, innerWidth - w - EDGE), clamp(to[1], EDGE, Math.max(EDGE, innerHeight - h - EDGE))];
  card.style.left = `${Math.round(l)}px`;
  card.style.top = `${Math.round(t)}px`;
  // It grows out of what it belongs to.
  card.style.transformOrigin = `${clamp(a.left + Math.min(a.width / 2, 40) - l, 0, w)}px ${clamp(a.top + a.height / 2 - t, 0, h)}px`;
}

/** Keeps a card beside its anchor. `lost`: the view has gone, or it has been scrolled out of sight. `still`: somebody writes in it, so it only moves when it is in the way. */
export function useBeside(card: { current: HTMLElement | null }, by: Anchor | null | undefined, lost: () => void, still = false): void {
  const off = useRef(lost);
  off.current = lost;
  const place = useRef(() => undefined as void);
  place.current = () => {
    const el = card.current;
    if (!by || !el) return;
    if (!by.root.isConnected) return off.current();
    const what = by.find();
    // Deleted or moved away by somebody else: the card says so, and stays where it is.
    if (!what) return el.style.left ? undefined : put(el, by.at ?? new DOMRect(innerWidth / 2, innerHeight / 3, 0, 0), by.x);
    const a = box(what);
    if (still && el.style.left) {
      const r = box(el);
      const free = r.right < a.left || r.left > a.right || r.bottom < a.top || r.top > a.bottom;
      if (free && r.bottom <= innerHeight - EDGE + 1 && r.right <= innerWidth - EDGE + 1) return;
      return put(el, a, by.x);
    }
    const port = what.closest('.scroller, .vscroll, .dscroll');
    const p = port && box(port);
    if (p && (a.bottom < p.top + 4 || a.top > p.bottom - 4)) return el.dataset.set ? off.current() : put(el, a, by.x);
    // Of something higher than the view the part that shows counts.
    const top = p ? Math.max(a.top, p.top) : a.top;
    put(el, new DOMRect(a.left, top, a.width, (p ? Math.min(a.bottom, p.bottom) : a.bottom) - top), by.x);
    el.dataset.set = '';
  };
  useLayoutEffect(() => place.current());
  useEffect(() => {
    if (!by) return;
    let id = 0;
    const soon = () => {
      cancelAnimationFrame(id);
      id = requestAnimationFrame(() => place.current());
    };
    addEventListener('scroll', soon, true);
    addEventListener('resize', soon);
    const size = new ResizeObserver(soon);
    size.observe(card.current!);
    // What comes in from the calendar moves things without telling.
    const now = setInterval(soon, 400);
    return () => {
      cancelAnimationFrame(id);
      clearInterval(now);
      size.disconnect();
      removeEventListener('scroll', soon, true);
      removeEventListener('resize', soon);
    };
  }, []);
}
