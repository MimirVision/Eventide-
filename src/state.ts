/** App-wide state. Views read signals; every action lives here so all views behave alike. */
import { batch, computed, effect, signal } from '@preact/signals';
import { DAY_MS, dow, toDay, type Day } from './core/cal.ts';
import type { Base } from './core/drive.ts';
import { adopt } from './core/bundle.ts';
import { answerOcc, copyIcs, createIcs, draftOf, newRhythm, newUid, parseResource, rebase, removeOcc, saveEdit, setHomeZone, withUid, type Change, type Parsed } from './core/event.ts';
import { answerIn, partyOf, type Answer } from './core/guests.ts';
import { andList, detectLocale, homeAfter, many, Names, type Home } from './core/locale.ts';
import { merge3 } from './core/merge.ts';
import { WISHES, type Wishes } from './core/notify.ts';
import type { Friend } from './core/people.ts';
import { asTodo, plainTitle, Store, todoState } from './core/store.ts';
import { cssVars, DEFAULT_MIX, palette as makePalette, themeById, type Mix } from './core/theme.ts';
import { toHex } from './core/color.ts';
import { deviceZoneId, UTC, utcToWall, wallDay, wallMinutes, wallToUtc, zoneFor, type Zone } from './core/tz.ts';
import { resKey, type CalEvent, type Calendar, type Draft, type Occ, type Person, type Resource, type Scope } from './core/types.ts';
import { fetchForecast, placeForZone, sampleForecast, type Forecast, type Place } from './core/weather.ts';
import { lang, langOf, tr, type Lang } from './core/words.ts';
import { account } from './data/account.ts';
import type { Found } from './data/library.ts';
import { besideEvent, type Anchor } from './ui/beside.ts';
import { tap } from './ui/feel.ts';
import { desk, motionPref, prefersDark, wide } from './ui/motion.ts';
import type { ByHand } from './views/Quick.tsx';

export const PREVIEW: boolean = typeof __PREVIEW__ !== 'undefined' && __PREVIEW__;

// ---------------------------------------------------------------- settings

export type ModuleId = 'schedule' | 'todos' | 'weather' | 'birthdays' | 'back';
/** How the app is laid out: what can be chosen in Appearance next to the colours. The scales count their steps from 0 (see ui/sizes.ts). */
export interface Layout {
  /** How much sky there is over today. */
  sky: number;
  /** What is in it: the day in words, sun and moon, stars, rain and snow. */
  brief: boolean;
  sun: boolean;
  stars: boolean;
  rain: boolean;
  /** In the list of days: how large it is written, the room between its lines, the height of its waves. */
  words: number;
  room: number;
  waves: number;
  /** What stands before an event: a dot, a bar, or a dot with the letter of whom it is about. */
  mark: 'dot' | 'bar' | 'letter';
  /** What else there is to a day and to an event: when it ends, where it is. */
  weather: boolean;
  moon: boolean;
  weekNumbers: boolean;
  ends: boolean;
  places: boolean;
  /** A day with nothing planned takes one line. */
  slim: boolean;
  heading: 'plain' | 'serif' | 'wide';
  /** The view the app opens with. Null: what suits the screen. */
  start: View | 'last' | null;
  /** The button to add something is on the left. */
  left: boolean;
}
export interface Settings extends Layout {
  /** Which form of these settings is stored. */
  form: number;
  /** Null: the one of the device. */
  lang: Lang | null;
  theme: string;
  mix: Mix;
  appearance: 'auto' | 'light' | 'dark';
  place: Place | null;
  /** Where one sets out from. With neither of them nobody is asked how long the drive is. */
  home: Base | null;
  work: Base | null;
  tz: string | null;
  fahrenheit: boolean | null;
  h12: boolean | null;
  weekStart: number | null;
  phoneWords: boolean;
  holidays: string | null;
  dayFrom: number;
  dayTo: number;
  fullDay: boolean;
  /** Whether a week on a large screen has its weekend. */
  weekend: boolean;
  /** Whether a computer has the list of days beside the views. */
  days: boolean;
  hourPx: number;
  length: number;
  alert: number | null;
  defaultCal: string | null;
  hidden: string[];
  friends: Friend[];
  /** Who lives here. Their letter can be on the dot of what has their name in its title. */
  family: string[];
  modules: ModuleId[];
  modulesOff: ModuleId[];
  schedule: 'cards' | 'hours';
  /** Null: what suits the screen. */
  week: 'hours' | 'three' | 'cards' | null;
  month: 'swell' | 'detail';
  year: 'ridge' | 'dates';
  motion: 'auto' | 'full' | 'less';
  welcomed: boolean;
  /** Own name or colour for a calendar, in Eventide only. */
  looks: Record<string, { name?: string; color?: string }>;
  /** Calendars that are only looked at from here, though they could be changed. */
  locked: string[];
  /** Calendars to look at together, by name. */
  sets: CalSet[];
  /** The one chosen last. */
  set: string | null;
  /** Whether changes in a calendar are told, where it is not as usual. */
  told: Record<string, boolean>;
  /** What this device wants notifications of, and the calendars that send none. */
  notify: Wishes;
  quiet: string[];
  /** What is in several calendars at once is shown once. */
  once: boolean;
  /** How a copy for another calendar was last made: with what it is, or only as taken. */
  copy: { busy: boolean; as: string };
}
export interface CalSet {
  id: string;
  name: string;
  /** The calendars it shows. */
  cals: string[];
}

