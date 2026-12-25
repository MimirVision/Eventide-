/** The endless sea of days. */
import { effect } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { moonEvent, moonPhase } from '../core/astro.ts';
import { briefing, endWords } from '../core/briefing.ts';
import { DAY_MS, dow, fromDay, toDay, weekNumber, type Day } from '../core/cal.ts';
import { toHex } from '../core/color.ts';
import { many, span, unbroken, within } from '../core/locale.ts';
import { wallToUtc } from '../core/tz.ts';
import type { Occ } from '../core/types.ts';
import { showTemp, SKY_NAME } from '../core/weather.ts';
import { tr } from '../core/words.ts';
import { At } from '../ui/bits.tsx';
import { Crest, PERIOD } from '../ui/Crest.tsx';
import { away } from '../ui/Dock.tsx';
import { HeadActions, Title } from '../ui/Head.tsx';
import { outOfView, safe, useFrame, useSize } from '../ui/hooks.ts';
import { Icon, Moon, WxIcon } from '../ui/Icon.tsx';
import { byKeys, handTo } from '../ui/keyboard.ts';
import { calm, clamp, desk, EASE, halt as still, nodeOf, plunge, run, wide } from '../ui/motion.ts';
import { room, row, scale, second, SETTLE, skyHigh, wave } from '../ui/sizes.ts';
import {
  dayBg, dayInk, dayTone, fahrenheit, focus, forecast, holidayCountry, landing, mode, names, now, openDay, openedDay, palette, place, push, seek, settings, show, store, tickTodo, tintChrome, today, tuning, view, weekStart, zone,
} from '../state.ts';
import { carried, carriedFrom, dropDay, holdEvents } from './drop.ts';
import { Cake, Dot } from './Dot.tsx';
import { goesOn, isBar, isPast, laneOf, LINES, nextUp, rowsFor, tint, type Row, whereOf, written } from './rows.ts';
import { Disc, Falling, sky, skyAt, SkyFill } from './Sky.tsx';
import { Strip } from './strip.ts';

const PAST = 600_000;
const MONTH = 74;
export const HEAD_H = 54;

const hasDetail = (r: Row, d: Day, next: Occ | null) => d === today.value && r.kind === 'event' && !!r.occ && (r.occ.id === next?.id || (r.occ.start <= now.value && r.occ.end > now.value));

function bandHeight(d: Day): number {
  const next = d === today.value ? nextUp() : null;
  const rows = written(rowsFor(d), d);
  // Leave room for the next day's wave to rise without covering the last line.
  const more = (d + 1 === today.value ? wave(9) : crestOf(d + 1)) + (fromDay(d).d === 1 ? MONTH : 0);
  // In whole pixels, or there is a hair's breadth between two days that belongs to neither.
  if (slim(rows, d)) return Math.round(row.value + 14 + more);
  let h = 0;
  for (const r of rows) h += row.value + (hasDetail(r, d, next) ? second.value : 0);
  const date = 41 + 16 * scale.value + (weekOf(d) ? 14 * scale.value : 0);
  return Math.round(room.value.top + Math.max(date, h) + room.value.foot + more);
}
/** A day with nothing written on it takes one line, for those who want it so. */
const slim = (rows: Row[], d: Day) => settings.value.slim && !rows.length && d !== today.value;
/** The number of the week that begins on a day, for those who want to see it. */
const weekOf = (d: Day) => (settings.value.weekNumbers && dow(d) === weekStart.value ? weekNumber(d, weekStart.value) : 0);
/** Fuller days make higher waves. */
const crestOf = (d: Day) => wave(5 + store.load(d) * 14);

