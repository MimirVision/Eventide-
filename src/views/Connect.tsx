/** Bringing in a real calendar: iCloud, a link, or a file. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { many } from '../core/locale.ts';
import { heard, tr, trx } from '../core/words.ts';
import { account, behind, house, remote, servers, sync } from '../data/account.ts';
import { former, goBack, known, possible, together } from '../data/bag.ts';
import { called, standalone } from '../data/device.ts';
import { forgetAll, lock } from '../data/library.ts';
import { report } from '../data/report.ts';
import { Toggle } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { run } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { local, mode, pop, popAll, PREVIEW, push, say, set, store } from '../state.ts';
import { copyText } from './actions.ts';
import { openFiles } from './Files.tsx';
import { ago, Stuck, SyncLine } from './MenuSheet.tsx';

export const inPhoneBrowser = () => /iPhone|iPad|Android/i.test(navigator.userAgent) && !standalone();

/** While someone fetches a password elsewhere, the phone may close the app behind their back. Then it opens where they were. */
const UNDERWAY = 'eventide.connecting';
interface Underway {
  user: string;
  at: number;
}
const underway = (): Underway | null => {
  const u = local.get<Underway>(UNDERWAY);
  return u && Date.now() - u.at < 2 * 3_600_000 ? u : null;
};
export function resume(): void {
  if (PREVIEW || !underway()) return;
  set({ welcomed: true });
  push({ kind: 'connect' });
}

const said = (e: unknown) => (e instanceof Error && e.message ? heard(e.message) : tr`That did not work. Try once more.`);

