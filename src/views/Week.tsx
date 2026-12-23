/** Seven columns under one wave, or a spread of eight cards. */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { gaps } from '../core/briefing.ts';
import { dow, startOfWeek, weekNumber, type Day } from '../core/cal.ts';
import { toHex } from '../core/color.ts';
import { andList } from '../core/locale.ts';
import { smooth } from '../core/waves.ts';
import { showTemp } from '../core/weather.ts';
import type { Occ } from '../core/types.ts';
import { Chip, Seg } from '../ui/bits.tsx';
import { Crest } from '../ui/Crest.tsx';
import { away } from '../ui/Dock.tsx';
import { HeadActions, Title, Turn } from '../ui/Head.tsx';
import { outOfView, safe, useSize } from '../ui/hooks.ts';
import { calm, low as lowly, nodeOf, plunge, sideways, wide } from '../ui/motion.ts';
import { Icon, WxIcon } from '../ui/Icon.tsx';
import { Pager } from '../ui/Pager.tsx';
import { Swell } from '../ui/swell.ts';
import { dayBg, dayBlock, dayInk, fahrenheit, focus, forecast, goTo, landing, names, nowMin, openDay, push, set, settings, store, tintChrome, today, view, weekStart } from '../state.ts';
import { carried, carriedFrom, dropDay, holdEvents } from './drop.ts';
import { colorOf, firstLines, rowsFor } from './rows.ts';
import { HourGrid, hourPx, hourRange } from './HourGrid.tsx';
import { sky, skyVars, Stars } from './Sky.tsx';

const weekOf = (d: Day) => Math.floor((startOfWeek(d, weekStart.value) - weekStart.value + 3) / 7);
const firstOf = (i: number): Day => startOfWeek(i * 7 + weekStart.value, weekStart.value);

/** The hour at the upper edge. Shared, so that weeks line up as you swipe, also when one begins earlier in the day than another. */
let kept: number | null = null;

export function WeekView() {
  const here = sideways.value || view.value === 'week';
  const day = here ? focus.value : focus.peek();
  const index = weekOf(day);
  const first = firstOf(index);
  const base = weekOf(today.value);
  const n = names.value;
  const cards = settings.value.week === 'cards';
  const from = carriedFrom.value;
  useEffect(() => {
    away.week.value = Math.sign(index - base);
  }, [index, base]);
  useEffect(() => {
    if (here) tintChrome(toHex(sky.value.top));
  }, [here, sky.value]);
  const near = (i: number) => {
    if (weekOf(focus.peek()) !== i) focus.value = i === weekOf(today.value) ? today.value : firstOf(i) + dow(focus.peek() - weekStart.value);
  };
  return (
    <div class="week" style={skyVars.value}>
      <Stars h={150} />
      <header class="head">
        <div class="head-title">
          <Title text={`Week ${weekNumber(first, weekStart.value)}`} order={index} small={n.days(first, first + 6)} />
        </div>
        <Turn what="week" by={(x) => goTo(focus.peek() + x * 7)} />
        <HeadActions />
      </header>
      <div class="tools">
        <div class="chips">
          <Chip icon="clipboard-text" onClick={() => push({ kind: 'free', from: Math.max(first, today.value) })}>Free times</Chip>
          {!cards && <Chip on={settings.value.fullDay} icon="clock" onClick={() => set({ fullDay: !settings.value.fullDay })}>24 h</Chip>}
        </div>
        <Seg small label="Week layout" value={settings.value.week} options={[['hours', 'Hours'], ['cards', 'Cards']]} onChange={(v) => set({ week: v })} />
      </div>
      <div class="week-pages">
        <Pager axis="x" index={index} min={base - 1500} max={base + 1500} keep={from === null ? null : weekOf(from)} onNear={near} onIndex={() => undefined} label="Weeks">
          {(i, size) => (cards ? <Cards first={firstOf(i)} /> : <Hours first={firstOf(i)} w={size.w} h={size.h} />)}
        </Pager>
      </div>
    </div>
  );
}

const BAR = 24;

