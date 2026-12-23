/** The endless sea of days. */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { moonEvent, moonPhase } from '../core/astro.ts';
import { briefing, endWords } from '../core/briefing.ts';
import { DAY_MS, dow, fromDay, toDay, weekNumber, type Day } from '../core/cal.ts';
import { toHex } from '../core/color.ts';
import { many, span, unbroken } from '../core/locale.ts';
import { plainTitle } from '../core/store.ts';
import { wallToUtc } from '../core/tz.ts';
import type { Occ } from '../core/types.ts';
import { showTemp, SKY_NAME } from '../core/weather.ts';
import { At } from '../ui/bits.tsx';
import { Crest, PERIOD } from '../ui/Crest.tsx';
import { away } from '../ui/Dock.tsx';
import { HeadActions, Title } from '../ui/Head.tsx';
import { safe, useFrame, useSize } from '../ui/hooks.ts';
import { Icon, Moon, WxIcon } from '../ui/Icon.tsx';
import { calm, clamp, EASE, run } from '../ui/motion.ts';
import { onHold } from '../ui/press.ts';
import {
  canEdit, dayBg, dayInk, dayTone, fahrenheit, focus, forecast, holidayCountry, mode, moveOcc, names, now, openDay, palette, place, push, seek, settings, show, splash, store, tickTodo, tintChrome, today, view, weekStart, zone,
} from '../state.ts';
import { eventMenu, ghost } from './actions.ts';
import { colorOf, isPast, nextUp, rowsFor, whereOf, type Row } from './rows.ts';
import { Disc, Falling, sky, skyAt, SkyFill } from './Sky.tsx';
import { Strip } from './strip.ts';

const PAST = 600_000;
const ROW = 27;
const DETAIL = 19;
const MONTH = 74;
export const HEAD_H = 54;

const dropDay = signal<Day | null>(null);

const hasDetail = (r: Row, d: Day, next: Occ | null) => d === today.value && r.kind === 'event' && !!r.occ && (r.occ.id === next?.id || (r.occ.start <= now.value && r.occ.end > now.value));

function bandHeight(d: Day): number {
  const next = d === today.value ? nextUp() : null;
  const rows = rowsFor(d);
  let h = 2;
  for (const r of rows) h += ROW + (hasDetail(r, d, next) ? DETAIL : 0);
  // Leave room for the next day's wave to rise without covering the last line.
  const above = d + 1 === today.value ? 9 : crestOf(d + 1);
  return 15 + Math.max(57, h) + 9 + above + (fromDay(d).d === 1 ? MONTH : 0);
}
/** Fuller days make higher waves. */
const crestOf = (d: Day) => 5 + store.load(d) * 14;

/** Lane for each multi-day event, so its ribbon stays straight across days. */
const lanes = new Map<string, number>();
let lanesAt = -1;
function laneOf(o: Occ): number {
  if (lanesAt !== store.version.peek()) {
    lanes.clear();
    lanesAt = store.version.peek();
  }
  const hit = lanes.get(o.id);
  if (hit !== undefined) return hit;
  const used = new Set<number>();
  for (const x of store.day(o.day)) {
    if (x.id === o.id) break;
    if (x.allDay && x.endDay > x.day) used.add(laneOf(x));
  }
  let n = 0;
  while (used.has(n)) n++;
  lanes.set(o.id, n);
  return n;
}

