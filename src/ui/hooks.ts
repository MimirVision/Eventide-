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
  probe.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;height:env(safe-area-inset-top);padding:0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);box-sizing:content-box';
  document.body.append(probe);
  const read = () => {
    const s = getComputedStyle(probe);
    const [top, bottom, left, right] = [s.height, s.paddingBottom, s.paddingLeft, s.paddingRight].map((x) => parseFloat(x) || 0);
    const v = safe.value;
    if (top !== v.top || bottom !== v.bottom || left !== v.left || right !== v.right) safe.value = { top, bottom, left, right };
  };
  // iOS sometimes updates these only after the turn has finished.
  const soon = () => (read(), setTimeout(read, 400));
  soon();
  addEventListener('resize', soon);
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