function FileButton({ label = tr`Open a calendar file` }: { label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const open = async (list: FileList | null) => {
    if (!list?.length) return;
    setNote('');
    try {
      await openFiles([...list]);
    } catch (e) {
      setNote(said(e));
    }
    if (input.current) input.current.value = '';
  };
  return (
    <>
      <button class="primary ghosted" onClick={() => input.current?.click()}>
        <Icon name="upload-simple" size={19} />
        {label}
      </button>
      <input ref={input} type="file" accept=".ics,.ical,text/calendar" multiple hidden onChange={(e) => void open(e.currentTarget.files)} />
      {note && <p class="oops" role="alert"><Icon name="warning-circle" size={17} />{note}</p>}
    </>
  );
}

function SignIn({ done }: { done: () => void }) {
  const [user, setUser] = useState(account.value?.user ?? underway()?.user ?? '');
  const [pass, setPass] = useState('');
  const [looking, setLooking] = useState(false);
  const jot = (x: string) => local.set(UNDERWAY, { user: x, at: Date.now() });
  useEffect(() => jot(user), []);
  const [server, setServer] = useState(account.value?.server ?? '');
  const others = [...new Set([...servers.value, ...(account.value?.server ? [account.value.server] : [])])];
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const go = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    setNote('');
    setBusy(true);
    try {
      const n = await remote.connect!(user.trim(), pass.trim(), server || undefined);
      if (looking) lock(store.calendars.value.filter((c) => c.source === 'icloud' && !c.readOnly).map((c) => c.id), true);
      setPass('');
      done();
      say(tr`Connected. ${many(n, 'calendar')} found`);
    } catch (err) {
      setNote(said(err));
      void run(form.current, [{ transform: 'none' }, { transform: 'translateX(-9px)' }, { transform: 'translateX(7px)' }, { transform: 'none' }], 380, 'ease-out');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="signin" ref={form} onSubmit={go}>
      {others.length > 0 && (
        <label class="field">
          <span>{tr`Where your calendars are`}</span>
          <select value={server} onChange={(e) => setServer(e.currentTarget.value)}>
            <option value="">iCloud</option>
            {others.map((s) => <option key={s} value={s}>{new URL(s).host}</option>)}
          </select>
        </label>
      )}
      {!server && (
        <ol class="steps">
          <li><span>{trx`Open ${<a href="https://account.apple.com/account/manage" target="_blank" rel="noopener noreferrer">account.apple.com</a>} and choose ${<b>{tr`App-Specific Passwords`}</b>}.`}</span></li>
          <li><span>{tr`Make one, call it Eventide, and copy it.`}</span></li>
          <li><span>{tr`Paste it here. Your normal Apple password will not work, and should not be typed here.`}</span></li>
        </ol>
      )}
      <label class="field">
        <span>{server ? tr`Name` : tr`Apple Account email`}</span>
        <input type={(server ? 'text' : 'email') as 'email'} inputMode="email" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck={false} required value={user} onInput={(e) => { setUser(e.currentTarget.value); jot(e.currentTarget.value); }} />
      </label>
      <label class="field">
        <span>{server ? tr`Password` : tr`App-specific password`}</span>
        <input type="password" autocomplete="off" required placeholder={server ? '' : 'xxxx-xxxx-xxxx-xxxx'} value={pass} onInput={(e) => setPass(e.currentTarget.value)} />
      </label>
      {!account.value && (
        <label class="line only">
          <span>{tr`Only look, to begin with`}<em>{tr`Nothing in your calendars is changed from here until you say so.`}</em></span>
          <Toggle on={looking} onChange={setLooking} label={tr`Only look, to begin with`} />
        </label>
      )}
      {note && <p class="oops" role="alert"><Icon name="warning-circle" size={17} />{note}</p>}
      <button class="primary" disabled={busy || !user.trim() || !pass.trim()}>
        {busy ? <><span class="bobber" />{tr`Looking for your calendars`}</> : server ? tr`Connect` : tr`Connect iCloud`}
      </button>
      <p class="fine">
        <Icon name="lock-key" size={15} /> {tr`The password goes to your own server, which seals it in a cookie on this device. It keeps a copy only if you turn on notifications.`} {!server && tr`You can revoke it at Apple whenever you like.`}
      </p>
    </form>
  );
}

function Subscribe({ link = '' }: { link?: string }) {
  const [url, setUrl] = useState(link);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [outlook, setOutlook] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => void (link && form.current?.scrollIntoView({ block: 'center' })), []);
  return (
    <form ref={form} class="signin" onSubmit={async (e) => {
      e.preventDefault();
      if (!url.trim() || busy) return;
      setBusy(true);
      setNote('');
      try {
        const name = await remote.subscribe!(url.trim());
        setUrl('');
        say(tr`Subscribed to ${name}`);
      } catch (err) {
        setNote(said(err));
      } finally {
        setBusy(false);
      }
    }}>
      <label class="field">
        <span>{tr`Link to a public calendar`}</span>
        <input type="text" inputMode="url" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck={false} placeholder="webcal://" value={url} onInput={(e) => setUrl(e.currentTarget.value)} />
      </label>
      {note && <p class="oops" role="alert"><Icon name="warning-circle" size={17} />{note}</p>}
      {url.trim() && <button class="primary small" disabled={busy}>{busy ? tr`Fetching` : tr`Subscribe`}</button>}
      <button type="button" class="linkish" aria-expanded={outlook} onClick={() => setOutlook(!outlook)}>{tr`How to add a work calendar from Outlook`}</button>
      {outlook && (
        <>
          <ol class="steps">
            <li><span>{trx`Open ${<a href="https://outlook.office.com/calendar" target="_blank" rel="noopener noreferrer">{tr`Outlook in the browser`}</a>}, on a computer if you can. Go to ${<b>{tr`Settings`}</b>}, ${<b>{tr`Calendar`}</b>}, ${<b>{tr`Shared calendars`}</b>}.`}</span></li>
            <li><span>{trx`Under ${<b>{tr`Publish a calendar`}</b>}, choose yours and how much of it to show, and press ${<b>{tr`Publish`}</b>}.`}</span></li>
            <li><span>{trx`Copy the ${<b>ICS</b>} link and paste it above.`}</span></li>
          </ol>
          <p class="fine">{trx`You can look at it here, and change it in Outlook. Anyone who has the link can read that calendar, so keep it to yourself and ask at work whether you may. Without ${<b>{tr`Publish a calendar`}</b>} in the list, your employer has turned it off.`}</p>
        </>
      )}
    </form>
  );
}

/** The sign-in is the user: what is chosen on one device is there on the others. */
function Along() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  if (!possible.value) return null;
  const { on, with: all = [] } = known.value;
  const turn = async (v: boolean) => {
    if (busy) return;
    setBusy(true);
    setNote('');
    try {
      await remote.together!(v);
      say(v ? tr`From now on they are the same on all your devices` : tr`From now on each device has its own`);
    } catch (e) {
      setNote(said(e));
    } finally {
      setBusy(false);
    }
  };
  const wrong = note || (on && behind.value ? heard(behind.value) : '');
  return (
    <>
      <div class="group">
        <label class="line">
          <span>{tr`The same on all your devices`}<em>{tr`settings, links and your own calendars`}</em></span>
          <Toggle on={on} onChange={(v) => void turn(v)} label={tr`The same on all your devices`} />
        </label>
        {on && all.map((d) => <div class="line mate"><span>{called(d)}</span><em>{d.me ? tr`this device` : ago(d.at)}</em></div>)}
      </div>
      {wrong && <p class="oops" role="alert"><Icon name="warning-circle" size={17} />{wrong}</p>}
      {on && all.length === 1 && <p>{tr`No other device has reported in yet. Open Eventide on the others, and sign in the same way as here.`}</p>}
      <p class="fine">{on ? tr`Sign in the same way on another device, and they are there. Your server keeps them, encrypted. What is shown, how, and what you are notified of is up to each device.` : tr`Each device has its own, and your server keeps nothing of it.`}</p>
      {former.value && <button class="linkish" onClick={goBack}>{tr`Use the settings this device had before`}</button>}
    </>
  );
}

