import { useLayoutEffect, useRef } from 'preact/hooks';
import { text } from './textsize.ts';

/** iOS only opens the keyboard inside a tap, but sheets mount a moment later. */
let decoy: HTMLInputElement | null = null;
/** Call from the tap; the real field takes the focus over when it appears. */
export function primeKeyboard(): void {
  if (!matchMedia('(pointer: coarse)').matches) return;
  if (!decoy) {
    decoy = document.createElement('input');
    decoy.setAttribute('aria-hidden', 'true');
    decoy.tabIndex = -1;
    decoy.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;font-size:16px;pointer-events:none';
    document.body.append(decoy);
  }
  decoy.focus({ preventScroll: true });
}

/** Whether somebody goes through the app with the keyboard: Tab has been pressed since a pointer was last used. */
export const byKeys = { on: false };
export function watchKeys(): void {
  addEventListener('keydown', (e) => e.key === 'Tab' && (byKeys.on = true), true);
  addEventListener('pointerdown', () => (byKeys.on = false), true);
}

/** Gives the focus to something that may still be on its way into the page, as soon as it is there and awake. */
export function handTo(find: () => HTMLElement | null | undefined, tries = 40): void {
  const el = find();
  if (el && !el.closest('[inert]')) el.focus({ preventScroll: true });
  else if (tries) requestAnimationFrame(() => handTo(find, tries - 1));
}

/** The keys that settle or drop a word of Japanese or Chinese are not meant for the app. Safari tells them by this number only. */
export const composing = (e: KeyboardEvent): boolean => e.isComposing || e.keyCode === 229;
/** Enter as an answer. */
export const entered = (e: KeyboardEvent): boolean => e.key === 'Enter' && !composing(e);

/** ↓ and ↑ go from the field of a sheet through the rows below it, and back. */
export const through = (rows: string) => (e: KeyboardEvent): void => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step || composing(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const at = e.target as HTMLElement;
  const sheet = at.closest('.sheet')!;
  const all = [sheet.querySelector('input')!, ...sheet.querySelectorAll<HTMLElement>(rows)];
  const i = all.findIndex((x) => x === at || (x.parentElement === at.closest('li') && x.parentElement));
  if (i < 0 || !all[i + step]) return;
  e.preventDefault();
  all[i + step].focus();
};

/** Where the focus is, unless it is nowhere, or on something that has gone to sleep. */
export const focused = (): Element | null => {
  const at = document.activeElement;
  return at && at !== document.body && !at.closest('[inert]') ? at : null;
};

/** When this goes, the focus returns to where it was before, or to nothing in particular, unless it has already gone on to something else. */
export function useBack(ref: { current: HTMLElement | null }, leaving?: boolean): void {
  const from = useRef(typeof document === 'undefined' ? null : document.activeElement);
  const back = (tries = 20) => {
    const at = focused();
    const el = from.current;
    if (at && !ref.current?.contains(at)) return;
    // Whoever types on at once means the app, not a field that is on its way out.
    if (!(el instanceof HTMLElement) || el === decoy || el === document.body) return (at as HTMLElement | null)?.blur();
    // What lay behind may take a moment to wake up.
    if (el.closest('[inert]') && tries) requestAnimationFrame(() => back(tries - 1));
    else el.focus({ preventScroll: true });
  };
  useLayoutEffect(() => void (leaving && back()), [leaving]);
  useLayoutEffect(() => () => back(0), []);
}

/** Keeps sheets inside the part of the screen the keyboard leaves free. */
export function watchViewport(): void {
  const v = window.visualViewport;
  if (!v) return;
  const root = document.documentElement;
  const read = () => {
    root.style.setProperty('--vvh', `${Math.round(v.height)}px`);
    root.style.setProperty('--vvt', `${Math.max(0, Math.round(v.offsetTop))}px`);
    const typing = innerHeight - v.height > 140;
    root.classList.toggle('typing', typing);
    // iOS can leave the page shifted when the keyboard goes.
    if (!typing && Math.abs(v.scale - text.scale) < 0.02 && (scrollY || v.offsetTop > 0)) scrollTo(0, 0);
  };
  read();
  v.addEventListener('resize', read);
  v.addEventListener('scroll', read);
}
