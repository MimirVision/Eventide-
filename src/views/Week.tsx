/** Seven columns under one wave, or five of them, or a spread of eight cards. */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { gaps } from '../core/briefing.ts';
import { dow, fromDay, startOfWeek, weekNumber, type Day } from '../core/cal.ts';
import { toHex } from '../core/color.ts';
import { andList, many, within } from '../core/locale.ts';
import { smooth } from '../core/waves.ts';
import { showTemp } from '../core/weather.ts';
import type { Occ } from '../core/types.ts';
import { tr, trx } from '../core/words.ts';
import { Chip, Seg } from '../ui/bits.tsx';
import { Crest } from '../ui/Crest.tsx';
import { away } from '../ui/Dock.tsx';
import { HeadActions, Heading, Title, Turn } from '../ui/Head.tsx';
import { outOfView, pictured, safe, useSize } from '../ui/hooks.ts';
import { calm, desk, low as lowly, nodeOf, plunge, sideways, wide } from '../ui/motion.ts';
import { wave } from '../ui/sizes.ts';
import { Icon, WxIcon } from '../ui/Icon.tsx';
import { Pager } from '../ui/Pager.tsx';
import { Swell } from '../ui/swell.ts';
import { dayBg, dayBlock, dayInk, fahrenheit, focus, forecast, goTo, landing, names, nowMin, only, openDay, push, set, settings, store, tintChrome, today, view, weekStart } from '../state.ts';
import { carried, carriedFrom, dropDay, holdEvents } from './drop.ts';
import { Cake, Crumb, Dot } from './Dot.tsx';
import { CalendarChips } from './Month.tsx';
import { firstLines, goesOn, isBar, rowsFor, tint, whereOf, type Row } from './rows.ts';
import { HourGrid, hourPx, hourRange } from './HourGrid.tsx';
import { sky, skyVars, Stars } from './Sky.tsx';

const weekOf = (d: Day) => Math.floor((startOfWeek(d, weekStart.value) - weekStart.value + 3) / 7);
const mondayOf = (i: number): Day => startOfWeek(i * 7 + weekStart.value, weekStart.value);
/** As cards on a phone, where seven columns are narrow, and by the hour where there is room. Unless somebody has chosen. */
export const layout = (): 'hours' | 'three' | 'cards' => {
  const w = settings.value.week ?? (wide.value || sideways.value ? 'hours' : 'cards');
  // A phone on its side has room for the whole week.
  return w === 'three' && sideways.value ? 'hours' : w;
};
/** Three days at a time, today and the two after it first. */
const three = () => layout() === 'three';
/** How many days a page has. */
export const stride = () => (three() ? 3 : 7);
/** Whether the weekend can be left out, and whether it is. */
const canHide = () => desk.value && layout() === 'hours';
const work = () => canHide() && !settings.value.weekend;
const pageOf = (d: Day): number => (three() ? Math.floor((d - today.value) / 3) : weekOf(d));
const firstOf = (i: number): Day => (three() ? today.value + i * 3 : mondayOf(i));
/** Without its weekend a week has five days in a row, whatever day it begins with. */
const begin = (i: number): Day => firstOf(i) + (work() ? (7 - weekStart.value) % 7 : 0);
const shownOf = () => (work() ? 5 : stride());
/** The days on the page that a day is on. */
export const pageWith = (d: Day): { first: Day; days: number } => ({ first: begin(pageOf(d)), days: shownOf() });

/** The one calendar that is looked at. On a smaller screen there is no room to say so, and all are shown. */
const solo = () => (desk.value ? only.value : null);

/** The hour at the upper edge. Shared, so that weeks line up as you swipe, also when one begins earlier in the day than another. */
let kept: number | null = null;

