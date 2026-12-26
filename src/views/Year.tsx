/** Twelve months as twelve swells, or as plain dates. */
import { useEffect, useMemo } from 'preact/hooks';
import { daysInMonth, dow, fromDay, monthIndex, toDay, type Day } from '../core/cal.ts';
import { toHex } from '../core/color.ts';
import { many, within } from '../core/locale.ts';
import { shade } from '../core/theme.ts';
import { crestPath, seeded, smooth } from '../core/waves.ts';
import { tr } from '../core/words.ts';
import { Seg } from '../ui/bits.tsx';
import { away } from '../ui/Dock.tsx';
import { HeadActions, Heading, Title, Turn } from '../ui/Head.tsx';
import { pictured, safe, useSize } from '../ui/hooks.ts';
import { clamp, desk, low, mouse, wide } from '../ui/motion.ts';
import { Pager } from '../ui/Pager.tsx';
import { focus, names, openDay, palette, set, settings, show, store, tintChrome, today, view, weekStart } from '../state.ts';
import { CalendarChips, dayInMonth, only } from './Month.tsx';
import { sky, skyVars, Stars } from './Sky.tsx';

export function YearView() {
  const here = view.value === 'year';
  const day = here ? focus.value : focus.peek();
  const { y } = fromDay(day);
  const thisYear = fromDay(today.value).y;
  useEffect(() => {
    away.year.value = Math.sign(y - thisYear);
  }, [y, thisYear]);
  useEffect(() => {
    if (here) tintChrome(toHex(sky.value.top));
  }, [here, sky.value]);
  const go = (yy: number) => {
    if (fromDay(focus.peek()).y === yy) return;
    const { m } = fromDay(focus.peek());
    focus.value = yy === thisYear ? today.value : dayInMonth(yy * 12 + m - 1, focus.peek());
  };
  // Twelve small calendars need a certain height: what is left of a quarter of the page for each of six weeks. Beside the list of days the stylesheet sees to it.
  const [box, room] = useSize<HTMLDivElement>();
  const row = wide.value ? 17 : clamp(((room.h || 999) - 14 - 78 - safe.value.bottom) / 4 / 6 - 7.2, 0, 17);
  const cramped = low.value || row < 11.5;
  const mode = cramped ? 'ridge' : settings.value.year;
  return (
    <div class="year" style={skyVars.value}>
      <Stars h={150} />
      <header class="head">
        <Heading>
          <Title text={String(y)} order={y} />
        </Heading>
        <Turn what="year" by={(x) => go(y + x)} />
        <HeadActions />
      </header>
      <div class="tools">
        <CalendarChips />
        {!cramped && <Seg small label={tr`Year layout`} value={mode} options={[['ridge', tr`Waves`], ['dates', tr`Dates`]]} onChange={(v) => set({ year: v })} />}
      </div>
      <div class="year-pages" ref={box} style={wide.value ? undefined : `--mini:${row.toFixed(1)}px`}>
        <Pager axis="y" index={y} min={thisYear - 60} max={thisYear + 60} onNear={go} onIndex={() => undefined} deep={mode === 'ridge' ? 86 : undefined} label={tr`Years`}>
          {(i, size) => (mode === 'ridge' ? <Ridges y={i} w={size.w} h={size.h} /> : <Dates y={i} w={size.w} h={size.h} />)}
        </Pager>
      </div>
    </div>
  );
}

function openMonth(y: number, m: number) {
  focus.value = dayInMonth(y * 12 + m - 1, focus.peek());
  show('month');
}

/** Loads for one month, softened so single days read as part of a swell. */
function curve(y: number, m: number, one: string | null): number[] {
  const first = toDay(y, m, 1);
  const n = daysInMonth(y, m);
  const raw = Array.from({ length: n + 4 }, (_, i) => store.load(first + i - 2, one));
  return Array.from({ length: n }, (_, i) => raw[i] * 0.08 + raw[i + 1] * 0.24 + raw[i + 2] * 0.36 + raw[i + 3] * 0.24 + raw[i + 4] * 0.08);
}