/** The usual layout, and what "Back to the usual" leads to. */
export const STANDARD: Layout = {
  sky: 3, brief: true, sun: true, stars: true, rain: true, words: 0, room: 1, waves: 2, mark: 'dot', weather: true, moon: true, weekNumbers: true, ends: false, places: false, slim: false,
  heading: 'plain', start: null, left: false,
};
export const DEFAULTS: Settings = {
  ...STANDARD, form: 1, lang: null, theme: 'eventide', mix: DEFAULT_MIX, appearance: 'auto', place: null, home: null, work: null, tz: null, fahrenheit: null, h12: null, weekStart: null,
  phoneWords: false, holidays: null, dayFrom: 7, dayTo: 23, fullDay: false, weekend: true, days: true, hourPx: 52, length: 60, alert: null,
  defaultCal: null, hidden: [], friends: [], family: [], modules: ['schedule', 'todos', 'weather', 'birthdays', 'back'], modulesOff: [], schedule: 'cards', week: null, month: 'swell',
  year: 'ridge', motion: 'auto', welcomed: false, looks: {}, locked: [], sets: [], set: null, told: {}, notify: WISHES, quiet: [], once: true, copy: { busy: false, as: '' },
};

/**
 * What every device has for itself: what it shows and how, whether things may move, what can be changed from it, and what it
 * wants notifications of. All the other settings belong to the person, and go along from device to device (data/bag.ts).
 */
const HERE: ReadonlySet<keyof Settings> = new Set(['form', 'welcomed', 'hidden', 'set', 'locked', 'start', 'week', 'month', 'year', 'schedule', 'fullDay', 'weekend', 'days', 'hourPx', 'motion', 'notify', 'quiet']);
export const SHARED = (Object.keys(DEFAULTS) as (keyof Settings)[]).filter((k) => !HERE.has(k));

const KEY = 'eventide.settings';
export const local = {
  get<T>(k: string): T | null {
    try {
      return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null;
    } catch {
      return null;
    }
  },
  set(k: string, v: unknown): void {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* private mode or a sandboxed frame: settings last for this visit */
    }
  },
  drop(k: string): void {
    try {
      localStorage.removeItem(k);
    } catch {
      /* nothing stored */
    }
  },
};

/** What was stored, as it is meant now. */
function read(): Settings {
  const was = local.get<Partial<Settings>>(KEY) ?? {};
  // Everything used to be stored with the first change of anything, so what was only the usual then says nothing of what anybody chose.
  if (!was.form) {
    // Now a phone opens a week on the cards.
    if (was.week === 'hours') was.week = null;
    // And this word follows the language.
    if (was.copy?.as === 'Busy') was.copy = { ...was.copy, as: '' };
  }
  return { ...DEFAULTS, ...was, notify: { ...WISHES, ...was.notify }, form: 1 };
}
export const settings = signal<Settings>(read());
/** Hears of what is chosen here, and how it was before (data/icloud.ts). */
export const chosen: { tell?: (was: Settings, now: Settings) => void } = {};
export function set(patch: Partial<Settings>): void {
  const was = settings.value;
  // Another window may have written in the meantime, so what is stored is what counts.
  settings.value = { ...(local.get(KEY) ? read() : was), ...patch };
  local.set(KEY, settings.value);
  chosen.tell?.(was, settings.peek());
}
// Changed in another open window: without this, the next change made here would undo that one.
if (typeof window !== 'undefined') addEventListener('storage', (e) => void (e.key === KEY && e.newValue && (settings.value = read())));

// ---------------------------------------------------------------- time, place, words

export const now = signal(Date.now());
if (typeof window !== 'undefined') {
  const tick = () => {
    if (Math.floor(Date.now() / 60_000) !== Math.floor(now.peek() / 60_000)) now.value = Date.now();
  };
  setInterval(tick, 5000);
  document.addEventListener('visibilitychange', () => !document.hidden && tick());
}

export const zone = computed<Zone>(() => zoneFor(settings.value.tz ?? deviceZoneId()) ?? UTC);
export const wallNow = computed(() => utcToWall(zone.value, now.value));
export const today = computed<Day>(() => wallDay(wallNow.value));
export const nowMin = computed(() => wallMinutes(wallNow.value));

const HOME = 'eventide.home';
const home = homeAfter(local.get<Home>(HOME), deviceZoneId(), Date.now());
local.set(HOME, home);
export const locale = computed(() => detectLocale(undefined, settings.value.tz ?? home.zone));
export const weekStart = computed(() => settings.value.weekStart ?? locale.value.weekStart);
effect(() => {
  lang.value = settings.value.lang ?? langOf(locale.value.tag);
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang.value;
  // It holds the words in the menu of the app's icon on a computer.
  document.querySelector('link[rel=manifest]')?.setAttribute('href', `/manifest.${lang.value === 'nb' ? 'nb.' : ''}webmanifest`);
});
export const names = computed(() => {
  const { tag, h12, dayFirst } = locale.value;
  // Dates are in the language of the interface unless asked otherwise.
  const words = lang.value === 'nb' ? 'nb-NO' : settings.value.phoneWords || /^en/i.test(tag) ? tag : dayFirst ? 'en-GB' : 'en-US';
  return new Names(/^en-US/i.test(words) && dayFirst ? 'en-GB' : words, settings.value.h12 ?? h12);
});
export const place = computed<Place>(() => settings.value.place ?? placeForZone(zone.value.id));
export const fahrenheit = computed(() => settings.value.fahrenheit ?? locale.value.fahrenheit);
export const holidayCountry = computed(() => settings.value.holidays ?? locale.value.region);