export function WeekView() {
  const here = sideways.value || view.value === 'week';
  const day = here ? focus.value : focus.peek();
  const index = pageOf(day);
  const len = stride();
  const first = firstOf(index);
  const base = pageOf(today.value);
  const n = names.value;
  const cards = layout() === 'cards';
  const from = carriedFrom.value;
  useEffect(() => {
    away.week.value = Math.sign(index - base);
  }, [index, base]);
  useEffect(() => {
    if (here) tintChrome(toHex(sky.value.top));
  }, [here, sky.value]);
  // The two buttons and three layouts share the width of a phone.
  const slim = !wide.value && !sideways.value;
  const plain = slim || desk.value;
  const shown = shownOf();
  const near = (i: number) => {
    const [d, was] = [focus.peek(), pageOf(focus.peek())];
    if (was !== i) focus.value = i === pageOf(today.value) ? today.value : firstOf(i) + d - firstOf(was);
  };
  return (
    <div class={`week${cards ? ' oncards' : ''}`} style={skyVars.value}>
      <Stars h={150} />
      <header class="head">
        <Heading>
          {len === 3 ? <Title text={n.days(first, first + 2)} order={index} small={wide.value || fromDay(first).m === fromDay(first + 2).m ? tr`Week ${weekNumber(first, weekStart.value)}` : undefined} /> : <Title text={tr`Week ${weekNumber(first, weekStart.value)}`} order={index} small={n.days(begin(index), begin(index) + shown - 1)} />}
        </Heading>
        <Turn what={len === 3 ? 'three days' : 'week'} by={(x) => goTo(focus.peek() + x * len)} />
        <HeadActions />
      </header>
      <div class="tools">
        {desk.value && <CalendarChips />}
        <div class="chips">
          <Chip icon={plain ? undefined : 'clipboard-text'} label={tr`Free times`} onClick={() => push({ kind: 'free', from: Math.max(first, today.value) })}>{slim ? tr`Free` : tr`Free times`}</Chip>
          {canHide() && <Chip on={!settings.value.weekend} onClick={() => set({ weekend: !settings.value.weekend })}>{tr`Weekdays`}</Chip>}
          {!cards && <Chip on={settings.value.fullDay} icon={plain ? undefined : 'clock'} onClick={() => set({ fullDay: !settings.value.fullDay })}>{tr`${24} h`}</Chip>}
        </div>
        <Seg small label={tr`Week layout`} value={layout()} options={sideways.value ? [['hours', tr`Hours`], ['cards', tr`Cards`]] : [['hours', tr`Hours`], ['three', many(3, 'day')], ['cards', tr`Cards`]]} onChange={(v) => set({ week: v })} />
      </div>
      <div class="week-pages">
        <Pager key={len} axis="x" index={index} min={base - 1500} max={base + 1500} keep={from === null ? null : pageOf(from)} onNear={near} onIndex={() => undefined} label={tr`Weeks`}>
          {(i, size) => (cards ? <Cards first={firstOf(i)} /> : <Hours first={begin(i)} len={shown} w={size.w} h={size.h} />)}
        </Pager>
      </div>
    </div>
  );
}

const BAR = 24;