function Ridges({ y, w, h }: { y: number; w: number; h: number }) {
  // Only the year that is looked at rises. The last wave of the one before would show above it on the way.
  const still = useMemo(() => pictured() || y !== fromDay(focus.peek()).y, []);
  const one = only.value;
  const t = today.value;
  const n = names.value;
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => curve(y, i + 1, one)), [y, one, store.version.value, store.hidden.value]);
  // Routine lifts every day equally; show what stands out from it.
  const sorted = months.flat().sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.06)];
  const hi = Math.max(lo + 0.12, sorted[Math.floor(sorted.length * 0.97)]);
  const foot = (low.value ? 88 : desk.value ? 64 : 162) + safe.value.bottom;
  const head = low.value ? 30 : 62;
  const step = (h - head - foot) / 12;
  const amp = Math.min(74, step * 1.5);
  const now = fromDay(t);
  const x0 = 58;
  const shapes = months.map((c, i) => {
    const base = head + i * step + step * 0.45;
    const at = (d: number): [number, number] => [x0 + (d / (c.length - 1)) * (w - x0 + 2), base - 3 - Math.min(1.1, Math.max(0, (c[d] - lo) / (hi - lo))) ** 1.15 * amp];
    const pts: [number, number][] = [[-20, base], [x0 * 0.6, base - 2], ...c.map((_, d) => at(d)), [w + 20, base - 3]];
    const k = (i * 6) / 11;
    const f = Math.floor(k);
    // Each goes down to behind the next one and no further: what lies under all the others is not seen, and takes a large screen time to paint.
    return { base, at, k, d: `${smooth(pts, 1)}V${i < 11 ? Math.min(h - 3, base + step + 50).toFixed(1) : h}H-20Z`, fill: k === f ? `var(--d${f})` : `color-mix(in oklch, var(--d${f}), var(--d${f + 1}) ${Math.round((k - f) * 100)}%)` };
  });
  const note = useMemo(() => words(y, months, one), [months, names.value]);
  return (
    <div class={`ridges${still ? ' still' : ''}`}>
      <svg class="ridge-svg" width={w} height={h} aria-hidden="true">
        {shapes.map((s, i) => {
          const mine = now.y === y && now.m === i + 1;
          const [sx, sy] = s.at(Math.min(now.d, months[i].length) - 1);
          return (
            <g key={i} class="rg" style={`--k:${i}`}>
              {mine && <circle cx={sx} cy={sy - 6} r="12" style="fill:var(--today)" />}
              <path d={s.d} style={`fill:${s.fill}${i < 11 ? '' : ';stroke:none'}`} />
              {i === 11 && <path d={s.d.split('V')[0]} style="fill:none" />}
            </g>
          );
        })}
      </svg>
      {shapes.map((s, i) => {
        const first = toDay(y, i + 1, 1);
        const count = store.range(first, first + months[i].length - 1).filter((o) => !one || o.ev.calId === one).length;
        return (
          <button key={i} class="ridge" style={`top:${s.base - step * 0.4}px;height:${step}px;padding-top:${step * 0.4 + 5}px;color:var(--i${Math.round(s.k)})`} aria-label={`${n.month(first)} ${y}, ${tr`${count} planned`}`} onClick={() => openMonth(y, i + 1)}>
            <span>{n.month(first, 'short')}</span>
            <em>{count || ''}</em>
          </button>
        );
      })}
      {!low.value && <p class="ynote" style={`top:${head + 12 * step + 14}px`}>{note}</p>}
    </div>
  );
}

function words(y: number, months: number[][], one: string | null): string {
  const sum = months.map((c) => c.reduce((a, b) => a + b, 0) / c.length);
  const all = store.range(toDay(y, 1, 1), toDay(y, 12, 31)).filter((o) => !one || o.ev.calId === one).length;
  if (!all) return y < fromDay(today.value).y ? tr`Still water. Nothing in ${y}.` : tr`Still water. Nothing planned this year yet.`;
  const n = names.value;
  const name = (i: number) => n.month(toDay(y, i + 1, 1));
  const top = sum.indexOf(Math.max(...sum));
  const low = sum.indexOf(Math.min(...sum));
  let free = 0;
  for (let d = toDay(y, 1, 1) + ((5 - dow(toDay(y, 1, 1)) + 7) % 7); fromDay(d).y === y; d += 7) if (![d, d + 1].some((x) => store.day(x, one).some((o) => !o.ev.free))) free++;
  return [
    tr`${many(all, 'thing')} planned.`,
    all > 11 && (top === low ? tr`${name(top)} is the fullest month.` : tr`${name(top)} is the fullest month, ${within(name(low))} the calmest.`),
    free > 0 && (free === 1 ? tr`${many(free, 'weekend')} is completely open.` : tr`${many(free, 'weekend')} are completely open.`),
  ].filter(Boolean).join(' ');
}

function Dates({ y, w, h }: { y: number; w: number; h: number }) {
  const one = only.value;
  const n = names.value;
  const t = today.value;
  return (
    <div class="dates" style={wide.value ? `--w:${w}px;--h:${h - 14}px` : undefined}>
      {Array.from({ length: 12 }, (_, i) => {
        const first = toDay(y, i + 1, 1);
        const lead = (dow(first) - weekStart.value + 7) % 7;
        const k = Math.round((i * 6) / 11);
        const cur = monthIndex(t) === monthIndex(first);
        const full = shade(palette.value.days[k], palette.value.dayInk[k]) * 100;
        return (
          <button key={i} class="mini" style={`--bg:var(--d${k});--ink:var(--i${k})`} onClick={(e) => {
              // A mouse can hit a single date.
              const one = mouse.peek() && wide.peek() ? (e.target as Element).closest('.grid i') : null;
              if (one) openDay(first + [...one.parentElement!.children].indexOf(one), one);
              else openMonth(y, i + 1);
            }} aria-label={`${n.month(first)} ${y}`}>
            <svg class="crest" width="260" height="9" viewBox="0 0 260 9" preserveAspectRatio={wide.value ? 'none' : undefined} style="top:-7px" aria-hidden="true">
              {/* In a narrow column it is drawn smaller, and has to reach down to the month all the same. In a wide one it is drawn out. */}
              <path d={`${crestPath(130, 7, i * 3 + 1 + Math.round(seeded(y, 3) * 90))}M0 8H260V20H0Z`} />
            </svg>
            <b>{n.month(first, 'short')}</b>
            <span class="grid">
              {Array.from({ length: daysInMonth(y, i + 1) }, (_, d) => {
                const day: Day = first + d;
                const load = store.load(day, one);
                return (
                  <i key={d} class={cur && day === t ? 'now' : undefined} style={`${d === 0 ? `grid-column-start:${lead + 1};` : ''}--l:${(load * full).toFixed(1)}%;font-weight:${load > 0.35 ? 700 : 450}`}>
                    {d + 1}
                  </i>
                );
              })}
            </span>
          </button>
        );
      })}
    </div>
  );
}