export function Timeline() {
  const [ref, size] = useSize<HTMLDivElement>();
  const inner = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [win, setWin] = useState<[Day, Day]>([today.value - 2, today.value + 14]);
  const [lead, setLead] = useState<Day>(today.value);
  const skyH = safe.value.top + 238;
  const t = today.value;
  const next = nextUp();
  const current = store.day(t).find((o) => !o.allDay && o.start <= now.value && o.end > now.value);

  const strip = useMemo(
    () => new Strip(t, skyH, bandHeight),
    [t, skyH, store.version.value, store.hidden.value, next?.id, current?.id, holidayCountry.value, names.value],
  );
  const live = useRef(strip);

  /** Keep the same day under the reader's eye when heights change. */
  const anchor = useRef<{ day: Day | null; off: number }>({ day: null, off: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const was = live.current;
    live.current = strip;
    if (was !== strip) {
      const a = anchor.current;
      if (was.today === strip.today && a.day !== strip.today) el.scrollTop = a.day === null ? el.scrollTop + was.gap - strip.gap : PAST + strip.top(a.day) + a.off;
    }
    paint();
  }, [strip]);

  useLayoutEffect(() => {
    if (ref.current && size.h) {
      // When the phone is turned upright again, the list comes back at the day it left.
      const d = placed.current ? t : focus.peek();
      ref.current.scrollTop = PAST + (d === t ? -skyH : live.current.top(d) - safe.value.top - HEAD_H);
      placed.current = true;
      paint();
    }
  }, [size.h > 0, t]);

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
  /** False until the first scroll position is set; before that the page is at year zero. */
  const placed = useRef(false);
  const paint = () => {
    const el = ref.current;
    if (!el || !el.clientHeight || !placed.current) return;
    const s = live.current;
    const H = el.clientHeight;
    const y = el.scrollTop - PAST;
    const over = H * 0.6;
    const from = s.at(y - over) ?? t - 1;
    const to = s.at(y + H + over) ?? t;
    setWin((w) => (w[0] === from && w[1] === to ? w : [from, to]));

    // The header takes the colour of whatever is passing underneath it.
    const edge = y + safe.value.top + HEAD_H - 6;
    const at = s.at(edge);
    const top = s.at(y + safe.value.top + HEAD_H + 30) ?? t;
    setLead(at === null ? t : top);
    if (view.peek() === 'timeline' && !travelling.current) focus.value = at === null ? t : top;
    anchor.current = { day: at === null ? null : top, off: y - s.top(at === null ? t : top) };
    away.timeline.value = y > 60 || y < -skyH - H * 0.4 ? Math.sign(y + 1) : 0;
    const h = head.current!;
    const p = clamp(Math.abs(y + skyH) / 72, 0, 1);
    h.style.setProperty('--p', String(p));
    const shade = at === null ? toHex(skyAt((edge + skyH) / skyH)) : dayTone(at);
    const ink = at === null ? toHex(sky.value.ink) : dayInk(at);
    h.style.setProperty('--bg', shade);
    h.style.setProperty('--ink', ink);
    h.classList.toggle('solid', p > 0.35);
    // Just under the edge the next day's wave is what should be seen, not the colour of the last.
    h.classList.toggle('sharp', s.at(edge + 26) !== at);
    if (view.peek() === 'timeline') tintChrome(p > 0.35 ? shade : toHex(sky.value.top));

    // Waves slide with the scroll and stand up when it is fast.
    const n = performance.now();
    const m = speed.current;
    const dt = Math.max(8, n - m.t);
    if (m.t) m.v = m.v * 0.75 + ((y - m.y) / dt) * 0.25;
    m.y = y;
    m.t = n;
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

  // Another part of the app asked for a day.
  const { day: target, smooth, n } = seek.value;
  const asked = useRef(n);
  useEffect(() => {
    const el = ref.current;
    if (n === asked.current || !el?.clientHeight) return;
    asked.current = n;
    const s = live.current;
    const to = PAST + (target === t ? -skyH : s.top(target) - safe.value.top - HEAD_H);
    const from = el.scrollTop;
    const far = el.clientHeight * 1.6;
    if (!smooth || calm.value || Math.abs(to - from) < 2) {
      el.scrollTop = to;
      paint();
      return;
    }
    // Long trips jump most of the way, then arrive with momentum.
    const start = Math.abs(to - from) > far ? to - Math.sign(to - from) * far : from;
    const ms = 720;
    const t0 = performance.now();
    let id = 0;
    const step = (time: number) => {
      const p = clamp((time - t0) / ms, 0, 1);
      el.scrollTop = start + (to - start) * (1 - (1 - p) ** 4);
      if (p < 1) id = requestAnimationFrame(step);
      else travelling.current = false;
    };
    travelling.current = true;
    id = requestAnimationFrame(step);
    const stop = () => {
      cancelAnimationFrame(id);
      travelling.current = false;
    };
    el.addEventListener('pointerdown', stop, { once: true });
    el.addEventListener('wheel', stop, { once: true, passive: true });
    return () => {
      stop();
      el.removeEventListener('pointerdown', stop);
      el.removeEventListener('wheel', stop);
    };
  }, [n]);

  // Hold an event for its menu, keep moving to drag it to another day.
  useEffect(() => {
    const el = ref.current!;
    let scroll = 0;
    let last = { x: 0, y: 0 };
    const under = (y: number): Day | null => live.current.at(el.scrollTop - PAST + y - el.getBoundingClientRect().top);
    const auto = () => {
      const r = el.getBoundingClientRect();
      const up = last.y - (r.top + 110);
      const down = last.y - (r.bottom - 130);
      const v = up < 0 ? up * 0.12 : down > 0 ? down * 0.12 : 0;
      if (v) {
        el.scrollTop += v;
        dropDay.value = under(last.y);
      }
      scroll = requestAnimationFrame(auto);
    };
    const finish = () => {
      cancelAnimationFrame(scroll);
      dropDay.value = null;
      ghost.value = null;
    };
    return onHold<{ occ: Occ | null; day: Day; node: Element }>(el, {
      mouseDrag: true,
      pick: (target) => {
        const band = target.closest<HTMLElement>('[data-day]');
        if (!band || target.closest('.tick')) return null;
        const day = Number(band.dataset.day);
        const node = target.closest<HTMLElement>('[data-occ]');
        return { occ: node ? (store.occurrence(node.dataset.occ!, day) ?? null) : null, day, node: node ?? band };
      },
      hold: ({ occ, day, node }, p) => {
        if (occ) eventMenu(occ, p, node);
        else push({ kind: 'quick', day });
      },
      drag: {
        start: ({ occ }, p) => {
          if (!occ || !canEdit(occ)) return false;
          eventMenu(null);
          last = p;
          ghost.value = { ...p, text: plainTitle(occ.ev.title), color: colorOf(occ), occ };
          dropDay.value = under(p.y);
          scroll = requestAnimationFrame(auto);
        },
        move: (p) => {
          last = p;
          ghost.value = ghost.value && { ...ghost.value, ...p };
          dropDay.value = under(p.y);
        },
        end: () => {
          const g = ghost.value;
          const d = dropDay.value;
          finish();
          if (g?.occ && d !== null && d !== g.occ.day) moveOcc(g.occ, d);
        },
        cancel: finish,
      },
    });
  }, []);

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

  const days: Day[] = [];
  for (let d = win[0]; d <= win[1]; d++) days.push(d);
  const w = size.w || PERIOD;
  const { y: ly } = fromDay(lead);
  return (
    <div class="timeline">
      <div class="scroller" ref={ref} onScroll={onScroll} onClick={click} tabIndex={-1}>
        <div class="strip" ref={inner} style={`height:${PAST * 2}px`}>
          {days.map((d) => [
            d === t && <SkyPanel key="sky" top={PAST - skyH} h={skyH} width={w} />,
            <Band key={d} d={d} top={PAST + strip.top(d)} h={strip.height(d)} width={w} next={d === t ? next : null} />,
          ])}
        </div>
      </div>
      <div class="thead" ref={head}>
        <div class="thead-bg">
          <svg width="100%" height="9" preserveAspectRatio="none" viewBox="0 0 390 9" aria-hidden="true">
            <path d="M0 0H390V4C350 9 322 8 280 5S190 0 140 4 60 10 0 5Z" />
          </svg>
        </div>
        <button class="head-title" onClick={() => show('month')} aria-label={`${names.value.month(lead)} ${ly}, open month view`}>
          <Title text={names.value.month(lead)} order={ly * 12 + fromDay(lead).m} small={ly !== fromDay(t).y && String(ly)} />
        </button>
        <HeadActions />
      </div>
    </div>
  );
}

function SkyPanel({ top, h, width }: { top: number; h: number; width: number }) {
  const text = briefing({ day: today.value, today: today.value, now: now.value, store, zone: zone.value, names: names.value, wx: forecast.value, place: place.value });
  void store.version.value;
  return (
    <section class="skypanel" style={`top:${top}px;height:${h}px;--bg:${toHex(sky.value.top)}`}>
      <span class="sways"><Crest h={9} seed={5} width={width} /></span>
      <SkyFill h={h}>
        <Falling />
        <Disc h={h} />
        <p class="brief" style={`padding-top:${safe.value.top + HEAD_H + 8}px`}>
          {unbroken(text)}
        </p>
        {mode.value === 'sample' && (
          <button class="sample" onClick={() => push({ kind: 'connect' })}>
            Sample calendar. Use your own
          </button>
        )}
      </SkyFill>
    </section>
  );
}

function Band({ d, top, h, width, next }: { d: Day; top: number; h: number; width: number; next: Occ | null }) {
  void store.version.value;
  void store.hidden.value;
  const el = useRef<HTMLElement>(null);
  const t = today.value;
  const n = names.value;
  const isToday = d === t;
  const rows = rowsFor(d);
  const load = store.load(d);
  const { y, m, d: num } = fromDay(d);
  const wx = forecast.value?.days.find((x) => x.day === d);
  const moon = settings.value.moon ? moonEvent(d, zone.value.offset(d * DAY_MS)) : null;
  const drop = dropDay.value === d;
  const sp = splash.value;

  // Something landed near here: bob, a little later the further away it is.
  useEffect(() => {
    if (!sp?.n || !el.current) return;
    const far = Math.abs(sp.day - d);
    if (far > 6) return;
    const crest = el.current.querySelector('.crest path');
    void run(crest, [{ transform: 'scaleY(1)' }, { transform: `scaleY(${(3.4 - far * 0.38).toFixed(2)})`, offset: 0.22 }, { transform: 'scaleY(1)' }], 1300, EASE.float, far * 75);
    if (!far && sp.id) {
      const row = [...el.current.querySelectorAll<HTMLElement>('[data-occ]')].find((r) => r.dataset.occ === sp.id);
      void run(row, [{ transform: 'translateY(-46px) scale(1.08)', opacity: 0 }, { transform: 'none', opacity: 1 }], 900, EASE.bob);
    }
  }, [sp?.n]);

  const weekNo = settings.value.weekNumbers && dow(d) === weekStart.value ? weekNumber(d, weekStart.value) : 0;
  let nowAt = -1;
  if (isToday) {
    let yy = 0;
    for (const r of rows) {
      if (r.kind === 'event' && !isPast(r)) {
        nowAt = yy;
        break;
      }
      yy += ROW;
    }
    if (!rows.some((r) => r.kind === 'event' && isPast(r))) nowAt = -1;
    if (rows.some((r) => r.kind === 'event' && r.occ!.start <= now.value && r.occ!.end > now.value)) nowAt = -1;
  }
  const ribbons = rows.filter((r) => r.kind === 'allday' && r.part);
  const holiday = rows[0]?.kind === 'holiday' ? rows[0].text : '';
  const items = rows.length - (holiday ? 1 : 0);
  const label = [isToday && 'Today', n.full(d), holiday, items ? many(items, 'item') : 'nothing planned'].filter(Boolean).join(', ');

  return (
    <section ref={el} class={`band${isToday ? ' today' : ''}${drop ? ' drop' : ''}${d < t ? ' gone' : ''}`} data-day={d} style={`top:${top}px;height:${h}px;--bg:${dayBg(d)};--ink:${dayInk(d)}`}>
      <span class="sways"><Crest h={crestOf(d)} seed={d} width={width} k={d % 2 ? 1 : -1} /></span>
      {num === 1 && (
        <div class="mh">
          <b>{n.month(d)}</b>
          {y !== fromDay(t).y && <span>{y}</span>}
          <em>{monthLine(y, m)}</em>
        </div>
      )}
      {ribbons.map((r) => {
        const [i, of] = r.part!;
        return <span key={r.key} class={`ribbon${i === 1 ? ' first' : ''}${i === of ? ' last' : ''}`} style={`--c:${colorOf(r.occ!)};left:calc(var(--rib) + ${laneOf(r.occ!) * 5}px);top:${num === 1 && i === 1 ? MONTH + 20 : i === 1 ? 20 : -20}px${i > 1 ? `;--up:${(20 - crestOf(d) / 2).toFixed(1)}px;--p:color-mix(in srgb, ${dayInk(d - 1)} 22%, ${dayBg(d - 1)})` : ''}`} />;
      })}
      <div class="band-in">
        <button class="date" aria-label={label}>
          <i>
            {isToday ? 'Today' : n.weekday(d, 'short')}
            {weekNo > 0 && <u>{weekNo}</u>}
          </i>
          <b style={`font-weight:${Math.round(410 + load * 290)}`}>{num}</b>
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
            <Line key={r.key} r={r} d={d} next={next} />
          ))}
        </ul>
        <div class="wx">
          {wx && (
            <>
              <WxIcon sky={wx.sky} size={19} label={SKY_NAME[wx.sky]} />
              <span>{showTemp(wx.hi, fahrenheit.value)}</span>
            </>
          )}
          {moon && (
            <span class="moonmark" title={{ new: 'New moon', full: 'Full moon', first: 'First quarter', last: 'Last quarter' }[moon]}>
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

function Line({ r, d, next }: { r: Row; d: Day; next: Occ | null }) {
  const n = names.value;
  const o = r.occ;
  if (r.kind === 'holiday') return <li class="ln hol">{r.text}</li>;
  const live = !!o && r.kind === 'event' && d === today.value && o.start <= now.value && o.end > now.value;
  const detail = hasDetail(r, d, next);
  const past = d === today.value && isPast(r);
  let more = '';
  if (detail && o) {
    more = live ? `until ${endWords(o, d, n)}` : `in ${span(Math.max(1, Math.round((o.start - now.value) / 60_000)))}`;
    if (o.ev.place) more += ` · ${whereOf(o, true)}`;
  }
  return (
    <li class={`ln ${r.kind}${past ? ' past' : ''}${r.done ? ' done' : ''}${o?.ev.free ? ' free' : ''}`} data-occ={o?.id}>
      {live ? <time>Now</time> : <At t={r.time} />}
      {r.kind === 'todo' ? (
        <button class="tick" aria-label={r.done ? `Mark ${r.text} as not done` : `Mark ${r.text} as done`} aria-pressed={r.done} onClick={() => tickTodo(o!)} style={`--c:${colorOf(o!)}`}>
          <Icon name="check" size={11} />
        </button>
      ) : r.kind === 'birthday' ? (
        <Icon class="cake" name="cake-fill" size={15} />
      ) : (
        <s class={`dot${o?.ev.status === 'tentative' ? ' maybe' : ''}`} style={`--c:${colorOf(o!)}`} />
      )}
      <button class="name">
        <span>{r.text}</span>
        {r.part && r.kind === 'allday' && <em>{r.part[0]} of {r.part[1]}</em>}
        {r.late && <em>from {today.value - o!.day < 7 ? n.weekday(o!.day, 'short') : n.dayMonth(o!.day, 'short')}</em>}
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
  if (!list.length) return to < today.value ? 'Nothing that month' : 'Nothing planned yet';
  return `${list.length} planned${free ? `, ${many(free, 'open weekend day')}` : ''}`;
}
