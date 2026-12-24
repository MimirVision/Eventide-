/**
 * How large text should be is chosen once for the whole of an iPhone. A page learns of it only through the typeface of the system
 * itself, which is 17 px when nothing was changed. Everything here is then drawn that much larger, rows and buttons along with
 * their words: the app as it is on a smaller phone, seen from closer by.
 */
import { clamp } from './motion.ts';

/** Room for less than this many px across would leave the titles too short to be of use. */
const NARROW = 288;

/** The px of the page are this much larger than those of the phone. */
export const text = { scale: 1 };

export function watchTextSize(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
  // Computers have a zoom of their own, and other phones enlarge what a browser shows by themselves.
  if (!meta || !CSS.supports('font', '-apple-system-body') || !matchMedia('(pointer: coarse)').matches) return;
  const plain = meta.content;
  const probe = document.createElement('div');
  probe.className = 'textprobe';
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = `position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;font:-apple-system-body;height:calc(${['top', 'bottom', 'left', 'right'].map((x) => `env(safe-area-inset-${x}, 0px)`).join(' + ')})`;
  document.body.append(probe);
  /** All that the notch and the bar take, in whatever px the browser tells it. */
  const kept = () => probe.getBoundingClientRect().height;

  /** Whether that stays in the px of the phone when the page has larger ones. Nothing says so, so it is taken for granted, and looked at once. */
  let phones = true;
  let looked = false;
  const apply = () => {
    const root = document.documentElement;
    root.style.setProperty('--inset', phones ? String(1 / text.scale) : '1');
    root.toggleAttribute('data-scaled', text.scale !== 1);
    dispatchEvent(new Event('resize'));
  };
  const look = (before: number, k: number) => {
    if (looked || text.scale !== k) return;
    looked = true;
    phones = Math.abs(kept() - before) <= Math.abs(kept() - before / k);
    apply();
  };
  const read = () => {
    // Never smaller than it was drawn: the smallest words could not be read, and an iPhone zooms in on a field with small letters.
    const most = clamp(Math.min(screen.width, screen.height) / NARROW, 1, 1.6);
    const k = Math.floor(clamp(parseFloat(getComputedStyle(probe).fontSize) / 17 || 1, 1, most) * 100) / 100;
    if (k === text.scale) return;
    const before = text.scale === 1 ? kept() : 0;
    text.scale = k;
    // With a scale and no width, the page is as wide as the phone is at that scale, upright and on its side.
    meta.content = k === 1 ? plain : plain.replace('width=device-width, initial-scale=1', `initial-scale=${k}, minimum-scale=${k}`);
    apply();
    if (before && k !== 1) setTimeout(look, 600, before, k);
  };
  read();
  // It is chosen elsewhere, so it can only have changed while the app was out of sight.
  document.addEventListener('visibilitychange', () => !document.hidden && read());
  addEventListener('focus', read);
}
