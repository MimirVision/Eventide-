/** An endless row (or column) of pages on native scrolling, with only the near ones in the page. */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Crest } from './Crest.tsx';
import { useFrame, useRest, useSize } from './hooks.ts';
import { calm, clamp } from './motion.ts';
import { wave } from './sizes.ts';

interface Props {
  axis: 'x' | 'y';
  /** The page that should be showing. */
  index: number;
  min: number;
  max: number;
  /** A page that stays in the document however far away it is: a finger is still holding on to something from it. */
  keep?: number | null;
  /** Without the pages to either side, for as long as something else needs the time. */
  alone?: boolean;
  /** Fires as soon as another page is nearest. */
  onNear?: (i: number) => void;
  /** Fires once movement has stopped. */
  onIndex: (i: number) => void;
  /** So far, in pixels, the water a page ends in goes on behind the first wave of the next one, until that is about to settle under its own sky. */
  deep?: number;
  children: (i: number, size: { w: number; h: number }) => ComponentChildren;
  class?: string;
  label?: string;
}

/** How far the stops reach to either side. They are laid out anew when it stands halfway to their end. */
const REACH = 40;
/**
 * The longest a row gets, in pixels. Browsers cut it off, Firefox at 17.9 million and the others at 33.5, and then it stands on a page
 * from years ago. In a wide window all the days are longer than that, so there are only those around one of them, the hub.
 */
const LONGEST = 16e6;

