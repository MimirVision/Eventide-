import type { LCH } from '../core/color.ts';
import { toHex } from '../core/color.ts';
import { blockOn } from '../core/theme.ts';

const hex = (c: LCH | string) => (typeof c === 'string' ? c : toHex(c));

/** Style for anything that sits on a colour of its own. Controls inside follow through color-scheme. */
export function surface(bg: LCH | string, ink: LCH | string): string {
  const i = hex(ink);
  const block = typeof bg === 'string' || typeof ink === 'string' ? '' : `--blk:${toHex(blockOn(bg, ink))};`;
  return `--bg:${hex(bg)};--ink:${i};${block}color-scheme:${/^#fff/i.test(i) ? 'dark' : 'light'}`;
}
