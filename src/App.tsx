import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { calm, clamp, desk, low, sideways, wide } from './ui/motion.ts';
import { Add, Back, Dock, dockAt, VIEWS } from './ui/Dock.tsx';
import { listenToBack } from './ui/back.ts';
import { Ghost, Menu, Toast } from './ui/Float.tsx';
import { useFrame, useRest } from './ui/hooks.ts';
import { busy, focus, goTo, settings, show, view, type View } from './state.ts';
import { Bar } from './views/Bar.tsx';
import { covered, DayLayer } from './views/Day.tsx';
import { DropZone } from './views/Files.tsx';
import { listenToKeys } from './views/keys.ts';
import { Layers } from './views/Layers.tsx';
import { MonthView } from './views/Month.tsx';
import { watchPrint } from './views/Print.tsx';
import { Timeline } from './views/Timeline.tsx';
import { WeekView } from './views/Week.tsx';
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

/** Tablets and computers: the days on the left, one larger view beside them. A computer can do without the days. */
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
  const [bar, setBar] = useState(0);
  const alone = desk.value && !settings.value.days;
  return (
    <div class={`broad${alone ? ' alone' : ''}`}>
      {!alone && <div class="left"><Timeline /></div>}
      <div class="right" style={desk.value ? `--bar:${bar}px` : undefined}>
        <div class="pane" key={v} tabIndex={-1} inert={covered.value}>{v === 'year' ? <YearView /> : v === 'week' ? <WeekView /> : <MonthView bare />}</div>
        <DayLayer />
        {desk.value ? <Bar wide={setBar} /> : <Dock go={show} />}
      </div>
    </div>
  );
}

export function App() {
  useEffect(() => {
    const off = [listenToKeys(), listenToBack(), watchPrint()];
    addEventListener('pointerover', tips);
    return () => {
      for (const stop of off) stop();
      removeEventListener('pointerover', tips);
    };
  }, []);
  const asleep = welcoming() || busy();
  return (
    <>
      <main class="stage" inert={asleep}>{sideways.value ? <Side /> : wide.value ? <Broad /> : low.value ? <div class="side"><Slim /></div> : <Slim />}</main>
      <Layers />
      <Welcome />
      <Menu />
      <Ghost />
      <Toast />
      <DropZone />
    </>
  );
}
