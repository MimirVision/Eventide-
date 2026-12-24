/** The wavy top edge of a layer. */
import { useLayoutEffect, useRef } from 'preact/hooks';
import { crestPath } from '../core/waves.ts';
import { tuning } from '../state.ts';
import { run } from './motion.ts';
import { SETTLE } from './sizes.ts';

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
  const el = useRef<SVGSVGElement>(null);
  const up = +h.toFixed(1);
  /** The height it was drawn with, and how much of that could be seen. */
  const was = useRef([up, 1]);
  // While the layout is tried out, a wave rises or sinks to its new height. One that is to be gone lies down first.
  const hh = up || (tuning.peek() ? was.current[0] : 0);
  useLayoutEffect(() => {
    const [h0, k0] = was.current;
    was.current = [hh, up ? 1 : 0];
    if (!tuning.peek() || !hh || h0 * k0 === up) return;
    el.current!.querySelectorAll('path').forEach((x) => void run(x, [{ transform: `scaleY(${((h0 * k0) / hh).toFixed(3)})` }, { transform: `scaleY(${up ? 1 : 0})` }], SETTLE));
  }, [up]);
  if (!hh) return null;
  const flat = up ? undefined : 'transform:scaleY(0)';
  return (
    <svg ref={el} class={`crest ${k > 0 ? 'ka' : 'kb'} ${cls}`} width={period * n} height={hh + 2} viewBox={`0 0 ${period * n} ${hh + 2}`} style={`top:${-hh}px`} aria-hidden="true">
      <path style={flat} d={crest(hh, seed, n, period)} />
      {foam && <path class="foam" style={flat} d={crest(hh, seed, n, period).split('L')[0]} />}
    </svg>
  );
}
