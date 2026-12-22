/** First run of the installed app: the tide comes in, then two ways to go. */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { toHex } from '../core/color.ts';
import { Crest } from '../ui/Crest.tsx';
import { useSize } from '../ui/hooks.ts';
import { Icon } from '../ui/Icon.tsx';
import { EASE, run } from '../ui/motion.ts';
import { mode, palette, PREVIEW, push, set, settings, tintChrome } from '../state.ts';
import { inPhoneBrowser } from './Connect.tsx';
import { sky } from './Sky.tsx';

export function Welcome() {
  const [gone, setGone] = useState(false);
  if (PREVIEW || gone || settings.value.welcomed || mode.value !== 'sample') return null;
  return <Tide leave={() => setGone(true)} />;
}

function Tide({ leave }: { leave: () => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const busy = useRef(false);
  const p = palette.value;
  useLayoutEffect(() => {
    tintChrome(toHex(sky.value.top));
    const el = ref.current!;
    el.querySelectorAll('.wl').forEach((x, i) => void run(x, [{ transform: 'translateY(110%)' }, { transform: 'none' }], 1500, EASE.float, 120 + i * 90));
    el.querySelectorAll('.wi').forEach((x, i) => void run(x, [{ transform: 'translateY(22px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 900, EASE.glide, 500 + i * 110));
  }, []);
  const go = (connect: boolean) => {
    if (busy.current) return;
    busy.current = true;
    set({ welcomed: true });
    if (connect) push({ kind: 'connect' });
    void run(ref.current, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(1.04)' }], 420, 'ease-in').then(leave);
  };
  return (
    <div class="welcome" ref={ref} role="dialog" aria-label="Welcome to Eventide" style={`background:linear-gradient(${toHex(sky.value.top)}, ${toHex(sky.value.bottom)} 60%);color:${toHex(sky.value.ink)}`}>
      <div class="wtext">
        <h1 class="wi">Eventide</h1>
        <p class="wi">Your calendar as an evening tide. Full days ride high, open days lie flat.</p>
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
            <span>First tap Share (behind the ••• button on newer iPhones), then Add to Home Screen. Open Eventide from there and connect.</span>
          </p>
        )}
        <button class="wi primary" onClick={() => go(true)}>Connect my calendar</button>
        <button class="wi linkish" onClick={() => go(false)}>Look around first</button>
      </div>
    </div>
  );
}
