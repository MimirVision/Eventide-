/** Hours down, days across. The week and the day share it. */
import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { sunTimes } from '../core/astro.ts';
import { hoursOf } from '../core/briefing.ts';
import type { Day } from '../core/cal.ts';
import { plainTitle } from '../core/store.ts';
import { utcToWall, wallMinutes } from '../core/tz.ts';
import type { Occ } from '../core/types.ts';
import { showers } from '../core/weather.ts';
import { tr } from '../core/words.ts';
import { fitWords, linesIn } from '../ui/fit.ts';
import { clamp, mouse, wide as broad } from '../ui/motion.ts';
import { onPinch } from '../ui/pinch.ts';
import { besideThis } from '../ui/beside.ts';
import { onHold, type Point } from '../ui/press.ts';
import { canEdit, dayBg, dayBlock, dayInk, forecast, landing, locale, moveOcc, names, now, nowMin, place, push, set, settings, store, today, unsure, zone } from '../state.ts';
import { dayMenu, eventMenu } from './actions.ts';
import { carried, carry, dropDay, grids, hover, newOn, nudger, planned, SNAP, snap, type Trip } from './drop.ts';
import { colorOf, tint, whereOf } from './rows.ts';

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

/** Height of an hour while two fingers stretch it; afterwards it is a setting. */
const stretch = signal<number | null>(null);
export const HOUR = { min: 30, max: 110 };
export const hourPx = () => stretch.value ?? settings.value.hourPx;