// ---------------------------------------------------------------- calendar

export const store = new Store();
effect(() => {
  setHomeZone(zone.value.id);
  store.setZone(zone.value);
});
// By itself, so that no other setting has every view work out its days again.
const hidden = computed(() => settings.value.hidden);
effect(() => {
  store.hidden.value = new Set(hidden.value);
});
const once = computed(() => settings.value.once);
effect(() => {
  store.once.value = once.value;
  store.version.value = store.version.peek() + 1; // how full the days are follows from it
});
// As on the phone, what one has said no to is not among the days.
store.skip.value = (ev) => ev.people.length > 0 && answered(ev) === 'declined';
effect(() => {
  motionPref.value = settings.value.motion;
});

/** 'sample' until a real calendar is connected or imported. */
export const mode = signal<'sample' | 'icloud' | 'local'>('sample');

export const writable = computed(() => store.calendars.value.filter((c) => !c.readOnly && c.source !== 'birthdays'));
/** Until someone chooses, new events stay out of shared calendars: a surprise gift in the wrong one cannot be taken back. */
export const defaultCalendar = computed<Calendar | undefined>(() => writable.value.find((c) => c.id === settings.value.defaultCal) ?? writable.value.find((c) => !c.shared) ?? writable.value[0]);

/** Every calendar, or those of a set. */
export function useSet(s: CalSet | null): void {
  set({ hidden: s ? store.calendars.value.map((c) => c.id).filter((id) => !s.cals.includes(id)) : [], set: s?.id ?? null });
}
/** The set that shows exactly what is shown now. */
export const inUse = computed<CalSet | null>(() => {
  const shown = store.calendars.value.map((c) => c.id).filter((id) => !settings.value.hidden.includes(id));
  const all = new Set(store.calendars.value.map((c) => c.id));
  const same = (s: CalSet) => s.cals.filter((id) => all.has(id)).sort().join() === [...shown].sort().join();
  const { sets, set: last } = settings.value;
  return sets.find((s) => s.id === last && same(s)) ?? sets.find(same) ?? null;
});

export function toggleCalendar(id: string): void {
  const h = settings.value.hidden;
  set({ hidden: h.includes(id) ? h.filter((x) => x !== id) : [...h, id] });
}

// ---------------------------------------------------------------- look

/** Set when the page is shown inside a host with its own light/dark switch. */
const hostTheme = signalFromRoot();
function signalFromRoot() {
  const s = signal<string | null>(null);
  if (typeof document !== 'undefined') {
    const read = () => (s.value = document.documentElement.getAttribute('data-theme'));
    read();
    new MutationObserver(read).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  return s;
}

export const isDark = signal(false);
effect(() => {
  const a = settings.value.appearance;
  isDark.value = a === 'dark' || (a === 'auto' && (hostTheme.value ? hostTheme.value === 'dark' : prefersDark.value));
});
export const palette = computed(() => makePalette(themeById(settings.value.theme, settings.value.mix), isDark.value));
// "12:45 pm" needs a wider column than "12:45".
if (typeof document !== 'undefined') effect(() => void document.documentElement.toggleAttribute('data-h12', names.value.h12));
/** Whether dots have letters: only when that was chosen, and there is a name to take one from. */
export const lettered = computed(() => settings.value.mark === 'letter' && settings.value.family.length > 0);
if (typeof document !== 'undefined')
  effect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-family', lettered.value);
    root.toggleAttribute('data-flat', settings.value.waves === 0);
    root.toggleAttribute('data-left', settings.value.left);
  });
if (typeof document !== 'undefined')
  effect(() => {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(cssVars(palette.value))) root.style.setProperty(k, v);
    root.style.colorScheme = palette.value.dark ? 'dark' : 'light';
    root.dataset.heading = settings.value.heading;
  });

const atTop = signal<string | null>(null);
/** Tells the frame which colour is at the top of the screen, so the phone's status bar can continue it. */
export const tintChrome = (hex: string): void => void (atTop.value = hex);
export const topColor = (): string | null => atTop.peek();

/** Where a day stands in the week, 0 for the first. A week goes from shallow to deep, on whichever day it begins. */
export const depthOf = (d: Day): number => (dow(d) - weekStart.value + 7) % 7;
export const dayTone = (d: Day): string => toHex(d === today.value ? palette.value.today : palette.value.days[depthOf(d)]);
/** The colours of a day for a style: its own step of the ramp, or today's. */
export const dayBg = (d: Day): string => (d === today.value ? 'var(--today)' : `var(--d${depthOf(d)})`);
export const dayInk = (d: Day): string => (d === today.value ? 'var(--today-ink)' : `var(--i${depthOf(d)})`);
export const dayBlock = (d: Day): string => (d === today.value ? 'var(--today-b)' : `var(--b${depthOf(d)})`);

// ---------------------------------------------------------------- weather

