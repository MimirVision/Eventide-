/** People drift when you do not see them. Each one is a boat; the further right, the longer it has been. */
import { useState } from 'preact/hooks';
import { many, relativeDay } from '../core/locale.ts';
import { contacts, suggestFriends, type Contact } from '../core/people.ts';
import { plainTitle } from '../core/store.ts';
import { Chip } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { primeKeyboard } from '../ui/keyboard.ts';
import { clamp } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { names, now, push, set, settings, store, today } from '../state.ts';

const every = (d: number) => (d < 14 ? `every ${d} days` : d < 60 ? `every ${Math.round(d / 7)} weeks` : `every ${Math.round(d / 30)} months`);
const STEPS = [7, 14, 21, 30, 45, 60, 90, 120, 180, 365];

export function People({ n, leaving }: { n: number; leaving?: boolean }) {
  void store.version.value;
  const s = settings.value;
  const list = contacts(store, s.friends, today.value, now.value);
  const ideas = suggestFriends(store, s.friends, today.value);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const add = (x: string) => {
    const v = x.trim();
    if (v && !s.friends.some((f) => f.name.toLowerCase() === v.toLowerCase())) set({ friends: [...s.friends, { name: v, every: 30 }] });
    setName('');
  };
  const change = (who: string, p: { every?: number } | null) => set({ friends: p ? s.friends.map((f) => (f.name === who ? { ...f, ...p } : f)) : s.friends.filter((f) => f.name !== who) });
  return (
    <Sheet n={n} leaving={leaving} title="People" class="people" tall>
      <p class="sub">Worked out from names in your events. Nothing leaves this device.</p>
      <ul class="boats">
        {list.map((c) => (
          <Boat key={c.name} c={c} open={open === c.name} toggle={() => setOpen(open === c.name ? null : c.name)} change={(p) => change(c.name, p)} />
        ))}
      </ul>
      <form class="addtodo" onSubmit={(e) => { e.preventDefault(); add(name); }}>
        <Icon name="user-plus" size={18} />
        <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Add someone by name" aria-label="Add someone by name" autocomplete="off" enterkeyhint="done" />
        {name.trim() && <button class="chip on">Add</button>}
      </form>
      {ideas.length > 0 && (
        <div class="wrapchips">
          {ideas.map((x) => <Chip key={x} icon="plus" onClick={() => add(x)}>{x}</Chip>)}
        </div>
      )}
    </Sheet>
  );
}

function Boat({ c, open, toggle, change }: { c: Contact; open: boolean; toggle: () => void; change: (p: { every?: number } | null) => void }) {
  const n = names.value;
  const t = today.value;
  const at = clamp(c.drift / 2, 0, 1);
  const late = c.drift > 1 && !c.next;
  const say = c.next
    ? `${relativeDay(c.next.day, t)}${c.next.day === t && !c.next.allDay ? ` at ${n.time(c.next.startMin)}` : ''}: ${plainTitle(c.next.ev.title)}`
    : c.last
      ? `Last seen ${relativeDay(c.last.day, t).toLowerCase()}`
      : 'Not in your calendar yet';
  return (
    <li class={`boat${late ? ' late' : ''}${open ? ' open' : ''}`}>
      <button class="bmain" onClick={toggle} aria-expanded={open}>
        <span class="bname">
          <b>{c.name}</b>
          <em>{say}</em>
        </span>
        <span class="bsea" aria-hidden="true">
          <svg width="112" height="34" viewBox="0 0 112 34">
            <path d="M2 27q5-5 10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".38" />
            <circle cx="68" cy="23" r="3.500" fill="currentColor" opacity=".55" />
          </svg>
          <span style={`left:${(at * 88).toFixed(0)}px`}><Icon name="sailboat" size={25} /></span>
        </span>
      </button>
      {open && (
        <div class="bmore">
          <label class="line">
            <span>I want to see {c.name}</span>
            <select value={c.every} aria-label={`How often to see ${c.name}`} onChange={(e) => change({ every: Number(e.currentTarget.value) })}>
              {[...new Set([...STEPS, c.every])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{every(d)}</option>)}
            </select>
          </label>
          <p>
            {c.count ? many(c.count, 'time') : 'Not once'} in the past year
            {c.last && <>, last {plainTitle(c.last.ev.title).toLowerCase() === c.name.toLowerCase() ? '' : `“${plainTitle(c.last.ev.title)}” `}on {n.dayMonth(c.last.day, 'short')}</>}.
          </p>
          <div class="wrapchips">
            <button class="chip on" onClick={() => { primeKeyboard(); push({ kind: 'quick', text: `Coffee with ${c.name} ` }); }}><Icon name="plus" size={14} />Plan something</button>
            <button class="chip" onClick={() => push({ kind: 'search', text: c.name })}>See all</button>
            <button class="chip" onClick={() => change(null)}>Remove</button>
          </div>
        </div>
      )}
    </li>
  );
}
