/** Pull down to put something away. Works with native scrolling inside. */
import { spring } from './motion.ts';

interface PullOptions {
  /** The element that moves. */
  panel: () => HTMLElement | null;
  /** The scroller inside it, if the touch began on one. */
  scroller?: (target: Element) => HTMLElement | null;
  move: (y: number) => void;
  /** Let go of, at so many pixels a millisecond. */
  close: (speed: number) => void;
}

export function onPull(el: HTMLElement, o: PullOptions): () => void {
  let y0 = 0;
  let x0 = 0;
  let mode: 'idle' | 'watch' | 'pull' | 'off' = 'idle';
  let list: HTMLElement | null = null;
  let v = 0;
  let lastY = 0;
  let lastT = 0;
  const s = spring(0, o.move, { k: 320, c: 32, rest: 0.4 });
  const start = (e: TouchEvent) => {
    if (e.touches.length !== 1) {
      mode = 'off';
      return;
    }
    const t = e.target as Element;
    // Sliders, date pickers and text fields keep their own gestures.
    if (t.closest('input[type=range], textarea, .nopull')) {
      mode = 'off';
      return;
    }
    y0 = lastY = e.touches[0].clientY;
    x0 = e.touches[0].clientX;
    lastT = e.timeStamp;
    v = 0;
    mode = 'watch';
    list = o.scroller?.(t) ?? null;
  };
  const move = (e: TouchEvent) => {
    if (mode !== 'watch' && mode !== 'pull') return;
    const y = e.touches[0].clientY;
    const dy = y - y0;
    const dx = e.touches[0].clientX - x0;
    if (mode === 'watch') {
      if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
      if (dy < 0 || Math.abs(dx) > Math.abs(dy) || (list && list.scrollTop > 0) || !e.cancelable) {
        mode = 'off';
        return;
      }
      mode = 'pull';
      y0 = y;
      s.stop();
    }
    if (e.cancelable) e.preventDefault();
    const dt = Math.max(1, e.timeStamp - lastT);
    v = v * 0.6 + ((y - lastY) / dt) * 0.4;
    lastY = y;
    lastT = e.timeStamp;
    s.jump(Math.max(0, y - y0));
  };
  const end = () => {
    if (mode === 'pull') {
      const h = o.panel()?.offsetHeight ?? 600;
      if (v > 0.55 || (s.value > Math.min(170, h * 0.3) && v > -0.2)) o.close(v);
      else s.to(0, v * 1000);
    }
    mode = 'idle';
  };
  el.addEventListener('touchstart', start, { passive: true });
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
  return () => {
    s.stop();
    el.removeEventListener('touchstart', start);
    el.removeEventListener('touchmove', move);
    el.removeEventListener('touchend', end);
    el.removeEventListener('touchcancel', end);
  };
}
