/** Hours down, days across. The week and the day share it. */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { sunTimes } from '../core/astro.ts';
import { hoursOf } from '../core/briefing.ts';
import type { Day } from '../core/cal.ts';
import { plainTitle } from '../core/store.ts';
import { utcToWall, wallMinutes } from '../core/tz.ts';
import type { Occ } from '../core/types.ts';
import type { HourWx } from '../core/weather.ts';
import { fitWords } from '../ui/fit.ts';
import { clamp, wide as broad } from '../ui/motion.ts';
import { onPinch } from '../ui/pinch.ts';
import { onHold, type Point } from '../ui/press.ts';
import { canEdit, dayBg, dayBlock, dayInk, forecast, locale, moveOcc, names, now, nowMin, place, push, set, settings, splash, store, today, zone } from '../state.ts';
import { eventMenu } from './actions.ts';
import { colorOf } from './rows.ts';

export interface Spot {
  occ: Occ;
  a: number;
  b: number;
  col: number;
  cols: number;
  wide: number;
}

/** Side-by-side columns for events that overlap. */
export function lay(list: Occ[], d: Day, least: number): Spot[] {
  const spots: Spot[] = list
    .filter((o) => !o.allDay)
    .map((o) => ({ occ: o, a: o.day < d ? 0 : o.startMin, b: o.endDay > d ? 1440 : o.endMin, col: 0, cols: 1, wide: 1 }))
    .sort((x, y) => x.a - y.a || y.b - x.b);
  const end = (s: Spot) => Math.max(s.b, s.a + least);
  let group: Spot[] = [];
  let edge = -1;
  const close = () => {
    const cols = Math.max(0, ...group.map((s) => s.col + 1));
    for (const s of group) {
      s.cols = cols;
      // Grow into empty columns on the right.
      while (s.col + s.wide < cols && !group.some((o) => o !== s && o.col === s.col + s.wide && o.a < end(s) && end(o) > s.a)) s.wide++;
    }
    group = [];
  };
  for (const s of spots) {
    if (s.a >= edge) close();
    let c = 0;
    while (group.some((o) => o.col === c && end(o) > s.a)) c++;
    s.col = c;
    group.push(s);
    edge = Math.max(edge, end(s));
  }
  close();
  return spots;
}

/** Hours to show: the person's own day, stretched to fit anything outside it. */
export function hourRange(days: Day[]): [number, number] {
  const s = settings.value;
  if (s.fullDay) return [0, 24];
  let from = s.dayFrom;
  let to = s.dayTo;
  for (const d of days)
    for (const o of store.day(d))
      if (!o.allDay) {
        from = Math.min(from, o.day < d ? 0 : Math.floor(o.startMin / 60));
        to = Math.max(to, o.endDay > d ? 24 : Math.ceil(o.endMin / 60));
      }
  return [from, to];
}

/** Wet hours in a row are one shower: it covers their time and is as thick as the rain is heavy. */
export function showers(hours: (HourWx & { min: number })[]): { from: number; to: number; snow: boolean; fade: string }[] {
  const out: { from: number; to: number; snow: boolean; mm: number[] }[] = [];
  for (const h of hours) {
    if (h.rain <= 0) continue;
    const snow = h.sky === 'snow' || h.sky === 'sleet';
    const last = out[out.length - 1];
    if (last && last.to === h.min && last.snow === snow) {
      last.to += 60;
      last.mm.push(h.rain);
    } else out.push({ from: h.min, to: h.min + 60, snow, mm: [h.rain] });
  }
  return out.map(({ mm, ...s }) => {
    const black = (v: number) => `rgb(0 0 0/${v.toFixed(2)})`;
    const k = mm.map((x) => Math.min(1, 0.34 + Math.sqrt(x) * 0.36));
    const stops = k.map((v, i) => `${black(v)} ${(((i + 0.5) / k.length) * 100).toFixed(1)}%`);
    return { ...s, fade: `linear-gradient(${[black(k[0] * 0.25), ...stops, black(k[k.length - 1] * 0.25)].join()})` };
  });
}

