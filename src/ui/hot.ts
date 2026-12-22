/** The preview can be replaced by a newer version while somebody has it open. This puts them back where they were. */
import { focus, goTo, layers, openedDay, push, view, type View } from '../state.ts';

/** What is being typed in the quick entry. */
export const draft = { text: '' };

interface Spot {
  view: View;
  day: number;
  open: number | null;
  quick: string | null;
}

export function keepPlace(): void {
  const hot = window.claude?.hot;
  if (!hot?.snapshot || !hot.ready) return;
  hot.snapshot((): Spot => ({
    view: view.peek(),
    day: focus.peek(),
    open: openedDay.peek()?.day ?? null,
    quick: layers.peek().some((l) => l.kind === 'quick' && !l.leaving) ? draft.text : null,
  }));
  hot.ready((s?: Partial<Spot>) => {
    if (typeof s?.day !== 'number') return;
    if (s.view) view.value = s.view;
    goTo(s.day, false);
    if (typeof s.open === 'number') openedDay.value = { day: s.open, from: null, num: null };
    if (typeof s.quick === 'string') push({ kind: 'quick', text: s.quick });
  });
}