export const forecast = signal<Forecast | null>(null);
let wxAbort: AbortController | null = null;
let wxTried = { for: '', at: 0 };
const WX = 'eventide.weather';
const wantsWeather = computed(() => settings.value.weather);
/** The same spot, with days cut by the same clock, and not older than a day: better no forecast than last week's. */
const fits = (f: Forecast | null, p: Place, z: Zone) => !!f && f.lat === p.lat && f.lon === p.lon && (f.tz ?? z.id) === z.id && Date.now() - f.fetched < 86_400_000;
effect(() => {
  const p = place.value;
  const z = zone.value;
  const d = today.value;
  if (!wantsWeather.value) {
    forecast.value = null;
    return;
  }
  if (PREVIEW) {
    forecast.value = sampleForecast(p, d, z.offset(now.peek()));
    return;
  }
  const kept = local.get<Forecast>(WX);
  forecast.value = fits(kept, p, z) ? kept : null;
  void refreshWeather();
});
// The app may stay open for days: look again when it comes back into view, when the net does, and every half hour while it is looked at.
if (typeof document !== 'undefined') {
  const look = () => !document.hidden && void refreshWeather();
  document.addEventListener('visibilitychange', look);
  addEventListener('online', () => ((wxTried.at = 0), look()));
  setInterval(look, 60_000);
}
export async function refreshWeather(): Promise<void> {
  if (PREVIEW || !settings.peek().weather) return;
  const p = place.peek();
  const z = zone.peek();
  const f = forecast.peek();
  const asked = `${p.lat},${p.lon},${z.id}`;
  if ((fits(f, p, z) && Date.now() - f!.fetched < 30 * 60_000) || (wxTried.for === asked && Date.now() - wxTried.at < 2 * 60_000)) return;
  wxTried = { for: asked, at: Date.now() };
  wxAbort?.abort();
  const mine = (wxAbort = new AbortController());
  try {
    const next = await fetchForecast(p.lat, p.lon, z.id, mine.signal);
    if (mine.signal.aborted) return;
    forecast.value = next;
    local.set(WX, next);
  } catch {
    // Offline: keep the last one while it is worth something, and try again in a while.
    if (wxAbort === mine && !fits(f, p, z)) forecast.value = null;
  }
}

// ---------------------------------------------------------------- where we are

export type View = 'timeline' | 'month' | 'week' | 'year';
const LAST = 'eventide.view';
/** The one somebody wants to begin with. Where the days are always there, that is the one beside them. */
export function beginsWith(): View {
  const { start } = settings.peek();
  const v = start === 'last' ? local.get<View>(LAST) : start;
  const own = v && ['timeline', 'month', 'week', 'year'].includes(v) ? v : 'timeline';
  return wide.peek() && own === 'timeline' ? 'month' : own;
}
export const view = signal<View>(beginsWith());
effect(() => local.set(LAST, view.value));
/** The day the views agree they are looking at. */
export const focus = signal<Day>(today.peek());
export interface OpenDay {
  day: Day;
  /** Where it grew from, for the transition. */
  from: DOMRect | null;
  /** The date numeral it grew from. */
  num: Numeral | null;
  /** The place itself: a row of the days, a cell of the month, a column or a card of the week. */
  by?: Element | null;
}
export interface Numeral {
  /** The middle of what is written, not of the room it has. */
  x: number;
  y: number;
  size: number;
}
/** Where the numeral of a day stands inside a band, a cell or the head of a column, if it has one. */
export function numeralIn(el: Element | null | undefined): Numeral | null {
  const b = el?.matches('[data-num]') ? el : el?.querySelector('[data-num]');
  if (!b) return null;
  const line = b.getBoundingClientRect();
  const text = document.createRange();
  text.selectNodeContents(b);
  const r = text.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: line.top + line.height / 2, size: parseFloat(getComputedStyle(b).fontSize) };
}
export const openedDay = signal<OpenDay | null>(null);
/** Asks a view to bring a day into place. */
export const seek = signal<{ day: Day; smooth: boolean; n: number }>({ day: today.peek(), smooth: false, n: 0 });
/** A splash: something was dropped on this day. */
const splash = signal<{ day: Day; id: string; n: number; at: number; carried: boolean } | null>(null);
/** The last one, as long as it is new. What comes into view later does not play it once more. */
export const landing = () => {
  const s = splash.value;
  return s && Date.now() - s.at < 2000 ? s : null;
};

// Left open overnight, whatever showed today shows the new one.
let lately = today.peek();
effect(() => {
  const was = lately;
  lately = today.value;
  if (lately === was) return;
  if (focus.peek() === was) focus.value = lately;
  if (openedDay.peek()?.day === was) openedDay.value = { day: lately, from: null, num: null };
});

/** What is being tried out in Appearance, with the app to be seen above it: the sky over today, or the days. */
export const tuning = signal<'sky' | 'days' | null>(null);

let seekN = 0;
export function goTo(day: Day, smooth = true): void {
  batch(() => {
    focus.value = day;
    seek.value = { day, smooth, n: ++seekN };
  });
}
export function show(v: View): void {
  view.value = v;
}
export function openDay(day: Day, el?: Element | null): void {
  batch(() => {
    focus.value = day;
    openedDay.value = { day, from: el?.getBoundingClientRect() ?? null, num: numeralIn(el), by: el };
  });
}

/** The day something new is for when none is named: the one whose page is open, or the one chosen in the month. */
export const dayOnShow = (): Day | undefined => openedDay.value?.day ?? (view.value === 'month' ? focus.value : undefined);

