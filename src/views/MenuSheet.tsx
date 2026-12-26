/** Calendars first, then the rest of the house. */
import { useState } from 'preact/hooks';
import { toHex } from '../core/color.ts';
import { many, relativeDay } from '../core/locale.ts';
import { contacts } from '../core/people.ts';
import { heard, tr } from '../core/words.ts';
import { account, alone, behind, links, remote, stuck, sync } from '../data/account.ts';
import { known, together } from '../data/bag.ts';
import { on } from '../data/bell.ts';
import { bin, told, unread } from '../data/journal.ts';
import { COLORS, discard, dress, freshColor, lock, newCalendar } from '../data/library.ts';
import { Chip, Toggle } from '../ui/bits.tsx';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { wide } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { bellState, hush } from './Notify.tsx';
import { heading, print } from './Print.tsx';
import { mode, now, palette, pop, PREVIEW, push, say, set, settings, inUse, store, today, toggleCalendar, useSet, writable, defaultCalendar, type Layer } from '../state.ts';

/** "2 min ago", refreshed with the clock. */
export const ago = (t: number): string => {
  const m = Math.round((now.value - t) / 60_000);
  const s = m < 1 ? tr`just now` : m < 60 ? tr`${tr`${m} min`} ago` : m < 1440 ? tr`${tr`${Math.round(m / 60)} h`} ago` : relativeDay(Math.floor(t / 86_400_000), Math.floor(now.value / 86_400_000));
  return s.charAt(0).toLowerCase() + s.slice(1);
};

/** One missed answer is nothing to worry about, an hour of them is. */
const silent = (id: string): string => {
  const l = links.value[id];
  return l?.mute && now.value - l.read > 3_600_000 ? tr`the link does not answer, last read ${ago(l.read)}` : '';
};

const sentence = (parts: string[]) => {
  const s = parts.filter(Boolean).join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export function SyncLine() {
  const s = sync.value;
  const wait = s.waiting ? tr`${many(s.waiting, 'change')} waiting` : '';
  const text =
    s.phase === 'signin' ? tr`Apple wants you to sign in again`
      : s.phase === 'offline' ? [heard(s.note) || tr`Offline`, wait || (s.last ? tr`last checked ${ago(s.last)}` : '')].filter(Boolean).join(', ')
        : s.phase === 'problem' ? heard(s.note) || tr`Could not reach iCloud`
          : s.phase === 'working' ? heard(s.note) || tr`Checking iCloud`
            : s.last && known.value.on && behind.value ? tr`Up to date, but links and settings do not go along`
              : s.last ? tr`Up to date, ${ago(s.last)}` : tr`Connected`;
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
      <button class={`round${s.phase === 'working' ? ' spin' : ''}`} onClick={() => void remote.now?.(true)} aria-label={tr`Check iCloud now`}>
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
          <p>{heard(s.why)}. {tr`Your version is still on this device.`}</p>
          <div>
            <button class="primary small" onClick={() => remote.retry?.(s.key)}>{tr`Try again`}</button>
            <button class="linkish" onClick={() => remote.putBack?.(s.key)}>{tr`Discard my change`}</button>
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
      <div class="wrapchips" role="group" aria-label={tr`Sets of calendars`}>
        <Chip on={shown.length === cals.length && !cur} onClick={() => useSet(null)}>{tr`All`}</Chip>
        {sets.map((s) => <Chip key={s.id} on={cur?.id === s.id} onClick={() => useSet(s)}>{s.name}</Chip>)}
        {naming === null && !cur && <Chip icon="plus" onClick={() => setNaming('')}>{tr`Set¦of calendars`}</Chip>}
      </div>
      {naming !== null && (
        <form class="setname" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input ref={(x) => x?.focus()} value={naming} onInput={(e) => setNaming(e.currentTarget.value)} onBlur={() => !naming.trim() && setNaming(null)} placeholder={shown.length < cals.length ? tr`Name the ${many(shown.length, 'calendar')} ticked below` : tr`Name it, then untick what is not in it`} aria-label={tr`Name of the set`} maxLength={24} autocomplete="off" />
          {naming.trim() && <button class="primary small">{tr`Save`}</button>}
        </form>
      )}
      {was && naming === null && <button class="setact" onClick={() => set({ sets: sets.map((s) => (s.id === was.id ? { ...s, cals: shown } : s)) })}>{tr`Make ${was.name} look like this`}</button>}
      {cur && <button class="setact" onClick={() => { const { value: s } = settings; set({ sets: s.sets.filter((x) => x.id !== cur.id), set: null }); say(tr`${cur.name} is no longer a set`, { label: tr`Undo`, run: () => set({ sets: s.sets, set: s.set }) }); }}>{tr`Remove the set ${cur.name}`}</button>}
    </div>
  );
}

