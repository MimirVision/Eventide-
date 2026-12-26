/** One day, filling the screen: the day itself, then layer on layer beneath it. */
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { moonName, moonPhase, sunAltitude, sunTimes } from '../core/astro.ts';
import { briefing, gaps } from '../core/briefing.ts';
import { DAY_MS, fromDay, startOfWeek, weekNumber, type Day } from '../core/cal.ts';
import { toHex } from '../core/color.ts';
import { holidayOn } from '../core/holidays.ts';
import { relativeDay, span, unbroken } from '../core/locale.ts';
import { inShort, plainTitle } from '../core/store.ts';
import { depths } from '../core/theme.ts';
import { utcToWall, wallMinutes, wallToUtc } from '../core/tz.ts';
import type { Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { Seg } from '../ui/bits.tsx';
import { Crest } from '../ui/Crest.tsx';
import { Jump } from '../ui/Head.tsx';
import { outOfView, safe, useSize } from '../ui/hooks.ts';
import { Icon, Moon } from '../ui/Icon.tsx';
import { focused, handTo, useBack } from '../ui/keyboard.ts';
import { calm, clamp, desk, nodeOf, plunge } from '../ui/motion.ts';
import { wave } from '../ui/sizes.ts';
import { Pager } from '../ui/Pager.tsx';
import { onPull } from '../ui/pull.ts';
import { surface } from '../ui/tone.ts';
import { depthOf, forecast, goTo, holidayCountry, landing, names, now, nowMin, openedDay, palette, place, push, set, settings, store, tintChrome, today, type ModuleId, type OpenDay, unsure, weekStart, zone } from '../state.ts';
import { backOf, Birthdays, birthdaysNear, LookingBack, Todos, Weather } from './DayModules.tsx';
import { carried, carriedFrom, dropDay, holdEvents } from './drop.ts';
import { rise, sink } from './flood.ts';
import { HOUR, HourGrid, hourPx, hourRange } from './HourGrid.tsx';
import { Cake, Dot } from './Dot.tsx';
import { nextUp, rowsFor, tint, whereOf } from './rows.ts';

const REACH = 15000;
const BAR = 58;
/** What passes under the bar at the top: which layer, whether anything has been scrolled, and whether the next wave is right below. */
interface Bar {
  k: number;
  solid: boolean;
  sharp: boolean;
}
const TOP: Bar = { k: 0, solid: false, sharp: false };

/** Whether a day has come up all the way. What lies behind it takes no keyboard then. It is not told sooner, as that has the browser go through all of it. */
export const covered = signal(false);

interface Room {
  n: number;
  open: OpenDay;
  leaving: boolean;
}
export function DayLayer() {
  const o = openedDay.value;
  // Each opening is a page of its own: while one still sinks, another may already be rising above it.
  const count = useRef(0);
  const rooms = useRef<Room[]>([]);
  const [, again] = useState({});
  const top = rooms.current.find((r) => !r.leaving);
  if (o && top) top.open = o;
  else if (o) rooms.current.push({ n: count.current++, open: o, leaving: false });
  else if (top) top.leaving = true;
  const gone = (r: Room) => {
    rooms.current = rooms.current.filter((x) => x !== r);
    again({});
  };
  return <>{rooms.current.map((r) => <DayRoom key={r.n} open={r.open} leaving={r.leaving} gone={() => gone(r)} />)}</>;
}

function DayRoom({ open, leaving, gone }: { open: OpenDay; leaving: boolean; gone: () => void }) {
  const [root, size] = useSize<HTMLDivElement>();
  const [day, setDay] = useState(open.day);
  /** The speed it was let go of, pulled down by hand. */
  const pulled = useRef<number | null>(null);
  const t = today.value;
  const n = names.value;
  const close = () => (openedDay.value = null);

  // Somebody asked for another day while this one is open.
  useEffect(() => {
    if (open.day === day) return;
    setAlone(false);
    setDay(open.day);
  }, [open]);

  // Opens as soon as the page is laid out. The days beside it are built once it is open, or when a finger wants them.
  const [alone, setAlone] = useState(true);
  const laid = size.w > 0;
  useLayoutEffect(() => {
    if (laid)
      void rise(root.current!, open).then(() => {
        if (out.current) return;
        setAlone(false);
        covered.value = true;
      });
  }, [laid]);
  const out = useRef(false);
  useLayoutEffect(() => {
    if (!leaving) return;
    out.current = true;
    root.current!.style.pointerEvents = 'none';
    setTimeout(() => (covered.value = false), 120);
    void sink(root.current!, day, pulled.current).then(gone);
  }, [leaving]);
  // The day on show has the focus, unless it is in the bar above: the arrows up and down scroll it at once.
  const met = useRef(false);
  useLayoutEffect(() => {
    const at = met.current && focused();
    met.current = true;
    if (!at || at.closest('.page')) handTo(() => root.current?.querySelector<HTMLElement>(`.page:not([inert]) .dscroll[data-day="${day}"]`));
  }, [day]);
  useBack(root, leaving);

  useEffect(() => {
    const el = root.current!;
    return onPull(el, {
      panel: () => el,
      scroller: (x) => x.closest<HTMLElement>('.dscroll') ?? el.querySelector<HTMLElement>('.page:not([inert]) .dscroll'),
      move: (y) => {
        el.style.transform = y ? `translateY(${y}px) scale(${1 - Math.min(0.06, y / 5000)})` : '';
        el.style.borderRadius = y ? '30px' : '';
      },
      close: (v) => {
        pulled.current = v;
        close();
      },
    });
  }, []);

  const change = (d: Day) => {
    if (d === openedDay.peek()?.day) return;
    if (openedDay.peek()) {
      openedDay.value = { day: d, from: null, num: null };
      goTo(d, false);
    }
  };
  const week = startOfWeek(day, weekStart.value);
  const tones = useMemo(() => depths(palette.value, depthOf(day), day === t, 6), [day, t, palette.value, weekStart.value]);
  const [bar, setBar] = useState<Bar>(TOP);
  useEffect(() => setBar(TOP), [day]);
  const tone = tones[Math.min(bar.k, tones.length - 1)];
  useEffect(() => {
    if (!leaving) tintChrome(toHex(tone.bg));
  }, [tone, leaving]);

  return (
    <div class="dayroom" ref={root} onPointerDownCapture={() => setAlone(false)} role="dialog" aria-label={n.full(day)} style={`--bg:${toHex(tones[tones.length - 1].bg)}`}>
      <div class="hold">
        <div class="hold">
          <Pager axis="x" index={day} min={t - REACH} max={t + REACH} alone={alone} keep={carriedFrom.value} onNear={setDay} onIndex={change} label={tr`Days`}>
            {(d) => <DayPage key={d} d={d} w={size.w} onBar={d === day ? setBar : undefined} />}
          </Pager>
          <div class={`dbar${bar.solid ? ' solid' : ''}${bar.sharp ? ' sharp' : ''}`} style={surface(tone.bg, tone.ink)}>
            {/* On a large screen a day is one of the views in the bar. */}
            {!desk.value && (
              <button class="round" onClick={close} aria-label={tr`Close day`} aria-keyshortcuts="Escape">
                <Icon name="caret-down" size={22} />
              </button>
            )}
            <div class="strip7" role="group" aria-label={tr`This week`}>
              {Array.from({ length: 7 }, (_, i) => {
                const d = week + i;
                return (
                  <button key={i} data-day={d} class={`${d === day ? 'on' : ''}${d === t ? ' now' : ''}${dropDay.value === d ? ' drop' : ''}`} aria-current={d === day ? 'date' : undefined} aria-label={n.full(d)} onClick={() => d !== day && (openedDay.value = { day: d, from: null, num: null }, goTo(d, false))}>
                    <i>{n.weekday(d, 'narrow')}</i>
                    <b>{fromDay(d).d}</b>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function DayPage({ d, w, onBar }: { d: Day; w: number; onBar?: (b: Bar) => void }) {
  const t = today.value;
  const n = names.value;
  const isToday = d === t;
  const s = settings.value;
  const scroll = useRef<HTMLDivElement>(null);
  const was = useRef(TOP);
  const has: Record<ModuleId, () => boolean> = {
    schedule: () => true,
    todos: () => true,
    weather: () => !!forecast.value?.days.some((x) => x.day === d),
    birthdays: () => birthdaysNear(d).length > 0,
    back: () => backOf(d).length > 0,
  };
  const body: Record<ModuleId, () => ComponentChildren> = {
    schedule: () => <Schedule d={d} />,
    todos: () => <Todos d={d} />,
    weather: () => <Weather d={d} />,
    birthdays: () => <Birthdays d={d} />,
    back: () => <LookingBack d={d} />,
  };
  const list = s.modules.filter((m) => !s.modulesOff.includes(m) && has[m]());
  // On a large screen what is planned stands on the left, whatever the order, and the rest beside it.
  const two = desk.value && list.length > 1;
  const main = two && list.includes('schedule') ? 'schedule' : list[0];
  const rest = list.filter((m) => m !== main);
  // The first module shares the day's own layer with the date.
  const tones = useMemo(() => depths(palette.value, depthOf(d), isToday, Math.max(2, list.length + 1)), [d, isToday, palette.value, list.length, weekStart.value]);
  const { y } = fromDay(d);
  const load = store.load(d);
  const hol = holidayOn(holidayCountry.value, d);
  const text = briefing({ day: d, today: t, now: now.value, store, zone: zone.value, names: n, wx: forecast.value, place: place.value });
  const phase = moonPhase(wallToUtc(zone.value, d * DAY_MS + 20 * 3_600_000));

  const onScroll = () => {
    const el = scroll.current;
    if (!el || !onBar) return;
    const edge = el.scrollTop + safe.value.top + BAR - 4;
    let k = 0;
    let sharp = false;
    el.querySelectorAll<HTMLElement>('.mod').forEach((x, i) => {
      if (i && x.offsetTop <= edge) k = i;
      else if (i && x.offsetTop < edge + 34) sharp = true;
    });
    const next = { k: two ? 0 : k, solid: el.scrollTop > 6, sharp: sharp && !two };
    if (next.k !== was.current.k || next.solid !== was.current.solid || next.sharp !== was.current.sharp) onBar((was.current = next));
  };

  // Something was added here: if it lies out of sight, the page moves until it can be seen arriving.
  const sp = landing();
  useEffect(() => {
    const el = scroll.current!;
    const node = sp?.day === d && onBar ? nodeOf(el, sp.id) : null;
    if (!node) return;
    const by = outOfView(el, node, safe.value.top + BAR);
    if (!node.matches('.blk')) void plunge(node);
    // While to-dos are being written one after the other, the page belongs to the keyboard.
    if (by && !sp?.carried && !el.querySelector(':is(input, textarea):focus')) el.scrollBy({ top: by, behavior: calm.value ? 'instant' : 'smooth' });
  }, [sp?.n]);

  // Hold an event anywhere on the page for its menu, or carry it to a day of the week above.
  useEffect(() => holdEvents(scroll.current!, { find: (id) => store.occurrence(id, d) ?? birthdaysNear(d).find((b) => b.o.id === id)?.o }), [d]);

  const vars = (k: number) => surface(tones[k].bg, tones[k].ink);
  const [top, end] = [toHex(tones[0].bg), toHex(tones[Math.max(0, list.length - 1)].bg)];
  const below = (
    <>
      {rest.map((id, i) => (
        <section key={id} class={`mod m-${id}`} style={vars(i + 1)}>
          <Crest h={wave(12, 14)} seed={d + i * 5} width={w || 390} k={i % 2 ? 1 : -1} class="lap" />
          <div class="inner arrive">{body[id]()}</div>
        </section>
      ))}
      <div class="dfoot" style={vars(Math.max(0, list.length - 1))}>
        <button class="chip" onClick={() => push({ kind: 'arrange' })}>
          <Icon name="rows" size={15} />
          {tr`Arrange this page`}
        </button>
      </div>
    </>
  );
  return (
    <div class={`dscroll${two ? ' two' : ''}${dropDay.value === d && onBar ? ' drop' : ''}`} data-day={d} ref={scroll} onScroll={onScroll} tabIndex={-1} style={`background:${two ? `linear-gradient(90deg, ${top} calc(100% - var(--aside)), ${end} 0)` : `linear-gradient(${top} 50%, ${end} 50%)`}`}>
      <section class="mod" style={vars(0)}>
        <div class="hero">
          <b class="hnum" data-num style={`font-weight:${Math.round(430 + load * 270)}`}>{fromDay(d).d}</b>
          <div class="htext arrive">
            <h1><Jump>{n.weekday(d)}</Jump></h1>
            <p>
              {n.month(d)} {y}
            </p>
            <p class="hrel">
              {relativeDay(d, t)} · {tr`week ${weekNumber(d, weekStart.value)}`}
            </p>
          </div>
          <span class="hmoon arrive" title={tr(moonName(phase))}>
            <Moon phase={phase} size={24} south={place.value.lat < 0} />
          </span>
        </div>
        {hol && <p class="hhol arrive">{hol}</p>}
        <p class="hbrief arrive">{unbroken(text)}</p>
        <SunCurve d={d} />
        {main && <div class={`inner arrive m-${main}`}>{body[main]()}</div>}
      </section>
      {two ? <div class="aside" style={vars(0)}>{below}</div> : below}
    </div>
  );
}

/** The sun's path over the whole day, with the horizon as the water line. */
function SunCurve({ d }: { d: Day }) {
  const p = place.value;
  const z = zone.value;
  const n = names.value;
  // Drawn at its real size, so words and lines are as large as everywhere else.
  const [box, size] = useSize<HTMLDivElement>();
  const W = size.w || 350;
  const [H, line, high] = W > 500 ? [124, 66, 54] : [92, 48, 38];
  const s = useMemo(() => sunTimes(d, p.lat, p.lon), [d, p.lat, p.lon]);
  const pts = useMemo(() => {
    const out: [number, number][] = [];
    for (let m = 0; m <= 1440; m += 30) out.push([(m / 1440) * W, sunAltitude(wallToUtc(z, d * DAY_MS + m * 60_000), p.lat, p.lon)]);
    return out;
  }, [d, p.lat, p.lon, z, W]);
  const k = high / Math.max(35, ...pts.map((q) => Math.abs(q[1])));
  const path = pts.map(([x, a], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${(line - a * k).toFixed(1)}`).join('');
  const min = (utc: number) => wallMinutes(utcToWall(z, utc));
  const x = (m: number) => (m / 1440) * W;
  const isToday = d === today.value;
  const at = isToday ? nowMin.value : min(s.noon);
  const alt = sunAltitude(isToday ? now.value : s.noon, p.lat, p.lon);
  const id = `sun${d}`;
  const label = s.polar === 'up' ? tr`The sun stays up all day` : s.polar === 'down' ? tr`The sun stays down all day` : tr`Sunrise ${n.time(min(s.rise!))}, sunset ${n.time(min(s.set!))}, ${span(s.hours * 60)} of daylight`;
  return (
    <div class="suncurve arrive"><div ref={box}>
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label}>
      <clipPath id={`${id}a`}><rect width={W} height={line} /></clipPath>
      <clipPath id={`${id}b`}><rect y={line} width={W} height={H - line} /></clipPath>
      <path d={path} clip-path={`url(#${id}a)`} fill="none" stroke="currentColor" stroke-width="2.4" />
      <path d={`${path}V${line}H0Z`} clip-path={`url(#${id}a)`} fill="currentColor" opacity=".13" />
      <path d={path} clip-path={`url(#${id}b)`} fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="1 5" stroke-linecap="round" opacity=".6" />
      <line x1="0" x2={W} y1={line} y2={line} stroke="currentColor" stroke-width="1" opacity=".35" />
      <circle cx={x(at)} cy={line - alt * k} r={isToday ? 8 : 5} fill="currentColor" stroke="var(--bg)" stroke-width="3" />
      {s.polar ? (
        <text x="0" y={line + 18}>{s.polar === 'up' ? tr`Sun up all day` : tr`Sun down all day`}</text>
      ) : (
        <>
          <text x={clamp(x(min(s.rise!)) - 7, 36, W)} y={line - 7} text-anchor="end">{n.time(min(s.rise!))}</text>
          <text x={clamp(x(min(s.set!)) + 7, 0, W - 36)} y={line - 7}>{n.time(min(s.set!))}</text>
        </>
      )}
    </svg>
    </div></div>
  );
}

function Hours({ d }: { d: Day }) {
  const [box, size] = useSize<HTMLDivElement>();
  const [gutter, end] = [desk.value ? 48 : 44, 16];
  return (
    <div class="dhours nopull" ref={box}>
      <HourGrid days={[d]} px={hourPx() * 1.2} range={hourRange([d])} gutter={gutter} end={end} col={size.w ? size.w - gutter - end : undefined} times={1.2} />
    </div>
  );
}

function Schedule({ d }: { d: Day }) {
  const s = settings.value;
  const rows = rowsFor(d).filter((r) => r.kind === 'allday' || r.kind === 'birthday');
  const hours = s.schedule === 'hours';
  return (
    <>
      <div class="modhead">
        <h2>{tr`Schedule`}</h2>
        {hours && (
          <span class="zoom">
            <button class="round" aria-label={tr`Smaller hours`} onClick={() => set({ hourPx: clamp(s.hourPx - 9, HOUR.min, HOUR.max) })}><Icon name="minus" size={17} /></button>
            <button class="round" aria-label={tr`Larger hours`} onClick={() => set({ hourPx: clamp(s.hourPx + 9, HOUR.min, HOUR.max) })}><Icon name="plus" size={17} /></button>
          </span>
        )}
        <Seg small label={tr`Schedule layout`} value={s.schedule} options={[['cards', tr`Cards`], ['hours', tr`Hours`]]} onChange={(v) => set({ schedule: v })} />
      </div>
      {rows.length > 0 && (
        <div class="dayall">
          {rows.map((r) => (
            <button key={r.key} class={`chip${carried.value === r.occ!.id ? ' lifted' : ''}`} data-occ={r.occ!.id} onClick={() => push({ kind: 'event', occ: r.occ! })}>
              {r.kind === 'birthday' ? <Cake o={r.occ!} /> : <Dot o={r.occ!} />}
              {r.text}
              {r.part && <em>{tr`${r.part[0]} of ${r.part[1]}`}</em>}
            </button>
          ))}
        </div>
      )}
      {hours ? (
        <Hours d={d} />
      ) : (
        <Cards d={d} />
      )}
    </>
  );
}

type Item = { at: number; occ: Occ } | { at: number; gap: [number, number]; tail?: boolean };

function Cards({ d }: { d: Day }) {
  const n = names.value;
  const s = settings.value;
  const isToday = d === today.value;
  const timed = store.day(d).filter((o) => !o.allDay);
  const next = isToday ? nextUp() : null;
  const add = (from?: number, to?: number) => push({ kind: 'quick', day: d, from, to });
  if (!timed.length)
    return (
      <button class="empty" onClick={() => add()}>
        <Icon name="plus" size={18} />
        {tr`Nothing with a time. Tap to add.`}
      </button>
    );
  const items: Item[] = timed.map((occ) => ({ at: occ.day < d ? 0 : occ.startMin, occ }));
  const lastEnd = Math.max(...timed.map((o) => (o.endDay > d ? 1440 : o.endMin)));
  const from = isToday ? Math.max(nowMin.value, s.dayFrom * 60) : items[0].at;
  if (d >= today.value)
    for (const g of gaps(store, d, from, s.dayTo * 60, 45)) {
      if (g[0] >= lastEnd && g[0] > 21 * 60) continue;
      items.push({ at: g[0] + 0.1, gap: g, tail: g[0] >= lastEnd });
    }
  items.sort((a, b) => a.at - b.at);
  return (
    <ol class="dcards">
      {items.map((x, i) => {
        if ('gap' in x) {
          const [a, b] = x.gap;
          return (
            <li key={`g${a}`} class="gap">
              <button onClick={() => add(Math.ceil(a / 15) * 15, Math.min(b, Math.ceil(a / 15) * 15 + s.length))} aria-label={tr`Free from ${n.time(a)} to ${n.time(b)}. Add something`}>
                <span class="gapline" />
                {x.tail ? tr`Free from ${n.time(Math.ceil(a / 5) * 5)}` : tr`${span(Math.round((b - a) / 5) * 5)} free`}
                <Icon name="plus" size={13} />
              </button>
            </li>
          );
        }
        const o = x.occ;
        const past = o.end <= now.value;
        const live = o.start <= now.value && !past;
        const mins = (o.endDay > d ? 1440 : o.endMin) - (o.day < d ? 0 : o.startMin);
        const clash = timed.find((q) => q !== o && !q.ev.free && !o.ev.free && q.start < o.end && q.end > o.start && items.findIndex((z) => 'occ' in z && z.occ === q) < i);
        const sub = [whereOf(o), o.end > o.start && span(Math.round((o.end - o.start) / 60_000))].filter(Boolean).join(' · ');
        return (
          <li key={o.id}>
            {o.ev.travel > 0 && !past && !live && (
              <p class="leave">
                <Icon name="car" size={16} />
                {tr`Leave at ${n.time(o.startMin - o.ev.travel)}, ${span(o.ev.travel)} on the way`}
              </p>
            )}
            <button class={`dcard${past ? ' past' : ''}${live ? ' live' : ''}${unsure(o.ev) ? ' maybe' : ''}${carried.value === o.id ? ' lifted' : ''}`} data-occ={o.id} onClick={() => push({ kind: 'event', occ: o })} style={`${tint(o)};min-height:${50 + Math.min(54, (mins / 60) * 11)}px`}>
              <span class="dtime">
                <time>{o.day < d ? '…' : n.time(o.startMin)}</time>
                {o.end > o.start && <time>{o.endDay > d ? '…' : n.time(o.endMin)}</time>}
              </span>
              <i class="dbarc">{live && <u style={`height:${clamp(((now.value - o.start) / (o.end - o.start)) * 100, 3, 100)}%`} />}</i>
              <span class="dbody">
                {(live || o.id === next?.id) && <span class="soon">{live ? tr`Now` : tr`in ${span(Math.max(1, Math.round((o.start - now.value) / 60_000)))}`}</span>}
                <b>{plainTitle(o.ev.title)}</b>
                {sub && <em>{sub}</em>}
                {clash && <em class="clash"><Icon name="warning-circle" size={14} /><span class="ell">{tr`Overlaps ${inShort(clash.ev.title)}`}</span></em>}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