// ---------------------------------------------------------------- layers

export type Layer =
  /** `rung`: a notification led to it. `by`: where on a large screen the card stands. */
  | { kind: 'event'; occ: Occ; rung?: boolean; by?: Anchor }
  | { kind: 'edit'; draft: Draft; todo?: boolean; occ?: Occ }
  /** `last`: when it is for several days. */
  | { kind: 'quick'; text?: string; day?: Day; last?: Day; from?: number; to?: number; todo?: boolean; set?: ByHand; by?: Anchor }
  | { kind: 'search'; text?: string }
  | { kind: 'menu' }
  | { kind: 'settings' }
  | { kind: 'keys' }
  | { kind: 'themes'; part?: 'layout' }
  | { kind: 'people' }
  /** `link`: to a calendar somebody may want to follow. */
  | { kind: 'connect'; link?: string }
  | { kind: 'file'; found: Found[] }
  | { kind: 'calendar'; id: string }
  | { kind: 'place' }
  | { kind: 'bases' }
  | { kind: 'arrange' }
  | { kind: 'news' }
  | { kind: 'notify' }
  | { kind: 'bin' }
  | { kind: 'copy'; occ: Occ }
  | { kind: 'free'; from: Day }
  | { kind: 'scope'; verb: string; not?: Scope; pick: (s: Scope | null) => void }
  | ({ kind: 'ask'; pick: (yes: boolean) => void } & Question);
/** One with two answers. Closed without either it is a no. */
export interface Question {
  title: string;
  text: string;
  yes: string;
  no: string;
  danger?: boolean;
}
export type Placed = Layer & { n: number; leaving?: boolean };

export const layers = signal<Placed[]>([]);
let layerN = 0;
export function push(l: Layer): void {
  if (layers.value.some((x) => x.kind === l.kind && !x.leaving)) return;
  if (l.kind === 'event' && wide.peek()) l = { ...l, by: l.by ?? besideEvent(l.occ) };
  layers.value = [...layers.value, { ...l, n: ++layerN }];
}
/** A card beside what it is about, which leaves everything around it awake. */
export const isCard = (l: Layer): boolean => (l.kind === 'event' || l.kind === 'quick') && !!l.by && wide.value;
/** Something is open that wants an answer first. */
export const busy = (): boolean => layers.value.some((l) => !l.leaving && !isCard(l));
/** Starts the exit; the layer removes itself when it has finished leaving. */
export function pop(n?: number): void {
  const open = layers.value.filter((l) => !l.leaving);
  const id = n ?? open[open.length - 1]?.n;
  layers.value = layers.value.map((l) => (l.n === id ? { ...l, leaving: true } : l));
}
export function popAll(): void {
  layers.value = layers.value.map((l) => ({ ...l, leaving: true }));
}
export const gone = (n: number) => {
  layers.value = layers.value.filter((l) => l.n !== n);
};
if (typeof document !== 'undefined')
  effect(() => {
    if (!atTop.value) return;
    // An open sheet darkens what is behind it (.veil), the status bar included.
    const shaded = layers.value.some((l) => !l.leaving && l.kind !== 'themes' && !isCard(l));
    const hex = shaded ? shade(atTop.value) : atTop.value;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', hex);
    for (const el of [document.documentElement, document.body, document.querySelector<HTMLElement>('.status-strip')]) if (el) el.style.backgroundColor = hex;
  });
