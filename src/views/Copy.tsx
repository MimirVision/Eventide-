/** An event for another calendar as well: for the family, or as taken at work. */
import { useState } from 'preact/hooks';
import { plainTitle } from '../core/store.ts';
import { within } from '../core/locale.ts';
import { store, copyTo, duplicateOcc, pop, set, settings, writable } from '../state.ts';
import type { Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { Seg } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { whenText } from './actions.ts';

/** Where a copy could go. */
const places = (o: Occ) => writable.value.filter((c) => c.id !== o.ev.calId);

export function CopySheet({ n, leaving, occ }: { n: number; leaving?: boolean; occ: Occ }) {
  const { busy, as } = settings.value.copy;
  const [all, setAll] = useState(false);
  const o = store.current(occ) ?? occ;
  const there = new Set(store.twins(o).map((x) => x.ev.calId));
  const word = as.trim() || tr`Busy`;
  return (
    <Sheet n={n} leaving={leaving} title={tr`Copy to`} class="copysheet">
      <p class="sub"><b>{plainTitle(o.ev.title)}</b>, {within(whenText(o, true))}</p>
      <div class="copyhow">
        <Seg label={tr`What the others see`} value={busy ? 'busy' : 'what'} options={[['what', tr`What it is`], ['busy', tr`Only that I’m busy`]]} onChange={(v) => set({ copy: { busy: v === 'busy', as } })} />
        {o.repeats && <Seg label={tr`Which dates`} value={all ? 'all' : 'one'} options={[['one', tr`This date`], ['all', tr`Every date`]]} onChange={(v) => setAll(v === 'all')} />}
      </div>
      {busy && (
        <div class="group">
          <label class="line text"><span>{tr`It says`}</span><input value={as} placeholder={tr`Busy`} aria-label={tr`What it says there`} maxLength={60} onInput={(e) => set({ copy: { busy, as: e.currentTarget.value } })} /></label>
        </div>
      )}
      <ul class="rows">
        {places(o).map((c) => (
          <li key={c.id}>
            <button disabled={there.has(c.id)} onClick={() => { pop(n); copyTo(o, c.id, o.repeats && all, busy ? word : null); }}>
              <s class="dot" style={`--c:${c.color}`} />
              <span>{c.name}</span>
              <em>{there.has(c.id) ? tr`already there` : c.shared ? (c.owner ? tr`shared with ${c.owner}` : tr`shared`) : ''}</em>
              {!there.has(c.id) && <Icon name="plus" size={15} />}
            </button>
          </li>
        ))}
      </ul>
      <p class="fine">{busy ? tr`Only the time goes along.` : tr`Title, time and place go along. Notes, links and guests stay here.`} {tr`The copy stands by itself: if this one moves, move that one too.`}</p>
      <button class="linkish" onClick={() => { pop(n); duplicateOcc(o); }}>{tr`Change it before saving`}</button>
    </Sheet>
  );
}