function Hours({ first, len, w, h }: { first: Day; len: number; w: number; h: number }) {
  const days = useMemo(() => Array.from({ length: len }, (_, i) => first + i), [first, len]);
  const n = names.value;
  const range = hourRange(days);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const low = lowly.value;
  const inset = low ? safe.value.left : 0;
  const end = low ? safe.value.right : 0;
  // "10 am" needs a wider margin than "10". On a large screen the time it is now stands there too.
  const gutter = desk.value ? (n.h12 ? 54 : 48) : n.h12 ? 36 : 29;
  const lead = gutter + inset;
  const col = (w - lead - end) / len;
  const TOP = low ? 56 : wide.value ? 110 : 96;
  const most = low ? 14 : 26;
  const amp = wave(most, most);
  const roomy = !low && (wide.value || len === 3);
  const lanes = low ? 2 : desk.value ? Math.min(6, Math.max(3, Math.floor((h - TOP) / 5 / BAR))) : 3;
  // What a public holiday is called stands there as well, where a column is wide enough to read it.
  const { bars, more } = fitting(allDay(days, (r) => r.kind !== 'event' && !r.late && (roomy || r.kind !== 'holiday')), len, lanes);
  const used = more.some(Boolean) ? lanes : Math.max(0, ...bars.map((b) => b.lane + 1));
  const strip = used ? used * BAR + 4 : 0;
  // Where a window is higher than the hours need, they take all of it.
  const px = desk.value ? Math.max(hourPx(), Math.floor((h - TOP - strip - 18) / (range[1] - range[0]))) : hourPx();

  // One wave over the whole week, as high as each day is full.
  const swell = useMemo(
    () =>
      new Swell(len, len, () => {
        const el = root.current;
        if (!el) return;
        const at = (i: number) => (low ? 20 : 34) - swell.x[i] * amp;
        const ebb = amp / most;
        const pts: [number, number][] = [[-30, at(0) + 5 * ebb], ...days.map((_, i): [number, number] => [lead + (i + 0.5) * col, at(i)]), [w + 30, at(len - 1) + 4 * ebb]];
        el.querySelector('clipPath path')?.setAttribute('d', `${smooth(pts, 1.1)}V${h}H-30Z`);
        el.querySelectorAll<HTMLElement>('.wday').forEach((c, i) => (c.style.transform = `translateY(${at(i).toFixed(1)}px)`));
      }),
    [w, h, lead, end, low, len, amp],
  );
  const levels = days.map((d) => store.load(d));
  const met = useRef(false);
  useLayoutEffect(() => {
    if (!met.current) swell.aim(pictured() ? levels : levels.map(() => 0), true);
    met.current = true;
    swell.aim(levels);
  }, [swell, levels.join()]);
  useEffect(() => () => swell.stop(), [swell]);
  const sp = landing();
  useEffect(() => {
    if (!sp || sp.day < first || sp.day >= first + len) return;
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

  useEffect(() => holdEvents(root.current!, { empty: true }), []);

  const id = `wk${first}`;
  return (
    <div class="whours" ref={root}>
      <svg width={w} height={h} class="wbg" aria-hidden="true">
        <clipPath id={id}><path /></clipPath>
        <g clip-path={`url(#${id})`}>
          {days.map((d, i) => (
            <rect key={d} x={i ? lead + i * col - 0.5 : -1} y="0" width={col + (i === 0 ? lead : i === len - 1 ? end : 0) + 1.5} height={h} style={`fill:${dropDay.value === d ? `color-mix(in srgb, ${dayInk(d)} 16%, ${dayBg(d)})` : dayBg(d)}`} />
          ))}
        </g>
      </svg>
      {/* As high as the bars below them, which lie on top: wherever something is dropped up here, it is on a day. */}
      <div class="wdays" style={`left:${lead}px;right:${end}px;height:${TOP + strip}px;grid-template-columns:repeat(${len},1fr)`}>
        {days.map((d) => {
          const wx = forecast.value?.days.find((x) => x.day === d);
          const load = store.load(d);
          return (
            <button key={d} data-day={d} class="wday" style={`color:${dayInk(d)}`} onClick={(e) => openDay(d, e.currentTarget)} aria-label={tr`Open ${within(n.full(d))}`}>
              <i>{n.weekday(d, 'short')}</i>
              <b data-num style={`font-weight:${Math.round(420 + load * 280)}`}>{n.day(d, { day: 'numeric' }).replace(/\D/g, '')}</b>
              {wx && <em><WxIcon sky={wx.sky} size={13} />{showTemp(wx.hi, fahrenheit.value)}</em>}
            </button>
          );
        })}
      </div>
      <div class="wall" style={`top:${TOP}px;left:${lead}px;right:${end}px;height:${strip}px`}>
        {bars.map((b) => {
          const at = `left:${(b.from / len) * 100}%;width:calc(${((b.to - b.from + 1) / len) * 100}% - 3px);top:${b.lane * BAR}px;color:${dayInk(first + b.from)}`;
          if (!b.occ) return <span key={b.key} class="abar plain long" style={at}>{b.text}</span>;
          return (
            <button key={b.key} data-occ={b.occ.id} class={`abar${b.to > b.from || roomy ? ' long' : ''}${carried.value === b.occ.id ? ' lifted' : ''}`} onClick={() => push({ kind: 'event', occ: b.occ! })} style={`${at};${tint(b.occ)};--blk:${dayBlock(first + b.from)}`}>
              <Crumb o={b.occ} />
              {b.text}
            </button>
          );
        })}
        {days.map((d, i) => more[i] > 0 && (
          <button key={`m${d}`} data-day={d} class="abar plain over" onClick={(e) => openDay(d, e.currentTarget)} style={`left:${(i / len) * 100}%;width:calc(${100 / len}% - 3px);top:${(lanes - 1) * BAR}px;color:${dayInk(d)}`} aria-label={`${tr`${more[i]} more`}, ${n.full(d)}`}>
            {roomy ? tr`${more[i]} more` : `+${more[i]}`}
          </button>
        ))}
      </div>
      <div class="vscroll" ref={scroll} data-from={range[0]} onScroll={onScroll} tabIndex={-1} style={`top:${TOP + strip}px`}>
        <HourGrid days={days} px={px} range={range} gutter={gutter} inset={inset} end={end} small={len > 3 || wide.value} col={col} only={solo()} />
        <div class="vfoot" />
      </div>
    </div>
  );
}

interface Bar {
  key: string;
  /** Not for a public holiday. */
  occ?: Occ;
  text: string;
  from: number;
  to: number;
  lane: number;
}
/** Each on the first line that is free on all its days, the longest first. */
function allDay(days: Day[], want: (r: Row) => boolean): Bar[] {
  const seen = new Map<string, Bar>();
  days.forEach((d, i) => {
    for (const r of rowsFor(d, solo())) {
      if (!want(r)) continue;
      const b = seen.get(r.key);
      if (b) b.to = i;
      else seen.set(r.key, { key: r.key, occ: r.occ, text: r.text, from: i, to: i, lane: 0 });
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
/** Those there are lines for, and how many more each day has. Where some are left out, the last line of the day says so. */
function fitting(all: Bar[], len: number, lanes: number): { bars: Bar[]; more: number[] } {
  const out = new Set(all.filter((b) => b.lane >= lanes));
  const on = (i: number) => [...out].filter((b) => b.from <= i && b.to >= i).length;
  // What stands on that line makes room, and with it goes the line of its other days.
  for (let n = 0; n < out.size; ) {
    n = out.size;
    for (const b of all) if (b.lane === lanes - 1 && Array.from({ length: b.to - b.from + 1 }, (_, i) => on(b.from + i)).some(Boolean)) out.add(b);
  }
  return { bars: all.filter((b) => !out.has(b)), more: Array.from({ length: len }, (_, i) => on(i)) };
}

/** From line to line in a card (see --line in the styles), and how many stays have a line down its edge. */
const LINE = 23;
const BROAD = 27;
const EDGE = 3;

function Cards({ first }: { first: Day }) {
  const n = names.value;
  const t = today.value;
  const s = settings.value;
  const [list, size] = useSize<HTMLUListElement>(); // all cards have the same room
  const max = Math.max(1, Math.floor(size.h / (desk.value ? BROAD : LINE)));
  // A stay is named where it begins, on the first card and today. The others show that it goes on by a line along their edge.
  const lines = new Map(allDay(Array.from({ length: 7 }, (_, i) => first + i), isBar).filter((b) => b.lane < EDGE).map((b) => [b.key, b.lane]));
  // What is left of the week: its working days, or the weekend once those are over.
  const running = first <= t && first + 6 >= t;
  const left = Array.from({ length: 7 }, (_, i) => first + i).filter((d) => !running || d >= t);
  const work = left.filter((d) => dow(d) < 5);
  const room = new Map(left.map((d) => [d, gaps(store, d, d === t ? Math.max(s.dayFrom * 60, nowMin.value) : s.dayFrom * 60, Math.min(22, s.dayTo) * 60, 60).reduce((a, [x, y]) => a + y - x, 0)]));
  const free = Math.round((work.length ? work : left).reduce((a, d) => a + room.get(d)!, 0) / 60);
  const open = left.filter((d) => !store.day(d).some((o) => !o.ev.free));
  const best = left.reduce((a, d) => (room.get(d)! > room.get(a)! ? d : a));
  const much = free ? <b>{tr`${free} h`}</b> : tr`Nothing`;
  const wd = (d: Day) => within(n.weekday(d));
  const which = andList(open.map((d, i) => (d === t ? tr`Today` : i ? wd(d) : n.weekday(d))));
  const roomy = open.length === 7 ? tr`The whole week is open.`
    : open.length > 1 && open.length === left.length ? tr`The rest of the week is open.`
      : open.length ? (open.length > 1 ? tr`${which} are open.` : tr`${which} is open.`)
        : best === t ? tr`Today has the most room.` : tr`${wd(best)} has the most room.`;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => holdEvents(root.current!, { empty: true }), []);
  const sp = landing();
  useEffect(() => void (sp && plunge(nodeOf(root.current!, sp.id))), [sp?.n]);
  return (
    <div class="wcards" ref={root}>
      {Array.from({ length: 7 }, (_, i) => {
        const d = first + i;
        const all = rowsFor(d, solo());
        const wx = forecast.value?.days.find((x) => x.day === d);
        const load = store.load(d);
        const isToday = d === t;
        const { show, more } = firstLines(all.filter((r) => !isBar(r) || !i || isToday || r.part![0] === 1 || !lines.has(r.key)), max, isToday);
        // Where there is room for it, also where to be.
        const places = show.map((r) => (desk.value && r.kind === 'event' ? whereOf(r.occ!, true) : ''));
        const lots = max - show.length - places.filter(Boolean).length;
        const tell = !more && lots >= 0;
        return (
          <section key={d} data-day={d} class={`wcard${dropDay.value === d ? ' drop' : ''}`} style={`--bg:${dayBg(d)};--ink:${dayInk(d)}`} onClick={(e) => {
            const node = (e.target as Element).closest<HTMLElement>('[data-occ]');
            const occ = node && store.occurrence(node.dataset.occ!, d);
            if (occ) push({ kind: 'event', occ });
            else openDay(d, e.currentTarget);
          }}>
            <div class="clip"><Crest h={wave(3 + load * 11, 14)} seed={d} width={210} k={i % 2 ? 1 : -1} /></div>
            {all.filter((r) => isBar(r) && lines.has(r.key)).map((r) => (
              <i key={r.key} class={`stay${r.part![0] === 1 ? ' first' : ''}${r.part![0] === r.part![1] ? ' last' : ''}`} style={`${tint(r.occ!)};--k:${lines.get(r.key)}`} />
            ))}
            <header>
              <button aria-label={tr`Open ${within(n.full(d))}`}><b data-num style={`font-weight:${Math.round(450 + load * 250)}`}>{n.day(d, { day: 'numeric' }).replace(/\D/g, '')}</b> {isToday ? tr`Today` : n.weekday(d, 'short')}</button>
              {wx && <em><WxIcon sky={wx.sky} size={15} />{showTemp(wx.hi, fahrenheit.value)}</em>}
            </header>
            <ul ref={i ? undefined : list}>
              {show.map((r, k) => (
                <li key={r.key} data-occ={r.occ?.id} class={`${r.kind}${r.done ? ' done' : ''}${desk.value && tell && lots >= show.length ? ' whole' : ''}${r.occ && carried.value === r.occ.id ? ' lifted' : ''}`}>
                  {r.kind === 'birthday' ? <Cake o={r.occ!} /> : r.occ && <Dot o={r.occ} />}
                  <span class="tx"><span>{r.time && <time>{r.time}</time>}{r.text}</span>{isBar(r) && <small>{goesOn(r)}</small>}{tell && places[k] && <small class="at">{places[k]}</small>}</span>
                  {more > 0 && k === show.length - 1 && <em>+{more}</em>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <section class="wcard sum">
        <div class="clip"><Crest h={wave(8, 14)} seed={first % 11} width={210} /></div>
        <p>
          {work.length ? (running ? trx`${much} still free on weekdays.` : trx`${much} free on weekdays.`) : running ? trx`${much} still free this weekend.` : trx`${much} free this weekend.`}
        </p>
        {(open.length > 0 || (left.length > 1 && room.get(best)! > 0)) && <p>{roomy}</p>}
        <button class="chip" onClick={() => push({ kind: 'free', from: Math.max(first, t) })}><Icon name="clipboard-text" size={15} />{tr`Free times`}</button>
      </section>
    </div>
  );
}
