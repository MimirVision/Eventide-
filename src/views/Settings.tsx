import { useEffect, useRef, useState } from 'preact/hooks';
import { HOLIDAY_COUNTRIES } from '../core/holidays.ts';
import { countryName as country, span, within } from '../core/locale.ts';
import { deviceZoneId } from '../core/tz.ts';
import { findPlaces, knownPlaces, placeForZone, type Place } from '../core/weather.ts';
import { lang, LANGS, langOf, tr } from '../core/words.ts';
import { on } from '../data/bell.ts';
import { backup } from '../data/library.ts';
import { able } from '../data/ways.ts';
import { Seg, Toggle } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { install, offered } from '../ui/install.ts';
import { through } from '../ui/keyboard.ts';
import { desk, mouse } from '../ui/motion.ts';
import { saveFile } from '../ui/save.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { defaultCalendar, locale, names, place, pop, popAll, PREVIEW, push, say, set, settings, writable, zone, type ModuleId, type Settings as S } from '../state.ts';
import { alarmText } from './actions.ts';
import { bellState } from './Notify.tsx';

const zones = (): string[] => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return [deviceZoneId(), 'Europe/London', 'Europe/Oslo', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney'];
  }
};

/** What follows the device until it is set here. */
const TAKEN = ['lang', 'weekStart', 'h12', 'fahrenheit', 'holidays', 'tz'] as const;

