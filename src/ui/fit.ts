/** Sets a title so that its words fit a narrow column whole. */
import { signal } from '@preact/signals';
import { clamp } from './motion.ts';

const FONT = '580 100px Familjen';
const pen = document.createElement('canvas').getContext('2d');
const words = new Map<string, { em: number; n: number }[]>();

/** Whether the letters have arrived. What was measured before that was measured with others, and is drawn again. */
const letters = signal(!document.fonts || document.fonts.check(FONT));
if (!letters.peek()) document.fonts.load(FONT).then(() => (letters.value = true)).catch(() => undefined);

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
  void letters.value;
  pen.font = `540 ${size}px Familjen`;
  const fits = (s: string) => pen.measureText(s).width <= px;
  if (fits(text)) return text;
  let n = text.length - 1;
  while (n > 0 && !fits(`${text.slice(0, n).trimEnd()}…`)) n--;
  return n ? `${text.slice(0, n).trimEnd()}…` : '';
}

/** How many lines a text takes in a column so wide. `before`: a time of day in front of it, and the space between them. */
export function linesIn(text: string, px: number, size: number, weight = 580, before?: [string, number]): number {
  if (!pen) return 1;
  void letters.value;
  const wide = (s: string) => pen.measureText(s).width - s.length * size * 0.01;
  let taken = 0;
  if (before) {
    pen.font = `450 ${size}px Familjen`;
    taken = wide(before[0].replace(/\d/g, '0')) + before[1];
  }
  pen.font = `${weight} ${size}px Familjen`;
  let n = 1;
  let line = '';
  for (const w of text.split(/(?<=\s|[-–/])/)) {
    if (line && wide((line + w).trimEnd()) > px - taken) {
      n++;
      line = '';
      taken = 0;
    }
    line += w;
  }
  return n;
}

/**
 * The largest size at which every word fits. A word too long even for the smallest size does not
 * hold the others back: it is left to hyphenation, and `parts` says into how many pieces.
 */
export function fitWords(text: string, { px, least, most, tight }: Room): { size: number; whole: boolean; parts: number } {
  let list = words.get(text);
  if (!list) {
    if (!pen) return { size: most, whole: true, parts: 1 };
    pen.font = FONT;
    list = text.split(/\s+|(?<=[-–/])/).map((w) => ({ em: pen.measureText(w).width / 100, n: w.length }));
    if (letters.value) words.set(text, list);
  }
  let size = most;
  let parts = 1;
  for (const w of list) {
    const fits = px / Math.max(0.1, w.em - w.n * tight);
    if (fits < least) parts = Math.max(parts, Math.ceil(least / fits));
    else size = Math.min(size, fits);
  }
  return { size: Math.floor(clamp(size, least, most) * 10) / 10, whole: parts === 1, parts };
}
