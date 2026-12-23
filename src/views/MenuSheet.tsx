/** Calendars first, then the rest of the house. */
import { useState } from 'preact/hooks';
import { toHex } from '../core/color.ts';
import { many, relativeDay } from '../core/locale.ts';
import { contacts } from '../core/people.ts';
import { tr } from '../core/words.ts';
import { account, links, remote, stuck, sync } from '../data/account.ts';
import { bin, fresh, told } from '../data/journal.ts';
import { COLORS, dress, freshColor, lock, newCalendar, removeCalendar } from '../data/library.ts';
import { Chip, Toggle } from '../ui/bits.tsx';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { mode, now, palette, pop, push, say, set, settings, inUse, store, today, toggleCalendar, useSet, writable, defaultCalendar, type Layer } from '../state.ts';

/** "2 min ago", refreshed with the clock. */
export const ago = (t: number): string => {
  const m = Math.round((now.value - t) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : relativeDay(Math.floor(t / 86_400_000), Math.floor(now.value / 86_400_000)).toLowerCase();
};

/** One missed answer is nothing to worry about, an hour of them is. */
const silent = (id: string): string => {
  const l = links.value[id];
  return l?.mute && now.value - l.read > 3_600_000 ? `the link does not answer, last read ${ago(l.read)}` : '';
};

const sentence = (parts: string[]) => {
  const s = parts.filter(Boolean).join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export function SyncLine() {
  const s = sync.value;
  const wait = s.waiting ? `${many(s.waiting, 'change')} waiting` : '';
  const text =
    s.phase === 'signin' ? 'Apple wants you to sign in again'
      : s.phase === 'offline' ? [s.note || 'Offline', wait || (s.last ? `last checked ${ago(s.last)}` : '')].filter(Boolean).join(', ')
        : s.phase === 'problem' ? s.note || 'Could not reach iCloud'
          : s.phase === 'working' ? s.note || 'Checking iCloud'
            : s.last ? `Up to date, ${ago(s.last)}` : 'Connected';
  const icon: IconName = s.phase === 'signin' || s.phase === 'problem' ? 'cloud-x' : s.phase === 'offline' ? 'cloud-slash' : s.phase === 'working' ? 'cloud-arrow-up' : 'cloud-check';
  return (
    <div class="syncline">
      <button onClick={() => push({ kind: 'connect' })}>
        <Icon name={icon} size={21} />
        <span>
          <b>iCloud</b>
          <em>{text}</em>
        </span>
      </button>
      <button class={`round${s.phase === 'working' ? ' spin' : ''}`} onClick={() => void remote.now?.(true)} aria-label="Check iCloud now">
        <Icon name="arrows-clockwise" size={19} />
      </button>
    </div>
  );
}

/** Edits the server turned down, with the two ways out. */
export function Stuck() {
  if (!stuck.value.length) return null;
  return (
    <ul class="stuck">
      {stuck.value.map((s) => (
        <li key={s.key} class="callout">
          <p>{s.why}. Your version is still on this device.</p>
          <div>
            <button class="primary small" onClick={() => remote.retry?.(s.key)}>Try again</button>
            <button class="linkish" onClick={() => remote.putBack?.(s.key)}>Discard my change</button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Some of the calendars together under a name: work, or what concerns the family. */
function Sets() {
  const [naming, setNaming] = useState<string | null>(null);
  const cals = store.calendars.value;
  const { sets, hidden, set: last } = settings.value;
  if (cals.length < 2 || (cals.length < 3 && !sets.length)) return null;
  const shown = cals.filter((c) => !hidden.includes(c.id)).map((c) => c.id);
  const cur = inUse.value;
  const was = !cur && shown.length < cals.length && sets.find((s) => s.id === last);
  const save = () => {
    const name = naming!.trim();
    if (name) {
      const s = { id: Date.now().toString(36), name, cals: shown };
      set({ sets: [...sets.filter((x) => x.name.toLowerCase() !== name.toLowerCase()), s], set: s.id });
    }
    setNaming(null);
  };
  return (
    <div class="sets">
      <div class="wrapchips" role="group" aria-label="Sets of calendars">
        <Chip on={shown.length === cals.length && !cur} onClick={() => useSet(null)}>All</Chip>
        {sets.map((s) => <Chip key={s.id} on={cur?.id === s.id} onClick={() => useSet(s)}>{s.name}</Chip>)}
        {naming === null && !cur && <Chip icon="plus" onClick={() => setNaming('')}>Set</Chip>}
      </div>
      {naming !== null && (
        <form class="setname" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input ref={(x) => x?.focus()} value={naming} onInput={(e) => setNaming(e.currentTarget.value)} onBlur={() => !naming.trim() && setNaming(null)} placeholder={shown.length < cals.length ? `Name the ${many(shown.length, 'calendar')} ticked below` : 'Name it, then untick what is not in it'} aria-label="Name of the set" maxLength={24} autocomplete="off" />
          {naming.trim() && <button class="primary small">Save</button>}
        </form>
      )}
      {was && naming === null && <button class="setact" onClick={() => set({ sets: sets.map((s) => (s.id === was.id ? { ...s, cals: shown } : s)) })}>Make {was.name} look like this</button>}
      {cur && <button class="setact" onClick={() => { const { value: s } = settings; set({ sets: s.sets.filter((x) => x.id !== cur.id), set: null }); say(`${cur.name} is no longer a set`, { label: 'Undo', run: () => set({ sets: s.sets, set: s.set }) }); }}>Remove the set {cur.name}</button>}
    </div>
  );
}

export function MenuSheet({ n, leaving }: { n: number; leaving?: boolean }) {
  const cals = store.calendars.value;
  const hidden = settings.value.hidden;
  const drifting = contacts(store, settings.value.friends, today.value, now.value).filter((c) => c.drift > 1 && !c.next);
  const p = palette.value;
  // Themes are tried on against the app itself, so this sheet steps aside.
  const go = (l: Layer) => {
    if (l.kind === 'themes') pop(n);
    push(l);
  };
  const [naming, setNaming] = useState<string | null>(null);
  const row = (icon: IconName, title: string, detail: preact.ComponentChildren, l: Layer) => (
    <li>
      <button onClick={() => go(l)}>
        <Icon name={icon} size={21} />
        <span>{title}</span>
        <em>{detail}</em>
        <Icon name="caret-right" size={14} />
      </button>
    </li>
  );
  return (
    <Sheet n={n} leaving={leaving} title="Calendars" class="menusheet">
      {mode.value === 'sample' ? (
        <div class="callout">
          <p>You are looking at a made-up household. Bring in your own calendar when you want to see how it feels.</p>
          <button class="primary small" onClick={() => go({ kind: 'connect' })}>Use my calendar</button>
        </div>
      ) : (
        account.value && <SyncLine />
      )}
      <Stuck />
      <Sets />
      <ul class="cals">
        {cals.map((c) => {
          const on = !hidden.includes(c.id);
          return (
            <li key={c.id}>
              <label>
                <span class={`box${on ? ' on' : ''}`} style={`--c:${c.color}`}>
                  <input type="checkbox" checked={on} onChange={() => toggleCalendar(c.id)} aria-label={`Show ${c.name}`} />
                  <Icon name="check" size={15} />
                </span>
                <span class="cname">
                  <b>{c.name}</b>
                  <em>{sentence([c.shared ? (c.owner ? `shared with ${c.owner}` : 'shared') : '', c.source === 'feed' ? silent(c.id) || 'subscribed' : c.locked ? tr`only looked at from here` : c.readOnly ? 'view only' : '', c.id === defaultCalendar.value?.id ? 'new events go here' : ''])}</em>
                </span>
              </label>
              <button class="round" onClick={() => go({ kind: 'calendar', id: c.id })} aria-label={`Options for ${c.name}`}>
                <Icon name="dots-three" size={22} />
              </button>
            </li>
          );
        })}
        {mode.value !== 'sample' && (
          <>
            <li class="addcal">
              <button onClick={() => go({ kind: 'connect' })}>
                <span class="box plus"><Icon name="cloud-arrow-up" size={16} /></span>
                Connect or import
              </button>
            </li>
            <li class="addcal">
              {naming === null ? (
                <button onClick={() => setNaming('')}>
                  <span class="box plus"><Icon name="plus" size={15} /></span>
                  New calendar, on this device only
                </button>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); if (naming.trim()) void newCalendar(naming.trim(), freshColor()); setNaming(null); }}>
                  <span class="box plus"><Icon name="plus" size={15} /></span>
                  <input ref={(x) => x?.focus()} value={naming} onInput={(e) => setNaming(e.currentTarget.value)} onBlur={() => !naming.trim() && setNaming(null)} placeholder="Name it" aria-label="Name of the calendar" />
                  {naming.trim() && <button class="primary small">Add</button>}
                </form>
              )}
            </li>
          </>
        )}
      </ul>
      <ul class="rows">
        {row('bell', 'What’s new', fresh.value.length ? <b class="count">{fresh.value.length}</b> : '', { kind: 'news' })}
        {bin.value.length > 0 && row('trash', 'Recently deleted', String(bin.value.length), { kind: 'bin' })}
        {row('users', 'People', drifting.length ? `${drifting[0].name}${drifting.length > 1 ? ` and ${drifting.length - 1} more` : ''} drifting` : '', { kind: 'people' })}
        {row('clipboard-text', 'Free times', '', { kind: 'free', from: today.value })}
        {row('palette', 'Themes', <span class="ramp">{p.days.map((c, i) => <s key={i} style={`background:${toHex(c)}`} />)}<s style={`background:${toHex(p.today)}`} /></span>, { kind: 'themes' })}
        {row('gear-six', 'Settings', '', { kind: 'settings' })}
      </ul>
    </Sheet>
  );
}

export function CalendarSheet({ n, leaving, id }: { n: number; leaving?: boolean; id: string }) {
  const c = store.calendar(id);
  const [sure, setSure] = useState(false);
  if (!c) return <Sheet n={n} leaving={leaving} title="Removed">{null}</Sheet>;
  const s = settings.value;
  const count = store.resources().filter((r) => r.calId === id).length;
  const own = c.source === 'local' || c.source === 'feed';
  return (
    <Sheet n={n} leaving={leaving} title="Calendar" class="calsheet">
      <input class="bigname" value={c.name} aria-label="Name" onChange={(e) => dress(id, { name: e.currentTarget.value.trim() || c.name })} />
      <p class="sub">
        {[c.shared ? (c.owner ? `Shared with ${c.owner}.` : 'Shared.') : '', `${many(count, 'entry', 'entries')}.`, c.readOnly && !c.locked ? 'You can look, not change.' : '', silent(id) ? `${sentence([silent(id)])}.` : links.value[id] ? `Last read ${ago(links.value[id].read)}.` : ''].filter(Boolean).join(' ')}
      </p>
      <div class="swatches" role="radiogroup" aria-label="Colour">
        {[...new Set([...COLORS, c.color])].map((x) => (
          <button key={x} role="radio" aria-checked={x === c.color} aria-label={x} style={`--c:${x}`} onClick={() => dress(id, { color: x })}>
            <Icon name="check" size={18} />
          </button>
        ))}
      </div>
      {c.source === 'icloud' && <p class="fine">Name and colour change here only. In Apple Calendar they stay as they are.</p>}
      <div class="group">
        <label class="line">
          <span>Show</span>
          <Toggle on={!s.hidden.includes(id)} onChange={() => toggleCalendar(id)} label="Show this calendar" />
        </label>
        {writable.value.some((x) => x.id === id) && (
          <label class="line">
            <span>New events go here</span>
            <Toggle on={defaultCalendar.value?.id === id} onChange={(v) => set({ defaultCal: v ? id : null })} label="Use for new events" />
          </label>
        )}
        {(!c.readOnly || c.locked) && (
          <label class="line">
            <span>{tr`Only look`}<em>{tr`nothing in it can be changed from this device`}</em></span>
            <Toggle on={!!c.locked} onChange={(v) => lock([id], v)} label={tr`Only look at this calendar`} />
          </label>
        )}
        {(c.shared || c.source === 'icloud' || c.source === 'feed') && (
          <label class="line">
            <span>Changes count as news<em>those made elsewhere</em></span>
            <Toggle on={told(c)} onChange={(v) => set({ told: { ...s.told, [id]: v } })} label="Tell changes in this calendar" />
          </label>
        )}
      </div>
      {own && mode.value !== 'sample' && (
        <button class="danger wide" onClick={() => {
          if (!sure) return setSure(true);
          pop(n);
          void removeCalendar(id).then(() => say(`${c.name} removed`));
        }}>
          <Icon name="trash" size={18} />
          {sure ? `Yes, remove it and its ${many(count, 'entry', 'entries')}` : c.source === 'feed' ? 'Unsubscribe' : 'Remove from this device'}
        </button>
      )}
    </Sheet>
  );
}
