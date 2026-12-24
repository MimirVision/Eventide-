import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { addMonths } from './core/cal.ts';
import { calm, clamp, low, sideways, wide } from './ui/motion.ts';
import { Add, Back, Dock, dockAt, VIEWS } from './ui/Dock.tsx';
import { Ghost, Menu, Toast } from './ui/Float.tsx';
import { useFrame, useRest } from './ui/hooks.ts';
import { composing, focused, handTo } from './ui/keyboard.ts';
import { dayOnShow, focus, goTo, layers, menu, openedDay, pop, push, settings, show, today, undoLast, useSet, view, type View } from './state.ts';
import { covered, DayLayer } from './views/Day.tsx';
import { Layers } from './views/Layers.tsx';
import { MonthView } from './views/Month.tsx';
import { Timeline } from './views/Timeline.tsx';
import { stride, WeekView } from './views/Week.tsx';
import { Welcome, welcoming } from './views/Welcome.tsx';
import { YearView } from './views/Year.tsx';
import { tips } from './views/tips.ts';

/** Phones: four views side by side, swiped or chosen in the dock. */
function Slim() {
  const ref = useRef<HTMLDivElement>(null);
  /** The view the app is scrolling to by itself; the ones it passes are not a choice. */
  const going = useRef<View | null>(null);
  const send = (i: number) => ref.current!.scrollTo({ left: (going.current ? VIEWS.indexOf(going.current) : i) * ref.current!.clientWidth, behavior: calm.peek() ? 'auto' : 'smooth' });
  const rest = useRest(ref, {
    at: () => clamp(ref.current!.scrollLeft / ref.current!.clientWidth, 0, VIEWS.length - 1),
    len: () => ref.current!.clientWidth,
    offer: (page) => ([...ref.current!.children] as HTMLElement[]).forEach((x, i) => (x.style.scrollSnapAlign = Math.abs(i - page) > 1 ? 'none' : '')),
    arrive: (i) => {
      const v = VIEWS[i];
      if (going.current && going.current !== v) return send(i);
      going.current = null;
      rest.snap(true);
      if (v !== view.value) view.value = v;
    },
    send,
  });
  const read = useFrame(() => {
    const el = ref.current;
    if (!el?.clientWidth) return;
    dockAt.value = el.scrollLeft / el.clientWidth;
    rest.moved();
  });
  // Something outside the pager changed the view.
  const v = view.value;
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current!;
    const x = VIEWS.indexOf(v) * el.clientWidth;
    rest.stop();
    const there = Math.abs(el.scrollLeft - x) <= 2;
    // Called back before it has set off, it stands where it should, and yet has to be stopped.
    if (!there || going.current) {
      going.current = there || first.current || calm.value ? null : v;
      rest.snap(!going.current, VIEWS.indexOf(v));
      el.scrollTo({ left: x, behavior: going.current ? 'smooth' : 'auto' });
    }
    first.current = false;
  }, [v]);
  useEffect(() => {
    const fix = () => {
      const el = ref.current;
      if (el) el.scrollLeft = VIEWS.indexOf(view.value) * el.clientWidth;
    };
    addEventListener('resize', fix);
    return () => removeEventListener('resize', fix);
  }, []);
  // Only the view on screen takes the keyboard and the screen reader, and none does behind the page of a day.
  const off = (x: View) => v !== x || covered.value;
  return (
    <>
      {/* Behind the page of a day there is nothing left in it to come to, and then a browser would offer the box itself. */}
      <div class="pager" ref={ref} tabIndex={-1} onScroll={read} onPointerDown={() => ((going.current = null), rest.snap(true))}>
        <div class="pane" tabIndex={-1} inert={off('year')}><YearView /></div>
        <div class="pane" tabIndex={-1} inert={off('month')}><MonthView /></div>
        <div class="pane" tabIndex={-1} inert={off('timeline')}><Timeline /></div>
        <div class="pane" tabIndex={-1} inert={off('week')}><WeekView /></div>
      </div>
      <DayLayer />
      <Dock go={(x: View) => (view.value = x)} />
    </>
  );
}