/** `inset` and `end`: room beside the grid that a notch may cover. `col`: the width of a day in the week, for titles that adapt to it. `times`: how much larger the hours are here than the setting says. `only`: this calendar alone. */
export function HourGrid({ days, px, range, gutter, inset = 0, end = 0, small, col, times = 1, only }: { days: Day[]; px: number; range: [number, number]; gutter: number; inset?: number; end?: number; small?: boolean; col?: number; times?: number; only?: string | null }) {
  const el = useRef<HTMLDivElement>(null);
  const [h0, h1] = range;
  const n = names.value;
  const t = today.value;
  const lead = gutter + inset;
  const geo = useRef({ days, px, h0, h1, lead, end, times });
  geo.current = { days, px, h0, h1, lead, end, times };
  const y = (min: number) => ((min - h0 * 60) / 60) * px;
  const fromClick = useRef<(p: Point) => void>(() => undefined);

  useEffect(() => {
    const root = el.current!;
    let trip: Trip | null = null;
    let raf = 0;
    let last: Point = { x: 0, y: 0 };
    const spot = (p: Point): { day: Day; min: number } => {
      const g = geo.current;
      const r = root.getBoundingClientRect();
      const w = (r.width - g.lead - g.end) / g.days.length;
      const i = clamp(Math.floor((p.x - r.left - g.lead) / w), 0, g.days.length - 1);
      return { day: g.days[i], min: clamp(g.h0 * 60 + ((p.y - r.top) / g.px) * 60, g.h0 * 60, g.h1 * 60) };
    };
    grids.set(root, spot);
    const track = (p: Point) => {
      const cur = hover.peek();
      if (cur) hover.value = { ...cur, to: Math.max(cur.from + SNAP, snap(spot(p).min)) };
    };
    let nudge = nudger(0);
    const auto = () => {
      if (nudge(root.closest<HTMLElement>('.vscroll, .dscroll'), last.y)) track(last);
      raf = requestAnimationFrame(auto);
    };
    const done = () => {
      cancelAnimationFrame(raf);
      hover.value = null;
    };
    const create = (h: { day: Day; from: number; to: number } | null, todo?: boolean) => {
      if (h && todo) return done(), newOn(h.day, root, { todo });
      if (!h) return done();
      // On a large screen the block stays, and the card is beside it.
      const g = geo.current;
      const r = root.getBoundingClientRect();
      const w = (r.width - g.lead - g.end) / g.days.length;
      const at = new DOMRect(r.left + g.lead + g.days.indexOf(h.day) * w, r.top + ((h.from - g.h0 * 60) / 60) * g.px, w, ((h.to - h.from) / 60) * g.px);
      const by = broad.peek() ? besideThis(root, (v) => v.querySelector('.page:not([inert]) .planned'), at) : undefined;
      done();
      if (by) planned.value = { day: h.day, last: h.day, from: h.from, to: h.to, text: '' };
      push({ kind: 'quick', day: h.day, from: h.from, to: h.to, by });
    };
    fromClick.current = (p) => create(fresh(p));
    const fresh = (p: Point) => {
      const s = spot(p);
      const from = Math.floor(s.min / 30) * 30;
      return { day: s.day, from, to: from + settings.peek().length };
    };
    const off = onHold<{ occ: Occ | null; end: boolean; node: Element; p: Point }>(root, {
      ms: 320,
      mouseDrag: true,
      pick: (target, e) => {
        const node = target.closest<HTMLElement>('[data-occ]');
        const p = { x: e.clientX, y: e.clientY };
        const occ = node ? (store.occurrence(node.dataset.occ!, spot(p).day) ?? null) : null;
        return { occ, end: !!target.closest('.grip'), node: node ?? root, p };
      },
      menu: ({ occ, node }, p) => {
        const h = fresh(p);
        if (occ) eventMenu(occ, p, node);
        else dayMenu(h.day, p, root, (todo) => create(h, todo), h.from);
      },
      hold: ({ occ, node }, p) => {
        if (occ) eventMenu(occ, p, node);
        else hover.value = { grid: root, kind: 'new', ...fresh(p), occ: null };
      },
      release: ({ occ }) => {
        if (!occ) create(hover.peek());
      },
      drag: {
        start: ({ occ, end, p: from }, p) => {
          eventMenu(null);
          const s = spot(from);
          if (occ && !canEdit(occ)) return false;
          if (occ && !end) {
            trip = carry(occ, s.day, p, occ.day === occ.endDay ? { grid: root, grab: s.min - occ.startMin } : undefined);
            return;
          }
          last = p;
          nudge = nudger(from.y);
          if (occ) hover.value = { grid: root, kind: 'end', day: occ.day, from: occ.startMin, to: occ.endMin, occ };
          else if (!hover.peek()) {
            const a = Math.floor(s.min / SNAP) * SNAP;
            hover.value = { grid: root, kind: 'new', day: s.day, from: a, to: a + SNAP, occ: null };
          }
          track(p);
          raf = requestAnimationFrame(auto);
        },
        move: (p) => {
          if (trip) return trip.move(p);
          last = p;
          track(p);
        },
        end: () => {
          if (trip) {
            trip.end();
            trip = null;
            return;
          }
          const h = hover.peek();
          if (h?.kind === 'new') return create(h);
          done();
          if (h?.occ && h.to !== h.occ.endMin) moveOcc(h.occ, h.day, [h.from, h.to]);
        },
        cancel: () => {
          trip?.cancel();
          trip = null;
          done();
        },
      },
    });
    return () => {
      off();
      grids.delete(root);
    };
  }, []);

  // Pinch to stretch the hours. The hour between the fingers stays between the fingers.
  const pinned = useRef<{ hours: number; y: number } | null>(null);
  useEffect(() => {
    const root = el.current!;
    let from = 0;
    const pin = (y: number) => (pinned.current = { hours: (y - root.getBoundingClientRect().top) / geo.current.px, y });
    const done = () => {
      pinned.current = null;
      if (stretch.peek() !== null) set({ hourPx: Math.round(stretch.peek()!) });
      stretch.value = null;
    };
    // The wheel does it too, with Ctrl. Two fingers on the pad of a laptop come in as the same.
    let rest = 0;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const now = stretch.peek() ?? geo.current.px / geo.current.times;
      pin(e.clientY);
      stretch.value = clamp(now * Math.exp(-0.011 * clamp(e.deltaMode ? e.deltaY * 16 : e.deltaY, -15, 15)), HOUR.min, HOUR.max);
      clearTimeout(rest);
      rest = window.setTimeout(done, 350);
    };
    root.addEventListener('wheel', wheel, { passive: false });
    const off = onPinch(root, {
      start: (p) => {
        from = settings.peek().hourPx;
        pin(p.y);
      },
      move: (k, p) => {
        pinned.current!.y = p.y;
        stretch.value = clamp(from * k, HOUR.min, HOUR.max);
      },
      end: done,
    });
    return () => {
      off();
      root.removeEventListener('wheel', wheel);
      if (rest && pinned.current) done();
      clearTimeout(rest);
    };
  }, []);
  useLayoutEffect(() => {
    const root = el.current!;
    const s = pinned.current && root.closest<HTMLElement>('.vscroll, .dscroll');
    if (s) s.scrollTop += root.getBoundingClientRect().top + pinned.current!.hours * px - pinned.current!.y;
  }, [px]);

  /** A quarter of an hour is hardly more than a line here: a finger that lands close to an event means it. A mouse means the hour it is on. */
  const near = (e: MouseEvent) => {
    if ((e.target as Element).closest('[data-occ]')) return;
    if (mouse.peek()) return void (broad.peek() && fromClick.current({ x: e.clientX, y: e.clientY }));
    let best: HTMLElement | undefined;
    let least = Infinity;
    for (const b of el.current!.querySelectorAll<HTMLElement>('.blk[data-occ]')) {
      const r = b.getBoundingClientRect();
      const off = Math.max(r.top - e.clientY, e.clientY - r.bottom);
      if (e.clientX < r.left - 2 || e.clientX > r.right + 2 || off > (44 - r.height) / 2 || off >= least) continue;
      best = b;
      least = off;
    }
    best?.click();
  };

  const hv = hover.value && hover.value.grid === el.current ? hover.value : null;
  const plan = planned.value;
  const lately = landing();
  const H = (h1 - h0) * px;
  const least = (13 / px) * 60;
  // Three days on a phone: what overlaps lies on top of each other.
  const narrow = !small && !!col && col < 180;
  // Titles in the week: what is left of a column for them, and their sizes.
  const type = !small ? { pad: 19.5, least: 11, most: 15, tight: 0 } : broad.value ? { pad: 17, least: 11, most: col && col > 180 ? 15 : 13.5, tight: 0.01 } : { pad: 9.5, least: 11, most: 11, tight: 0.03 };
  // On a large screen it says beside the hours what time it is.
  const clock = broad.value && days.includes(t) && nowMin.value >= h0 * 60 && nowMin.value <= h1 * 60 ? y(nowMin.value) : null;
  return (
    <div class={`hgrid${small ? ' small' : ''}${narrow ? ' narrow' : ''}`} ref={el} onClick={near} style={`height:${H}px;--px:${px}px;--gut:${gutter}px;padding:0 ${end}px 0 ${lead}px`}>
      <div class="hlabels" style={`left:${inset}px;color:${dayInk(days[0])}`} aria-hidden="true">
        {Array.from({ length: h1 - h0 + 1 }, (_, i) => (
          <span key={i} style={`top:${i * px}px`}>{i && i < h1 - h0 && !(clock !== null && Math.abs(i * px - clock) < 16) ? n.hour(h0 + i) : ''}</span>
        ))}
        {clock !== null && <b style={`top:${clock}px`}>{n.time(nowMin.value).replace(/\s?[ap]\.?m\.?$/i, '')}</b>}
      </div>
      {days.map((d) => {
        const spots = lay(store.day(d, only), d, least);
        const isToday = d === t;
        const s = sunTimes(d, place.value.lat, place.value.lon);
        const rise = s.rise === null ? (s.polar === 'up' ? 0 : 1440) : wallMinutes(utcToWall(zone.value, s.rise));
        const set = s.set === null ? 1440 : wallMinutes(utcToWall(zone.value, s.set));
        const wet = showers(hoursOf(forecast.value, d, zone.value)).filter((x) => x.to > h0 * 60 && x.from < h1 * 60);
        // In narrow columns a later event overlaps an earlier one instead of halving it.
        const onTop = spots.map((x) => (!!small || narrow) && x.cols > 1 && !spots.some((q) => q !== x && q.col !== x.col && q.a < x.b && q.b > x.a && Math.abs(q.a - x.a) < 30));
        // From where to where each of them is, as parts of the column. One that lies on others leaves an edge of those free: on the left what is in the columns before it, on the right what is in those after it.
        const across = spots.map((x, i): [number, number] => {
          if (!onTop[i]) return [x.col / x.cols, (x.col + x.wide) / x.cols];
          const left = Math.min(0.5, x.col * 0.24);
          return [left, Math.max(left + 0.26, 1 - 0.24 * Math.min(2, new Set(spots.filter((q) => q.col > x.col && q.a < x.a && q.b > x.a).map((q) => q.col)).size))];
        });
        return (
          <div key={d} data-day={d} class={`hcol${isToday ? ' today' : ''}${dropDay.value === d ? ' drop' : ''}`} style={`--bg:${dayBg(d)};--ink:${dayInk(d)};--blk:${dayBlock(d)}`}>
            <i class="dark" style={`top:0;height:${clamp(y(rise), 0, H)}px`} />
            <i class="dark" style={`top:${clamp(y(set), 0, H)}px;bottom:0`} />
            {wet.map((x) => (
              <i key={x.from} class={`wet${x.snow ? ' snow' : ''}`} style={`top:${y(x.from)}px;height:${y(x.to) - y(x.from)}px;--fade:${x.fade}`} />
            ))}
            {spots.map((x, i) => {
              const top = clamp(y(x.a), 0, H - 14);
              const [left, right] = across[i];
              // What is over in no time is drawn a little higher than that, unless something follows at once.
              const after = Math.min(...spots.filter((q, k) => k > i && q.a >= x.b && across[k][0] < right - 0.01 && across[k][1] > left + 0.01).map((q) => y(q.a) - top));
              const height = Math.max(small ? 12 : clamp(after - 1.5, 12, 20), Math.min(H, y(x.b)) - top - 1.5);
              const o = x.occ;
              const past = o.end <= now.value;
              const drop = lately?.id === o.id ? ' fresh' : '';
              const wide = right - left;
              // Its title ends where the next one covers it.
              const covered = Math.min(...spots.filter((q, k) => k > i && q.a < x.b && across[k][0] < right - 0.01 && across[k][1] > left + 0.01).map((q) => q.a));
              const title = plainTitle(o.ev.title);
              const span = col! * wide;
              /** Of three days, or one of several at the same time on the page of a day: the title comes first, and the hours beside it tell the time. */
              const slim = !small && !!col && span < 180;
              // A very narrow one has less of an edge, and a letter more of its title.
              const thin = !!small && broad.value && span < 70;
              const fit = col && height >= 24 ? fitWords(title, { ...type, px: span - (thin ? 11 : type.pad) }) : null;
              const down = Math.min(height, y(covered) - top);
              // Where a word does not fit across a very narrow block, the title runs down it instead. On a large screen, where it would be in pieces.
              // On a phone where it would be in small pieces, or has room for all of it that way.
              const upright = !!fit && down > 44 && (small ? (broad.value ? fit.parts > 2 : !fit.whole && span < 32) : slim && (fit.parts > 2 || (!fit.whole && (span < 50 || linesIn(title, down - 8, 12.5) < 2))));
              /** Not even wide enough for that. */
              const mute = !!small && span < 17;
              const free = y(covered) - top - 4;
              // On a large screen also when and where, once the title has its line.
              const room = covered < x.b ? Math.min(height, free + 4) : height;
              /** Too low for two lines, and wide enough for all of it on one. */
              const beside = !small && !slim && !upright && height < 42 && (col ? span >= 200 : wide > (broad.value ? 0.3 : 0.9));
              const under = small && broad.value && fit && !upright && span >= 84 ? clamp(Math.floor((room - 5) / 16) - linesIn(title, span - type.pad, fit.size), 0, 2) : 0;
              let size = slim && fit && !fit.whole ? 12 : fit?.size;
              // A title that needs a line more than there is gets it in somewhat smaller letters.
              if (slim && fit?.whole && !upright)
                for (let k = size!; k >= 12; k -= 0.5)
                  if (linesIn(title, span - type.pad, k) * k * 1.2 <= room - 6) {
                    size = k;
                    break;
                  }
              // As many lines as there is room for, and what does not fit ends in an ellipsis.
              const line = small ? (broad.value ? 16 : 13) : slim && size ? size * 1.2 : 18;
              // Little room is for the title first.
              const text = slim && fit && !upright ? linesIn(title, span - type.pad, size!) * line : line;
              const hours = n.range(o.startMin, o.endMin);
              const timed = !small && (beside || (slim ? text <= room - 24 && linesIn(hours, span - type.pad, 13.5, 450) < 2 : height >= 42));
              const lines = Math.max(1, Math.floor((room - (under ? 5 + under * 16 : small ? (broad.value ? 2 : 3) : timed ? 24 : 6)) / line));
              const limit = upright ? (covered < x.b ? `max-height:${free}px;` : '') : `-webkit-line-clamp:${lines};`;
              const name = !mute && <b lang={locale.value.tag} style={`${size && !upright ? `font-size:${size}px;` : ''}${limit}`}>{title}</b>;
              return (
                <button
                  key={o.id}
                  class={`blk${past ? ' past' : ''}${o.ev.free ? ' free' : ''}${unsure(o.ev) ? ' maybe' : ''}${carried.value === o.id || hv?.occ?.id === o.id ? ' lifted' : ''}${drop}${height < (small ? 24 : 34) ? ' tiny' : ''}${height < 15 ? ' slit' : ''}${upright ? ' upright' : ''}${thin ? ' thin' : ''}${slim ? ' slim' : ''}${slim && text > height - 14 ? ' brim' : ''}${beside ? ' abreast' : ''}`}
                  data-occ={o.id}
                  style={`top:${top}px;height:${height}px;left:calc(${left * 100}% + 1px);width:calc(${wide * 100}% - 3px);z-index:${small || narrow ? 1 + i : 1};${tint(o)}`}
                  aria-label={`${title}, ${hours}`}
                  onClick={() => push({ kind: 'event', occ: o })}
                >
                  {under ? (
                    <div class="tops">
                      {name}
                      <span>{span >= 118 ? hours : n.time(o.startMin)}{under < 2 && o.ev.place && ` · ${whereOf(o, true)}`}</span>
                      {under > 1 && o.ev.place && <span>{whereOf(o, true)}</span>}
                    </div>
                  ) : name}
                  {timed && <span>{hours}{o.ev.place && (beside || height > 52) && !slim ? ` · ${whereOf(o, true)}` : ''}</span>}
                  {(!small || (mouse.value && height > 16)) && canEdit(o) && o.day === o.endDay && <i class="grip" />}
                </button>
              );
            })}
            {hv?.day === d && (
              <div class="blk hover" style={`top:${y(hv.from)}px;height:${Math.max(18, y(hv.to) - y(hv.from) - 2)}px;left:1px;width:calc(100% - 3px);--c:${hv.occ ? colorOf(hv.occ) : 'currentColor'}`}>
                <em>{n.time(hv.from)}{hv.kind === 'move' ? '' : ` – ${n.time(hv.to)}`}</em>
                <b>{hv.occ ? plainTitle(hv.occ.ev.title) : tr`New`}</b>
              </div>
            )}
            {plan && plan.from !== null && plan.day === d && (
              <div class="blk hover planned" style={`top:${y(plan.from)}px;height:${Math.max(18, y(Math.min(1440, plan.to)) - y(plan.from) - 2)}px;left:1px;width:calc(100% - 3px);--c:${plan.color ?? 'currentColor'}`}>
                <b>{plan.text || tr`New`}</b>
                {plan.to - plan.from >= 45 && <em>{n.range(plan.from, plan.to)}</em>}
              </div>
            )}
            {isToday && nowMin.value >= h0 * 60 && nowMin.value <= h1 * 60 && <i class="hnow" style={`top:${y(nowMin.value)}px`} />}
            {!isToday && small && clock !== null && <i class="hnow far" style={`top:${clock}px`} />}
          </div>
        );
      })}
    </div>
  );
}