export function Pager({ axis, index, min, max, keep, alone, onNear, onIndex, deep, children, class: cls = '', label }: Props) {
  const [ref, size] = useSize<HTMLDivElement>();
  /** The page the ones in the document are around, and the only one awake. */
  const [near, setNear] = useState(index);
  /** The page nearest to where it stands. */
  const at = useRef(index);
  /** Where the app itself is scrolling to. Pages passed on such a trip are not a choice. */
  const going = useRef<number | null>(null);
  const [trip, setTrip] = useState({ still: true, tries: 0 });
  /** The stops are around this page. */
  const [mid, setMid] = useState(index);
  const want = useRef(index);
  want.current = index;
  const X = axis === 'x';
  const len = X ? size.w : size.h;
  const [hub, setHub] = useState(index);
  const room = len ? Math.floor(LONGEST / len / 2) : max - min;
  const lo = Math.max(min, hub - room);
  const hi = Math.min(max, hub + room);
  /** Too near an end that is not the last of them all. */
  const cramped = (page: number) => (lo > min && page - lo < REACH) || (hi < max && hi - page < REACH);
  const pos = () => (X ? ref.current!.scrollLeft : ref.current!.scrollTop);
  const put = (page: number, smooth = false) => {
    ref.current?.scrollTo({ [X ? 'left' : 'top']: (page - lo) * len, behavior: smooth ? 'smooth' : 'instant' });
    if (!smooth) ebb(page);
  };
  /** Exactly where it stands. */
  const spot = useRef(index);
  const ebb = (p: number) => {
    spot.current = p;
    if (deep) for (const x of ref.current?.querySelectorAll<HTMLElement>('.tail') ?? []) x.style.setProperty('--k', clamp((1 + Number(x.dataset.i) - p) * 6, 0, 1).toFixed(3));
  };
  /** Sets off for a page. What comes of it is looked at when it stands still; after two tries it goes there without a movement. */
  const travel = (page: number, tries = 0) => {
    rest.stop();
    rest.snap(false);
    going.current = page;
    setNear(page);
    if (Math.abs(page - mid) > REACH / 2) setMid(page);
    if (cramped(page)) setHub(page);
    setTrip({ still: calm.peek() || tries > 1, tries });
  };

  const rest = useRest(ref, {
    at: () => pos() / len + lo,
    len: () => len,
    offer: (page) => {
      for (const x of ref.current!.querySelectorAll<HTMLElement>('.stop')) x.style.scrollSnapAlign = Math.abs(Number(x.dataset.i) - page) > 1 ? 'none' : '';
    },
    arrive: (n) => {
      // Standing still where it was is not an arrival: the trip has not set off yet, or something cut it short.
      if (going.current !== null && going.current !== n && trip.tries < 5) return travel(going.current, trip.tries + 1);
      going.current = null;
      rest.snap(true);
      at.current = n;
      setNear(n);
      if (n !== want.current) onNear?.(n);
      onIndex(n);
      // A trip to where it is, only to lay out the stops, or the row.
      if (Math.abs(n - mid) > REACH / 2 || cramped(n)) travel(n, 2);
    },
    send: (n) => (going.current === null ? travel(n) : travel(going.current, trip.tries + 1)),
  });
  const read = useFrame(() => {
    if (!len || !ref.current) return;
    const p = pos() / len + lo;
    ebb(p);
    const n = (at.current = Math.round(p));
    if (going.current === null && n !== near) {
      setNear(n);
      onNear?.(n);
    }
    rest.moved();
  });
  useEffect(() => {
    const el = ref.current!;
    const taken = () => {
      if (going.current === null) return;
      going.current = null;
      rest.snap(true);
      rest.moved();
    };
    el.addEventListener('pointerdown', taken);
    return () => el.removeEventListener('pointerdown', taken);
  }, []);

  // A wheel moves too little to reach the next page by itself, so one push of it, or one stroke on a trackpad, turns one page.
  const turn = useRef<(by: number) => void>(() => undefined);
  turn.current = (by) => {
    const n = clamp((going.current ?? at.current) + by, min, max);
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
    rest.snap(true, at.current);
    setNear(at.current);
    put(at.current);
    // The window has become so much wider that the row is shorter now.
    if (cramped(at.current)) setHub(at.current);
  }, [len, lo]);
  useLayoutEffect(() => {
    const to = clamp(index, min, max);
    if (len && to !== (going.current ?? at.current)) travel(to);
  }, [index]);
  // The pages it goes to are in the document now.
  useLayoutEffect(() => {
    const to = going.current;
    if (!len || to === null) return;
    // The middle of a long trip is skipped, or all of it where nothing should move.
    if (trip.still || Math.abs(to - at.current) > 1) put((at.current = trip.still ? to : to - Math.sign(to - at.current)));
    if (trip.still) return rest.moved();
    const id = requestAnimationFrame(() => {
      put(to, true);
      rest.moved(500);
    });
    return () => cancelAnimationFrame(id);
  }, [trip]);

  /**
   * Where it can come to rest. These are not the pages themselves: those come and go on the way, and each time a browser would
   * look anew for the one to rest on. In Safari that could end in pages running past without an end.
   */
  const stops = useMemo(() => {
    const list: number[] = [];
    if (len) for (let i = Math.max(lo, mid - REACH); i <= Math.min(hi, mid + REACH); i++) list.push(i);
    return list.map((i) => <i key={i} class="stop" data-i={i} style={`${X ? 'left' : 'top'}:${(i - lo) * len}px;${X ? 'width' : 'height'}:${len}px`} />);
  }, [mid, len, lo, hi]);
  const pages: number[] = [];
  const side = alone ? 0 : 1;
  for (let i = Math.max(lo, near - side); i <= Math.min(hi, near + side); i++) pages.push(i);
  if (typeof keep === 'number' && !pages.includes(keep)) pages.push(keep);
  useLayoutEffect(() => ebb(spot.current), [near, keep, len]);
  return (
    <div class={`pages ${X ? 'px' : 'py'} ${cls}`} ref={ref} onScroll={read} aria-label={label}>
      <div style={`${X ? 'width' : 'height'}:${(hi - lo + 1) * len}px;${X ? 'height' : 'width'}:100%;position:relative`}>
        <div aria-hidden="true">{stops}</div>
        {len > 0 &&
          pages.map((i) => (
            <div key={i} class="page" inert={i !== near} style={`${X ? 'left' : 'top'}:${(i - lo) * len}px;width:${size.w}px;height:${size.h}px`}>
              {deep && (
                <div class="tail" data-i={i} style={`height:${deep}px`}>
                  <Crest h={wave(9, 9)} seed={i} width={size.w} class="under" />
                </div>
              )}
              {children(i, size)}
            </div>
          ))}
      </div>
    </div>
  );
}
