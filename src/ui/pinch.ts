/** Two fingers moving apart or together. The page itself never zooms (see #app in base.css). */
import type { Point } from './press.ts';

interface PinchOptions {
  start: (middle: Point) => void;
  /** `ratio` is the distance between the fingers compared with the start. */
  move: (ratio: number, middle: Point) => void;
  end: () => void;
}

export function onPinch(el: HTMLElement, o: PinchOptions): () => void {
  let from = 0;
  const gap = (t: TouchList) => Math.max(1, Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY));
  const mid = (t: TouchList): Point => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  const start = (e: TouchEvent) => {
    if (e.touches.length !== 2) return end();
    from = gap(e.touches);
    if (e.cancelable) e.preventDefault();
    o.start(mid(e.touches));
  };
  const move = (e: TouchEvent) => {
    if (!from || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    o.move(gap(e.touches) / from, mid(e.touches));
  };
  const end = () => {
    if (!from) return;
    from = 0;
    o.end();
  };
  el.addEventListener('touchstart', start, { passive: false });
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
  return () => {
    el.removeEventListener('touchstart', start);
    el.removeEventListener('touchmove', move);
    el.removeEventListener('touchend', end);
    el.removeEventListener('touchcancel', end);
  };
}