interface Hover {
  day: Day;
  from: number;
  to: number;
  occ: Occ | null;
  kind: 'new' | 'move' | 'end';
}
const hover = signal<(Hover & { owner: number }) | null>(null);
let owners = 0;

/** Height of an hour while two fingers stretch it; afterwards it is a setting. */
const stretch = signal<number | null>(null);
export const HOUR = { min: 30, max: 110 };
export const hourPx = () => stretch.value ?? settings.value.hourPx;

const SNAP = 15;
const snap = (m: number) => Math.round(m / SNAP) * SNAP;

/** `inset` and `end`: room beside the grid that a notch may cover. `col`: the width of a day in the week, for titles that adapt to it. */
export function HourGrid({ days, px, range, gutter, inset = 0, end = 0, small, col }: { days: Day[]; px: number; range: [number, number]; gutter: number; inset?: number; end?: number; small?: boolean; col?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const me = useMemo(() => ++owners, []);
  const [h0, h1] = range;
  const n = names.value;
  const t = today.value;
  void store.version.value;
  void store.hidden.value;
  const lead = gutter + inset;
  const geo = useRef({ days, px, h0, h1, lead, end });
  geo.current = { days, px, h0, h1, lead, end };
  const y = (min: number) => ((min - h0 * 60) / 60) * px;

  useEffect(() => {
    const root = el.current!;
    let grab = 0; // minutes between the finger and the start of the event
    let raf = 0;
    let last: Point = { x: 0, y: 0 };
    const spot = (p: Point): { day: Day; min: number } => {
      const g = geo.current;
      const r = root.getBoundingClientRect();
      const w = (r.width - g.lead - g.end) / g.days.length;
      const i = clamp(Math.floor((p.x - r.left - g.lead) / w), 0, g.days.length - 1);
      return { day: g.days[i], min: clamp(g.h0 * 60 + ((p.y - r.top) / g.px) * 60, g.h0 * 60, g.h1 * 60) };
    };
    const track = (p: Point) => {
      const cur = hover.peek();
      if (!cur) return;
      const s = spot(p);
      if (cur.kind === 'move') {
        const len = cur.to - cur.from;
        const from = clamp(snap(s.min - grab), 0, 1440 - Math.min(len, 1440));
        hover.value = { ...cur, day: s.day, from, to: from + len };
      } else hover.value = { ...cur, to: Math.max(cur.from + SNAP, snap(s.min)) };
    };
    const scroller = () => root.closest<HTMLElement>('.vscroll');
    const auto = () => {
      const s = scroller();
      if (s) {
        const r = s.getBoundingClientRect();
        const up = last.y - (r.top + 50);
        const down = last.y - (r.bottom - 120);
        const v = up < 0 ? up * 0.12 : down > 0 ? down * 0.12 : 0;
        if (v) {
          s.scrollTop += v;
          track(last);
        }
      }
      raf = requestAnimationFrame(auto);
    };
    const done = () => {
      cancelAnimationFrame(raf);
      hover.value = null;
    };
    const create = () => {
      const h = hover.peek();
      done();
      if (h) push({ kind: 'quick', day: h.day, from: h.from, to: h.to });
    };
    return onHold<{ occ: Occ | null; end: boolean; node: Element; p: Point }>(root, {
      ms: 320,
      mouseDrag: true,
      pick: (target, e) => {
        const node = target.closest<HTMLElement>('[data-occ]');
        const p = { x: e.clientX, y: e.clientY };
        const at = spot(p);
        const occ = node ? (store.occurrence(node.dataset.occ!, at.day) ?? null) : null;
        return { occ, end: !!target.closest('.grip'), node: node ?? root, p };
      },
      hold: ({ occ, node }, p) => {
        if (occ) eventMenu(occ, p, node);
        else {
          const s = spot(p);
          const from = Math.floor(s.min / 30) * 30;
          hover.value = { owner: me, kind: 'new', day: s.day, from, to: from + settings.peek().length, occ: null };
        }
      },
      release: ({ occ }) => {
        if (!occ) create();
      },
      drag: {
        start: ({ occ, end, p: from }, p) => {
          eventMenu(null);
          last = p;
          if (occ) {
            if (!canEdit(occ) || occ.day !== occ.endDay) return false;
            grab = spot(from).min - occ.startMin;
            hover.value = { owner: me, kind: end ? 'end' : 'move', day: occ.day, from: occ.startMin, to: occ.endMin, occ };
          } else if (!hover.peek()) {
            const s = spot(from);
            const a = Math.floor(s.min / SNAP) * SNAP;
            hover.value = { owner: me, kind: 'new', day: s.day, from: a, to: a + SNAP, occ: null };
          }
          track(p);
          raf = requestAnimationFrame(auto);
        },
        move: (p) => {
          last = p;
          track(p);
        },
        end: () => {
          const h = hover.peek();
          if (h?.kind === 'new') return create();
          done();
          if (h?.occ && (h.day !== h.occ.day || h.from !== h.occ.startMin || h.to !== h.occ.endMin)) moveOcc(h.occ, h.day, h.from, h.to);
        },
        cancel: done,
      },
    });
  }, []);

  // Pinch to stretch the hours. The hour between the fingers stays between the fingers.
  const pinned = useRef<{ hours: number; y: number } | null>(null);
  useEffect(() => {
    const root = el.current!;
    let from = 0;
    return onPinch(root, {
      start: (p) => {
        from = settings.peek().hourPx;
        pinned.current = { hours: (p.y - root.getBoundingClientRect().top) / geo.current.px, y: p.y };
      },
      move: (k, p) => {
        pinned.current!.y = p.y;
        stretch.value = clamp(from * k, HOUR.min, HOUR.max);
      },
      end: () => {
        pinned.current = null;
        if (stretch.peek() !== null) set({ hourPx: Math.round(stretch.peek()!) });
        stretch.value = null;
      },
    });
  }, []);
  useLayoutEffect(() => {
    const root = el.current!;
    const s = pinned.current && root.closest<HTMLElement>('.vscroll, .dscroll');
    if (s) s.scrollTop += root.getBoundingClientRect().top + pinned.current!.hours * px - pinned.current!.y;
  }, [px]);

  const hv = hover.value?.owner === me ? hover.value : null;
  const H = (h1 - h0) * px;
  const least = ((small ? 13 : 21) / px) * 60;
  // Titles in the week: what is left of a column for them, and their sizes.
  const type = broad.value ? { pad: 17, least: 10, most: 13.5, tight: 0.01 } : { pad: 9.5, least: 9, most: 11, tight: 0.03 };
  return (
    <div class={`hgrid${small ? ' small' : ''}`} ref={el} style={`height:${H}px;--px:${px}px;--gut:${gutter}px;padding:0 ${end}px 0 ${lead}px`}>
      <div class="hlabels" style={`left:${inset}px;color:${dayInk(days[0])}`} aria-hidden="true">
        {Array.from({ length: h1 - h0 + 1 }, (_, i) => (
          <span key={i} style={`top:${i * px}px`}>{i && i < h1 - h0 ? n.hour(h0 + i) : ''}</span>
        ))}
      </div>
      {days.map((d) => {
        const spots = lay(store.day(d), d, least);
        const isToday = d === t;
        const s = sunTimes(d, place.value.lat, place.value.lon);
        const rise = s.rise === null ? (s.polar === 'up' ? 0 : 1440) : wallMinutes(utcToWall(zone.value, s.rise));
        const set = s.set === null ? 1440 : wallMinutes(utcToWall(zone.value, s.set));
        const wet = showers(hoursOf(forecast.value, d, zone.value)).filter((x) => x.to > h0 * 60 && x.from < h1 * 60);
        // In narrow columns a later event overlaps an earlier one instead of halving it.
        const onTop = spots.map((x) => !!small && x.cols > 1 && !spots.some((q) => q !== x && q.col !== x.col && q.a < x.b && q.b > x.a && Math.abs(q.a - x.a) < 30));
        return (
          <div key={d} class={`hcol${isToday ? ' today' : ''}`} style={`--bg:${dayBg(d)};--ink:${dayInk(d)};--blk:${dayBlock(d)}`}>
            <i class="dark" style={`top:0;height:${clamp(y(rise), 0, H)}px`} />
            <i class="dark" style={`top:${clamp(y(set), 0, H)}px;bottom:0`} />
            {wet.map((x) => (
              <i key={x.from} class={`wet${x.snow ? ' snow' : ''}`} style={`top:${y(x.from)}px;height:${y(x.to) - y(x.from)}px;--fade:${x.fade}`} />
            ))}
            {spots.map((x, i) => {
              const top = clamp(y(x.a), 0, H - 14);
              const height = Math.max(small ? 12 : 20, Math.min(H, y(x.b)) - top - 1.5);
              const o = x.occ;
              const past = o.end <= now.value;
              const drop = splash.value?.id === o.id ? ' fresh' : '';
              const left = onTop[i] ? Math.min(0.5, x.col * 0.24) : x.col / x.cols;
              const wide = onTop[i] ? 1 - left : x.wide / x.cols;
              // Its title ends where the next one covers it.
              const covered = Math.min(...spots.filter((q, k) => onTop[k] && q.col > x.col && q.a > x.a && q.a < x.b).map((q) => q.a));
              const title = plainTitle(o.ev.title);
              const fit = col && height >= 24 ? fitWords(title, { ...type, px: col * wide - type.pad }) : null;
              // Where a word does not fit across a very narrow block, the title runs down it instead.
              const upright = !!fit && !fit.whole && col! * wide < 32 && height > 44;
              const free = y(covered) - top - 4;
              const limit = covered < x.b ? `max-height:${upright ? `${free}px` : `max(1lh,round(down,${free}px,1lh))`};` : '';
              return (
                <button
                  key={o.id}
                  class={`blk${past ? ' past' : ''}${o.ev.free ? ' free' : ''}${o.ev.status === 'tentative' ? ' maybe' : ''}${hv?.occ?.id === o.id ? ' lifted' : ''}${drop}${height < (small ? 24 : 34) ? ' tiny' : ''}${upright ? ' upright' : ''}`}
                  data-occ={o.id}
                  style={`top:${top}px;height:${height}px;left:calc(${left * 100}% + 1px);width:calc(${wide * 100}% - 3px);z-index:${1 + x.col};--c:${colorOf(o)}`}
                  aria-label={`${title}, ${n.range(o.startMin, o.endMin)}`}
                  onClick={() => push({ kind: 'event', occ: o })}
                >
                  <b lang={locale.value.tag} style={`${fit && !upright ? `font-size:${fit.size}px;` : ''}${limit}`}>{title}</b>
                  {!small && height >= 42 && <span>{n.range(o.startMin, o.endMin)}{o.ev.place && height > 52 ? ` · ${o.ev.place.split(/[\n,]/)[0]}` : ''}</span>}
                  {!small && canEdit(o) && o.day === o.endDay && <i class="grip" />}
                </button>
              );
            })}
            {hv?.day === d && (
              <div class="blk hover" style={`top:${y(hv.from)}px;height:${Math.max(18, y(hv.to) - y(hv.from) - 2)}px;left:1px;width:calc(100% - 3px);--c:${hv.occ ? colorOf(hv.occ) : 'currentColor'}`}>
                <b>{hv.occ ? plainTitle(hv.occ.ev.title) : 'New'}</b>
                <em>{n.time(hv.from)}{hv.kind === 'move' ? '' : ` – ${n.time(hv.to)}`}</em>
              </div>
            )}
            {isToday && nowMin.value >= h0 * 60 && nowMin.value <= h1 * 60 && <i class="hnow" style={`top:${y(nowMin.value)}px`} />}
          </div>
        );
      })}
    </div>
  );
}
