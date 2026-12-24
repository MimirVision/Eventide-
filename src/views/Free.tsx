/** Pick open times and send them as plain text. */
import { useMemo, useState } from 'preact/hooks';
import { gaps } from '../core/briefing.ts';
import { dow, type Day } from '../core/cal.ts';
import { many, relativeDay, span } from '../core/locale.ts';
import { plainTitle, todoState } from '../core/store.ts';
import { tr } from '../core/words.ts';
import { Icon } from '../ui/Icon.tsx';
import { Seg } from '../ui/bits.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { dayBg, dayInk, names, now, nowMin, store, today } from '../state.ts';
import { shareText } from './actions.ts';
import { isBirthday } from './rows.ts';

type When = 'work' | 'evening' | 'any';
const WINDOW: Record<When, (wd: number) => [number, number] | null> = {
  work: (wd) => (wd < 5 ? [9 * 60, 17 * 60] : null),
  evening: (wd) => (wd < 5 ? [17 * 60, 22 * 60] : [10 * 60, 22 * 60]),
  any: () => [8 * 60, 22 * 60],
};

export function FreeTimes({ n, leaving, from }: { n: number; leaving?: boolean; from: Day }) {
  void now.value;
  const [when, setWhen] = useState<When>('evening');
  const [len, setLen] = useState('60');
  const [days, setDays] = useState('7');
  /** Times and days that have been tapped, and so are the other way round from how they began. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const w = names.value;
  const t = today.value;
  const start = Math.max(from, t);
  const list = useMemo(() => {
    const out: { d: Day; slots: [number, number][]; whole: string; away: boolean }[] = [];
    for (let d = start; d < start + Number(days); d++) {
      const win = WINDOW[when](dow(d));
      if (!win) continue;
      const a = d === t ? Math.max(win[0], Math.ceil((nowMin.value + 20) / 30) * 30) : win[0];
      if (a >= win[1]) continue;
      // Round inwards to the quarter hour: nobody meets at 14:07.
      const slots = gaps(store, d, a, win[1], Number(len)).map(([x, y]): [number, number] => [Math.ceil(x / 15) * 15, Math.floor(y / 15) * 15]).filter(([x, y]) => y - x >= Number(len));
      if (!slots.length) continue;
      const whole = store.day(d).filter((o) => o.allDay && !o.ev.free && !todoState(o.ev.title) && !isBirthday(o));
      // The hours of a week at the cabin are empty, but nobody is at home.
      const away = whole.some((o) => o.endDay > o.day && !store.calendar(o.ev.calId)?.readOnly);
      out.push({ d, slots, whole: whole.map((o) => plainTitle(o.ev.title)).join(', '), away });
    }
    return out;
  }, [when, len, days, start, t, store.version.value, store.hidden.value]);
  const key = (d: Day, s: [number, number]) => `${d}-${s[0]}`;
  const chosen = (x: (typeof list)[number]) => x.slots.filter((s) => turned.has(key(x.d, s)) === x.away);
  const turn = (d: Day, slots: [number, number][]) => {
    const x = new Set(turned);
    for (const k of slots.map((s) => key(d, s))) if (!x.delete(k)) x.add(k);
    setTurned(x);
  };
  const lines = list
    .map((x) => ({ d: x.d, slots: chosen(x) }))
    .filter((x) => x.slots.length)
    .map(({ d, slots }) => `${w.day(d, { weekday: 'long', day: 'numeric', month: 'short' })}: ${slots.map((s) => `${w.time(s[0])}–${w.time(s[1])}`).join(', ')}`);
  const text = `${tr`I’m free:`}\n${lines.join('\n')}`;
  return (
    <Sheet n={n} leaving={leaving} title={tr`Free times`} class="free" tall
      footer={
        <button class="primary" disabled={!lines.length} onClick={() => void shareText(text, tr`Copied. Paste it anywhere`)}>
          <Icon name="export" size={19} />
          {lines.length ? tr`Share these times` : tr`Nothing chosen`}
        </button>
      }>
      <div class="freetools">
        <Seg label={tr`Time of day`} value={when} options={[['work', tr`Working hours`], ['evening', tr`Off hours`], ['any', tr`Any`]]} onChange={setWhen} />
        <div class="line2">
          <label>
            {tr`At least`}
            <select value={len} onChange={(e) => setLen(e.currentTarget.value)}>{[30, 60, 90, 120, 180, 240].map((m) => <option key={m} value={m}>{span(m)}</option>)}</select>
          </label>
          <label>
            {tr`within`}
            <select value={days} onChange={(e) => setDays(e.currentTarget.value)}>{[['7', many(7, 'day')], ['14', many(2, 'week')], ['30', many(30, 'day')]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
        </div>
      </div>
      <ul class="slots">
        {list.map((x) => {
          const { d, slots, whole } = x;
          const on = chosen(x);
          return (
            <li key={d} style={`--bg:${dayBg(d)};--ink:${dayInk(d)}`}>
              <button class="sday" aria-pressed={on.length === slots.length} aria-label={tr`${w.weekday(d)} ${w.dayMonth(d, 'short')}, the whole day`} onClick={() => turn(d, on.length && on.length < slots.length ? slots.filter((s) => !on.includes(s)) : slots)}>
                <b>{d - t < 2 ? relativeDay(d, t) : w.weekday(d)}</b>
                <em>{w.dayMonth(d, 'short')}</em>
              </button>
              <span class="slotset">
                {whole && <i class="ell">{whole}</i>}
                {slots.map((s) => (
                  <button key={s[0]} class={on.includes(s) ? 'on' : ''} aria-pressed={on.includes(s)} onClick={() => turn(d, [s])}>
                    {w.time(s[0])} – {w.time(s[1])}
                  </button>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      {!list.length && <p class="nothing">{tr`No gaps that long. Try a shorter time or more days.`}</p>}
    </Sheet>
  );
}