function Hours({ first, w, h }: { first: Day; w: number; h: number }) {
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => first + i), [first]);
  const n = names.value;
  const range = hourRange(days);
  const px = hourPx();
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const low = lowly.value;
  const inset = low ? safe.value.left : 0;
  const end = low ? safe.value.right : 0;
  // "10 am" needs a wider margin than "10".
  const gutter = n.h12 ? 36 : 29;
  const lead = gutter + inset;
  const col = (w - lead - end) / 7;
  const TOP = low ? 56 : wide.value ? 110 : 96;

  // One wave over the whole week, as high as each day is full.
  const swell = useMemo(
    () =>
      new Swell(7, 7, () => {
        const el = root.current;
        if (!el) return;
        const at = (i: number) => (low ? 20 - swell.x[i] * 14 : 34 - swell.x[i] * 26);
        const pts: [number, number][] = [[-30, at(0) + 5], ...Array.from({ length: 7 }, (_, i): [number, number] => [lead + (i + 0.5) * col, at(i)]), [w + 30, at(6) + 4]];
        el.querySelector('clipPath path')?.setAttribute('d', `${smooth(pts, 1.1)}V${h}H-30Z`);
        el.querySelectorAll<HTMLElement>('.wday').forEach((c, i) => (c.style.transform = `translateY(${at(i).toFixed(1)}px)`));
      }),
    [w, h, lead, end, low],
  );
  const levels = days.map((d) => store.load(d));
  const met = useRef(false);
  useLayoutEffect(() => {
    if (!met.current) swell.aim(levels.map(() => 0), true);
    met.current = true;
    swell.aim(levels);
  }, [swell, levels.join()]);
  useEffect(() => () => swell.stop(), [swell]);
  const sp = landing();
  useEffect(() => {
    if (!sp || sp.day < first || sp.day >= first + 7) return;
    swell.kick(sp.day - first, 9);
    // At an hour out of sight, it is brought into view.
    const el = scroll.current!;
    const node = nodeOf(el, sp.id);
    if (node && !sp.carried && !el.closest('[inert]')) el.scrollBy({ top: outOfView(el, node, 8), behavior: calm.value ? 'instant' : 'smooth' });
  }, [sp?.n]);

  useLayoutEffect(() => {
    const el = scroll.current!;
    kept ??= nowMin.value / 60 - (el.clientHeight * 0.3) / px;
    el.scrollTop = (kept - range[0]) * px;
  }, [range[0]]);
  const onScroll = () => {
    const el = scroll.current;
    if (!el || el.closest('[inert]')) return;
    kept = range[0] + el.scrollTop / px;
    for (const o of el.closest('.week-pages')!.querySelectorAll<HTMLElement>('.vscroll')) {
      const to = Math.max(0, (kept - Number(o.dataset.from)) * px);
      if (o !== el && Math.abs(o.scrollTop - to) > 1) o.scrollTop = to;
    }
  };

  useEffect(() => holdEvents(root.current!, { empty: (day) => push({ kind: 'quick', day }) }), []);

  const bars = allDay(days);
  const lanes = low ? 2 : 3;
  const strip = bars.length ? Math.min(lanes, Math.max(...bars.map((b) => b.lane + 1))) * BAR + 4 : 0;
  const id = `wk${first}`;
  return (
    <div class="whours" ref={root}>
      <svg width={w} height={h} class="wbg" aria-hidden="true">
        <clipPath id={id}><path /></clipPath>
        <g clip-path={`url(#${id})`}>
          {days.map((d, i) => (
            <rect key={d} x={i ? lead + i * col - 0.5 : -1} y="0" width={col + (i === 0 ? lead : i === 6 ? end : 0) + 1.5} height={h} style={`fill:${dropDay.value === d ? `color-mix(in srgb, ${dayInk(d)} 16%, ${dayBg(d)})` : dayBg(d)}`} />
          ))}
        </g>
      </svg>
      {/* As high as the bars below them, which lie on top: wherever something is dropped up here, it is on a day. */}
      <div class="wdays" style={`left:${lead}px;right:${end}px;height:${TOP + strip}px`}>
        {days.map((d) => {
          const wx = forecast.value?.days.find((x) => x.day === d);
          const load = store.load(d);
          return (
            <button key={d} data-day={d} class="wday" style={`color:${dayInk(d)}`} onClick={(e) => openDay(d, e.currentTarget)} aria-label={`Open ${n.full(d)}`}>
              <i>{n.weekday(d, 'short')}</i>
              <b data-num style={`font-weight:${Math.round(420 + load * 280)}`}>{n.day(d, { day: 'numeric' }).replace(/\D/g, '')}</b>
              {wx && <em><WxIcon sky={wx.sky} size={13} />{showTemp(wx.hi, fahrenheit.value)}</em>}
            </button>
          );
        })}
      </div>
      <div class="wall" style={`top:${TOP}px;left:${lead}px;right:${end}px;height:${strip}px`}>
        {bars.filter((b) => b.lane < lanes).map((b) => (
          <button key={b.occ.id} data-occ={b.occ.id} class={`abar${b.to > b.from ? ' long' : ''}${carried.value === b.occ.id ? ' lifted' : ''}`} onClick={() => push({ kind: 'event', occ: b.occ })} style={`left:${(b.from / 7) * 100}%;width:calc(${((b.to - b.from + 1) / 7) * 100}% - 3px);top:${b.lane * BAR}px;--c:${colorOf(b.occ)};color:${dayInk(first + b.from)};--blk:${dayBlock(first + b.from)}`}>
            {b.text}
          </button>
        ))}
      </div>
      <div class="vscroll" ref={scroll} data-from={range[0]} onScroll={onScroll} tabIndex={-1} style={`top:${TOP + strip}px`}>
        <HourGrid days={days} px={px} range={range} gutter={gutter} inset={inset} end={end} small col={col} />
        <div class="vfoot" />
      </div>
    </div>
  );
}

