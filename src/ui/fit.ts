/** Sets a title so that its words fit a narrow column whole. */
import { clamp } from './motion.ts';

const FONT = '580 100px Familjen';
const pen = document.createElement('canvas').getContext('2d');
const words = new Map<string, { em: number; n: number }[]>();

export interface Room {
  /** Pixels across, and the sizes that may be used. */
  px: number;
  least: number;
  most: number;
  /** How much closer the letters are set, in em. */
  tight: number;
}

/** As much of a text as fits on one line, with an ellipsis when that is not all of it. */
export function oneLine(text: string, px: number, size: number): string {
  if (!pen) return text;
  pen.font = `540 ${size}px Familjen`;
  const fits = (s: string) => pen.measureText(s).width <= px;
  if (fits(text)) return text;
  let n = text.length - 1;
  while (n > 0 && !fits(`${text.slice(0, n).trimEnd()}…`)) n--;
  return n ? `${text.slice(0, n).trimEnd()}…` : '';
}

/** How many lines a text takes in a column so wide. */
export function linesIn(text: string, px: number, size: number): number {
  if (!pen) return 1;
  pen.font = `580 ${size}px Familjen`;
  const wide = (s: string) => pen.measureText(s).width - s.length * size * 0.01;
  let n = 1;
  let line = '';
  for (const w of text.split(/(?<=\s|[-–/])/)) {
    if (line && wide((line + w).trimEnd()) > px) {
      n++;
      line = '';
    }
    line += w;
  }
  return n;
}

/**
 * The largest size at which every word fits. A word too long even for the smallest size does not
 * hold the others back: it is left to hyphenation, and `whole` is false.
 */
export function fitWords(text: string, { px, least, most, tight }: Room): { size: number; whole: boolean } {
  let list = words.get(text);
  if (!list) {
    if (!pen) return { size: most, whole: true };
    pen.font = FONT;
    list = text.split(/\s+|(?<=[-–/])/).map((w) => ({ em: pen.measureText(w).width / 100, n: w.length }));
    if (document.fonts.check(FONT)) words.set(text, list);
  }
  let size = most;
  let whole = true;
  for (const w of list) {
    const fits = px / Math.max(0.1, w.em - w.n * tight);
    if (fits < least) whole = false;
    else size = Math.min(size, fits);
  }
  return { size: Math.floor(clamp(size, least, most) * 10) / 10, whole };
}
