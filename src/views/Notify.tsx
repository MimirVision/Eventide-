/** Notifications: turning them on, and what they are about. */
import { useEffect, useState } from 'preact/hooks';
import type { Day } from '../core/cal.ts';
import { andList } from '../core/locale.ts';
import type { Wishes } from '../core/notify.ts';
import { plainTitle, todoState } from '../core/store.ts';
import { dueOf } from '../core/telling.ts';
import { utcToWall, wallDay, wallMinutes } from '../core/tz.ts';
import type { Calendar } from '../core/types.ts';
import { heard, tr } from '../core/words.ts';
import { able, on, refresh, standing, test, turnOff, turnOn, type Able } from '../data/bell.ts';
import { Field, Toggle } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { names, now, push, say, set, settings, store, today, zone } from '../state.ts';
import { alarmText } from './actions.ts';
import { ago } from './MenuSheet.tsx';

const apple = () => /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const WHY: Record<Exclude<Able, 'yes'>, () => string> = {
  preview: () => tr`Only the installed app can do this. Here you can see what there is to choose from.`,
  home: () => tr`The iPhone only allows this for apps on the Home Screen. Tap Share, then Add to Home Screen, and open Eventide from there.`,
  old: () => (apple() ? tr`This needs iOS 16.4 or newer.` : tr`This browser cannot receive notifications.`),
  refused: () => (apple() ? tr`Notifications are switched off for Eventide. Turn them on in the iPhone’s Settings, under Notifications, Eventide, and come back here.` : tr`Notifications are switched off for this page. Allow them in the settings of the browser, and come back here.`),
  account: () => tr`Connect iCloud first. Then your server has something to look at.`,
  server: () => tr`Your server cannot send notifications. It may be an older version.`,
};

/** What a notification looks like, with something that is really coming up. */
function Notice({ title, text, at }: { title: string; text: string; at: string }) {
  return (
    <div class="notice">
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <path fill="#ffe3b5" d="M0 0h40v40H0z" /><circle cx="20" cy="18.500" r="9.200" fill="#fa7959" />
        <path fill="#96cac2" d="M0 20q10-2 20 .6t20-.8V40H0z" /><path fill="#5f9499" d="M0 25q10 1 20 .6t20-1V40H0z" /><path fill="#2f5f6f" d="M0 30q10-.5 20-2.200t20 2.200V40H0z" /><path fill="#072f46" d="M0 32.600q10 2 20 2t20 .8V40H0z" />
      </svg>
      <div>
        <p><b>{title}</b><em>{at}</em></p>
        <p>{text}</p>
      </div>
    </div>
  );
}

function Example() {
  const o = store.range(today.value, today.value + 60).find((x) => !x.allDay && x.start > now.value && x.ev.status !== 'cancelled' && todoState(x.ev.title) !== 'done');
  if (!o) return null;
  const [place] = o.ev.place.split('\n');
  return <Notice title={plainTitle(o.ev.title)} text={[dueOf(o, names.value, o.day), place].filter(Boolean).join('\n')} at={tr`now¦just arrived`} />;
}

/** What rings next, by what the server has worked out. */
function Next() {
  const next = standing.value?.next;
  if (!next || next.at < now.value) return null;
  const wall = utcToWall(zone.value, next.at);
  const day: Day = wallDay(wall);
  const n = names.value;
  return (
    <p class="sub">
      {tr`Next: ${next.title}, ${`${day === today.value ? '' : `${n.date(day, today.value)} `}${n.time(wallMinutes(wall))}`}.`}
    </p>
  );
}

const keeps = () => tr`For this your server keeps more than otherwise: your sign-in to iCloud, the events to come, and where to send. All of it is encrypted, and deleted when you turn notifications off or sign out.`;