interface Bar {
  occ: Occ;
  text: string;
  from: number;
  to: number;
  lane: number;
}
function allDay(days: Day[]): Bar[] {
  const seen = new Map<string, Bar>();
  days.forEach((d, i) => {
    for (const r of rowsFor(d)) {
      if (r.kind === 'event' || r.kind === 'holiday' || !r.occ || r.late) continue;
      const b = seen.get(r.key);
      if (b) b.to = i;
      else seen.set(r.key, { occ: r.occ, text: r.text, from: i, to: i, lane: 0 });
    }
  });
  const out = [...seen.values()].sort((a, b) => b.to - b.from - (a.to - a.from) || a.from - b.from);
  const lanes: Bar[][] = [];
  for (const b of out) {
    let k = 0;
    while (lanes[k]?.some((x) => x.from <= b.to && x.to >= b.from)) k++;
    (lanes[k] ??= []).push(b);
    b.lane = k;
  }
  return out;
}

function Cards({ first }: { first: Day }) {
  const n = names.value;
  const t = today.value;
  const s = settings.value;
  const [list, size] = useSize<HTMLUListElement>(); // all cards have the same room
  const max = Math.max(1, Math.floor(size.h / (wide.value ? 23 : 19)));
  // What is left of the week: its working days, or the weekend once those are over.
  const running = first <= t && first + 6 >= t;
  const left = Array.from({ length: 7 }, (_, i) => first + i).filter((d) => !running || d >= t);
  const work = left.filter((d) => dow(d) < 5);
  const room = new Map(left.map((d) => [d, gaps(store, d, d === t ? Math.max(s.dayFrom * 60, nowMin.value) : s.dayFrom * 60, Math.min(22, s.dayTo) * 60, 60).reduce((a, [x, y]) => a + y - x, 0)]));
  const free = Math.round((work.length ? work : left).reduce((a, d) => a + room.get(d)!, 0) / 60);
  const open = left.filter((d) => !store.day(d).some((o) => !o.ev.free));
  const best = left.reduce((a, d) => (room.get(d)! > room.get(a)! ? d : a));
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => holdEvents(root.current!, { empty: (day) => push({ kind: 'quick', day }) }), []);
  const sp = landing();
  useEffect(() => void (sp && plunge(nodeOf(root.current!, sp.id))), [sp?.n]);
  return (
    <div class="wcards" ref={root}>
      {Array.from({ length: 7 }, (_, i) => {
        const d = first + i;
        const rows = rowsFor(d);
        const wx = forecast.value?.days.find((x) => x.day === d);
        const load = store.load(d);
        const isToday = d === t;
        const { show, more } = firstLines(rows, max, isToday);
        return (
          <section key={d} data-day={d} class={`wcard${dropDay.value === d ? ' drop' : ''}`} style={`--bg:${dayBg(d)};--ink:${dayInk(d)}`} onClick={(e) => {
            const node = (e.target as Element).closest<HTMLElement>('[data-occ]');
            const occ = node && store.occurrence(node.dataset.occ!, d);
            if (occ) push({ kind: 'event', occ });
            else openDay(d, e.currentTarget);
          }}>
            <div class="clip"><Crest h={3 + load * 11} seed={d} width={210} k={i % 2 ? 1 : -1} /></div>
            <header>
              <button aria-label={`Open ${n.full(d)}`}><b data-num style={`font-weight:${Math.round(450 + load * 250)}`}>{n.day(d, { day: 'numeric' }).replace(/\D/g, '')}</b> {isToday ? 'Today' : n.weekday(d, 'short')}</button>
              {wx && <em><WxIcon sky={wx.sky} size={15} />{showTemp(wx.hi, fahrenheit.value)}</em>}
            </header>
            <ul ref={i ? undefined : list}>
              {show.map((r, k) => (
                <li key={r.key} data-occ={r.occ?.id} class={`${r.kind}${r.done ? ' done' : ''}${r.occ && carried.value === r.occ.id ? ' lifted' : ''}`}>
                  {r.occ && <s class="dot" style={`--c:${colorOf(r.occ)}`} />}
                  <span>{r.time && <time>{r.time}</time>}{r.text}</span>
                  {more > 0 && k === show.length - 1 && <em>+{more}</em>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <section class="wcard sum">
        <div class="clip"><Crest h={8} seed={first % 11} width={210} /></div>
        <p>
          {free ? <b>{free} h</b> : 'Nothing'} {running ? 'still free' : 'free'} {work.length ? 'on weekdays' : 'this weekend'}.
        </p>
        {(open.length > 0 || (left.length > 1 && room.get(best)! > 0)) && <p>{open.length === 7 ? 'The whole week is open.' : open.length > 1 && open.length === left.length ? 'The rest of the week is open.' : open.length ? `${andList(open.map((d) => (d === t ? 'Today' : n.weekday(d))))} ${open.length > 1 ? 'are' : 'is'} open.` : `${best === t ? 'Today' : n.weekday(best)} has the most room.`}</p>}
        <button class="chip" onClick={() => push({ kind: 'free', from: Math.max(first, t) })}><Icon name="clipboard-text" size={15} />Free times</button>
      </section>
    </div>
  );
}
