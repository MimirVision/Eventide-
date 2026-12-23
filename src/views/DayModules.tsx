/** The layers of a day: to-dos, weather, birthdays, and what happened here before. */
import { useState } from 'preact/hooks';
import { DAY_MS, fromDay, toDay, type Day } from '../core/cal.ts';
import { hoursOf } from '../core/briefing.ts';
import { relativeDay } from '../core/locale.ts';
import { asTodo, plainTitle, todoState } from '../core/store.ts';
import type { Occ } from '../core/types.ts';
import { showRain, showTemp, showWind, SKY_NAME, type DayWx } from '../core/weather.ts';
import { smooth } from '../core/waves.ts';
import { sunTimes } from '../core/astro.ts';
import { useSize } from '../ui/hooks.ts';
import { Icon, WxIcon } from '../ui/Icon.tsx';
import { addDraft, blankDraft, fahrenheit, forecast, locale, names, nowMin, openDay, place, push, store, tickTodo, today, writable, zone } from '../state.ts';
import { ageOf, carried, colorOf, rowsFor, whose } from './rows.ts';

export function Todos({ d }: { d: Day }) {
  const [text, setText] = useState('');
  const own = store.day(d).filter((o) => o.allDay && todoState(o.ev.title));
  const late = d === today.value ? carried() : [];
  const n = names.value;
  const add = (e: Event) => {
    e.preventDefault();
    if (!text.trim()) return;
    addDraft({ ...blankDraft(d), title: asTodo(text.trim(), false), allDay: true, start: d * DAY_MS, end: (d + 1) * DAY_MS, alarms: [] }, `Added ${text.trim()}`);
    setText('');
  };
  const item = (o: Occ, from?: Day) => {
    const done = todoState(o.ev.title) === 'done';
    return (
      <li key={o.id} class={done ? 'done' : undefined} data-occ={o.id} style={`--c:${colorOf(o)}`}>
        <button class="tick big" aria-pressed={done} aria-label={`${done ? 'Mark as not done' : 'Mark as done'}: ${plainTitle(o.ev.title)}`} onClick={() => tickTodo(o)}>
          <Icon name="check" size={14} />
        </button>
        <button class="tname" onClick={() => push({ kind: 'event', occ: o })}>
          <span>{plainTitle(o.ev.title)}</span>
          {from !== undefined && <em>from {d - from < 7 ? n.weekday(from) : n.dayMonth(from, 'short')}</em>}
        </button>
      </li>
    );
  };
  return (
    <>
      <h2>To-dos</h2>
      <ul class="todos">
        {late.map((o) => item(o, o.day))}
        {own.map((o) => item(o))}
      </ul>
      {writable.value.length > 0 && (
        <form class="addtodo" onSubmit={add}>
          <Icon name="plus" size={16} />
          <input value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder="Add a to-do" aria-label="Add a to-do" enterkeyhint="done" autocomplete="off" />
          {text.trim() && <button class="chip on">Add</button>}
        </form>
      )}
    </>
  );
}

export function Weather({ d }: { d: Day }) {
  const day = forecast.value?.days.find((x) => x.day === d);
  const hrs = hoursOf(forecast.value, d, zone.value);
  return day && hrs.length >= 12 ? <Hourly d={d} day={day} hrs={hrs} /> : null;
}

