/**
 * The first moment. The phone shows a picture of its own apps while they start. This one keeps the page as it looks when it has just
 * been opened, without all that lies outside the screen, and public/first.js puts it back before anything else has been read.
 */
import { effect } from '@preact/signals';
import { away } from '../ui/Dock.tsx';
import { calm, leave, prefersDark, wide } from '../ui/motion.ts';
import { beginsWith, focus, layers, local, menu, mode, openedDay, toast, today, topColor, view } from '../state.ts';
import { welcoming } from './Welcome.tsx';

interface Kept {
  /** Which build drew it, on what screen and on which day. Empty: it is for the one that takes over in a moment, and only for that. */
  v: string;
  w: number;
  h: number;
  day: string;
  /** What is set on the page itself: its colours and how it is laid out. */
  root: Record<string, string>;
  port: string;
  top: string;
  html: string;
}
const key = (dark: boolean) => `eventide.first.${dark ? 'dark' : 'light'}`;
const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name=${name}]`);

/** The app stands ready underneath: the picture goes. */
export function reveal(): void {
  const box = document.getElementById('first');
  if (!box?.firstChild) return void box?.remove();
  const go = () => (calm.peek() ? box.remove() : void leave(box, { opacity: 0 }, 180).then(() => box.remove()));
  // The lists measure themselves in the first frame, and are right in the second.
  requestAnimationFrame(() => requestAnimationFrame(go));
}

/** What stands on the screen. What lies outside only keeps its room. A list is not scrolled in it but moved: that holds before there are styles. */
function picture(): string {
  const [w, h] = [innerWidth, innerHeight];
  const copy = (x: Element): Element | null => {
    if (x instanceof SVGElement) return x.cloneNode(true) as Element;
    const y = x.cloneNode(false) as HTMLElement;
    const r = x.getBoundingClientRect();
    if (r.width && r.height && (r.bottom <= 0 || r.top >= h || r.right <= 0 || r.left >= w)) {
      if (/absolute|fixed/.test(getComputedStyle(x).position)) return null;
      y.style.cssText += `;box-sizing:border-box;flex:none;width:${r.width}px;height:${r.height}px`;
      return y;
    }
    for (const a of ['aria-label', 'aria-keyshortcuts', 'title']) y.removeAttribute(a);
    for (const c of x.childNodes) {
      const z = c instanceof Element ? copy(c) : c instanceof Text ? c.cloneNode() : null;
      if (z) y.append(z);
    }
    if (x.scrollTop || x.scrollLeft) {
      const m = getComputedStyle(x.firstElementChild!);
      (y.firstElementChild as HTMLElement).style.margin = `${parseFloat(m.marginTop) - x.scrollTop}px ${m.marginRight} ${m.marginBottom} ${parseFloat(m.marginLeft) - x.scrollLeft}px`;
    }
    return y;
  };
  return (copy(document.getElementById('app')!) as HTMLElement).innerHTML;
}

/** As it is when it opens: on the view it begins with, at today, and nothing in front of that. */
function fresh(): boolean {
  const v = view.peek();
  if (welcoming() || v !== beginsWith() || focus.peek() !== today.peek() || away[v].value || openedDay.peek() || menu.peek() || toast.peek() || layers.peek().length) return false;
  if (v !== 'timeline' && !wide.peek()) return true;
  // The days begin with the whole of the sky.
  const sky = document.querySelector('.timeline .skypanel');
  return !!sky && Math.abs(sky.getBoundingClientRect().top) < 2;
}

function take(v = document.querySelector<HTMLScriptElement>('script[type=module]')?.src ?? ''): void {
  const top = topColor();
  if (!top) return;
  const root = Object.fromEntries([...document.documentElement.attributes].filter((a) => a.name === 'style' || a.name === 'lang' || /^data-(?!swap)/.test(a.name)).map((a) => [a.name, a.value]));
  const kept: Kept = { v, w: innerWidth, h: innerHeight, day: new Date().toDateString(), root, port: meta('viewport')?.content ?? '', top, html: picture() };
  local.set(key(prefersDark.peek()), kept);
}
/** A new version takes over in a moment, and begins where somebody is now. */
export const keepNow = (): void => void (!welcoming() && !layers.peek().length && !menu.peek() && !toast.peek() && take(''));

export function keepFirst(): void {
  const look = () => void (fresh() && take());
  // Once everything has come to rest, and each time the app is left as it was found.
  setTimeout(look, 1500);
  document.addEventListener('visibilitychange', () => document.hidden && look());
  // Nothing of it stays behind when somebody signs out.
  let was = mode.peek();
  effect(() => {
    if (mode.value !== was) for (const dark of [true, false]) local.drop(key(dark));
    was = mode.value;
  });
}
