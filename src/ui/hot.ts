/** The app can be replaced by a newer version while somebody has it open. This puts them back where they were. */
import { focus, goTo, layers, openedDay, push, today, view, type View } from '../state.ts';

/** What is being typed in the quick entry. */
export const draft = { text: '' };

export interface Spot {
  view: View;
  day: number;
  open: number | null;
  quick: string | null;
}
export const spot = (): Spot => ({
  view: view.peek(),
  day: focus.peek(),
  open: openedDay.peek()?.day ?? null,
  quick: layers.peek().some((l) => l.kind === 'quick' && !l.leaving) ? draft.text : null,
});
export function back(s?: Partial<Spot>): void {
  if (typeof s?.day !== 'number') return;
  if (s.view && s.view !== view.peek()) view.value = s.view;
  if (s.day !== today.peek()) goTo(s.day, false);
  if (typeof s.open === 'number') openedDay.value = { day: s.open, from: null, num: null };
  if (typeof s.quick === 'string') push({ kind: 'quick', text: s.quick });
}

/** In the preview, the page around it says when. */
export function keepPlace(): void {
  const hot = window.claude?.hot;
  if (!hot?.snapshot || !hot.ready) return;
  hot.snapshot(spot);
  hot.ready(back);
}
