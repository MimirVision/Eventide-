import { useEffect, useRef, useState } from 'preact/hooks';
import { HOLIDAY_COUNTRIES } from '../core/holidays.ts';
import { span } from '../core/locale.ts';
import { deviceZoneId } from '../core/tz.ts';
import { findPlaces, knownPlaces, placeForZone, type Place } from '../core/weather.ts';
import { backup } from '../data/library.ts';
import { Seg, Toggle } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { through } from '../ui/keyboard.ts';
import { mouse } from '../ui/motion.ts';
import { saveFile } from '../ui/save.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { defaultCalendar, fahrenheit, locale, names, place, pop, popAll, PREVIEW, push, say, set, settings, writable, zone, type ModuleId, type Settings as S } from '../state.ts';
import { alarmText } from './actions.ts';

const zones = (): string[] => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return [deviceZoneId(), 'Europe/London', 'Europe/Oslo', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney'];
  }
};

export function SettingsSheet({ n, leaving }: { n: number; leaving?: boolean }) {
  const s = settings.value;
  const w = names.value;
  const auto = <T extends string>(v: string | number | boolean | null): T => String(v ?? 'auto') as T;
  const flag = (k: keyof S, label: string, note?: string) => (
    <label class="line">
      <span>{label}{note && <em>{note}</em>}</span>
      <Toggle on={s[k] as boolean} onChange={(v) => set({ [k]: v } as Partial<S>)} label={label} />
    </label>
  );
  const hours = (k: 'dayFrom' | 'dayTo', from: number, to: number) => (
    <select value={s[k]} aria-label={k === 'dayFrom' ? 'Day starts' : 'Day ends'} onChange={(e) => set({ [k]: Number(e.currentTarget.value) })}>
      {Array.from({ length: to - from + 1 }, (_, i) => from + i).map((h) => <option key={h} value={h}>{w.time(h * 60)}</option>)}
    </select>
  );
  return (
    <Sheet n={n} leaving={leaving} title="Settings" class="settings" tall>
      <h3>Look</h3>
      <div class="group">
        <button class="line" onClick={() => { popAll(); push({ kind: 'themes' }); }}><span>Theme and lettering</span><Icon name="caret-right" size={14} /></button>
        <div class="line"><span>Appearance</span><Seg small label="Appearance" value={s.appearance} options={[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]} onChange={(v) => set({ appearance: v })} /></div>
        <div class="line"><span>Movement</span><Seg small label="Movement" value={s.motion} options={[['auto', 'Auto'], ['full', 'Full'], ['less', 'Less']]} onChange={(v) => set({ motion: v })} /></div>
      </div>

      <h3>Days</h3>
      <div class="group">
        <label class="line"><span>Week starts on</span>
          <select value={auto(s.weekStart)} onChange={(e) => set({ weekStart: e.currentTarget.value === 'auto' ? null : Number(e.currentTarget.value) })}>
            <option value="auto">Automatic ({w.wd(locale.value.weekStart, 'long')})</option>
            {[0, 5, 6].map((d) => <option key={d} value={d}>{w.wd(d, 'long')}</option>)}
          </select>
        </label>
        <div class="line"><span>Clock</span><Seg small label="Clock" value={auto<'auto' | 'true' | 'false'>(s.h12)} options={[['auto', 'Auto'], ['false', '24 h'], ['true', '12 h']]} onChange={(v) => set({ h12: v === 'auto' ? null : v === 'true' })} /></div>
        <div class="line"><span>Hours to show</span><span class="pair">{hours('dayFrom', 0, 12)}{hours('dayTo', 15, 24)}</span></div>
        <label class="line"><span>Time zone</span>
          <select value={s.tz ?? ''} onChange={(e) => set({ tz: e.currentTarget.value || null })}>
            <option value="">Follow this device ({deviceZoneId().split('/').pop()!.replace(/_/g, ' ')})</option>
            {zones().map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
          </select>
        </label>
        <label class="line"><span>Holidays</span>
          <select value={s.holidays ?? 'auto'} onChange={(e) => set({ holidays: e.currentTarget.value === 'auto' ? null : e.currentTarget.value })}>
            <option value="auto">Automatic{HOLIDAY_COUNTRIES.some(([c]) => c === locale.value.region) ? ` (${HOLIDAY_COUNTRIES.find(([c]) => c === locale.value.region)![1]})` : ''}</option>
            <option value="">None</option>
            {HOLIDAY_COUNTRIES.map(([c, name]) => <option key={c} value={c}>{name}</option>)}
          </select>
        </label>
        {flag('once', 'Show the same event once', 'when it is in several calendars')}
        {flag('weekNumbers', 'Week numbers')}
        {flag('moon', 'New and full moons')}
        {!/^en/i.test(locale.value.tag) && flag('phoneWords', 'Dates in this device’s language')}
      </div>

      <h3>New events</h3>
      <div class="group">
        <label class="line"><span>Calendar</span>
          <select value={defaultCalendar.value?.id ?? ''} onChange={(e) => set({ defaultCal: e.currentTarget.value })}>
            {writable.value.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label class="line"><span>Length</span>
          <select value={s.length} onChange={(e) => set({ length: Number(e.currentTarget.value) })}>{[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{span(m)}</option>)}</select>
        </label>
        <label class="line"><span>Alert</span>
          <select value={s.alert ?? ''} onChange={(e) => set({ alert: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) })}>
            <option value="">None</option>
            {[0, -5, -10, -15, -30, -60, -120, -1440].map((m) => <option key={m} value={m}>{alarmText(m)}</option>)}
          </select>
        </label>
      </div>
      <p class="fine">Alerts are saved inside the event. The iPhone’s own Calendar rings them, so leave its notifications on.</p>

      <h3>Weather</h3>
      <div class="group">
        {flag('weather', 'Show the forecast')}
        <button class="line" onClick={() => push({ kind: 'place' })}><span>Place</span><em>{place.value.name}</em><Icon name="caret-right" size={14} /></button>
        <div class="line"><span>Degrees</span><Seg small label="Degrees" value={fahrenheit.value ? 'f' : 'c'} options={[['c', '°C'], ['f', '°F']]} onChange={(v) => set({ fahrenheit: v === 'f' })} /></div>
      </div>

      <h3>Day page</h3>
      <div class="group">
        <button class="line" onClick={() => push({ kind: 'arrange' })}><span>Arrange sections</span><Icon name="caret-right" size={14} /></button>
      </div>

      <h3>Your data</h3>
      <div class="group">
        <button class="line" onClick={async () => { const b = backup(); if (!(await saveFile(b.name, b.text))) say('Saving is not possible here'); }}><span>Save a copy<em>one .ics file with everything</em></span><Icon name="export" size={18} /></button>
        <button class="line" onClick={() => push({ kind: 'connect' })}><span>Calendars and accounts</span><Icon name="caret-right" size={14} /></button>
      </div>

      {mouse.value && (
        <>
          <h3>Keys</h3>
          <dl class="keys">
            {[['N', 'New event'], ['/', 'Search'], ['T', 'Today'], ['D W M Y', 'Day, week, month, year'], ['← →', 'Back and forward'], ['Tab ↑ ↓', 'From day to day'], ...(s.sets.length ? [['0 1 2', 'All calendars, or a set of them']] : []), [/^(Mac|iP)/.test(navigator.platform) ? '⌘ Z' : 'Ctrl Z', 'Take back the last change'], ['Esc', 'Close']].map(([k, v]) => <div key={k}><dt>{k.split(' ').map((x) => <kbd key={x}>{x}</kbd>)}</dt><dd>{v}</dd></div>)}
          </dl>
        </>
      )}
      <p class="fine about">Eventide 1.0. Forecasts by Open-Meteo. Icons by Phosphor. Sun, moon and holidays are worked out on the device.</p>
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
      if (PREVIEW && want && !near.length) setNote('The preview knows about sixty large cities. The installed app finds any place.');
      return;
    }
    const t = setTimeout(async () => {
      try {
        const found = await findPlaces(want, locale.value.tag);
        if (id !== run.current) return;
        show(found, want);
        if (!found.length) setNote('No place by that name.');
      } catch {
        if (id !== run.current) return;
        eager.current = false; // the nearest guess is not what was asked for
        show(near, want);
        setNote('Could not look that up. Check the connection.');
      }
    }, 260);
    return () => clearTimeout(t);
  }, [q]);
  const pick = (p: Place | null) => {
    set({ place: p && { name: p.name, lat: p.lat, lon: p.lon } });
    pop(n);
  };
  return (
    <Sheet n={n} leaving={leaving} title="Place" class="placesheet" tall>
      <form class="sbar" onKeyDown={keys} onSubmit={(e) => {
        e.preventDefault();
        if (got.current !== q.trim()) eager.current = !!q.trim();
        else if (q.trim() && hits[0]) pick(hits[0]);
      }}>
        <Icon name="magnifying-glass" size={20} />
        <input type="search" value={q} onInput={(e) => { eager.current = false; setQ(e.currentTarget.value); }} placeholder="Town or city" aria-label="Town or city" autocomplete="off" enterkeyhint="search" />
      </form>
      <ul class="rows" onKeyDown={keys}>
        {!PREVIEW && 'geolocation' in navigator && !q && (
          <li>
            <button onClick={() => (setNote('Looking…'), navigator.geolocation.getCurrentPosition((g) => pick({ name: 'Here', lat: +g.coords.latitude.toFixed(2), lon: +g.coords.longitude.toFixed(2) }), () => setNote('Your location was not shared. Type a place instead.'), { maximumAge: 600_000, timeout: 9000 }))}>
              <Icon name="map-pin" size={20} /><span>Where I am now</span>
            </button>
          </li>
        )}
        {!q && settings.value.place && (
          <li><button onClick={() => pick(null)}><Icon name="clock" size={20} /><span>Follow the time zone</span><em>{placeForZone(zone.value.id).name}</em></button></li>
        )}
        {hits.map((h) => <li key={h.name + h.lat}><button onClick={() => pick(h)}><Icon name="globe-hemisphere-west" size={20} /><span>{h.name}</span><em>{h.detail}</em></button></li>)}
      </ul>
      {note && <p class="nothing">{note}</p>}
    </Sheet>
  );
}

const MODULES: Record<ModuleId, [string, string]> = {
  schedule: ['Schedule', 'events, gaps and travel'],
  todos: ['To-dos', 'and what was left undone'],
  weather: ['Weather', 'hour by hour'],
  birthdays: ['Birthdays', 'the next thirty days'],
  back: ['Looking back', 'this date in earlier years'],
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
    <Sheet n={n} leaving={leaving} title="Arrange the day" class="arrange">
      <ul class="mods nopull" ref={box}>
        {s.modules.map((m, i) => {
          const on = !s.modulesOff.includes(m);
          const held = drag?.id === m;
          return (
            <li key={m} class={`${held ? 'held' : ''}${on ? '' : ' off'}`} style={held ? `transform:translateY(${drag!.dy}px)` : undefined}>
              <button class="round grip" aria-label={`Move ${MODULES[m][0]}. Use the arrow keys`}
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
              <span><b>{MODULES[m][0]}</b><em>{MODULES[m][1]}</em></span>
              <Toggle on={on} label={`Show ${MODULES[m][0]}`} onChange={(v) => set({ modulesOff: v ? s.modulesOff.filter((x) => x !== m) : [...s.modulesOff, m] })} />
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
