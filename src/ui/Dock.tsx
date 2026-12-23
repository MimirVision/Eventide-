/** The floating bar: four views, one button to add. */
import { signal } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { dayOnShow, focus, goTo, openedDay, push, today, view, type View } from '../state.ts';
import { Glyph, Icon } from './Icon.tsx';
import { primeKeyboard } from './keyboard.ts';
import { clamp, wide } from './motion.ts';

export const VIEWS: View[] = ['year', 'month', 'timeline', 'week'];
const NAMES: Record<View, string> = { year: 'Year', month: 'Month', timeline: 'Days', week: 'Week' };

/** Position of the pager as a decimal index, so the marker follows the finger. */
export const dockAt = signal(VIEWS.indexOf('timeline'));
/** Non-zero when a view is showing something other than now; the sign is the way back. */
export const away: Record<View, { value: number }> = { year: signal(0), month: signal(0), timeline: signal(0), week: signal(0) };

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
    <nav class="dock" aria-label="Views">
      <div class="pill">
        <span class="drop-ind" ref={drop} />
        {VIEWS.map((v) => {
          const back = v === at && (big && v === 'timeline' ? openedDay.value?.day !== today.value : v === view.value && away[v].value !== 0);
          return (
            <button
              key={v}
              class={v === at ? 'on' : undefined}
              aria-current={v === at ? 'page' : undefined}
              aria-keyshortcuts={back ? 'T' : v !== 'timeline' ? NAMES[v][0] : big ? 'D' : undefined}
              onClick={() => {
                if (big && v === 'timeline') {
                  openedDay.value = { day: back ? today.value : focus.value, from: null, num: null };
                  if (back) goTo(today.value);
                  return;
                }
                if (openedDay.value) openedDay.value = null;
                if (back) goTo(today.value);
                else go(v);
              }}
            >
              <Glyph name={v} size={24} />
              {back ? 'Today' : big && v === 'timeline' ? 'Day' : NAMES[v]}
            </button>
          );
        })}
      </div>
      <Add />
    </nav>
  );
}

export function Add() {
  const add = () => {
    primeKeyboard();
    push({ kind: 'quick', day: dayOnShow() });
  };
  return (
    <button class="add" onClick={add} aria-label="Add something" aria-keyshortcuts="N">
      <Icon name="plus" size={26} />
    </button>
  );
}
