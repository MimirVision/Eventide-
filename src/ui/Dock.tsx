/** The floating bar: four views, one button to add, and above it the way back to today. */
import { signal } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { lang, tr } from '../core/words.ts';
import { dayOnShow, focus, goTo, openedDay, push, show, toast, today, view, type View } from '../state.ts';
import { Glyph, Icon } from './Icon.tsx';
import { primeKeyboard } from './keyboard.ts';
import { clamp, sideways, wide } from './motion.ts';

export const VIEWS: View[] = ['year', 'month', 'timeline', 'week'];
const KEYS: Record<string, Partial<Record<View, string>>> = { en: { year: 'Y', month: 'M', week: 'W' }, nb: { year: 'Å', month: 'M', week: 'U' } };
/** The key for a view: the first letter of its name. Those of the English names always do it too. */
export const keyOf = (v: View): string | undefined => KEYS[lang.value]?.[v] ?? KEYS.en[v];

/** Position of the pager as a decimal index, so the marker follows the finger. */
export const dockAt = signal(VIEWS.indexOf(view.peek()));
/** Non-zero when a view is showing something other than now: 1 for what is still to come, -1 for what has been. */
export const away: Record<View, { value: number }> = { year: signal(0), month: signal(0), timeline: signal(0), week: signal(0) };

/** Beside the list of days the third one opens the page of a day. */
export const viewName = (v: View): string => ({ year: tr`Year`, month: tr`Month`, timeline: wide.value ? tr`Day` : tr`Days`, week: tr`Week` })[v];

/** A view, chosen beside the list of days. Where somebody already is, one more tap leads back to today. */
export function choose(v: View, go: (v: View) => void = show): void {
  if (wide.peek() && v === 'timeline') return void (openedDay.value ??= { day: focus.value, from: null, num: null });
  const page = openedDay.value;
  if (page) openedDay.value = null;
  if (v === view.value && !page) home();
  else go(v);
}

export function Dock({ go }: { go: (v: View) => void }) {
  const drop = useRef<HTMLSpanElement>(null);
  const big = wide.value;
  useLayoutEffect(() => {
    const p = clamp(big ? VIEWS.indexOf(openedDay.value ? 'timeline' : view.value) : dockAt.value, 0, VIEWS.length - 1);
    const i = Math.floor(p);
    const f = p - i;
    // Leading edge hurries, trailing edge lags: the marker stretches like a drop.
    const left = (i + f ** 1.9) / VIEWS.length;
    const right = (i + 1 + (1 - (1 - f) ** 1.9)) / VIEWS.length;
    const el = drop.current;
    if (el) {
      el.style.left = `calc(5px + (100% - 10px) * ${left.toFixed(4)})`;
      el.style.width = `calc((100% - 10px) * ${(right - left).toFixed(4)})`;
      el.style.transform = `scaleY(${(1 - Math.sin(f * Math.PI) * 0.16).toFixed(3)})`;
    }
  });
  const at = big ? (openedDay.value ? 'timeline' : view.value) : VIEWS[Math.round(clamp(dockAt.value, 0, VIEWS.length - 1))];
  return (
    <nav class="dock" aria-label={tr`Views`}>
      <div class="pill">
        <span class="drop-ind" ref={drop} />
        {VIEWS.map((v) => (
          <button
            key={v}
            class={v === at ? 'on' : undefined}
            aria-current={v === at ? 'page' : undefined}
            aria-keyshortcuts={keyOf(v) ?? (big ? 'D' : undefined)}
            onClick={() => choose(v, go)}
          >
            <Glyph name={v} size={24} />
            {viewName(v)}
          </button>
        ))}
      </div>
      <Add />
      <Back />
    </nav>
  );
}

export function home(): void {
  if (openedDay.value) openedDay.value = { day: today.value, from: null, num: null };
  goTo(today.value);
}

/** There only while something else than now is on screen. Its arrow says where today is. */
export function Back() {
  const page = openedDay.value;
  const dir = page ? Math.sign(page.day - today.value) : away[sideways.value ? 'week' : view.value].value;
  const last = useRef(dir);
  if (dir) last.current = dir;
  const across = !!page || sideways.value || view.value === 'week';
  const turn = (across ? 0 : 90) + (last.current > 0 ? 0 : 180);
  // A message needs the same room.
  const on = !!dir && !toast.value;
  return (
    <button class={`tonow${on ? ' on' : ''}`} onClick={home} aria-keyshortcuts="T" inert={!on}>
      <span style={`transform:rotate(${turn}deg)`}><Icon name="caret-left" size={15} /></span>
      {tr`Today`}
    </button>
  );
}

export function Add() {
  const add = () => {
    primeKeyboard();
    push({ kind: 'quick', day: dayOnShow() });
  };
  return (
    <button class="add" onClick={add} aria-label={tr`Add something`} aria-keyshortcuts="N">
      <Icon name="plus" size={26} />
    </button>
  );
}
