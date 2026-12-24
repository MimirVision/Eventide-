/** People drift when you do not see them. Each one is a boat; the further right, the longer it has been. */
import { useMemo, useState } from 'preact/hooks';
import { many, relativeDay } from '../core/locale.ts';
import { everySo } from '../core/nlp.ts';
import { contacts, lettersOf, suggestFamily, suggestFriends, type Contact } from '../core/people.ts';
import { plainTitle } from '../core/store.ts';
import { tr } from '../core/words.ts';
import { Chip, Toggle } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { primeKeyboard } from '../ui/keyboard.ts';
import { clamp } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { names, now, push, set, settings, store, today } from '../state.ts';

const every = (d: number) => (d >= 365 ? everySo(Math.round(d / 365), 'year') : d >= 60 ? everySo(Math.round(d / 30), 'month') : d < 14 && d % 7 ? everySo(d, 'day') : everySo(Math.round(d / 7), 'week'));
const STEPS = [7, 14, 21, 30, 45, 60, 90, 120, 180, 365];
const has = (list: string[], name: string) => list.some((x) => x.toLowerCase() === name.toLowerCase());

export function People({ n, leaving }: { n: number; leaving?: boolean }) {
  const s = settings.value;
  const list = contacts(store, s.friends, today.value, now.value);
  const ideas = suggestFriends(store, s.friends, today.value).filter((x) => !has(s.family, x));
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const add = (x: string) => {
    const v = x.trim();
    if (v && !has(s.friends.map((f) => f.name), v)) set({ friends: [...s.friends, { name: v, every: 30 }] });
    setName('');
  };
  const change = (who: string, p: { every?: number } | null) => set({ friends: p ? s.friends.map((f) => (f.name === who ? { ...f, ...p } : f)) : s.friends.filter((f) => f.name !== who) });
  return (
    <Sheet n={n} leaving={leaving} title={tr`People`} class="people" tall>
      <Home />
      <h3>{tr`Keep in touch`}</h3>
      <p class="sub">{tr`Worked out from names in your events. Nothing leaves this device.`}</p>
      <ul class="boats">
        {list.map((c) => (
          <Boat key={c.name} c={c} open={open === c.name} toggle={() => setOpen(open === c.name ? null : c.name)} change={(p) => change(c.name, p)} />
        ))}
      </ul>
      <form class="addtodo" onSubmit={(e) => { e.preventDefault(); add(name); }}>
        <Icon name="user-plus" size={18} />
        <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder={tr`Add someone by name`} aria-label={tr`Add someone by name`} autocomplete="off" enterkeyhint="done" />
        {name.trim() && <button class="chip on">{tr`Add`}</button>}
      </form>
      {ideas.length > 0 && (
        <div class="wrapchips">
          {ideas.map((x) => <Chip key={x} icon="plus" onClick={() => add(x)}>{x}</Chip>)}
        </div>
      )}
    </Sheet>
  );
}

/** Who lives here. Everybody has a letter, for the dot of what has their name in its title. */
function Home() {
  const { family, mark } = settings.value;
  const letters = lettersOf(family);
  const ideas = useMemo(() => suggestFamily(store, family, today.value), [family, store.version.value, today.value]);
  const [name, setName] = useState<string | null>(null);
  const add = (x: string) => {
    const v = x.trim();
    // The first name is given for its letter.
    if (v && !has(family, v)) set({ family: [...family, v], ...(!family.length && { mark: 'letter' }) });
    setName(null);
  };
  return (
    <section class="home">
      <h3>{tr`At home`}</h3>
      <p class="sub">{tr`With one of these names in its title, an event can have their letter on its dot. Only here, not in iCloud.`}</p>
      <div class="wrapchips">
        {family.map((f, i) => (
          <button key={f} class="chip on" aria-label={tr`${f}. Remove`} onClick={() => set({ family: family.filter((x) => x !== f) })}>
            <s class="dot who" aria-hidden="true"><b>{letters[i]}</b></s>
            {f}
            <Icon name="x" size={12} />
          </button>
        ))}
        {ideas.map((x) => <Chip key={x} icon="plus" onClick={() => add(x)}>{x}</Chip>)}
        {name === null && <Chip icon="plus" onClick={() => setName('')}>{tr`Another name`}</Chip>}
      </div>
      {name !== null && (
        <form class="addtodo" onSubmit={(e) => { e.preventDefault(); add(name); }}>
          <Icon name="user-plus" size={18} />
          <input ref={(x) => x?.focus()} value={name} onInput={(e) => setName(e.currentTarget.value)} onBlur={() => !name.trim() && setName(null)} placeholder={tr`Name`} aria-label={tr`Name of somebody at home`} autocomplete="off" enterkeyhint="done" />
          {name.trim() && <button class="chip on">{tr`Add`}</button>}
        </form>
      )}
      {family.length > 0 && <label class="line"><span>{tr`Letters on the dots`}</span><Toggle on={mark === 'letter'} label={tr`Letters on the dots`} onChange={(v) => set({ mark: v ? 'letter' : 'dot' })} /></label>}
    </section>
  );
}

function Boat({ c, open, toggle, change }: { c: Contact; open: boolean; toggle: () => void; change: (p: { every?: number } | null) => void }) {
  const n = names.value;
  const t = today.value;
  const at = clamp(c.drift / 2, 0, 1);
  const late = c.drift > 1 && !c.next;
  const say = c.next
    ? `${c.next.day === t && !c.next.allDay ? tr`${relativeDay(t, t)} at ${n.time(c.next.startMin)}` : relativeDay(c.next.day, t)}: ${plainTitle(c.next.ev.title)}`
    : c.last
      ? tr`Last seen ${relativeDay(c.last.day, t).toLowerCase()}`
      : tr`Not in your calendar yet`;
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
            <span>{tr`I want to see ${c.name}`}</span>
            <select value={c.every} aria-label={tr`How often to see ${c.name}`} onChange={(e) => change({ every: Number(e.currentTarget.value) })}>
              {[...new Set([...STEPS, c.every])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{every(d)}</option>)}
            </select>
          </label>
          <p>
            {tr`${c.count > 1 ? many(c.count, 'time') : c.count ? tr`Once` : tr`Not once`} in the past year`}
            {c.last && `, ${plainTitle(c.last.ev.title).toLowerCase() === c.name.toLowerCase() ? tr`last on ${n.dayMonth(c.last.day, 'short')}` : tr`last “${plainTitle(c.last.ev.title)}” on ${n.dayMonth(c.last.day, 'short')}`}`.replace(/\.$/, '')}.
          </p>
          <div class="wrapchips">
            <button class="chip on" onClick={() => { primeKeyboard(); push({ kind: 'quick', text: `${tr`Coffee with ${c.name}`} ` }); }}><Icon name="plus" size={14} />{tr`Plan something`}</button>
            <button class="chip" onClick={() => push({ kind: 'search', text: c.name })}>{tr`See all`}</button>
            <button class="chip" onClick={() => change(null)}>{tr`Remove`}</button>
          </div>
        </div>
      )}
    </li>
  );
}