export function SettingsSheet({ n, leaving }: { n: number; leaving?: boolean }) {
  const s = settings.value;
  const w = names.value;
  const own = TAKEN.filter((k) => s[k] !== null).length + Number(s.motion !== 'auto');
  // With a column of their own these are in nobody's way.
  const [more, setMore] = useState(desk.value);
  type YesNo = 'auto' | 'true' | 'false';
  const three = (k: 'h12' | 'fahrenheit', label: string, no: string, yes: string) => (
    <div class="line"><span>{label}</span><Seg small label={label} value={String(s[k] ?? 'auto') as YesNo} options={[['auto', tr`Auto`], ['false', no], ['true', yes]]} onChange={(v) => set({ [k]: v === 'auto' ? null : v === 'true' })} /></div>
  );
  const flag = (k: keyof S, label: string, note?: string) => (
    <label class="line">
      <span>{label}{note && <em>{note}</em>}</span>
      <Toggle on={s[k] as boolean} onChange={(v) => set({ [k]: v } as Partial<S>)} label={label} />
    </label>
  );
  const hours = (k: 'dayFrom' | 'dayTo', from: number, to: number) => (
    <select value={s[k]} aria-label={k === 'dayFrom' ? tr`Day starts` : tr`Day ends`} onChange={(e) => set({ [k]: Number(e.currentTarget.value) })}>
      {Array.from({ length: to - from + 1 }, (_, i) => from + i).map((h) => <option key={h} value={h}>{w.time(h * 60)}</option>)}
    </select>
  );
  const here = HOLIDAY_COUNTRIES.find(([c]) => c === locale.value.region);
  return (
    <Sheet n={n} leaving={leaving} title={tr`Settings`} class="settings" tall>
      <div class="cols">
        <div>
          <div class="group">
            <button class="line" onClick={() => push({ kind: 'notify' })}><span>{tr`Notifications`}<em>{tr`reminders and changes`}</em></span><em>{bellState()}</em><Icon name="caret-right" size={14} /></button>
          </div>

          <h3>{tr`New events`}</h3>
          <div class="group">
            <label class="line"><span>{tr`Calendar`}</span>
              <select value={defaultCalendar.value?.id ?? ''} onChange={(e) => set({ defaultCal: e.currentTarget.value })}>
                {writable.value.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label class="line"><span>{tr`Length`}</span>
              <select value={s.length} onChange={(e) => set({ length: Number(e.currentTarget.value) })}>{[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{span(m)}</option>)}</select>
            </label>
            <label class="line"><span>{tr`Alert`}</span>
              <select value={s.alert ?? ''} onChange={(e) => set({ alert: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })}>
                <option value="">{on.value && s.notify.usual !== null ? tr`As usual (${alarmText(-s.notify.usual || 0)})` : tr`None`}</option>
                {[0, -5, -10, -15, -30, -60, -120, -1440].map((m) => <option key={m} value={m}>{alarmText(m)}</option>)}
              </select>
            </label>
            {able.value && <button class="line" onClick={() => push({ kind: 'bases' })}><span>{tr`Home and work`}<em>{tr`for driving times`}</em></span><em class="ell">{(s.home ?? s.work)?.place.split(/[\n,]/)[0] ?? tr`Add`}</em><Icon name="caret-right" size={14} /></button>}
          </div>
          <p class="fine">{on.value ? tr`Alerts are saved inside the event, and Eventide rings them.` : tr`Alerts are saved inside the event. The iPhone’s own Calendar rings them, or Eventide itself once you turn on its notifications.`}</p>

          <h3>{tr`What is shown`}</h3>
          <div class="group">
            <div class="line"><span>{tr`Hours`}</span><span class="pair">{hours('dayFrom', 0, 12)}{hours('dayTo', 15, 24)}</span></div>
            {flag('once', tr`Show the same event once`, tr`when it is in several calendars`)}
            <button class="line" onClick={() => push({ kind: 'place' })}><span>{tr`Place`}<em>{tr`for the sun, the weather and addresses`}</em></span><em class="ell">{place.value.name}</em><Icon name="caret-right" size={14} /></button>
            <button class="line" onClick={() => { popAll(); push({ kind: 'themes', part: 'layout' }); }}><span>{tr`Layout`}<em>{tr`the sky, the text, weather and week numbers`}</em></span><Icon name="caret-right" size={14} /></button>
          </div>
        </div>
        <div>
          <h3>{tr`Language and region`}</h3>
          <div class="group">
            <button class="line fold" aria-expanded={more} onClick={() => setMore(!more)}>
              <span>{own ? tr`${own} chosen here, the rest as on this device` : tr`As on this device`}<em>{tr`language, clock, degrees, holidays and time zone`}</em></span>
              <Icon name="caret-right" size={14} />
            </button>
            {more && (
              <>
                <label class="line"><span>{tr`Language`}</span>
                  <select value={s.lang ?? ''} onChange={(e) => set({ lang: (e.currentTarget.value || null) as S['lang'] })}>
                    <option value="">{tr`Automatic (${LANGS.find(([l]) => l === langOf(locale.value.tag))![1]})`}</option>
                    {LANGS.map(([l, name]) => <option key={l} value={l}>{name}</option>)}
                  </select>
                </label>
                {lang.value === 'en' && !/^en/i.test(locale.value.tag) && flag('phoneWords', tr`Dates in this device’s language`)}
                {three('h12', tr`Clock`, tr`24 h`, tr`12 h`)}
                {three('fahrenheit', tr`Degrees`, '°C', '°F')}
                <label class="line"><span>{tr`Week starts on`}</span>
                  <select value={s.weekStart ?? 'auto'} onChange={(e) => set({ weekStart: e.currentTarget.value === 'auto' ? null : Number(e.currentTarget.value) })}>
                    <option value="auto">{tr`Automatic (${within(w.wd(locale.value.weekStart, 'long'))})`}</option>
                    {[0, 5, 6].map((d) => <option key={d} value={d}>{w.wd(d, 'long')}</option>)}
                  </select>
                </label>
                <label class="line"><span>{tr`Holidays`}</span>
                  <select value={s.holidays ?? 'auto'} onChange={(e) => set({ holidays: e.currentTarget.value === 'auto' ? null : e.currentTarget.value })}>
                    <option value="auto">{here ? tr`Automatic (${country(here[0], here[1])})` : tr`Automatic`}</option>
                    <option value="">{tr`None¦holidays`}</option>
                    {HOLIDAY_COUNTRIES.map(([c, name]) => <option key={c} value={c}>{country(c, name)}</option>)}
                  </select>
                </label>
                <label class="line"><span>{tr`Time zone`}</span>
                  <select value={s.tz ?? ''} onChange={(e) => set({ tz: e.currentTarget.value || null })}>
                    <option value="">{tr`Automatic (${deviceZoneId().split('/').pop()!.replace(/_/g, ' ')})`}</option>
                    {zones().map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
                  </select>
                </label>
                <div class="line"><span>{tr`Movement`}</span><Seg small label={tr`Movement`} value={s.motion} options={[['auto', tr`Auto`], ['full', tr`Full`], ['less', tr`Less`]]} onChange={(v) => set({ motion: v })} /></div>
              </>
            )}
          </div>

          <h3>{tr`Your data`}</h3>
          <div class="group">
            <button class="line" onClick={() => push({ kind: 'connect' })}><span>{tr`Calendars and accounts`}</span><Icon name="caret-right" size={14} /></button>
            <button class="line" onClick={async () => { const b = backup(); if (!(await saveFile(b.name, b.text))) say(tr`Saving is not possible here`); }}><span>{tr`Save a copy`}<em>{tr`one .ics file with everything`}</em></span><Icon name="export" size={18} /></button>
          </div>

          {(mouse.value || offered.value) && (
            <div class="group">
              {offered.value && <button class="line" onClick={install}><span>{tr`Install on this device`}<em>{tr`a window and an icon of its own`}</em></span><Icon name="download-simple" size={18} /></button>}
              {mouse.value && <button class="line" onClick={() => push({ kind: 'keys' })}><span>{tr`Keyboard and mouse`}<em>{tr`everything they can do here`}</em></span><kbd>?</kbd></button>}
            </div>
          )}
          <p class="fine about">Eventide 1.8. {tr`Forecasts by Open-Meteo, addresses and driving times by OpenStreetMap, icons by Phosphor. Sun, moon and holidays are worked out on the device.`}</p>
        </div>
      </div>
    </Sheet>
  );
}

const keys = through('.rows button');

export function PlaceSheet({ n, leaving }: { n: number; leaving?: boolean }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<(Place & { detail: string })[]>([]);
  const [note, setNote] = useState('');
  const run = useRef(0);
  /** What `hits` were found for, and whether Enter was pressed before they were there. */
  const got = useRef('');
  const eager = useRef(false);
  const show = (list: typeof hits, want: string) => {
    got.current = want;
    if (eager.current && list[0]) pick(list[0]);
    else setHits(list);
    eager.current = false;
  };
  useEffect(() => {
    const want = q.trim();
    const id = ++run.current;
    const near = knownPlaces(want, placeForZone(zone.value.id)).slice(0, want ? 8 : 12);
    setNote('');
    if (PREVIEW || want.length < 2) {
      show(near, want);
      if (PREVIEW && want && !near.length) setNote(tr`The preview knows about sixty large cities. The installed app finds any place.`);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const found = await findPlaces(want, locale.value.tag);
        if (id !== run.current) return;
        show(found, want);
        if (!found.length) setNote(tr`No place by that name.`);
      } catch {
        if (id !== run.current) return;
        eager.current = false; // the nearest guess is not what was asked for
        show(near, want);
        setNote(tr`Could not look that up. Check the connection.`);
      }
    }, 260);
    return () => clearTimeout(t);
  }, [q]);
  const pick = (p: Place | null) => {
    set({ place: p && { name: p.name, lat: p.lat, lon: p.lon } });
    pop(n);
  };
  return (
    <Sheet n={n} leaving={leaving} title={tr`Place`} class="placesheet" tall>
      <form class="sbar" onKeyDown={keys} onSubmit={(e) => {
        e.preventDefault();
        if (got.current !== q.trim()) eager.current = !!q.trim();
        else if (q.trim() && hits[0]) pick(hits[0]);
      }}>
        <Icon name="magnifying-glass" size={20} />
        <input type="search" value={q} onInput={(e) => { eager.current = false; setQ(e.currentTarget.value); }} placeholder={tr`Town or city`} aria-label={tr`Town or city`} autocomplete="off" enterkeyhint="search" />
      </form>
      <ul class="rows" onKeyDown={keys}>
        {!PREVIEW && 'geolocation' in navigator && !q && (
          <li>
            <button onClick={() => (setNote(tr`Looking…`), navigator.geolocation.getCurrentPosition((g) => pick({ name: tr`Here`, lat: +g.coords.latitude.toFixed(2), lon: +g.coords.longitude.toFixed(2) }), () => setNote(tr`Your location was not shared. Type a place instead.`), { maximumAge: 600_000, timeout: 9000 }))}>
              <Icon name="map-pin" size={20} /><span>{tr`Where I am now`}</span>
            </button>
          </li>
        )}
        {!q && settings.value.place && (
          <li><button onClick={() => pick(null)}><Icon name="clock" size={20} /><span>{tr`Follow the time zone`}</span><em>{placeForZone(zone.value.id).name}</em></button></li>
        )}
        {hits.map((h) => <li key={h.name + h.lat}><button onClick={() => pick(h)}><Icon name="globe-hemisphere-west" size={20} /><span>{h.name}</span><em>{h.detail}</em></button></li>)}
      </ul>
      {note && <p class="nothing">{note}</p>}
    </Sheet>
  );
}

