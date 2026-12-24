/** What the scales in Appearance stand for. */
import { computed } from '@preact/signals';
import { settings, STANDARD } from '../state.ts';

/** How long it takes until everything is in place after a choice there, in ms. */
export const SETTLE = 420;

const step = <T,>(k: 'sky' | 'words' | 'room' | 'waves', list: T[]) => computed(() => list[settings.value[k]] ?? list[STANDARD[k]]);
const skyRoom = step('sky', [0, 164, 200, 238, 320]);
/** How high the sky over today is, in px. `need`: what the words in it take up. The first step is no more than that, and every step is higher than the one before. */
export const skyHigh = (notch: number, need: number): number => Math.round(Math.max(notch + skyRoom.value, need + 19 * settings.value.sky));
/** How much larger than usual the list of days is written. */
export const scale = step('words', [1, 1.1, 1.2, 1.3]);
/** From one line to the next, above the first and below the last, in px. */
export const room = step('room', [{ line: 27, top: 11, foot: 6 }, { line: 32, top: 15, foot: 9 }, { line: 38, top: 20, foot: 13 }, { line: 44, top: 26, foot: 17 }]);
const waves = step('waves', [0, 0.5, 1, 1.6]);

/** Larger words need more room, though not as much more as they are larger. */
export const row = computed(() => Math.round(room.value.line * (0.35 + 0.65 * scale.value)));
/** The second line of what is on now or next. */
export const second = computed(() => Math.round(19 * scale.value));
/** A wave as high as somebody likes them, where it usually is `h`. `most`: what there is room for. */
export const wave = (h: number, most = Infinity): number => Math.min(most, h * waves.value);