/** They are in no calendar at Apple's: its own app works them out from the contacts, too. */
function WantBirthdays() {
  const [busy, setBusy] = useState(false);
  const go = () => {
    setBusy(true);
    remote.birthdays!()
      .then((n) => say(n ? tr`${many(n, 'birthday')} from your contacts` : tr`There are no birthdays in your contacts`, undefined, 5000), (e: Error) => say(heard(e.message), undefined, 6500))
      .finally(() => setBusy(false));
  };
  return (
    <li class="addcal">
      <button onClick={go} disabled={busy}>
        <span class="box plus"><Icon name="cake-fill" size={16} /></span>
        {busy ? tr`Reading your contacts…` : tr`Birthdays from your contacts`}
      </button>
    </li>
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
  const row = (icon: IconName, title: string, detail: preact.ComponentChildren, l: Layer | (() => void)) => (
    <li>
      <button onClick={() => (typeof l === 'function' ? l() : go(l))}>
        <Icon name={icon} size={21} />
        <span>{title}</span>
        <em>{detail}</em>
        <Icon name="caret-right" size={14} />
      </button>
    </li>
  );
  return (
    <Sheet n={n} leaving={leaving} title={tr`Calendars`} class="menusheet">
      <div class="cols">
        <div>
          {mode.value === 'sample' ? (
            <div class="callout">
              <p>{tr`You are looking at a made-up household. Bring in your own calendar when you want to see how it feels.`}</p>
              <button class="primary small" onClick={() => go({ kind: 'connect' })}>{tr`Use my calendar`}</button>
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
                      <input type="checkbox" checked={on} onChange={() => toggleCalendar(c.id)} aria-label={tr`Show ${c.name}`} />
                      <Icon name="check" size={15} />
                    </span>
                    <span class="cname">
                      <b>{c.name}</b>
                      <em>{sentence([c.shared ? (c.owner ? tr`shared with ${c.owner}` : tr`shared`) : '', alone.value.includes(c.id) ? tr`only on this device, too large for the others` : c.source === 'birthdays' ? tr`from your contacts` : c.source === 'feed' ? silent(c.id) || tr`subscribed` : c.locked ? tr`only looked at from here` : c.readOnly ? tr`view only` : '', c.id === defaultCalendar.value?.id ? tr`new events go here` : ''])}</em>
                    </span>
                  </label>
                  <button class="round" onClick={() => go({ kind: 'calendar', id: c.id })} aria-label={tr`Options for ${c.name}`}>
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
                    {tr`Connect or import`}
                  </button>
                </li>
                {account.value && !cals.some((c) => c.source === 'birthdays') && <WantBirthdays />}
                <li class="addcal">
                  {naming === null ? (
                    <button onClick={() => setNaming('')}>
                      <span class="box plus"><Icon name="plus" size={15} /></span>
                      {together.value ? tr`New calendar, only in Eventide` : tr`New calendar, on this device only`}
                    </button>
                  ) : (
                    <form onSubmit={(e) => { e.preventDefault(); if (naming.trim()) void newCalendar(naming.trim(), freshColor()); setNaming(null); }}>
                      <span class="box plus"><Icon name="plus" size={15} /></span>
                      <input ref={(x) => x?.focus()} value={naming} onInput={(e) => setNaming(e.currentTarget.value)} onBlur={() => !naming.trim() && setNaming(null)} placeholder={tr`Name it`} aria-label={tr`Name of the calendar`} />
                      {naming.trim() && <button class="primary small">{tr`Add`}</button>}
                    </form>
                  )}
                </li>
              </>
            )}
          </ul>
        </div>
        <ul class="rows">
          {row('tray', tr`What’s new`, unread.value ? <b class="count">{unread.value}</b> : '', { kind: 'news' })}
          {bin.value.length > 0 && row('trash', tr`Recently deleted`, String(bin.value.length), { kind: 'bin' })}
          {row('users', tr`People`, drifting.length ? tr`a while since ${drifting.length > 1 ? tr`${drifting[0].name} and ${drifting.length - 1} more` : drifting[0].name}` : '', { kind: 'people' })}
          {row('clipboard-text', tr`Free times`, '', { kind: 'free', from: today.value })}
          {wide.value && !PREVIEW && row('printer', tr`Print`, heading(), print)}
          {row('bell', tr`Notifications`, bellState(), { kind: 'notify' })}
          {row('palette', tr`Appearance`, <span class="ramp">{p.days.map((c, i) => <s key={i} style={`background:${toHex(c)}`} />)}<s style={`background:${toHex(p.today)}`} /></span>, { kind: 'themes' })}
          {row('gear-six', tr`Settings`, '', { kind: 'settings' })}
        </ul>
      </div>
    </Sheet>
  );
}

export function CalendarSheet({ n, leaving, id }: { n: number; leaving?: boolean; id: string }) {
  const c = store.calendar(id);
  const [sure, setSure] = useState(false);
  if (!c) return <Sheet n={n} leaving={leaving} title={tr`Removed`}>{null}</Sheet>;
  const s = settings.value;
  const count = store.resources().filter((r) => r.calId === id).length;
  const own = c.source !== 'icloud';
  const everywhere = together.value && !alone.value.includes(id);
  return (
    <Sheet n={n} leaving={leaving} title={tr`Calendar`} class="calsheet">
      <input class="bigname" value={c.name} aria-label={tr`Name`} onChange={(e) => dress(id, { name: e.currentTarget.value.trim() || c.name })} />
      <p class="sub">
        {[c.shared ? (c.owner ? tr`Shared with ${c.owner}.` : tr`Shared.`) : '', `${many(count, 'entry', 'entries')}.`, c.readOnly && !c.locked ? tr`You can look, not change.` : '', silent(id) ? `${sentence([silent(id)])}.` : links.value[id] ? tr`Last read ${ago(links.value[id].read)}.` : ''].filter(Boolean).join(' ')}
      </p>
      <div class="swatches" role="radiogroup" aria-label={tr`Colour`}>
        {[...new Set([...COLORS, c.color])].map((x) => (
          <button key={x} role="radio" aria-checked={x === c.color} aria-label={x} style={`--c:${x}`} onClick={() => dress(id, { color: x })}>
            <Icon name="check" size={18} />
          </button>
        ))}
      </div>
      {c.source === 'icloud' && <p class="fine">{tr`Name and colour change in Eventide only. In Apple Calendar they stay as they are.`}</p>}
      <div class="group">
        <label class="line">
          <span>{tr`Show`}{together.value && <em>{tr`on this device`}</em>}</span>
          <Toggle on={!s.hidden.includes(id)} onChange={() => toggleCalendar(id)} label={tr`Show this calendar`} />
        </label>
        {writable.value.some((x) => x.id === id) && (
          <label class="line">
            <span>{tr`New events go here`}</span>
            <Toggle on={defaultCalendar.value?.id === id} onChange={(v) => set({ defaultCal: v ? id : null })} label={tr`Use for new events`} />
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
            <span>{tr`Changes count as news`}<em>{tr`those made elsewhere`}</em></span>
            <Toggle on={told(c)} onChange={(v) => set({ told: { ...s.told, [id]: v } })} label={tr`Tell changes in this calendar`} />
          </label>
        )}
        {on.value && c.source !== 'local' && (
          <label class="line">
            <span>{tr`Notifications`}<em>{c.source === 'birthdays' ? tr`with the day ahead, and as all-day events do` : tr`alerts, changes and invitations`}</em></span>
            <Toggle on={!s.quiet.includes(id)} onChange={(v) => hush(id, !v)} label={tr`Notifications from ${c.name}`} />
          </label>
        )}
      </div>
      {own && mode.value !== 'sample' && (
        <button class="danger wide" onClick={() => {
          if (!sure) return setSure(true);
          pop(n);
          void discard(id).then(() => say(tr`${c.name} removed`));
        }}>
          <Icon name="trash" size={18} />
          {sure ? (everywhere ? tr`Yes, remove it everywhere (${many(count, 'entry', 'entries')})` : tr`Yes, remove it and its ${many(count, 'entry', 'entries')}`) : c.source === 'feed' ? tr`Unsubscribe` : everywhere ? tr`Remove from all your devices` : tr`Remove from this device`}
        </button>
      )}
    </Sheet>
  );
}
