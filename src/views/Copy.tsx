/** An event for another calendar as well: for the family, or as taken at work. */
import { useState } from 'preact/hooks';
import { plainTitle } from '../core/store.ts';
import { store, copyTo, duplicateOcc, pop, set, settings, writable } from '../state.ts';
import type { Occ } from '../core/types.ts';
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
  const word = as.trim() || 'Busy';
  return (
    <Sheet n={n} leaving={leaving} title="Copy to" class="copysheet">
      <p class="sub"><b>{plainTitle(o.ev.title)}</b>, {whenText(o, true)}</p>
      <div class="copyhow">
        <Seg label="What the others see" value={busy ? 'busy' : 'what'} options={[['what', 'What it is'], ['busy', 'Only that I’m busy']]} onChange={(v) => set({ copy: { busy: v === 'busy', as } })} />
        {o.repeats && <Seg label="Which dates" value={all ? 'all' : 'one'} options={[['one', 'This date'], ['all', 'Every date']]} onChange={(v) => setAll(v === 'all')} />}
      </div>
      {busy && (
        <div class="group">
          <label class="line text"><span>It says</span><input value={as} placeholder="Busy" aria-label="What it says there" maxLength={60} onInput={(e) => set({ copy: { busy, as: e.currentTarget.value } })} /></label>
        </div>
      )}
      <ul class="rows">
        {places(o).map((c) => (
          <li key={c.id}>
            <button disabled={there.has(c.id)} onClick={() => { pop(n); copyTo(o, c.id, o.repeats && all, busy ? word : null); }}>
              <s class="dot" style={`--c:${c.color}`} />
              <span>{c.name}</span>
              <em>{there.has(c.id) ? 'already there' : c.shared ? (c.owner ? `shared with ${c.owner}` : 'shared') : ''}</em>
              {!there.has(c.id) && <Icon name="plus" size={15} />}
            </button>
          </li>
        ))}
      </ul>
      <p class="fine">{busy ? 'Only the time goes along.' : 'Title, time and place go along. Notes, links and guests stay here.'} The copy stands by itself: if this one moves, move that one too.</p>
      <button class="linkish" onClick={() => { pop(n); duplicateOcc(o); }}>Change it before saving</button>
    </Sheet>
  );
}
