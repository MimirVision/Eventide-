/**
 * The app opens from the copy on the device, and a newer version arrives behind it. It takes over by itself as soon as nobody is in
 * the middle of something: right after the app was opened, or when somebody comes back to it. Until then it says that it is there.
 */
import { tr } from '../core/words.ts';
import { layers, menu, say, toast } from '../state.ts';
import { keepNow } from '../views/first.ts';
import { back, spot, type Spot } from './hot.ts';

const MINUTE = 60_000;
/** Where somebody was when the new version took over, and when that was. Only this window has to know. */
const TURN = 'eventide.turn';
interface Turn {
  at: number;
  /** Until they are back there. */
  spot?: Spot;
}
const last = (): Turn | null => {
  try {
    return JSON.parse(sessionStorage.getItem(TURN) ?? 'null') as Turn | null;
  } catch {
    return null;
  }
};
const note = (t: Turn): void => {
  try {
    sessionStorage.setItem(TURN, JSON.stringify(t));
  } catch {
    /* then the app opens as it always does */
  }
};

/** After that: back to the same place. */
export function resumeSpot(): void {
  const { at, spot } = last() ?? {};
  if (!at || !spot) return;
  note({ at });
  if (Date.now() - at > MINUTE) return;
  back(spot);
  say(tr`Eventide is up to date`);
}

export function stayFresh(sw: ServiceWorkerContainer): void {
  /** When something was last touched since the app came into sight. */
  let touched = 0;
  for (const t of ['pointerdown', 'keydown', 'wheel']) addEventListener(t, () => void (touched = Date.now()), { capture: true, passive: true });
  const busy = () => Date.now() - touched < 5 * MINUTE || layers.peek().length > 0 || !!menu.peek() || !!toast.peek()?.action || !!document.activeElement?.matches('input, textarea, select');

  let had = !!sw.controller;
  let due = false;
  const turn = () => {
    note({ at: Date.now(), spot: spot() });
    keepNow();
    location.reload();
  };
  /** Not twice in a row, whatever the server does. */
  const maybe = () => due && document.visibilityState === 'visible' && !busy() && Date.now() - (last()?.at ?? 0) > 2 * MINUTE && (turn(), true);
  sw.addEventListener('controllerchange', () => {
    if (!had) return void (had = true);
    due = true;
    if (!maybe()) say(tr`There is a new version of Eventide`, { label: tr`Use it`, run: turn }, 12_000);
  });

  let looked = Date.now();
  let look = (_every: number): void => undefined;
  void sw.register('/sw.js').then((r) => {
    look = (every) => {
      if (document.visibilityState !== 'visible' || Date.now() - looked < every) return;
      looked = Date.now();
      void r.update().catch(() => undefined);
    };
  }).catch(() => undefined);
  let left = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return void (left = Date.now());
    if (Date.now() - left > 10_000) touched = 0; // whoever comes back has not begun anything yet
    if (!maybe()) look(MINUTE);
  });
  // The browser looks when the app is opened. On a computer it may stay in sight all day.
  setInterval(() => maybe() || look(30 * MINUTE), MINUTE);
}
