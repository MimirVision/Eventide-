/** The wavy top edge of a layer. */
import { crestPath } from '../core/waves.ts';

export const PERIOD = 390;
const cache = new Map<string, string>();
export function crest(h: number, seed: number, repeats: number, period = PERIOD): string {
  const key = `${h}|${seed}|${repeats}|${period}`;
  let d = cache.get(key);
  if (!d) {
    if (cache.size > 900) cache.clear();
    cache.set(key, (d = crestPath(period, h, seed, repeats)));
  }
  return d;
}

/** Sits just above its parent and is filled with the parent's colour. */
export function Crest({ h, seed, width = PERIOD, k = 1, class: cls = '', period = PERIOD, foam }: { h: number; seed: number; width?: number; k?: 1 | -1; class?: string; period?: number; foam?: boolean }) {
  const n = Math.ceil(width / period) + 1;
  const hh = +h.toFixed(1);
  return (
    <svg class={`crest ${k > 0 ? 'ka' : 'kb'} ${cls}`} width={period * n} height={hh + 2} viewBox={`0 0 ${period * n} ${hh + 2}`} style={`top:${-hh}px`} aria-hidden="true">
      <path d={crest(hh, seed, n, period)} />
      {foam && <path class="foam" d={crest(hh, seed, n, period).split('L')[0]} />}
    </svg>
  );
}
