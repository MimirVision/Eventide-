import { PATHS, type IconName } from './icons.gen.ts';
import type { Sky } from '../core/weather.ts';

export type { IconName };

export function Icon({ name, size = 22, label, class: cls }: { name: IconName; size?: number; label?: string; class?: string }) {
  return (
    <svg class={cls} width={size} height={size} viewBox="0 0 256 256" fill="currentColor" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}>
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The four views, drawn for this app. */
const GLYPHS: Record<string, string> = {
  timeline: 'M3 7c2.2-2 4.3-2 6.5 0s4.3 2 6.5 0 3.4-1.6 5-.4M3 12.5c2.2-2 4.3-2 6.5 0s4.3 2 6.5 0 3.4-1.6 5-.4M3 18c2.2-2 4.3-2 6.5 0s4.3 2 6.5 0 3.4-1.6 5-.4',
  week: 'M4 8.5v7M8 5v14M12 9.5v8M16 6.5v9M20 10v6',
  month: 'M3.5 9.5c2.1-3.4 4.2-3.4 6 0s4.600 3.200 6.200.2 3.300-2.800 4.800-1M3.500 17.500c1.700-1.600 3.400-1.600 5 0s3.800 1.400 5.500-1.200 4.300-2.600 6.500.6',
  year: 'M2.500 18.500h19M3.500 15l4-6.500 3.500 4.300L15.500 5l5 10',
};
export function Glyph({ name, size = 24 }: { name: keyof typeof GLYPHS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={GLYPHS[name]} />
      {name === 'month' && <circle cx="12.500" cy="4.800" r="1.500" fill="currentColor" stroke="none" />}
    </svg>
  );
}

const WX: Record<Sky, IconName> = {
  clear: 'sun-fill', partly: 'cloud-sun-fill', cloud: 'cloud-fill', fog: 'cloud-fog-fill', drizzle: 'cloud-rain-fill', rain: 'cloud-rain-fill', sleet: 'cloud-snow-fill', snow: 'cloud-snow-fill', storm: 'cloud-lightning-fill',
};
const WX_NIGHT: Partial<Record<Sky, IconName>> = { clear: 'moon-fill', partly: 'cloud-moon-fill' };
export function WxIcon({ sky, size = 18, night, label }: { sky: Sky; size?: number; night?: boolean; label?: string }) {
  return <Icon name={(night && WX_NIGHT[sky]) || WX[sky]} size={size} label={label} />;
}

/** Moon disc with the lit part on the correct side for the hemisphere. */
export function Moon({ phase, size, south = false, lit = '#fff', dark = 'rgb(0 0 0 / .3)', ring = true }: { phase: number; size: number; south?: boolean; lit?: string; dark?: string; ring?: boolean }) {
  const r = 46;
  const k = Math.cos(phase * Math.PI * 2);
  const rx = Math.abs(k) * r;
  const waxing = phase < 0.5;
  // Right limb is lit while waxing (northern sky); the inner edge is an ellipse.
  const sweepOuter = waxing ? 1 : 0;
  const sweepInner = waxing === k > 0 ? 0 : 1;
  const d = `M50 4A${r} ${r} 0 0 ${sweepOuter} 50 96A${rx} ${r} 0 0 ${sweepInner} 50 4Z`;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" style={south ? 'transform:scaleX(-1)' : undefined}>
      <circle cx="50" cy="50" r={r} fill={dark} stroke={ring ? 'currentColor' : 'none'} stroke-width="5" stroke-opacity=".5" />
      <path d={d} fill={lit} />
    </svg>
  );
}