const MODULES: Record<ModuleId, () => [string, string]> = {
  schedule: () => [tr`Schedule`, tr`events, gaps and travel`],
  todos: () => [tr`To-dos`, tr`and what was left undone`],
  weather: () => [tr`Weather`, tr`hour by hour`],
  birthdays: () => [tr`Birthdays`, tr`the next thirty days`],
  back: () => [tr`Looking back`, tr`this date in earlier years`],
};

export function Arrange({ n, leaving }: { n: number; leaving?: boolean }) {
  const s = settings.value;
  const box = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<{ id: ModuleId; y: number; dy: number } | null>(null);
  const move = (id: ModuleId, to: number) => {
    const list = s.modules.filter((m) => m !== id);
    list.splice(Math.max(0, Math.min(list.length, to)), 0, id);
    set({ modules: list });
  };
  const ROW = 62;
  return (
    <Sheet n={n} leaving={leaving} title={tr`Arrange the day`} class="arrange">
      <ul class="mods nopull" ref={box}>
        {s.modules.map((m, i) => {
          const on = !s.modulesOff.includes(m);
          const held = drag?.id === m;
          const [name, about] = MODULES[m]();
          return (
            <li key={m} class={`${held ? 'held' : ''}${on ? '' : ' off'}`} style={held ? `transform:translateY(${drag!.dy}px)` : undefined}>
              <button class="round grip" aria-label={tr`Move ${name}. Use the arrow keys`}
                onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); move(m, i + (e.key === 'ArrowUp' ? -1 : 1)); } }}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ id: m, y: e.clientY, dy: 0 }); }}
                onPointerMove={(e) => {
                  if (!drag || drag.id !== m) return;
                  if (!e.buttons) return setDrag(null);
                  let dy = e.clientY - drag.y;
                  const step = Math.round(dy / ROW);
                  if (step && i + step >= 0 && i + step < s.modules.length) {
                    move(m, i + step);
                    dy -= step * ROW;
                    setDrag({ id: m, y: drag.y + step * ROW, dy });
                  } else setDrag({ ...drag, dy });
                }}
                onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
                <Icon name="dots-six" size={22} />
              </button>
              <span><b>{name}</b><em>{about}</em></span>
              <Toggle on={on} label={tr`Show ${name}`} onChange={(v) => set({ modulesOff: v ? s.modulesOff.filter((x) => x !== m) : [...s.modulesOff, m] })} />
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