/** A phone on its side: the week, as wide as the screen. Upright again, the view from before is back. */
function Side() {
  return (
    <div class="side">
      <div class="pane" tabIndex={-1} inert={covered.value}><WeekView /></div>
      <DayLayer />
      <Back />
      <Add />
    </div>
  );
}

/** Tablets and computers: the days always on the left, one larger view beside them. */
function Broad() {
  const v = view.value === 'timeline' ? 'month' : view.value;
  useLayoutEffect(() => {
    if (view.peek() === 'timeline') view.value = 'month';
  }, [view.value]);
  // Choosing a day anywhere brings it up on the left.
  const day = focus.value;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else goTo(focus.peek(), true);
  }, [day]);
  return (
    <div class="broad">
      <div class="left"><Timeline /></div>
      <div class="right">
        <div class="pane" key={v} tabIndex={-1} inert={covered.value}>{v === 'year' ? <YearView /> : v === 'week' ? <WeekView /> : <MonthView bare />}</div>
        <DayLayer />
        <Dock go={show} />
      </div>
    </div>
  );
}

const typing = (e: KeyboardEvent) => (e.target as Element | null)?.matches?.('input, textarea, select, [contenteditable]');

function keys(e: KeyboardEvent): void {
  if (composing(e)) return;
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z' && !typing(e) && !layers.value.some((l) => !l.leaving)) {
    e.preventDefault();
    menu.value = null;
    return undoLast();
  }
  if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
  if (e.key === 'Escape') {
    if (menu.value) menu.value = null;
    else if (layers.value.some((l) => !l.leaving)) pop();
    else openedDay.value = null;
    return;
  }
  if (typing(e) || layers.value.some((l) => !l.leaving) || menu.value) return;
  const go = (n: number) => {
    const d = openedDay.value ? focus.value + n : view.value === 'week' || sideways.value ? focus.value + n * stride() : view.value === 'month' ? addMonths(focus.value, n) : view.value === 'year' ? addMonths(focus.value, n * 12) : focus.value + n;
    if (openedDay.value) openedDay.value = { day: d, from: null, num: null };
    goTo(d);
  };
  const act: Record<string, () => void> = {
    n: () => push({ kind: 'quick', day: dayOnShow() }),
    '/': () => push({ kind: 'search' }),
    t: () => {
      if (openedDay.value) openedDay.value = { day: today.value, from: null, num: null };
      goTo(today.value);
    },
    d: () => (openedDay.value = { day: focus.value, from: null, num: null }),
    w: () => ((openedDay.value = null), show('week')),
    m: () => ((openedDay.value = null), show('month')),
    y: () => ((openedDay.value = null), show('year')),
    ArrowLeft: () => go(-1),
    ArrowRight: () => go(1),
    0: () => useSet(null),
    ...Object.fromEntries(settings.value.sets.slice(0, 9).map((s, i) => [i + 1, () => useSet(s)])),
  };
  const f = act[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!f) return;
  e.preventDefault();
  f();
  requestAnimationFrame(follow);
}

/** A page or a view that has gone took the focus along. What came in its place has it now, so that Tab and the arrows go on from there. */
function follow(): void {
  if (focused()) return;
  const now = () => document.querySelector<HTMLElement>(openedDay.peek() ? '.dayroom' : '.pane:not([inert])');
  handTo(() => now()?.querySelector<HTMLElement>('.page:not([inert]) :is(.dscroll, .vscroll)') ?? now());
}

export function App() {
  useEffect(() => {
    addEventListener('keydown', keys);
    addEventListener('pointerover', tips);
    return () => {
      removeEventListener('keydown', keys);
      removeEventListener('pointerover', tips);
    };
  }, []);
  const asleep = welcoming() || layers.value.some((l) => !l.leaving);
  return (
    <>
      <main class="stage" inert={asleep}>{sideways.value ? <Side /> : wide.value ? <Broad /> : low.value ? <div class="side"><Slim /></div> : <Slim />}</main>
      <Layers />
      <Welcome />
      <Menu />
      <Ghost />
      <Toast />
    </>
  );
}
