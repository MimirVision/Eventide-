/** The water a surface is made of. */
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Crest } from './Crest.tsx';
import { calm, run } from './motion.ts';
import { wave as high } from './sizes.ts';

interface Water {
  n: number;
  bg: string;
  ink?: string;
  since: number;
  written?: ComponentChildren;
}

/**
 * A new colour comes in as a wave and covers the old one: from below, or from above where the surface hangs from the top.
 * Fading into each other, the two would meet in grey and take the words with them. What is written in the water (`children`)
 * comes with it, standing still, while the old lines stay until they are washed over. Words that only float on it turn
 * colour as the wave passes them (`data-wash`).
 */
export function Tide({ bg, ink, seed, width, down, foam, children }: { bg: string; ink?: string; seed: number; width: number; down?: boolean; foam?: boolean; children?: ComponentChildren }) {
  const root = useRef<HTMLDivElement>(null);
  const born = useRef(performance.now());
  const waters = useRef<Water[]>([]);
  const [, settle] = useState(0);
  const old = waters.current;
  let top = old[old.length - 1];
  // At the start, with the whole picture changing at once, in a view that is not on show, or when they come faster than waves can follow, there is nothing to cover.
  if (!top) old.push((top = { n: 0, bg, since: 0 }));
  else if (old.length > 3 || document.documentElement.hasAttribute('data-swap') || root.current?.closest('.pane[inert]')) top.bg = bg;
  else if (top.bg !== bg) old.push((top = { n: top.n + 1, bg, since: performance.now() - born.current }));
  top.ink = ink;
  top.written = children;
  const { n } = top;
  const up = high(13, 13);
  useLayoutEffect(() => {
    if (!n) return;
    const host = root.current!.parentElement!;
    const wave = root.current!.lastElementChild as HTMLElement;
    if (!children) host.toggleAttribute('data-wash', true);
    const far = wave.offsetHeight * (down ? -1 : 1);
    const from = (y: number): Keyframe[] => [{ transform: `translateY(${y}px)` }, { transform: 'none' }];
    void run(wave.querySelector('.still'), from(-far), 460);
    void run(wave, from(far).map((f, i) => ({ ...f, opacity: calm.value ? i : 1 })), 460).then(() => {
      waters.current = waters.current.filter((w) => w.n >= n);
      if (waters.current.length === 1) host.removeAttribute('data-wash');
      settle(n);
    });
    wave.querySelectorAll('.crest path').forEach((x) => void run(x, [{ transform: 'scaleY(2.2)' }, { transform: 'scaleY(1)' }], 700, 'ease-out'));
  }, [n]);
  return (
    <div class={`tide${down ? ' down' : ''}`} style={`--up:${up}px`} ref={root} aria-hidden={children ? undefined : 'true'}>
      {old.map((w) => (
        // Every crest has the same shape and sways in step with the one it will lie on.
        <div key={w.n} class="water" inert={w !== top} style={`--bg:${w.bg};${w.ink ? `--ink:${w.ink};` : ''}--lap:${-Math.round(w.since)}ms`}>
          <Crest h={up} seed={seed} width={width} foam={foam} />
          {w.written && <div class="cut"><div class="still">{w.written}</div></div>}
        </div>
      ))}
    </div>
  );
}
