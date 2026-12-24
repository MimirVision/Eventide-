/** The sky above today: real sun height, real moon phase, the current weather. */
import type { ComponentChildren } from 'preact';
import { useMemo } from 'preact/hooks';
import { moonPhase, sunAltitude, sunTimes } from '../core/astro.ts';
import { blend, toHex, type LCH } from '../core/color.ts';
import { skyFor, sunFor } from '../core/theme.ts';
import { seeded } from '../core/waves.ts';
import { calm, clamp, lerp } from '../ui/motion.ts';
import { Moon } from '../ui/Icon.tsx';
import { forecast, now, palette, place, settings, today } from '../state.ts';
import { computed } from '@preact/signals';

export const altitude = computed(() => sunAltitude(now.value, place.value.lat, place.value.lon));
export const sky = computed(() => skyFor(palette.value, altitude.value));
/** Sky colour at a height, 0 top to 1 bottom. */
export const skyAt = (t: number): LCH => blend(sky.value.top, sky.value.bottom, clamp(t, 0, 1));
export const skyVars = computed(() => `--sky-a:${toHex(sky.value.top)};--sky-b:${toHex(sky.value.bottom)};--ink:${toHex(sky.value.ink)};color-scheme:${sky.value.ink.l > 0.9 ? 'dark' : 'light'}`);

const wetNow = computed(() => {
  const h = forecast.value?.hours.find((x) => now.value >= x.t && now.value < x.t + 3_600_000);
  return h && h.rain > 0 ? h : null;
});

export function Falling({ h }: { h: number }) {
  const w = wetNow.value;
  if (!w || calm.value) return null;
  const snow = w.sky === 'snow' || w.sky === 'sleet';
  const n = Math.min(26, 10 + Math.round(w.rain * 8));
  return (
    <div class={snow ? 'fall snow' : 'fall rain'} style={`--far:${h + 14}px`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} style={`left:${(seeded(i, 41) * 104 - 2).toFixed(1)}%;animation-duration:${(snow ? 5 + seeded(i, 42) * 5 : 0.8 + seeded(i, 42) * 0.5).toFixed(2)}s;animation-delay:-${(seeded(i, 43) * 9).toFixed(2)}s;opacity:${(0.35 + seeded(i, 44) * 0.5).toFixed(2)}`} />
      ))}
    </div>
  );
}

export function Stars({ h }: { h: number }) {
  const { light, ink } = sky.value;
  const dots = useMemo(() => Array.from({ length: 34 }, (_, i) => ({ x: seeded(i, 31) * 100, y: seeded(i, 32) ** 1.4 * h * 0.86, r: 0.6 + seeded(i, 33) * 1.1, o: 0.35 + seeded(i, 34) * 0.6 })), [h]);
  if (!settings.value.stars || light > 0.45 || ink.l < 0.9) return null; // never as dark specks on a bright sky
  return (
    <svg class="stars" width="100%" height={h} style={`opacity:${(1 - light / 0.45).toFixed(2)}`} aria-hidden="true">
      {dots.map((d, i) => (
        <circle key={i} class={i % 7 === 0 ? 'twinkle' : undefined} style={i % 7 === 0 ? `animation-delay:-${i * 0.7}s` : undefined} cx={`${d.x}%`} cy={d.y} r={d.r} opacity={d.o} fill="#fff" />
      ))}
    </svg>
  );
}

/** Sun or moon. `h` is the sky height; the water line is at its bottom. `from`: how high it may go, below what stands at the top. */
export function Disc({ h, from }: { h: number; from: number }) {
  // In a low sky it is smaller, and in the highest it has room to be larger.
  const size = clamp((h - from) * 0.7, 40, h - from > 240 ? 96 : 76);
  const right = size > 76 ? 14 : 30; // the words beside it end 118 px from the edge
  const alt = altitude.value;
  const p = place.value;
  const top = useMemo(() => Math.max(6, sunAltitude(sunTimes(today.value, p.lat, p.lon).noon, p.lat, p.lon)), [today.value, p.lat, p.lon]);
  if (alt < -4) {
    const phase = moonPhase(now.value);
    return (
      <div class="disc moon" style={`right:${right + 6}px;top:${Math.max(h - size * 1.62, from + 8)}px;width:${size * 0.72}px;height:${size * 0.72}px`}>
        <Moon phase={phase} size={size * 0.72} south={p.lat < 0} lit="color-mix(in oklab, var(--today) 26%, #fff)" ring={false} dark="rgb(255 255 255 / .09)" />
      </div>
    );
  }
  // Highest at noon, half sunk at sunset.
  const t = clamp(alt / top, -0.4, 1);
  const low = h - size * 0.62;
  const y = t >= 0 ? lerp(low, Math.min(low, Math.max(h - size * 1.62, from)), Math.sqrt(t)) : h - size * (0.62 + t * 0.9);
  return <div class="disc sun" style={`right:${right}px;top:${y.toFixed(1)}px;width:${size}px;height:${size}px;background:${toHex(sunFor(palette.value, alt))}`} />;
}

export function SkyFill({ h, children }: { h: number; children?: ComponentChildren }) {
  return (
    <div class="skyfill" style={skyVars.value}>
      <Stars h={h} />
      {children}
    </div>
  );
}
