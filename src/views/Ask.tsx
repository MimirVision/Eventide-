/** Questions that have to be answered before something is done. */
import { useEffect } from 'preact/hooks';
import type { Scope } from '../core/types.ts';
import { Icon } from '../ui/Icon.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { tr } from '../core/words.ts';
import { pop, type Question } from '../state.ts';

/** Closed without an answer, in whichever way, it is the one that changes nothing. */
function useSilence(leaving: boolean | undefined, silent: () => void): void {
  useEffect(() => {
    if (leaving) silent();
  }, [leaving]);
}

/** One of a series: which of them is meant? */
export function ScopeSheet({ n, leaving, verb, rhythm, pick }: { n: number; leaving?: boolean; verb: string; rhythm?: boolean; pick: (s: Scope | null) => void }) {
  const done = (s: Scope) => {
    pick(s);
    pop(n);
  };
  useSilence(leaving, () => pick(null));
  return (
    <Sheet n={n} leaving={leaving} title={verb} class="scope">
      <p>{rhythm ? tr`You changed how it repeats.` : tr`This event repeats.`}</p>
      {!rhythm && <button class="choice" onClick={() => done('this')}>{tr`Only this one`}</button>}
      <button class="choice" onClick={() => done('future')}>{tr`This one and all after it`}</button>
      <button class="choice" onClick={() => done('all')}>{tr`All of them, past ones too`}</button>
    </Sheet>
  );
}

export function AskSheet({ n, leaving, title, text, yes, no, danger, pick }: { n: number; leaving?: boolean; pick: (yes: boolean) => void } & Question) {
  const done = (x: boolean) => {
    pick(x);
    pop(n);
  };
  useSilence(leaving, () => pick(false));
  return (
    <Sheet n={n} leaving={leaving} title={title} class="ask">
      <p>{text}</p>
      <button class={danger ? 'danger wide' : 'primary'} onClick={() => done(true)}>
        {danger && <Icon name="trash" size={18} />}
        {yes}
      </button>
      <button class="choice" onClick={() => done(false)}>{no}</button>
    </Sheet>
  );
}
