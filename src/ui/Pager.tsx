/** An endless row (or column) of pages on native scrolling, with only the near ones in the page. */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useFrame, useRest, useSize } from './hooks.ts';
import { calm } from './motion.ts';

interface Props {
  axis: 'x' | 'y';
  /** The page that should be showing. */
  index: number;
  min: number;
  max: number;
  /** A page that stays in the document however far away it is: a finger is still holding on to something from it. */
  keep?: number | null;
  /** Fires as soon as another page is nearest. */
  onNear?: (i: number) => void;
  /** Fires once movement has stopped. */
  onIndex: (i: number) => void;
  /** Exact position while moving, for effects. */
  onAt?: (at: number) => void;
  children: (i: number, size: { w: number; h: number }) => ComponentChildren;
  class?: string;
  label?: string;
}

export function Pager({ axis, index, min, max, keep, onNear, onIndex, onAt, children, class: cls = '', label }: Props) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [near, setNear] = useState(index);
  const at = useRef(index);
  /** Where the app itself is scrolling to. Pages passed on such a trip are not a choice. */
  const going = useRef<number | null>(null);
  const want = useRef(index);
  want.current = index;
  const X = axis === 'x';
  const len = X ? size.w : size.h;
  const pos = () => (X ? ref.current!.scrollLeft : ref.current!.scrollTop);
  const put = (page: number, smooth = false) => ref.current?.scrollTo({ [X ? 'left' : 'top']: (page - min) * len, behavior: smooth ? 'smooth' : 'instant' });
  /** A page to be on at once, as soon as it is in the document. Until then a browser would stop at the nearest one that is. */
  const jump = useRef<number | null>(null);
  /** Sets off for a page. The middle of a long trip is skipped, or all of it where nothing should move. */
  const travel = (page: number) => {
    const still = calm.peek();
    going.current = still ? null : page;
    if (still || Math.abs(page - at.current) > 1) {
      at.current = jump.current = still ? page : page - Math.sign(page - at.current);
      setNear(at.current);
    }
    if (!still) requestAnimationFrame(() => put(page, true));
  };

  const rest = useRest(ref, {
    at: () => pos() / len + min,
    len: () => len,
    arrive: (n) => {
      // Standing still where it was is not an arrival: the trip has not set off yet, or something cut it short.
      if (going.current !== null && going.current !== n) return travel(going.current);
      going.current = null;
      if (n !== want.current) onNear?.(n);
      onIndex(n);
    },
    send: (n) => (going.current === null ? put(n, !calm.peek()) : travel(going.current)),
  });
  const read = useFrame(() => {
    if (!len || !ref.current) return;
    const p = pos() / len + min;
    onAt?.(p);
    const n = Math.round(p);
    if (n !== at.current) {
      at.current = n;
      setNear(n);
      if (going.current === null) onNear?.(n);
    }
    rest.moved();
  });
  useEffect(() => {
    const el = ref.current!;
    const taken = () => (going.current = null);
    el.addEventListener('pointerdown', taken);
    return () => el.removeEventListener('pointerdown', taken);
  }, []);

  // A wheel moves too little to reach the next page by itself, so one push of it, or one stroke on a trackpad, turns one page.
  const turn = useRef<(by: number) => void>(() => undefined);
  turn.current = (by) => {
    const n = Math.min(max, Math.max(min, (going.current ?? at.current) + by));
    if (n !== want.current) onNear?.(n);
  };
  // Something else asks for the next page, or the one before.
  useEffect(() => {
    const el = ref.current!;
    const asked = (e: Event) => turn.current((e as CustomEvent<number>).detail);
    el.addEventListener('turn', asked);
    return () => el.removeEventListener('turn', asked);
  }, []);
  useEffect(() => {
    const el = ref.current!;
    let sum = 0;
    let last = { t: 0, v: 0 };
    let turned = -1e9;
    let spent = false;
    const wheel = (e: WheelEvent) => {
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      const v = (X ? e.deltaX || (e.shiftKey ? e.deltaY : 0) : e.deltaY) * unit;
      if (e.ctrlKey || !v || Math.abs(v) < Math.abs((X ? e.deltaY : e.deltaX) * unit)) return;
      // Something inside that can still scroll this way goes first.
      for (let n = e.target as HTMLElement | null; n && n !== el; n = n.parentElement) {
        const room = X ? n.scrollWidth - n.clientWidth : n.scrollHeight - n.clientHeight;
        if (room < 2 || !/auto|scroll/.test(getComputedStyle(n)[X ? 'overflowX' : 'overflowY'])) continue;
        const p = X ? n.scrollLeft : n.scrollTop;
        if (v > 0 ? p < room - 1 : p > 1) return;
      }
      e.preventDefault();
      // The tail of a stroke keeps sending ever smaller steps; a pause, a turn or a new push starts afresh.
      const push = Math.abs(v) >= 100 || Math.abs(v) > Math.abs(last.v) * 1.5 + 8;
      if (e.timeStamp - last.t > 140 || v * last.v < 0 || (spent && push && e.timeStamp - turned > 320)) {
        sum = 0;
        spent = false;
      }
      last = { t: e.timeStamp, v };
      if (spent) return;
      sum += v;
      if (Math.abs(sum) < 40) return;
      spent = true;
      turned = e.timeStamp;
      turn.current(Math.sign(sum));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  // First layout, and every resize, lands exactly on the current page. So does a new day, which moves them all.
  useLayoutEffect(() => {
    if (!len) return;
    at.current = going.current ?? at.current;
    going.current = null;
    setNear(at.current);
    put(at.current);
  }, [len, min]);
  useLayoutEffect(() => {
    if (!len || index === (going.current ?? at.current)) return;
    rest.stop();
    travel(index);
  }, [index]);
  useLayoutEffect(() => {
    if (jump.current !== near) return;
    jump.current = null;
    put(near);
  }, [near]);

  const pages: number[] = [];
  for (let i = Math.max(min, near - 1); i <= Math.min(max, near + 1); i++) pages.push(i);
  if (typeof keep === 'number' && !pages.includes(keep)) pages.push(keep);
  return (
    <div class={`pages ${X ? 'px' : 'py'} ${cls}`} ref={ref} onScroll={read} aria-label={label}>
      <div style={`${X ? 'width' : 'height'}:${(max - min + 1) * len}px;${X ? 'height' : 'width'}:100%;position:relative`}>
        {len > 0 &&
          pages.map((i) => (
            <div key={i} class="page" inert={i !== near} style={`${X ? 'left' : 'top'}:${(i - min) * len}px;width:${size.w}px;height:${size.h}px`}>
              {children(i, size)}
            </div>
          ))}
      </div>
    </div>
  );
}
