import { contrast, toHex, toRgb, type LCH, type RGB } from '../core/color.ts';
import { blockOn, fills } from '../core/theme.ts';

/** Style for anything that sits on a colour of its own. Controls inside follow through color-scheme. */
export function surface(bg: LCH, ink: LCH): string {
  const words = toHex(ink);
  const white = /^#fff/i.test(words);
  let own = `--bg:${toHex(bg)};--ink:${words};--blk:${toHex(blockOn(bg, ink))};color-scheme:${white ? 'dark' : 'light'}`;
  const [group, field] = fills(bg, ink);
  if (group < 6.5) own += `;--g:${group.toFixed(1)}%;--f:${field.toFixed(1)}%`;
  // The chosen half of a switch is lighter than the rest. Where white words would suffer, it is darker instead.
  if (white && contrast([1, 1, 1], toRgb(bg).map((v) => v + (1 - v) * 0.27) as RGB) < 4.4) own += ';--mark:rgb(0 0 0 / .24)';
  return own;
}