function shade(hex: string): string {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${c.map((v, i) => Math.round(v * 0.64 + [4, 14, 22][i] * 0.36).toString(16).padStart(2, '0')).join('')}`;
}

export interface Toast {
  n: number;
  text: string;
  action?: { label: string; run: () => void };
  /** For how long. */
  ms: number;
}
export const toast = signal<Toast | null>(null);
let toastN = 0;
let toastTimer = 0;
export function say(text: string, action?: Toast['action'], ms = action ? 6500 : 3200): void {
  toast.value = { n: ++toastN, text, action, ms };
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.value = null), ms);
}

export interface MenuItem {
  label: string;
  icon: string;
  danger?: boolean;
  run: () => void;
}
/** Opens under `y`, or above `top` when there is no room. */
export const menu = signal<{ x: number; y: number; top: number; title: string; sub: string; items: MenuItem[] } | null>(null);

// ---------------------------------------------------------------- changing things

/** Replaced by the sync engine when a real calendar is connected. `moved`: events that had to be given another id, and so another address. */
export const outbox: { push: (c: Change[], before: Change[]) => void; gone?: (o: Occ, was: string, left: string | null) => void; collection: (calId: string) => string; moved: Map<string, { href: string; uid: string }> } = {
  push: () => undefined,
  collection: (calId) => `/${calId}/`,
  moved: new Map(),
};

const settle = (changes: Change[], from: string): Change[] =>
  // An event that changed calendars needs an address inside the new one.
  changes.map((c) => (c.calId === from || c.ics === null ? c : { ...c, href: outbox.collection(c.calId) + c.href.slice(c.href.lastIndexOf('/') + 1) }));

/** The ways back from the last changes, for the keyboard. */
const past: { cals: string[]; undo: () => void }[] = [];

/** Applies edits, hands them to storage and sync, and returns the way back. */
function enact(changes: Change[]): () => void {
  const before = store.apply(changes);
  outbox.push(changes, before);
  const after = new Map(changes.map((c) => [resKey(c.calId, c.href), c.ics]));
  const undo = () => {
    const i = past.findIndex((x) => x.undo === undo);
    if (i >= 0) past.splice(i, 1);
    // If someone else changed it in the meantime, only our part is taken back.
    const back = before.map((u) => {
      const key = resKey(u.calId, u.href);
      const to = outbox.moved.get(key);
      const own = (ics?: string | null) => (ics && to ? withUid(ics, to.uid) : (ics ?? null));
      const href = to?.href ?? u.href;
      const [ics, ours, cur] = [own(u.ics), own(after.get(key)), store.resource(resKey(u.calId, href))?.ics];
      return { ...u, href, ics: ics && cur && ours && cur !== ours ? merge3(ours, ics, cur).ics : ics };
    });
    outbox.push(back, store.apply(back));
  };
  past.push({ cals: changes.map((c) => c.calId), undo });
  if (past.length > 30) past.shift();
  return undo;
}

/** Takes back the last change that is still there to take back. */
export function undoLast(): void {
  // What was done in calendars that have since gone, as after signing in or out, is not coming back. Nor is it where one now only looks.
  while (past.length && !past[past.length - 1].cals.every((id) => store.calendar(id) && !store.calendar(id)!.readOnly)) past.pop();
  const last = past[past.length - 1];
  if (!last) return say(tr`Nothing to undo`);
  last.undo();
  say(tr`Undone`);
}

/** `carried`: put there by hand, so it lies where the eyes already are, and no view needs to turn to it. */
export function commit(changes: Change[], text: string, at?: { day: Day; carried?: boolean }): void {
  if (!changes.length) return;
  tap();
  const undo = enact(changes);
  if (at) {
    const mine = (o: Occ) => changes.some((c) => c.ics && o.ev.key === resKey(c.calId, c.href));
    const hit = store.day(at.day).find((o) => mine(o) || store.twins(o).some(mine));
    splash.value = { day: at.day, id: hit?.id ?? '', n: (splash.peek()?.n ?? 0) + 1, at: Date.now(), carried: !!at.carried };
  }
  say(text, { label: tr`Undo`, run: undo });
}

/** Only this calendar is shown in the month and the year, and in the week of a large screen, where there is room to say so. */
export const only = signal<string | null>(null);
effect(() => {
  const id = only.value;
  if (id && (settings.value.hidden.includes(id) || !store.calendars.value.some((c) => c.id === id))) only.value = null;
});
/** The same as `only`, where it is in force. */
export const lookedAt = (): string | null => (openedDay.peek() || view.peek() === 'timeline' || (view.peek() === 'week' && !desk.peek()) ? null : only.peek());
/** While one calendar is looked at, that is where new events go. */
export const aimedAt = (): Calendar | undefined => writable.peek().find((c) => c.id === lookedAt());

export function blankDraft(day: Day, from?: number, to?: number): Draft {
  const s = settings.value;
  let start = from;
  if (start === undefined) start = day === today.value ? Math.min(23 * 60, Math.ceil((nowMin.value + 5) / 30) * 30) : 9 * 60;
  return {
    title: '', calId: (aimedAt() ?? defaultCalendar.value)?.id ?? '', allDay: false, tz: zone.value.id,
    start: day * DAY_MS + start * 60_000, end: day * DAY_MS + (to ?? start + s.length) * 60_000,
    place: '', geo: null, notes: '', url: '', rule: null, alarms: s.alert === null ? [] : [s.alert], travel: 0,
  };
}

/** The day it falls on here: something kept in another time zone may already be on the next one. */
const dayOf = (d: Draft): Day => {
  const there = !d.allDay && d.tz !== zone.value.id && zoneFor(d.tz);
  return wallDay(there ? utcToWall(zone.value, wallToUtc(there, d.start)) : d.start);
};

/** Said when something goes where it cannot be seen. */
const unseen = (calId: string): string => (settings.value.hidden.includes(calId) ? tr`. ${store.calendar(calId)?.name ?? tr`Its calendar`} is hidden` : '');

export function addDraft(d: Draft, text?: string): void {
  // The calendar it was meant for may have gone while it was being written.
  if (!store.calendar(d.calId)) d = { ...d, calId: defaultCalendar.value?.id ?? '' };
  if (!d.calId) return say(tr`There is no calendar to put it in`);
  if (lookedAt() && lookedAt() !== d.calId) only.value = null; // what is new is seen
  const { uid, ics } = createIcs(d);
  const n = names.value;
  const day = dayOf(d);
  const when = day === today.value ? tr`today` : day === today.value + 1 ? tr`tomorrow` : n.date(day, today.value);
  commit([{ calId: d.calId, href: `${outbox.collection(d.calId)}${uid}.ics`, ics }], (text ?? tr`Added ${plainTitle(d.title)}, ${when}`) + unseen(d.calId), { day });
}

const askScope = (verb: string, not?: Scope): Promise<Scope | null> =>
  // The question is open already: a second tap is not a second question.
  layers.value.some((l) => l.kind === 'scope' && !l.leaving) ? Promise.resolve(null) : new Promise((pick) => push({ kind: 'scope', verb, not, pick }));

/** "Lunch with Kim moved to Friday 25 Dec" */
const movedTo = (title: string, day: Day) => tr`${plainTitle(title)} moved to ${names.value.date(day, today.value, 'long')}`;

const calName = (o: Occ): string => store.calendar(o.ev.calId)?.name ?? tr`another calendar`;
/** The same event in another calendar stays where it was, and turns up there now. */
const butNot = (o: Occ): string => (store.twins(o).length ? tr`, but not in ${andList(store.twins(o).map(calName))}` : '');

/** One of a series that is still one: which of them is meant? Null when nobody says. `not`: what cannot be meant. */
const scopeOf = async (o: Occ, verb: string, not?: Scope): Promise<Scope | null> => (store.current(o)?.repeats ? askScope(verb, not) : 'all');

const ask = (q: Question): Promise<boolean> =>
  layers.value.some((l) => l.kind === 'ask' && !l.leaving) ? Promise.resolve(false) : new Promise((pick) => push({ kind: 'ask', ...q, pick }));

/** What guests hear of. An alert or the time it takes to get there is only for oneself. */
const HEARD: (keyof Draft)[] = ['title', 'calId', 'allDay', 'start', 'end', 'tz', 'place', 'notes', 'url', 'rule'];
/** Those who are told by iCloud when this one changes, and what they hear cannot be unsaid. */
const partyAt = (ev: CalEvent) => {
  const me = account.value;
  return me && store.calendar(ev.calId)?.source === 'icloud' ? partyOf(ev, me) : null;
};
/** So that is asked first. Answers at once, and with yes, when nobody else has to do with it. */
export function mayTell(ev: CalEvent, what: 'delete' | 'save' | 'move' | 'back'): Promise<boolean> | true {
  const p = partyAt(ev);
  if (!p || (p.host && what === 'back')) return true;
  const n = many(p.guests, 'guest');
  if (p.host) {
    const { name } = p.host;
    return ask(
      what === 'delete'
        ? { title: tr`Delete the invitation?`, text: name ? tr`${name} is told that you are not coming.` : tr`Whoever invited you is told that you are not coming.`, yes: tr`Delete`, no: tr`Keep it`, danger: true }
        : { title: name ? tr`${name} has invited you` : tr`You are a guest here`, text: tr`Only whoever invited you can change it for everybody. iCloud may turn down a change of yours.`, yes: tr`Try anyway`, no: tr`Leave it as it is` },
    );
  }
  if (what === 'back') return ask({ title: tr`Invite ${n} again?`, text: tr`iCloud tells them that it is on after all.`, yes: tr`Put back and tell them`, no: tr`Leave it deleted` });
  return ask(
    what === 'delete'
      ? { title: tr`Cancel it for ${n}?`, text: tr`iCloud tells them that it is off.`, yes: tr`Delete and tell them`, no: tr`Keep it`, danger: true }
      : { title: tr`Tell ${n}?`, text: tr`iCloud sends them the change.`, yes: what === 'move' ? tr`Move and tell them` : tr`Save and tell them`, no: what === 'move' ? tr`Leave it as it is` : tr`Not yet` },
  );
}

export async function saveDraft(o: Occ, d: Draft): Promise<boolean> {
  const { rule } = draftOf(o);
  // How often it repeats cannot be said of one alone.
  const scope = await scopeOf(o, tr`Change which ones?`, newRhythm(o, d) || rule?.until !== d.rule?.until || rule?.count !== d.rule?.count ? 'this' : undefined);
  if (!scope) return false;
  // Somebody else may have changed it since it was opened here, or deleted it.
  const meanwhile = () => {
    const cur = store.current(o);
    return cur && { cur, old: draftOf(cur), out: rebase(d, draftOf(o), draftOf(cur)) };
  };
  let is = meanwhile();
  if (is && HEARD.some((k) => JSON.stringify(is!.out[k]) !== JSON.stringify(is!.old[k]))) {
    const may = mayTell(is.cur.ev, 'save');
    if (may !== true) {
      if (!(await may)) return false;
      is = meanwhile(); // or did so while the question was up
    }
  }
  if (!is) {
    addDraft(o.repeats ? { ...d, rule: null } : d, tr`${plainTitle(d.title)} had been deleted. It is back`);
    return true;
  }
  const { cur, old, out } = is;
  const day = dayOf(out);
  const left = out.start !== old.start || out.end !== old.end ? butNot(cur) : '';
  commit(settle(saveEdit(store.get(o.ev.key)!, cur, out, scope), cur.ev.calId), (day === cur.day ? tr`Saved` : movedTo(out.title, day)) + left + (out.calId === cur.ev.calId ? '' : unseen(out.calId)), { day });
  return true;
}

/** Moves one occurrence, and asks only when others hear of it; the toast can undo it. `at`: from when to when, in minutes. Without it, it keeps its time. */
export function moveOcc(was: Occ, toDay_: Day, at?: [number, number]): void {
  const may = mayTell(was.ev, 'move');
  if (may === true) moveNow(was, toDay_, at);
  else void may.then((yes) => yes && moveNow(was, toDay_, at));
}
function moveNow(was: Occ, toDay_: Day, at?: [number, number]): void {
  const o = store.current(was);
  if (!o) return say(tr`${plainTitle(was.ev.title)} has been deleted`);
  const d = draftOf(o);
  if (at) {
    // An hour it is dropped on is one of the clock here, wherever its own times are kept.
    const there = d.tz !== zone.value.id && zoneFor(d.tz);
    [d.start, d.end] = at.map((m) => toDay_ * DAY_MS + m * 60_000).map((wall) => (there ? utcToWall(there, wallToUtc(zone.value, wall)) : wall));
  } else {
    d.start += (toDay_ - o.day) * DAY_MS;
    d.end += (toDay_ - o.day) * DAY_MS;
  }
  const time = (m: number) => names.value.time(m);
  const text = toDay_ !== o.day || !at ? movedTo(d.title, toDay_) : at[0] === o.startMin ? tr`${plainTitle(o.ev.title)} now ends at ${time(at[1])}` : tr`${plainTitle(o.ev.title)} moved to ${time(at[0])}`;
  commit(saveEdit(store.get(o.ev.key)!, o, d, o.repeats ? 'this' : 'all'), text + butNot(o), { day: toDay_, carried: true });
}

/** `sure` runs once it is certain, just before it is gone: whatever shows it can close as it was. */
export async function deleteOcc(o: Occ, sure?: () => void): Promise<void> {
  const scope = await scopeOf(o, tr`Delete which ones?`);
  if (!scope || !(await mayTell(o.ev, 'delete'))) return;
  sure?.();
  const cur = store.current(o);
  const was = store.resource(o.ev.key)?.ics;
  if (cur && was) {
    const change = removeOcc(store.get(o.ev.key)!, cur, scope);
    const also = store.twins(cur);
    outbox.gone?.(cur, was, change[0].ics);
    commit(change, tr`Deleted ${plainTitle(cur.ev.title)}` + (also.length ? tr`. Still in ${andList(also.map(calName))}` : ''));
  }
  else say(tr`${plainTitle(o.ev.title)} had already been deleted`);
}

/** Puts a copy into another calendar without asking further. */
export function copyTo(was: Occ, calId: string, all: boolean, as: string | null): void {
  const o = store.current(was);
  if (!o) return say(tr`${plainTitle(was.ev.title)} has been deleted`);
  const { uid, ics } = copyIcs(store.get(o.ev.key)!, o, all, as);
  commit([{ calId, href: `${outbox.collection(calId)}${uid}.ics`, ics }], (as === null ? tr`Copied to ${store.calendar(calId)?.name}` : tr`Shown as taken in ${store.calendar(calId)?.name}`) + unseen(calId), { day: o.day });
}

/** Events from a file, for one of the calendars there are. What is in it already is brought up to date. `day`: where to look then. */
export function takeIn(list: Resource[], calId: string, text: string, day: Day): void {
  const uids = (p?: Parsed) => p?.master?.uid ?? p?.overrides[0]?.uid ?? '';
  const here = new Map<string, string>();
  const away = new Set<string>();
  for (const r of store.resources()) {
    const uid = uids(store.get(resKey(r.calId, r.href)));
    if (r.calId === calId) here.set(uid, r.href);
    else away.add(uid);
  }
  commit(list.map((r) => {
    const uid = uids(parseResource(r.calId, r.href, r.ics));
    const own = newUid();
    // Two calendars of one account may not hold the same one.
    return { calId, href: here.get(uid) ?? `${outbox.collection(calId)}${own}.ics`, ics: adopt(r.ics, away.has(uid) && !here.has(uid) ? own : undefined) };
  }), text + unseen(calId), { day });
}

export function duplicateOcc(o: Occ): void {
  const d = { ...draftOf(o), rule: null };
  if (store.calendar(d.calId)?.readOnly) d.calId = defaultCalendar.value?.id ?? d.calId;
  push({ kind: 'edit', draft: d });
}

export function tickTodo(was: Occ): void {
  const o = store.current(was);
  if (!o) return;
  const done = todoState(was.ev.title) !== 'done';
  const d = { ...draftOf(o), title: asTodo(o.ev.title, done) };
  const undo = enact(saveEdit(store.get(o.ev.key)!, o, d, o.repeats ? 'this' : 'all'));
  if (done) say(tr`Done: ${plainTitle(o.ev.title)}`, { label: tr`Undo`, run: undo });
}

export const canEdit = (o: Occ): boolean => !store.calendar(o.ev.calId)?.readOnly;

/** What I have said to an invitation: 'waiting' when nothing yet. Null where nobody else has invited me. */
export function answered(ev: CalEvent): Person['status'] | null {
  const me = account.value;
  return me && ev.people.length && store.calendar(ev.calId)?.source === 'icloud' ? answerIn(ev, me) : null;
}
/** It is not certain that it takes place, or not with me. */
export const unsure = (ev: CalEvent): boolean => ev.status === 'tentative' || ['waiting', 'tentative'].includes(answered(ev) ?? '');

/** Whoever invited hears of it when "Undo" has gone from the screen. */
export async function reply(was: Occ, to: Answer): Promise<void> {
  const scope = await scopeOf(was, tr`Answer for which ones?`, 'future');
  const o = store.current(was);
  if (!scope) return;
  if (!o) return say(tr`${plainTitle(was.ev.title)} has been deleted`);
  if (answered(o.ev) === to && (scope === 'this' || !o.repeats)) return;
  const host = partyOf(o.ev, account.peek()!)?.host?.name;
  commit(answerOcc(store.get(o.ev.key)!, o, account.peek()!, to, scope === 'all'), host ? tr`${host} is told` : tr`Your answer is on its way`);
}

export const yearStart = (d: Day) => toDay(new Date(d * DAY_MS).getUTCFullYear(), 1, 1);
