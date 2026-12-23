import type { LCH } from '../core/color.ts';
import { contrast, toHex, toRgb, type RGB } from '../core/color.ts';
import { blockOn } from '../core/theme.ts';

const hex = (c: LCH | string) => (typeof c === 'string' ? c : toHex(c));

/** Style for anything that sits on a colour of its own. Controls inside follow through color-scheme. */
export function surface(bg: LCH | string, ink: LCH | string): string {
  const i = hex(ink);
  const white = /^#fff/i.test(i);
  let own = '';
  if (typeof bg !== 'string' && typeof ink !== 'string') {
    own = `--blk:${toHex(blockOn(bg, ink))};`;
    // The chosen half of a switch is lighter than the rest. Where white words would suffer, it is darker instead.
    if (white && contrast([1, 1, 1], toRgb(bg).map((v) => v + (1 - v) * 0.27) as RGB) < 4.4) own += '--mark:rgb(0 0 0 / .24);';
  }
  return `--bg:${hex(bg)};--ink:${i};${own}color-scheme:${white ? 'dark' : 'light'}`;
}