function Hourly({ d, day, hrs }: { d: Day; day: DayWx; hrs: ReturnType<typeof hoursOf> }) {
  // Drawn at its real size, so the words in it are as large as everywhere else.
  const [box, size] = useSize<HTMLDivElement>();
  const W = size.w || 350;
  const [pick, setPick] = useState<number | null>(null);
  const f = fahrenheit.value;
  const n = names.value;
  const temps = hrs.map((h) => h.temp);
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  // The baseline of the drawing, and how much of it the temperatures may use.
  const [B, swing] = W > 500 ? [126, 66] : [92, 40];
  const px = (min: number) => (min / 1440) * W;
  const py = (t: number) => B - 28 - ((t - lo) / Math.max(4, hi - lo)) * swing;
  const bar = (mm: number) => Math.min(B * 0.52, 5 + mm * 13);
  const line = smooth(hrs.map((h) => [px(h.min), py(h.temp)]));
  const s = sunTimes(d, place.value.lat, place.value.lon);
  const dark = (t: number) => (s.rise && s.set ? t < s.rise - 1_800_000 || t > s.set : s.polar === 'down');
  const isToday = d === today.value;
  const cur = pick !== null ? hrs[pick] : isToday ? hrs.reduce((a, h) => (h.min <= nowMin.value ? h : a), hrs[0]) : null;
  const peak = hrs.reduce((a, h) => (h.rain > a.rain ? h : a));
  const wet = hrs.filter((h) => h.rain > 0);
  const frozen = wet.filter((h) => h.sky === 'snow').length > wet.length / 2;
  const kind = frozen ? 'snow' : 'rain';
  const wind = (ms: number) => showWind(ms, locale.value.region, f);
  // "12 pm" needs more room than "12".
  const every = n.h12 && W < 330 ? 6 : 3;
  const text = cur && pick !== null
    ? `${n.time(cur.min)}: ${SKY_NAME[cur.sky].toLowerCase()}, feels like ${showTemp(cur.feels, f)}${cur.rain ? `, ${showRain(cur.rain, f)}` : ''}, wind ${wind(cur.wind)}.`
    : `${wet.length ? `${showRain(day.rain, f)} of ${kind}, mostly around ${n.time(peak.min)}.` : 'No rain expected.'} Wind up to ${wind(day.wind)}.`;
  const scrub = (e: PointerEvent & { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const min = ((e.clientX - r.left) / r.width) * 1440;
    setPick(hrs.reduce((b, h, i) => (Math.abs(h.min - min) < Math.abs(hrs[b].min - min) ? i : b), 0));
  };
  return (
    <>
      <h2>
        Weather <small>{place.value.name}</small>
      </h2>
      <div class="wxsum">
        <WxIcon sky={cur?.sky ?? day.sky} size={44} night={cur ? dark(cur.t) : false} />
        <b>{showTemp(cur ? cur.temp : day.hi, f)}</b>
        <span>
          {SKY_NAME[cur?.sky ?? day.sky]}
          <em>{showTemp(day.hi, f)} high, {showTemp(day.lo, f)} low</em>
        </span>
      </div>
      <div ref={box}>
      <svg class="wxchart nopull" viewBox={`0 0 ${W} ${B + 22}`} width={W} height={B + 22} onPointerDown={scrub} onPointerMove={(e) => (e.buttons || e.pointerType === 'mouse') && scrub(e)} onPointerLeave={() => setPick(null)} role="img" aria-label={text}>
        <path class="wxfill" d={`${line}L${px(hrs[hrs.length - 1].min)} ${B}L0 ${B}Z`} />
        <path class="wxline" d={line} />
        {hrs.map((h) => h.rain > 0 && <rect key={h.t} class={`wxrain ${kind}`} x={px(h.min) + 1.5} width={W / 24 - 3} y={B - bar(h.rain)} height={bar(h.rain)} rx="3" />)}
        <line x1="0" x2={W} y1={B} y2={B} class="wxbase" />
        {cur && (
          <g transform={`translate(${px(cur.min).toFixed(1)} 0)`}>
            <line y1="12" y2={B} class="wxcur" />
            <circle cy={py(cur.temp)} r="5" class="wxdot" />
          </g>
        )}
        {Array.from({ length: 24 / every }, (_, i) => i * every).map((h) => {
          const x = hrs.find((q) => q.min === h * 60);
          return x ? <text key={h} x={px(h * 60) + (h ? 0 : 1)} y={B + 16} text-anchor={h ? 'middle' : 'start'}>{n.hour(h)}</text> : null;
        })}
        {[3, 9, 15, 21].map((h) => {
          const x = hrs.find((q) => q.min === h * 60);
          return x ? <text key={h} class="t" x={px(h * 60)} y={py(x.temp) - 9} text-anchor="middle">{showTemp(x.temp, f)}</text> : null;
        })}
      </svg>
      </div>
      <p class="wxtext">{text}</p>
      {forecast.value?.sample && <p class="fine">Sample forecast. Real weather appears in the installed app.</p>}
    </>
  );
}

export function birthdaysNear(d: Day): { o: Occ; age: number | null }[] {
  const out: { o: Occ; age: number | null }[] = [];
  for (let i = 0; i <= 30; i++)
    for (const r of rowsFor(d + i)) if (r.kind === 'birthday') out.push({ o: r.occ!, age: ageOf(r.occ!) });
  return out.slice(0, 5);
}
export function Birthdays({ d }: { d: Day }) {
  const list = birthdaysNear(d);
  const n = names.value;
  const t = today.value;
  /** "Turns 8 tomorrow" on today's page, "turns 8 this day" on that of the day itself. */
  const when = (on: Day) => (on - t === 0 ? 'today' : on - t === 1 ? 'tomorrow' : on === d ? 'this day' : on === d + 1 ? 'the day after' : n.day(on, { weekday: 'short', day: 'numeric', month: 'short' }));
  return (
    <>
      <h2>Birthdays</h2>
      <ul class="plain">
        {list.map(({ o, age }) => (
          <li key={o.id}>
            <button data-occ={o.id} onClick={() => push({ kind: 'event', occ: o })}>
              <Icon name="cake-fill" size={20} />
              <b>{whose(plainTitle(o.ev.title))}</b>
              <span>{age ? `${o.day < t ? 'turned' : o.day === t ? 'is' : 'turns'} ${age} ` : ''}{when(o.day)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function backOf(d: Day): { d: Day; list: Occ[] }[] {
  const { y, m, d: dd } = fromDay(d);
  const out: { d: Day; list: Occ[] }[] = [];
  for (let k = 1; k <= 5; k++) {
    if (m === 2 && dd === 29) continue;
    const day = toDay(y - k, m, dd);
    // Routine says little about a day; one-off events do.
    const list = store.day(day).filter((o) => !o.repeats && !todoState(o.ev.title));
    if (list.length) out.push({ d: day, list });
  }
  return out;
}
export function LookingBack({ d }: { d: Day }) {
  const n = names.value;
  return (
    <>
      <h2>Looking back</h2>
      <ul class="plain back">
        {backOf(d).map(({ d: day, list }) => (
          <li key={day}>
            <button onClick={() => openDay(day)} aria-label={`Open ${n.full(day, true)}`}>
              <b>{fromDay(day).y}</b>
              <span>{list.map((o) => plainTitle(o.ev.title)).join(', ')}</span>
              <Icon name="caret-right" size={14} />
            </button>
          </li>
        ))}
      </ul>
      <p class="fine">{relativeDay(d, today.value) === 'Today' ? 'What this date held in earlier years.' : `What ${n.dayMonth(d)} held in earlier years.`}</p>
    </>
  );
}