export function Timeline() {
  const [ref, size] = useSize<HTMLDivElement>();
  const inner = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [win, setWin] = useState<[Day, Day]>([today.value - 2, today.value + 14]);
  const [lead, setLead] = useState<Day>(today.value);
  const [need, setNeed] = useState(0);
  const skyH = skyHigh(safe.value.top, need);
  const t = today.value;
  const next = nextUp();
  const current = store.day(t).find((o) => !o.allDay && o.start <= now.value && o.end > now.value);

  const strip = useMemo(
    () => new Strip(t, skyH, bandHeight),
    [t, skyH, store.version.value, store.hidden.value, next?.id, current?.id, holidayCountry.value, names.value, settings.value.weekNumbers, weekStart.value, room.value, scale.value, settings.value.waves, settings.value.slim],
  );
  const live = useRef(strip);

  /** Keep the same day under the reader's eye when heights change. */
  const anchor = useRef<{ day: Day | null; off: number }>({ day: null, off: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const was = live.current;
    live.current = strip;
    if (was !== strip && was.today === strip.today) {
      const a = anchor.current;
      const y = el.scrollTop;
      if (a.day !== strip.today) el.scrollTop = a.day === null ? y + was.gap - strip.gap : PAST + strip.top(a.day) + a.off;
      if (tuning.peek()) settle(was, el.scrollTop - y);
    }
    paint();
  }, [strip]);
  /** While the layout is tried out, the days glide to where they belong instead of being there at once. `by`: how far the list was scrolled for it. */
  const settle = (was: Strip, by: number) => {
    const all = [...inner.current!.children] as HTMLElement[];
    // Another choice may come before the last one has settled: then it goes on from where they are.
    const now = all.map((x) => (x.getAnimations().some((a) => a.constructor === Animation) ? getComputedStyle(x) : null)).map((s) => s && [parseFloat(s.top), parseFloat(s.height)]);
    all.forEach((x, i) => {
      const d = x.dataset.day ? Number(x.dataset.day) : null;
      const [top, h] = now[i] ?? (d === null ? [PAST - was.gap, was.gap] : [PAST + was.top(d), was.height(d)]);
      still(x);
      void run(x, [{ top: `${top + by}px`, height: `${h}px` }, { top: x.style.top, height: x.style.height }], SETTLE);
    });
  };

  /** Where the list stands when a day is at its top. */
  const topOf = (d: Day) => PAST + (d === t ? -skyH : live.current.top(d) - safe.value.top - HEAD_H);
  useLayoutEffect(() => {
    if (ref.current && size.h) {
      // When the phone is turned upright again, the list comes back at the day it left.
      ref.current.scrollTop = topOf(placed.current ? t : focus.peek());
      placed.current = true;
      paint();
    }
  }, [size.h > 0, t]);
  // Out of sight it comes along to the day that is chosen elsewhere, so that it is there already when it is swiped in.
  const follow = useRef(() => {});
  follow.current = () => {
    const d = focus.peek();
    if (!ref.current?.clientHeight || !placed.current || (anchor.current.day ?? t) === d) return;
    halt.current();
    ref.current.scrollTop = topOf(d);
  };
  const shown = view.value === 'timeline';
  useLayoutEffect(() => {
    if (!wide.peek() && shown && (anchor.current.day ?? t) !== focus.peek()) {
      follow.current();
      paint();
    }
  }, [shown]);
  useEffect(
    () =>
      effect(() => {
        void focus.value;
        if (wide.value || view.value === 'timeline') return;
        const id = setTimeout(() => follow.current(), 120);
        return () => clearTimeout(id);
      }),
    [],
  );

  /** Moves the crests, and only them: a variable on the whole strip would make the browser restyle every line of text on each frame. */
  const wave = useRef({ drift: '0px', surge: '1' });
  const sway = (drift: number | null, surge: number) => {
    const w = wave.current;
    if (drift !== null) w.drift = `${drift.toFixed(1)}px`;
    w.surge = surge.toFixed(3);
    for (const c of (inner.current?.getElementsByClassName('sways') ?? []) as HTMLCollectionOf<HTMLElement>) {
      if (drift !== null) c.style.setProperty('--drift', w.drift);
      c.style.setProperty('--surge', w.surge);
    }
  };
  // Days that have just come into the page join the movement where it is.
  useLayoutEffect(() => {
    for (const c of inner.current!.getElementsByClassName('sways') as HTMLCollectionOf<HTMLElement>)
      if (!c.style.length) c.style.cssText = `--drift:${wave.current.drift};--surge:${wave.current.surge}`;
  });

  const speed = useRef({ y: 0, t: 0, v: 0, id: 0 });
  /** On the way to a day somebody asked for; the ones passed do not count. */
  const travelling = useRef(false);
  const halt = useRef(() => {});
  /** False until the first scroll position is set; before that the page is at year zero. */
  const placed = useRef(false);
  const paint = () => {
    const el = ref.current;
    if (!el || !el.clientHeight || !placed.current) return;
    const s = live.current;
    const H = el.clientHeight;
    const y = el.scrollTop - PAST;
    const more = H * 0.6;
    const from = s.at(y - more) ?? t - 1;
    const to = s.at(y + H + more) ?? t;
    setWin((w) => (w[0] === from && w[1] === to ? w : [from, to]));

    // The header takes the colour of whatever is passing underneath it.
    const edge = y + safe.value.top + HEAD_H - 6;
    const at = s.at(edge);
    const top = s.at(y + safe.value.top + HEAD_H + 30) ?? t;
    setLead(at === null ? t : top);
    // Behind the page of a day the list only follows.
    if (view.peek() === 'timeline' && !openedDay.peek() && !travelling.current) focus.value = at === null ? t : top;
    anchor.current = { day: at === null ? null : top, off: y - s.top(at === null ? t : top) };
    away.timeline.value = y > 60 || y < -skyH - H * 0.4 ? Math.sign(y + 1) : 0;
    const h = head.current!;
    const p = clamp(Math.abs(y + skyH) / 72, 0, 1);
    h.style.setProperty('--p', String(p));
    const shade = at === null ? toHex(skyAt((edge + skyH) / skyH)) : dayTone(at);
    const over = at === null ? toHex(skyAt((y + skyH) / skyH)) : shade;
    h.style.setProperty('--bg', shade);
    h.style.setProperty('--bg0', at === null ? over : 'transparent');
    h.style.setProperty('--ink', at === null ? toHex(sky.value.ink) : dayInk(at));
    // At rest the first line is just below it. From there on it goes under it.
    h.classList.toggle('solid', p > 0.06);
    // Just under the edge the next day's wave is what should be seen, not the colour of the last.
    h.classList.toggle('sharp', s.at(edge + 26) !== at);
    if (view.peek() === 'timeline') tintChrome(over);

    const n = performance.now();
    const m = speed.current;
    const dt = Math.max(8, n - m.t);
    if (m.t) m.v = m.v * 0.75 + ((y - m.y) / dt) * 0.25;
    m.y = y;
    m.t = n;
    // Days that fly by must not leave a mixture of their colours behind.
    h.classList.toggle('swift', Math.abs(m.v) > 1);

    // Waves slide with the scroll and stand up when it is fast.
    if (!calm.value && inner.current) {
      const drift = (((y * 0.24) % PERIOD) + PERIOD) % PERIOD;
      const surge = 1 + Math.min(0.9, Math.abs(m.v) * 0.28);
      sway(drift, surge);
      if (surge > 1.01 && !m.id) {
        const calmDown = () => {
          m.v *= 0.88;
          const k = 1 + Math.min(0.9, Math.abs(m.v) * 0.28);
          sway(null, k);
          m.id = k > 1.005 ? requestAnimationFrame(calmDown) : 0;
          if (!m.id) m.t = 0;
        };
        m.id = requestAnimationFrame(calmDown);
      }
    }
  };
  const onScroll = useFrame(paint);
  useEffect(() => paint(), [size.w, size.h, sky.value, palette.value, view.value]);

  /** All at once: the days there and the heading over them come in the same picture, without a fade from what was there before. */
  const jump = (to: number) => {
    const h = head.current!;
    ref.current!.scrollTop = to;
    speed.current.t = 0;
    h.classList.add('cut');
    paint();
    void h.offsetHeight;
    h.classList.remove('cut');
  };
  /** Scrolls there with momentum, unless a finger or the wheel steps in. */
  const travel = (to: number) => {
    const el = ref.current!;
    halt.current();
    const from = el.scrollTop;
    // Long trips jump most of the way, then arrive.
    const far = el.clientHeight * 1.6;
    const start = Math.abs(to - from) > far ? to - Math.sign(to - from) * far : from;
    travelling.current = true;
    if (start !== from) jump(start);
    const ms = 720;
    const t0 = performance.now();
    const off = new AbortController();
    let id = 0;
    const stop = (halt.current = () => {
      cancelAnimationFrame(id);
      off.abort();
      travelling.current = false;
    });
    const step = (time: number) => {
      const p = clamp((time - t0) / ms, 0, 1);
      el.scrollTop = start + (to - start) * (1 - (1 - p) ** 4);
      if (p < 1) id = requestAnimationFrame(step);
      else stop();
    };
    id = requestAnimationFrame(step);
    for (const kind of ['pointerdown', 'wheel']) el.addEventListener(kind, stop, { passive: true, signal: off.signal });
  };
  useEffect(() => () => halt.current(), []);

  /**
   * The list has no end, so Tab goes through one day of it, the one on top, and then on to what comes after the list.
   * From day to day it is the arrows up and down.
   */
  const [keyed, setKeyed] = useState<Day | null>(null);
  /** The day the arrows have come to. With one held down, the list may take a moment to get there. */
  const heading = useRef<Day | null>(null);
  const dateOf = (d: Day) => inner.current!.querySelector<HTMLElement>(`[data-day="${d}"] .date`);
  const enter = (e: FocusEvent) => {
    const at = e.target as HTMLElement;
    if (at !== ref.current) {
      heading.current = null;
      return setKeyed(Number(at.closest<HTMLElement>('[data-day]')?.dataset.day ?? t));
    }
    const first = inner.current!.querySelector<HTMLElement>('.sample');
    if (byKeys.on) (first && !outOfView(at, first, 0) ? first : dateOf(lead))?.focus();
  };

  // Another part of the app asked for a day.
  const { day: target, smooth, n } = seek.value;
  const asked = useRef(n);
  useEffect(() => {
    const el = ref.current;
    if (n === asked.current || !el?.clientHeight) return;
    asked.current = n;
    if (keyed !== null && byKeys.on) handTo(() => dateOf(target));
    const to = topOf(target);
    if (smooth && !calm.value && Math.abs(to - el.scrollTop) >= 2) return travel(to);
    halt.current();
    jump(to);
  }, [n]);

  // In Appearance it shows what a choice there changes: the sky, or today with its wave right under the header.
  const tune = tuning.value;
  useEffect(() => {
    const el = ref.current;
    if (!tune || !el?.clientHeight) return;
    const to = tune === 'sky' ? topOf(t) : PAST - safe.value.top - HEAD_H - 34;
    if (Math.abs(to - el.scrollTop) < 2) return;
    if (!calm.value) return travel(to);
    halt.current();
    jump(to);
  }, [tune, tune === 'sky' && skyH]);

  // Something new landed close by, but under the dock: a little further up it can be seen arriving.
  // Beside another view the list keeps its place, and only a day already half in sight is brought up.
  const sp = landing();
  useEffect(() => {
    const el = ref.current;
    const band = sp && el?.querySelector(`.band[data-day="${sp.day}"]`);
    if (!el?.clientHeight || !band || sp.carried) return;
    if (wide.value ? band.getBoundingClientRect().top > el.getBoundingClientRect().bottom : view.value !== 'timeline') return;
    const by = outOfView(el, band, safe.value.top + HEAD_H);
    if (!by) return;
    if (!calm.value) return travel(el.scrollTop + by);
    el.scrollTop += by;
    paint();
  }, [sp?.n]);

  useEffect(() => holdEvents(ref.current!, { empty: (day) => push({ kind: 'quick', day }) }), []);

  const click = (e: MouseEvent) => {
    const target = e.target as Element;
    if (target.closest('.tick')) return;
    const band = target.closest<HTMLElement>('[data-day]');
    if (!band) return;
    const day = Number(band.dataset.day);
    const node = target.closest<HTMLElement>('[data-occ]');
    const occ = node && store.occurrence(node.dataset.occ!, day);
    if (occ) push({ kind: 'event', occ });
    else openDay(day, band);
  };

  const step = (e: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!by || keyed === null || !byKeys.on || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const el = ref.current!;
    const d = (heading.current = (heading.current ?? keyed) + by);
    const far = outOfView(el, new DOMRect(0, el.getBoundingClientRect().top + PAST + strip.top(d) - el.scrollTop, 1, strip.height(d)), safe.value.top + HEAD_H);
    if (far && !calm.value) travel(el.scrollTop + far);
    else el.scrollTop += far;
    handTo(() => dateOf(heading.current ?? d));
  };

  const days: Day[] = [];
  for (let d = win[0]; d <= win[1]; d++) days.push(d);
  const held = carriedFrom.value;
  if (held !== null && !days.includes(held)) days.push(held);
  const w = size.w || PERIOD;
  const { y: ly } = fromDay(lead);
  return (
    <div class={`timeline${settings.value.ends ? ' ends' : ''}${settings.value.room ? '' : ' tight'}${tune ? ' tuned' : ''}`} style={`--row:${row.value}px;--words:${scale.value};--pad:${room.value.top}px`}>
      <div class="scroller" ref={ref} onScroll={onScroll} onClick={click} onKeyDown={step} role="region" onFocusIn={enter} onFocusOut={(e) => !inner.current!.contains(e.relatedTarget as Node | null) && setKeyed(null)} tabIndex={keyed !== null && days.includes(keyed) ? -1 : 0} aria-label={tr`Days`}>
        <div class="strip" ref={inner} style={`height:${PAST * 2}px`}>
          {/* One flat list: a day keeps its place in the page while others come and go. */}
          {days.flatMap((d) => [
            d === t && <SkyPanel key="sky" top={PAST - skyH} h={skyH} width={w} fit={setNeed} />,
            <Band key={d} d={d} top={PAST + strip.top(d)} h={strip.height(d)} width={w} next={d === t ? next : null} tab={d === keyed ? undefined : -1} />,
          ])}
        </div>
      </div>
      <div class="thead" ref={head}>
        <div class="thead-bg">
          <svg width="100%" height="9" preserveAspectRatio="none" viewBox="0 0 390 9" aria-hidden="true">
            <path d="M0 0H390V4C350 9 322 8 280 5S190 0 140 4 60 10 0 5Z" />
          </svg>
        </div>
        <button class="head-title" onClick={() => show('month')} aria-label={tr`${names.value.month(lead)} ${ly}, open month view`}>
          {/* The month stands over the month itself on a computer, so there it is the day that is told here. */}
          <Title text={desk.value && lead === t ? names.value.weekday(t) : names.value.month(lead)} order={ly * 12 + fromDay(lead).m + (lead === t ? 0.5 : 0)} small={desk.value && lead === t ? names.value.dayMonth(t) : ly !== fromDay(t).y && String(ly)} />
        </button>
        <HeadActions />
      </div>
    </div>
  );
}

