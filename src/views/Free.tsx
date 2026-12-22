/** Pick open times and send them as plain text. */
import { useMemo, useState } from 'preact/hooks';
import { gaps } from '../core/briefing.ts';
import { dow, type Day } from '../core/cal.ts';
import { relativeDay, span } from '../core/locale.ts';
import { Icon } from '../ui/Icon.tsx';
import { Seg } from '../ui/bits.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { names, now, nowMin, store, today } from '../state.ts';
import { shareText } from './actions.ts';

type When = 'work' | 'evening' | 'any';
const WINDOW: Record<When, (wd: number) => [number, number] | null> = {
  work: (wd) => (wd < 5 ? [9 * 60, 17 * 60] : null),
  evening: (wd) => (wd < 5 ? [17 * 60, 22 * 60] : [10 * 60, 22 * 60]),
  any: () => [8 * 60, 22 * 60],
};

export function FreeTimes({ n, leaving, from }: { n: number; leaving?: boolean; from: Day }) {
  void store.version.value;
  void now.value;
  const [when, setWhen] = useState<When>('evening');
  const [len, setLen] = useState('60');
  const [days, setDays] = useState('7');
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const w = names.value;
  const t = today.value;
  const start = Math.max(from, t);
  const list = useMemo(() => {
    const out: { d: Day; slots: [number, number][] }[] = [];
    for (let d = start; d < start + Number(days); d++) {
      const win = WINDOW[when](dow(d));
      if (!win) continue;
      const a = d === t ? Math.max(win[0], Math.ceil((nowMin.value + 20) / 30) * 30) : win[0];
      if (a >= win[1]) continue;
      // Round inwards to the quarter hour: nobody meets at 14:07.
      const slots = gaps(store, d, a, win[1], Number(len)).map(([x, y]): [number, number] => [Math.ceil(x / 15) * 15, Math.floor(y / 15) * 15]).filter(([x, y]) => y - x >= Number(len));
      if (slots.length) out.push({ d, slots });
    }
    return out;
  }, [when, len, days, start, t, store.version.value, store.hidden.value]);
  const key = (d: Day, s: [number, number]) => `${d}-${s[0]}`;
  const lines = list
    .map(({ d, slots }) => ({ d, slots: slots.filter((s) => !off.has(key(d, s))) }))
    .filter((x) => x.slots.length)
    .map(({ d, slots }) => `${w.day(d, { weekday: 'long', day: 'numeric', month: 'short' })}: ${slots.map((s) => `${w.time(s[0])}–${w.time(s[1])}`).join(', ')}`);
  const text = `I’m free:\n${lines.join('\n')}`;
  return (
    <Sheet n={n} leaving={leaving} title="Free times" class="free" tall
      footer={
        <button class="primary" disabled={!lines.length} onClick={() => void shareText(text, 'Copied. Paste it anywhere')}>
          <Icon name="export" size={19} />
          {lines.length ? 'Share these times' : 'Nothing chosen'}
        </button>
      }>
      <div class="freetools">
        <Seg label="Time of day" value={when} options={[['work', 'Working hours'], ['evening', 'Off hours'], ['any', 'Any']]} onChange={setWhen} />
        <div class="line2">
          <label>
            At least
            <select value={len} onChange={(e) => setLen(e.currentTarget.value)}>{[30, 60, 90, 120, 180, 240].map((m) => <option key={m} value={m}>{span(m)}</option>)}</select>
          </label>
          <label>
            within
            <select value={days} onChange={(e) => setDays(e.currentTarget.value)}>{[['7', '7 days'], ['14', '2 weeks'], ['30', '30 days']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
        </div>
      </div>
      <ul class="slots">
        {list.map(({ d, slots }) => (
          <li key={d} style={`--bg:${d === t ? 'var(--today)' : `var(--d${dow(d)})`};--ink:${d === t ? 'var(--today-ink)' : `var(--i${dow(d)})`}`}>
            <span class="sday">
              <b>{d - t < 2 ? relativeDay(d, t) : w.weekday(d)}</b>
              <em>{w.dayMonth(d, 'short')}</em>
            </span>
            <span class="slotset">
              {slots.map((s) => {
                const k = key(d, s);
                const on = !off.has(k);
                return (
                  <button key={k} class={on ? 'on' : ''} aria-pressed={on} onClick={() => { const x = new Set(off); if (on) x.add(k); else x.delete(k); setOff(x); }}>
                    {w.time(s[0])} – {w.time(s[1])}
                  </button>
                );
              })}
            </span>
          </li>
        ))}
      </ul>
      {!list.length && <p class="nothing">No gaps that long. Try a shorter time or more days.</p>}
    </Sheet>
  );
}