/** For whoever is asked for help: what happened, and nothing about whom or what. */
const Report = () => (
  <>
    <button class="linkish" onClick={() => void report().then((text) => copyText(text, tr`Copied. Paste it to whoever is helping you`))}>{tr`Copy an error report`}</button>
    <p class="fine">{tr`It says what was tried and what the answers were. No names, titles, addresses or passwords.`}</p>
  </>
);

export function Connect({ n, leaving, link }: { n: number; leaving?: boolean; link?: string }) {
  const [sure, setSure] = useState(false);
  const acc = account.value;
  // Closed by hand, it is not opened again by itself.
  useEffect(() => {
    if (leaving) local.drop(UNDERWAY);
  }, [leaving]);
  if (PREVIEW)
    return (
      <Sheet n={n} leaving={leaving} title={tr`Use your own calendar`} class="connect">
        <h3>{tr`Now, in this preview`}</h3>
        <p>{trx`Open an ${<b>.ics</b>} file and the whole app fills with your own events. On a Mac: Calendar, File, Export. The file stays in this browser.`}</p>
        <FileButton />
        <h3>{tr`iCloud, in the installed app`}</h3>
        <p>{tr`This page is not allowed to talk to Apple, so the live connection only exists in the installed version. There you sign in once with an app-specific password, and every calendar in your iCloud appears, the ones shared with you included. Changes go both ways.`}</p>
        <button class="linkish" onClick={() => pop(n)}>{tr`Keep looking around`}</button>
      </Sheet>
    );
  return (
    <Sheet n={n} leaving={leaving} title={acc ? tr`Calendars and accounts` : tr`Connect a calendar`} class="connect" tall={!acc}>
      {acc && sync.value.phase !== 'signin' ? (
        <>
          <SyncLine />
          <Stuck />
          {house.value?.open && <p class="callout">{tr`Anyone who finds this address can connect an Apple account of their own here. They do not see your calendars, but they use your server. To keep it for yourself, add ALLOWED_USERS in Cloudflare with your email address.`}</p>}
          <p class="sub">{tr`${acc.user}. ${many(store.calendars.value.filter((c) => c.source === 'icloud').length, 'calendar')}, ${many(store.resources().length, 'entry', 'entries')} on this device.`}</p>
          <Along />
          <button class="danger wide" onClick={() => {
            if (!sure) return setSure(true);
            void (remote.disconnect?.() ?? forgetAll()).then(() => { popAll(); say(mode.value === 'sample' ? tr`Signed out. This device is cleared` : tr`Signed out. Calendars that are only on this device are still here`); });
          }}>
            <Icon name="sign-out" size={18} />
            {sure ? (sync.value.waiting ? tr`Yes, sign out and lose ${many(sync.value.waiting, 'unsent change')}` : tr`Yes, sign out`) : tr`Sign out`}
          </button>
          {sure && together.value && <p class="fine">{tr`Your settings, links and own calendars are on your server, and come back when you sign in again.`}</p>}
        </>
      ) : (
        <>
          {inPhoneBrowser() && (
            <p class="callout">{tr`Add Eventide to your Home Screen first, and connect from there: tap Share (behind the ••• button on newer iPhones), then Add to Home Screen. Safari and the Home Screen app do not share sign-ins.`}</p>
          )}
          <h3>iCloud</h3>
          {!acc && <p>{tr`Do you use Eventide on another device? Sign in the same way here, and your settings, links and own calendars come along.`}</p>}
          <SignIn done={() => pop(n)} />
        </>
      )}
      <h3>{tr`Other calendars`}</h3>
      {(acc || link || mode.value === 'local') && remote.subscribe && <Subscribe link={link} />}
      <FileButton />
      <p class="fine">{tr`Files are copied in once. They do not follow later changes.`}</p>
      <Report />
    </Sheet>
  );
}
