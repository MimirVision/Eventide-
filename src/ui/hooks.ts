import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';

/** Live size of an element. */
export function useSize<T extends HTMLElement>(): [{ current: T | null }, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, set] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => set((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** The notch and home-bar insets in px, readable from script. */
export const safe = signal({ top: 0, bottom: 0, left: 0, right: 0 });
export function watchSafeArea(): void {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;height:var(--st);padding:0 var(--sr) var(--sb) var(--sl);box-sizing:content-box';
  document.body.append(probe);
  const read = () => {
    const s = getComputedStyle(probe);
    const [top, bottom, left, right] = [s.height, s.paddingBottom, s.paddingLeft, s.paddingRight].map((x) => parseFloat(x) || 0);
    const v = safe.value;
    if (top !== v.top || bottom !== v.bottom || left !== v.left || right !== v.right) safe.value = { top, bottom, left, right };
  };
  // iOS tells these late now and then: a while after the start, or when a turn has long finished.
  const soon = () => (read(), setTimeout(read, 400));
  soon();
  addEventListener('resize', soon);
  new ResizeObserver(read).observe(probe, { box: 'border-box' });
}

/** With a mouse most computers keep a bar beside what can be scrolled, and it takes room. Then ours are slim, and sheets make up for them. */
export function watchBars(): void {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:0;top:0;width:60px;height:60px;overflow:hidden scroll;visibility:hidden;pointer-events:none';
  document.body.append(probe);
  const root = document.documentElement;
  const read = () => {
    probe.className = '';
    const bars = probe.offsetWidth > probe.clientWidth;
    probe.className = 'slim';
    root.classList.toggle('bars', bars);
    root.style.setProperty('--bar', bars ? `${probe.offsetWidth - probe.clientWidth}px` : '0px');
  };
  read();
  // A mouse plugged into a Mac brings them on.
  addEventListener('focus', read);
}

/**
 * How far a scroller has to move for something in it to be seen whole: below `above`, which its header covers,
 * and clear of the dock and of a message. The upper end counts more.
 */
export function outOfView(el: HTMLElement, what: Element | DOMRect, above: number): number {
  const box = el.getBoundingClientRect();
  const r = what instanceof Element ? what.getBoundingClientRect() : what;
  const bars = [...document.querySelectorAll('.dock, .toast')].map((x) => x.getBoundingClientRect()).filter((b) => b.height && b.left < box.right && b.right > box.left);
  const top = r.top - box.top - above;
  const bottom = r.bottom + 10 - Math.min(box.bottom, ...bars.map((b) => b.top));
  return top < 0 ? top : Math.max(0, Math.min(bottom, top));
}

/**
 * Tells where a scroller made of pages has come to rest. A browser stops them exactly, so one that stands
 * between two pages is either under a finger or was interrupted, as by the focus moving on. Those are sent the
 * rest of the way. Call what this returns whenever the scroller moves.
 * `at`: where it stands, counted in pages. `len`: the length of a page in px. `offer`: leaves only the stops from one page to another.
 */
export function useRest(
  ref: { current: HTMLElement | null },
  o: { at(): number; len(): number; offer(page: number): void; arrive(page: number): void; send(page: number): void },
): { moved(within?: number): void; stop(): void; snap(on: boolean, page?: number): void } {
  const to = useRef(o);
  to.current = o;
  const timer = useRef(0);
  const touched = useRef(false);
  const sent = useRef(false);
  /**
   * One flick turns one page. The stops say so too, but Chrome lets a quick flick run on for a moment before it looks for one, and by
   * then it may be past the next. With none beyond that to make for, it turns back. Other browsers look as soon as the finger leaves.
   */
  const offer = useRef((at: number) => void (/Chrome\//.test(navigator.userAgent) && to.current.offer(Math.round(at)))).current;
  useEffect(() => {
    const el = ref.current!;
    const touch = (e: TouchEvent) => {
      if (e.type === 'touchstart' && !touched.current) offer(to.current.at());
      touched.current = e.touches.length > 0;
    };
    const kinds = ['touchstart', 'touchend', 'touchcancel'] as const;
    for (const k of kinds) el.addEventListener(k, touch, { passive: true });
    return () => {
      clearTimeout(timer.current);
      for (const k of kinds) el.removeEventListener(k, touch);
    };
  }, []);
  return useRef({
    /** Snapping is for fingers. When something is laid out during a trip of the app's own, Safari would turn back to the stop it came from. */
    snap: (on: boolean, page = to.current.at()) => {
      if (on) offer(page);
      ref.current!.style.scrollSnapType = on ? '' : 'none';
    },
    stop: () => clearTimeout(timer.current),
    moved: (within = 80) => {
      clearTimeout(timer.current);
      let last = to.current.at();
      let still = 0;
      const look = () => {
        if (!ref.current?.clientWidth) return;
        const at = to.current.at();
        const page = Math.round(at);
        const off = Math.abs(at - page);
        // A page of a broken width never lines up to the pixel: after one attempt, close is good enough.
        if (off * to.current.len() < 1.5 || (off < 0.02 && sent.current)) {
          sent.current = false;
          offer(page);
          return to.current.arrive(page);
        }
        still = touched.current || Math.abs(at - last) > 0.001 ? 0 : still + 1;
        last = at;
        if (still === 3) {
          sent.current = true;
          to.current.send(page);
        }
        // Give that a while to set off, and if nothing comes of it, try again.
        else if (still > 12) still = 2;
        timer.current = window.setTimeout(look, 80);
      };
      timer.current = window.setTimeout(look, within);
    },
  }).current;
}

/** One rAF per frame, however many events arrive. */
export function useFrame(fn: () => void): () => void {
  const cb = useRef(fn);
  cb.current = fn;
  const id = useRef(0);
  useEffect(() => () => cancelAnimationFrame(id.current), []);
  return useRef(() => {
    if (id.current) return;
    id.current = requestAnimationFrame(() => {
      id.current = 0;
      cb.current();
    });
  }).current;
}

/** Whether the picture from last time is still in front (views/first.ts). What comes up behind it is there already, and does not rise again. */
export const pictured = (): boolean => !!document.getElementById('first')?.firstChild;
