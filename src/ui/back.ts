/**
 * The browser's Back, the button on the side of a mouse, or Alt with the left arrow. It closes what was opened last, and when nothing is
 * open it goes back to the view before. Each of these is an entry of its own in the browser's history: a page that only adds one again
 * whenever it is about to be left is passed over by browsers, and rightly so.
 */
import { batch, effect } from '@preact/signals';
import type { Day } from '../core/cal.ts';
import { apple } from '../data/device.ts';
import { focus, layers, menu, openedDay, pop, show, view, type View } from '../state.ts';
import { wide } from './motion.ts';

interface Spot {
  view: View;
  day: Day;
}
/** Beside the list of days, "days" is the month. */
const here = (): Spot => ({ view: wide.peek() && view.value === 'timeline' ? 'month' : view.value, day: focus.value });
/** Views that can be gone back to. */
const MOST = 30;

export function listenToBack(): () => void {
  // On an iPhone Back is a swipe from the edge, and that belongs to the calendar. In a frame the history is that of the page around it.
  if (apple() || window.top !== window) return () => undefined;
  const trail: Spot[] = [];
  let was = here();
  const stands = () => Number((history.state as { step?: number } | null)?.step) || 0;
  /** The entry the browser is on. */
  let step = stands();
  /** While the app itself is on its way back to an entry. */
  let going = 0;
  const opened = () => layers.peek().filter((l) => !l.leaving).length;
  const depth = () => trail.length + Number(!!openedDay.peek()) + opened();

  /** As many entries as there are things to go back from. */
  const level = () => {
    if (going) return;
    const d = depth();
    while (step < d) history.pushState({ step: ++step }, '');
    if (step === d) return;
    going = window.setTimeout(() => {
      going = 0;
      step = stands();
    }, 1000);
    history.go(d - step);
  };
  const undo = () => {
    menu.value = null;
    if (opened()) return pop();
    if (openedDay.peek()) return void (openedDay.value = null);
    const to = trail.pop();
    if (!to) return;
    was = to;
    batch(() => {
      focus.value = to.day;
      show(to.view);
    });
  };
  const came = () => {
    step = stands();
    const own = going;
    clearTimeout(going);
    going = 0;
    if (!own) for (let n = depth() - step; n > 0; n--) undo();
    level();
  };

  let soon = 0;
  const stop = effect(() => {
    const now = here();
    void layers.value;
    void openedDay.value;
    if (now.view !== was.view) {
      trail.push(was);
      if (trail.length > MOST) trail.shift();
    }
    was = now;
    // One thing often closes as another one opens.
    clearTimeout(soon);
    soon = window.setTimeout(level);
  });
  addEventListener('popstate', came);
  return () => {
    stop();
    clearTimeout(soon);
    clearTimeout(going);
    removeEventListener('popstate', came);
  };
}