function SkyPanel({ top, h, width, fit }: { top: number; h: number; width: number; fit: (h: number) => void }) {
  const words = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = words.current!;
    const read = () => el.offsetHeight && fit(el.offsetHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { brief, sun, rain } = settings.value;
  const text = brief && briefing({ day: today.value, today: today.value, now: now.value, store, zone: zone.value, names: names.value, wx: forecast.value, place: place.value });
  return (
    <section class="skypanel" style={`top:${top}px;height:${h}px;--bg:${toHex(sky.value.top)}`}>
      <span class="sways"><Crest h={wave(9)} seed={5} width={width} /></span>
      <SkyFill h={h}>
        {rain && <Falling h={h} />}
        {sun && <Disc h={h} from={safe.value.top + HEAD_H} />}
        <div class={`skywords${sun ? '' : ' alone'}`} ref={words} style={`padding-top:${safe.value.top + HEAD_H + 6}px`}>
          {text && <p class="brief">{unbroken(text)}</p>}
          {mode.value === 'sample' && (
            <button class="sample" onClick={() => push({ kind: 'connect' })}>
              {tr`Sample calendar. Use your own`}
            </button>
          )}
        </div>
      </SkyFill>
    </section>
  );
}

function Band({ d, top, h, width, next, tab }: { d: Day; top: number; h: number; width: number; next: Occ | null; tab?: number }) {
  const el = useRef<HTMLElement>(null);
  const t = today.value;
  const n = names.value;
  const isToday = d === t;
  const all = rowsFor(d);
  const rows = written(all, d);
  const thin = slim(rows, d);
  const load = store.load(d);
  const up = crestOf(d);
  const { y, m, d: num } = fromDay(d);
  const wx = forecast.value?.days.find((x) => x.day === d);
  const moon = settings.value.moon ? moonEvent(d, zone.value.offset(d * DAY_MS)) : null;
  const drop = dropDay.value === d;
  const sp = landing();

  // Something landed near here: bob, a little later the further away it is.
  useEffect(() => {
    if (!sp?.n || !el.current) return;
    const far = Math.abs(sp.day - d);
    if (far > 6) return;
    const crest = el.current.querySelector('.crest path');
    void run(crest, [{ transform: 'scaleY(1)' }, { transform: `scaleY(${(3.4 - far * 0.38).toFixed(2)})`, offset: 0.22 }, { transform: 'scaleY(1)' }], 1300, EASE.float, far * 75);
    if (!far) void plunge(nodeOf(el.current, sp.id));
  }, [sp?.n]);

  const weekNo = weekOf(d);
  let nowAt = -1;
  if (isToday) {
    let yy = 0;
    for (const r of rows) {
      if (r.kind === 'event' && !isPast(r)) {
        nowAt = yy;
        break;
      }
      yy += row.value;
    }
    if (!rows.some((r) => r.kind === 'event' && isPast(r))) nowAt = -1;
    if (rows.some((r) => r.kind === 'event' && r.occ!.start <= now.value && r.occ!.end > now.value)) nowAt = -1;
  }
  const ribbons = all.filter((r) => isBar(r) && laneOf(r.occ!) < LINES);
  const holiday = rows[0]?.kind === 'holiday' ? rows[0].text : '';
  const items = all.length - (holiday ? 1 : 0);
  const label = [isToday && tr`Today`, n.full(d), holiday, items ? many(items, 'item') : tr`nothing planned`].filter(Boolean).join(', ');

  return (
    <section ref={el} class={`band${isToday ? ' today' : ''}${thin ? ' slim' : ''}${drop ? ' drop' : ''}${d < t ? ' gone' : ''}`} data-day={d} style={`top:${top}px;height:${h}px;--bg:${dayBg(d)};--ink:${dayInk(d)}`}>
      <span class="sways"><Crest h={up} seed={d} width={width} k={d % 2 ? 1 : -1} /></span>
      {num === 1 && (
        <div class="mh">
          <b>{n.month(d)}</b>
          {y !== fromDay(t).y && <span>{y}</span>}
          <em>{monthLine(y, m)}</em>
        </div>
      )}
      {ribbons.map((r) => {
        const [i, of] = r.part!;
        // It comes up out of the water under the sky of today, and under the name of a month, which it does not cross.
        const rises = i > 1 && (isToday || num === 1);
        const over = Math.max(20, Math.ceil(up) + 1);
        const top = i === 1 ? (num === 1 ? MONTH : 0) + room.value.top + 5 : num === 1 ? MONTH + 6 : isToday ? 2 : -over;
        return (
          <span
            key={r.key}
            class={`ribbon${i === 1 ? ' first' : rises ? ' rises' : ''}${i === of ? ' last' : ''}`}
            style={`${tint(r.occ!)};left:calc(var(--rib) + ${laneOf(r.occ!)} * var(--lane));top:${top}px${i > 1 && !rises ? `;--up:${(over - up / 2).toFixed(1)}px;--p:color-mix(in srgb, ${dayInk(d - 1)} 22%, ${dayBg(d - 1)})` : ''}`}
          />
        );
      })}
      <div class="band-in">
        <button class="date" aria-label={label} tabIndex={tab}>
          <i>
            {isToday ? tr`Today` : n.weekday(d, 'short')}
          </i>
          <b data-num style={`font-weight:${Math.round(410 + load * 290)}`}>{num}</b>
          {weekNo > 0 && <u>{tr`week ${weekNo}`}</u>}
        </button>
        <ul class="evs">
          {nowAt >= 0 && (
            <li class="nowline" style={`top:${nowAt + 1}px`} aria-hidden="true">
              <svg width="600" height="7" viewBox="0 0 600 7">
                <path d={NOW_WAVE} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              </svg>
            </li>
          )}
          {rows.map((r) => (
            <Line key={r.key} r={r} d={d} next={next} tab={tab} />
          ))}
        </ul>
        <div class="wx">
          {wx && (
            <>
              <WxIcon sky={wx.sky} size={Math.round(19 * scale.value)} label={tr(SKY_NAME[wx.sky])} />
              <span>{showTemp(wx.hi, fahrenheit.value)}</span>
            </>
          )}
          {moon && (
            <span class="moonmark" title={{ new: tr`New moon`, full: tr`Full moon`, first: tr`First quarter`, last: tr`Last quarter` }[moon]}>
              <Moon phase={moonPhase(wallToUtc(zone.value, d * DAY_MS + DAY_MS / 2))} size={13} south={place.value.lat < 0} />
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

const NOW_WAVE = (() => {
  let p = 'M1 3.5';
  for (let x = 1; x < 600; x += 36) p += `q9 -3.200 18 0t18 0`;
  return p;
})();

/** When it begins and ends. What goes on for more than a day has no end to put beside its beginning. */
const hours = (r: Row, d: Day): string => (r.kind === 'event' && r.occ!.day === d && r.occ!.end > r.occ!.start && r.occ!.end - r.occ!.start < DAY_MS ? names.value.tight(r.occ!.startMin, r.occ!.endMin) : r.time);

function Line({ r, d, next, tab }: { r: Row; d: Day; next: Occ | null; tab?: number }) {
  const n = names.value;
  const o = r.occ;
  if (r.kind === 'holiday') return <li class="ln hol">{r.text}</li>;
  const live = !!o && r.kind === 'event' && d === today.value && o.start <= now.value && o.end > now.value;
  const detail = hasDetail(r, d, next);
  const past = d === today.value && isPast(r);
  let more = '';
  if (detail && o) {
    more = live ? tr`until ${endWords(o, d, n)}` : tr`in ${span(Math.max(1, Math.round((o.start - now.value) / 60_000)))}`;
    if (o.ev.place) more += ` · ${whereOf(o, true)}`;
  }
  return (
    <li class={`ln ${r.kind}${past ? ' past' : ''}${r.done ? ' done' : ''}${o?.ev.free ? ' free' : ''}${o && carried.value === o.id ? ' lifted' : ''}`} data-occ={o?.id}>
      {live ? <time>{tr`Now`}</time> : <At t={settings.value.ends ? hours(r, d) : r.time} />}
      {r.kind === 'todo' ? (
        <button class="tick" aria-label={r.done ? tr`Mark as not done: ${r.text}` : tr`Mark as done: ${r.text}`} aria-pressed={r.done} tabIndex={tab} onClick={() => tickTodo(o!)} style={tint(o!)}>
          <Icon name="check" size={11} />
        </button>
      ) : r.kind === 'birthday' ? (
        <Cake o={o!} />
      ) : (
        <Dot o={o!} />
      )}
      <button class="name" tabIndex={tab}>
        <span>{r.text}</span>
        {isBar(r) && <em>{goesOn(r)}</em>}
        {r.late && <em>{tr`from ${today.value - o!.day < 7 ? within(n.weekday(o!.day, 'short')) : n.dayMonth(o!.day, 'short')}`}</em>}
        {settings.value.places && !detail && o?.ev.place && <em class="at">{whereOf(o, true)}</em>}
      </button>
      {detail && <small class="more">{more}</small>}
    </li>
  );
}

function monthLine(y: number, m: number): string {
  const from = toDay(y, m, 1);
  const to = toDay(y, m + 1, 1) - 1;
  const list = store.range(from, to).filter((o) => o.day >= from || o.allDay);
  let free = 0;
  for (let d = from; d <= to; d++) if (dow(d) > 4 && !store.day(d).some((o) => !o.ev.free)) free++;
  if (!list.length) return to < today.value ? tr`Nothing that month` : tr`Nothing planned yet`;
  return `${tr`${list.length} planned`}${free ? `, ${many(free, 'open weekend day')}` : ''}`;
}