export function NotifySheet({ n, leaving }: { n: number; leaving?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const s = settings.value;
  const w = s.notify;
  const live = on.value;
  const why = able.value === 'yes' ? '' : WHY[able.value]();
  const st = standing.value;
  const wish = (p: Partial<Wishes>) => set({ notify: { ...w, ...p } });
  useEffect(() => {
    if (!live) return;
    void refresh();
    const t = setInterval(() => void (document.visibilityState === 'visible' && refresh()), st?.reading ? 2500 : 30_000);
    return () => clearInterval(t);
  }, [live, st?.reading]);
  /** Said out loud where it was asked for. */
  const attempt = async (what: () => Promise<unknown>) => {
    setBusy(true);
    setNote('');
    try {
      await what();
    } catch (e) {
      setNote(e instanceof Error && e.message ? heard(e.message) : tr`That did not work. Try once more.`);
    } finally {
      setBusy(false);
    }
  };
  const before = (k: 'usual' | 'whole', label: string, note: string, options: number[]) => (
    <label class="line"><span>{label}<em>{note}</em></span>
      <select value={w[k] ?? ''} aria-label={label} onChange={(e) => wish({ [k]: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })}>
        <option value="">{tr`None¦alert`}</option>
        {[...new Set([...options, ...(w[k] === null ? [] : [w[k]])])].sort((a, b) => (k === 'usual' ? a - b : b - a)).map((m) => <option key={m} value={m}>{k === 'usual' ? alarmText(-m || 0) : alarmText(m, true)}</option>)}
      </select>
    </label>
  );
  const flag = (k: 'leave' | 'news', label: string, note: string) => (
    <label class="line"><span>{label}<em>{note}</em></span><Toggle on={w[k]} onChange={(v) => wish({ [k]: v })} label={label} /></label>
  );
  const daily = (k: 'morning' | 'evening', label: string, note: string, usual: number) => (
    <div class="line"><span>{label}<em>{note}</em></span>
      <span class="pair">
        {w[k] !== null && <Field type="time" value={w[k]} label={tr`Time for: ${label}`} set={(v) => wish({ [k]: v })} />}
        <Toggle on={w[k] !== null} onChange={(v) => wish({ [k]: v ? usual : null })} label={label} />
      </span>
    </div>
  );
  const wishes = (
    <>
      <h3>{tr`Before something begins`}</h3>
      <div class="group">
        {before('usual', tr`Events`, tr`without an alert of their own`, [0, 5, 10, 15, 30, 60, 120])}
        {before('whole', tr`All-day events`, tr`without an alert of their own`, [420, 480, 540, 600, -240, -360, -180])}
        {flag('leave', tr`When it is time to leave`, tr`for what has a travel time`)}
      </div>
      <h3>{tr`The day ahead`}</h3>
      <div class="group">
        {daily('morning', tr`In the morning`, tr`the weather, and what is on`, 420)}
        {daily('evening', tr`The evening before`, tr`what tomorrow brings`, 1200)}
      </div>
      <h3>{tr`From others`}</h3>
      <div class="group">{flag('news', tr`Changes and invitations`, tr`in calendars that others can change`)}</div>
      <Which />
    </>
  );
  if (!live)
    return (
      <Sheet n={n} leaving={leaving} title={tr`Notifications`} class="settings notify" tall>
        <Example />
        <p>{tr`Eventide can tell you by itself, also when it is closed: before something begins, when it is time to leave, when somebody changes a shared calendar, and what the day brings.`}</p>
        {why && <p class="callout">{why}{able.value === 'account' && <button class="primary small" onClick={() => push({ kind: 'connect' })}>{tr`Connect iCloud`}</button>}</p>}
        {!why && (
          <button class="primary" disabled={busy} onClick={() => void attempt(async () => {
            if (await turnOn()) say(tr`Notifications are on`);
          })}>
            {busy ? <span class="bobber" /> : <Icon name="bell" size={20} />}
            {tr`Turn on notifications`}
          </button>
        )}
        {note && <p class="oops" role="alert"><Icon name="warning-circle" size={17} />{note}</p>}
        <p class="fine">{keeps()}</p>
        {able.value === 'preview' && wishes}
      </Sheet>
    );
  return (
    <Sheet n={n} leaving={leaving} title={tr`Notifications`} class="settings notify" tall>
      <div class="group">
        <label class="line">
          <span>{tr`On this device`}<em>{st?.reading ? tr`reading your calendars for the first time` : st?.checked ? tr`calendars last read ${ago(st.checked)}` : tr`just turned on`}</em></span>
          <Toggle on onChange={() => void attempt(turnOff)} label={tr`Notifications on this device`} />
        </label>
      </div>
      <Next />
      {st?.trouble === 'signin' && <p class="callout">{tr`Your server can no longer read your calendars: Apple did not accept the password. Sign in again, and everything goes on.`}<button class="primary small" onClick={() => push({ kind: 'connect' })}>{tr`Sign in again`}</button></p>}
      {st?.trouble === 'away' && <p class="callout">{tr`Your server has not reached iCloud for a while. Alerts come from what it knew by then.`}</p>}
      {note && <p class="oops" role="alert"><Icon name="warning-circle" size={17} />{note}</p>}
      {wishes}
      <button class="primary ghosted" disabled={busy} onClick={() => void attempt(async () => {
        const fate = await test();
        if (fate === 'gone') await test();
        say(fate === 'sent' || fate === 'gone' ? tr`Sent. It should be here in a moment` : tr`It could not be delivered. Try again in a while`);
      })}>
        <Icon name="bell" size={19} />
        {tr`Send a test`}
      </button>
      {apple() && (
        <>
          <h3>{tr`Everything twice?`}</h3>
          <p class="fine">{tr`The iPhone’s own Calendar rings as well. To hear only Eventide, open the iPhone’s Settings, then Notifications, Calendar, and turn them off there. Leave the calendars themselves on the phone: the car and Siri use them.`}</p>
        </>
      )}
      <p class="fine about">{keeps()}</p>
    </Sheet>
  );
}

/** One switch for each calendar, for all that is told about it. */
function Which() {
  const s = settings.value;
  const cals = store.calendars.value;
  const seen = (c: Calendar) => c.source === 'icloud' || c.source === 'feed' || able.value === 'preview';
  const here = cals.filter((c) => !seen(c));
  return (
    <>
      <h3>{tr`Calendars`}</h3>
      <div class="group">
        {cals.filter(seen).map((c) => (
          <label key={c.id} class="line">
            <span class="calname"><s class="dot" style={`--c:${c.color}`} />{c.name}</span>
            <Toggle on={!s.quiet.includes(c.id)} onChange={(v) => hush(c.id, !v)} label={tr`Notifications from ${c.name}`} />
          </label>
        ))}
      </div>
      {here.length > 0 && <p class="fine">{tr`${andList(here.map((c) => c.name))}: only on this device, where your server cannot see it.`}</p>}
    </>
  );
}
export const hush = (id: string, quiet: boolean): void => {
  const was = settings.peek().quiet.filter((x) => x !== id);
  set({ quiet: quiet ? [...was, id] : was });
};
/** In the menu and in the settings: whether they are on. */
export const bellState = (): string => (on.value ? tr`On¦notifications` : tr`Off¦notifications`);
