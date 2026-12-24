/** First run of the installed app: the tide comes in, then two ways to go. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { toHex } from '../core/color.ts';
import { tr } from '../core/words.ts';
import { Crest } from '../ui/Crest.tsx';
import { useSize } from '../ui/hooks.ts';
import { Icon } from '../ui/Icon.tsx';
import { EASE, leave, run } from '../ui/motion.ts';
import { mode, palette, PREVIEW, push, set, settings, tintChrome, today } from '../state.ts';
import { inPhoneBrowser } from './Connect.tsx';
import { sky } from './Sky.tsx';

/** Still to be answered. Until then nothing behind it takes the keyboard. */
export const welcoming = () => !PREVIEW && !settings.value.welcomed && mode.value === 'sample';

export function Welcome() {
  // Once answered it stays until it has faded.
  const up = useRef(false);
  const [, again] = useState({});
  if (welcoming()) up.current = true;
  if (!up.current) return null;
  return <Tide over={() => { up.current = false; again({}); }} />;
}

function Tide({ over }: { over: () => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const busy = useRef(false);
  const p = palette.value;
  useLayoutEffect(() => {
    tintChrome(toHex(sky.value.top));
    const el = ref.current!;
    el.focus({ preventScroll: true });
    el.querySelectorAll('.wl').forEach((x, i) => void run(x, [{ transform: 'translateY(110%)' }, { transform: 'none' }], 1500, EASE.float, 120 + i * 90));
    el.querySelectorAll('.wi').forEach((x, i) => void run(x, [{ transform: 'translateY(22px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 900, EASE.glide, 500 + i * 110));
  }, []);
  const go = (connect: boolean) => {
    if (busy.current) return;
    busy.current = true;
    const el = ref.current!;
    el.style.pointerEvents = 'none';
    set({ welcomed: true });
    if (connect) {
      // The next page rises over this one.
      el.style.zIndex = '45';
      push({ kind: 'connect' });
      return void run(el, [{ opacity: 1 }, { opacity: 0 }], 260, 'linear', 620, true).then(over);
    }
    // The words go, the water parts into the days of the list, and what is planned comes up on it.
    el.querySelectorAll('.wi').forEach((x) => void leave(x, { opacity: 0 }, 150));
    el.querySelectorAll<HTMLElement>('.wl').forEach((x, i) => {
      const band = document.querySelector(`.timeline .band[data-day="${today.peek() + i}"]`);
      const to = Math.min(band?.getBoundingClientRect().top ?? Infinity, innerHeight + 30);
      void leave(x, { transform: `translateY(${(to - x.offsetTop).toFixed(1)}px)` }, 660, EASE.glide);
    });
    void run(el, [{ opacity: 1 }, { opacity: 0 }], 340, 'linear', 300, true).then(over);
  };
  return (
    <div class="welcome" ref={ref} role="dialog" aria-label={tr`Welcome to Eventide`} tabIndex={-1} style={`background:linear-gradient(${toHex(sky.value.top)}, ${toHex(sky.value.bottom)} 60%);color:${toHex(sky.value.ink)}`}>
      <div class="wtext">
        <h1 class="wi">{tr`Eventide`}</h1>
        <p class="wi">{tr`Your calendar as an evening tide. Full days ride high, open days lie flat.`}</p>
      </div>
      {[p.today, ...p.days.slice(1)].map((c, i) => (
        <div key={i} class="wl" style={`--bg:${toHex(c)};top:${46 + i * 7.6}%`}>
          <Crest h={15 - i} seed={i * 3 + 1} width={size.w || 390} k={i % 2 ? 1 : -1} class="lap" />
        </div>
      ))}
      <div class="wacts" style={`color:${toHex(p.dayInk[6])};--ink:${toHex(p.dayInk[6])};--bg:${toHex(p.days[6])}`}>
        {inPhoneBrowser() && (
          <p class="wi">
            <Icon name="export" size={22} />
            <span>{tr`First tap Share (behind the ••• button on newer iPhones), then Add to Home Screen. Open Eventide from there and connect.`}</span>
          </p>
        )}
        <button class="wi primary" onClick={() => go(true)}>{tr`Connect my calendar`}</button>
        <button class="wi linkish" onClick={() => go(false)}>{tr`Look around first`}</button>
      </div>
    </div>
  );
}
