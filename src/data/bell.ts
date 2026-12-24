/** Notifications on this device: saying yes to them, what the server is told about them, and the number on the icon. The server does the rest. */
import { computed, effect, signal } from '@preact/signals';
import { DAY_MS, isoDate } from '../core/cal.ts';
import { BORN } from '../core/cards.ts';
import { newUid } from '../core/event.ts';
import { mark } from '../core/news.ts';
import type { Signup, Standing } from '../core/notify.ts';
import { resKey } from '../core/types.ts';
import { lang } from '../core/words.ts';
import { fahrenheit, local, mode, names, PREVIEW, settings, store, zone } from '../state.ts';
import { account, house, sync } from './account.ts';
import { api, bodyOf, feel, Trouble } from './dav.ts';
import { unread } from './journal.ts';

const KEY = 'eventide.bell';
interface Mine {
  /** What the server calls this device. Made up here, it says nothing about it. */
  device: string;
  on: boolean;
  /** A fingerprint of what the server was last told, so that it only hears what is new. */
  told?: string;
  /** The key of the server that the mailbox is for, for browsers that do not say. */
  key?: string;
  /** Turned off, and the server has not heard of it yet. */
  owed?: boolean;
  /** Whether this person has been told that there are notifications. */
  offered?: boolean;
}
export const mine = signal<Mine>(local.get<Mine>(KEY) ?? { device: newUid().toLowerCase(), on: false });
const keep = (p: Partial<Mine>) => {
  mine.value = { ...mine.peek(), ...p };
  local.set(KEY, mine.value);
};
/** The same number from now on, also for what goes along from device to device. */
export function myself(): string {
  if (!local.get(KEY)) keep({});
  return mine.peek().device;
}
if (typeof window !== 'undefined') addEventListener('storage', (e) => void (e.key === KEY && e.newValue && (mine.value = local.get<Mine>(KEY) ?? mine.peek())));

/** What the server last said: whether it reads the calendars, and what comes next. */
export const standing = signal<Standing | null>(null);

const saidYes = () => (typeof Notification === 'undefined' ? 'default' : Notification.permission);
const permission = signal<NotificationPermission>(saidYes());
/** Whether there can be notifications here, or what is in the way. */
export type Able = 'yes' | 'preview' | 'home' | 'old' | 'refused' | 'account' | 'server';
export const able = computed<Able>(() => {
  if (PREVIEW) return 'preview';
  // Only an app on the Home Screen may have them there, and only that one knows how.
  if (!('PushManager' in window) || !('Notification' in window) || !('serviceWorker' in navigator)) return (navigator as { standalone?: boolean }).standalone === false ? 'home' : 'old';
  if (permission.value === 'denied') return 'refused';
  if (!account.value) return 'account';
  return house.value?.user && !house.value.bell ? 'server' : 'yes';
});
export const on = computed(() => mine.value.on && able.value === 'yes');

// ---------------------------------------------------------------- what the server is told

const born = computed((): Signup['born'] => {
  void store.version.value;
  if (!store.calendar(BORN)) return [];
  return store.resources().filter((r) => r.calId === BORN).flatMap((r): Signup['born'] => {
    const m = store.get(resKey(BORN, r.href))?.master;
    return m ? [[m.title, isoDate(Math.floor(m.startUtc / DAY_MS)).replace(/^1604-/, '')]] : [];
  });
});
const about = computed((): Omit<Signup, 'box' | 'device'> => {
  const s = settings.value;
  const cals = store.calendars.value;
  return {
    wishes: s.notify, lang: lang.value, tag: names.value.tag, h12: names.value.h12, tz: zone.value.id, fahrenheit: fahrenheit.value, place: s.place && { name: s.place.name, lat: s.place.lat, lon: s.place.lon },
    off: s.quiet, told: s.told,
    names: Object.fromEntries(cals.filter((c) => c.source === 'icloud' && s.looks[c.id]?.name).map((c) => [c.id, c.name])),
    links: cals.filter((c) => c.source === 'feed' && c.url).map((c) => ({ id: c.id, url: c.url!, name: c.name })),
    born: born.value,
  };
});
const print = (endpoint: string) => mark(JSON.stringify([account.peek()?.user, endpoint, about.peek()]));

const ask = async <T = Standing>(m: object, init: RequestInit = {}): Promise<T> =>
  JSON.parse(await bodyOf(await api('bell', { method: 'POST', body: JSON.stringify({ device: mine.peek().device, ...m }), headers: { 'content-type': 'application/json' }, ...init }))) as T;

const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const worker = (): Promise<ServiceWorkerRegistration> =>
  Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Trouble('server', 'The app is not quite installed yet. Close it, open it again and try once more.')), 10_000))]);

/** Where the phone takes in what is sent to it. Made anew when it is gone, or when the server signs with another key by now. */
async function mailbox(): Promise<PushSubscription> {
  const key = house.peek()?.bell ?? (await feel()).bell;
  if (!key) throw new Trouble('server', 'This server cannot send notifications.');
  const { pushManager } = await worker();
  const old = await pushManager.getSubscription();
  const by = old?.options?.applicationServerKey;
  if (old && (by ? new Uint8Array(by).join() === bytes(key).join() : mine.peek().key === key)) return old;
  await old?.unsubscribe();
  try {
    const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
    keep({ key });
    return sub;
  } catch {
    throw new Trouble('server', 'The phone could not set up notifications just now. Check the connection and try again.');
  }
}

let enrolling: Promise<void> | null = null;
const enrol = (): Promise<void> =>
  (enrolling ??= (async () => {
    const sub = await mailbox();
    const { endpoint, keys } = sub.toJSON();
    const told = print(endpoint!);
    standing.value = await ask({ do: 'on', ...about.peek(), box: { endpoint, p256dh: keys!.p256dh, auth: keys!.auth } });
    keep({ on: true, told, owed: false });
  })().finally(() => (enrolling = null)));

/** Has to be called right from the tap: only then may the phone ask. False: the person said no. */
export async function turnOn(): Promise<boolean> {
  permission.value = await Notification.requestPermission();
  if (permission.value !== 'granted') return false;
  keep({ offered: true });
  await enrol();
  return true;
}
/** Nothing arrives any more from this moment, whether or not the server can be reached. */
async function shut(): Promise<void> {
  keep({ on: false, told: undefined });
  standing.value = null;
  void navigator.clearAppBadge?.().catch(() => undefined);
  const sub = await worker().then((r) => r.pushManager.getSubscription()).catch(() => null);
  await sub?.unsubscribe().catch(() => undefined);
}
export async function turnOff(): Promise<void> {
  keep({ owed: true });
  await shut();
  void settle();
}
const settle = () => ask({ do: 'off' }).then(() => keep({ owed: false }), () => undefined);
/** Signing out: the server hears of it together with that. */
export async function quit(): Promise<void> {
  if (!mine.peek().on) return;
  await shut();
  keep({ offered: false });
}

/** 'sent', or why not. */
export const test = () => ask<{ fate: 'sent' | 'later' | 'refused' | 'gone' }>({ do: 'test' }).then(async ({ fate }) => {
  if (fate === 'gone') await enrol();
  return fate;
});
export const later = (at: number, title: string, body: string, to: string) => ask({ do: 'later', at, title, body, to });
export const refresh = () => ask({ do: 'look' }).then((s) => void (standing.value = s), () => undefined);

// ---------------------------------------------------------------- keeping in step

/** When the calendars have been compared with the server, or it is clear that they cannot be for now. */
const settled = (ms = 15_000): Promise<void> => {
  const from = Date.now();
  return new Promise((ok) => {
    let stop: () => void = () => undefined;
    const done = () => {
      clearTimeout(clock);
      queueMicrotask(() => stop());
      ok();
    };
    const clock = setTimeout(done, ms);
    stop = effect(() => {
      const s = sync.value;
      if ((s.last ?? 0) >= from || s.phase === 'offline' || s.phase === 'problem' || s.phase === 'signin') done();
    });
  });
};

/** The number on the icon is the one in the menu. */
const unseen = computed(() => (on.value && settings.value.notify.news ? unread.value : 0));
let count = -1;
/** Tells the server what has changed here since it last heard: the wishes, or how much of the news is still unseen. */
async function tell(init?: RequestInit): Promise<void> {
  if (!on.peek() || !account.peek()) return;
  try {
    const sub = await (await worker()).pushManager.getSubscription();
    if (!sub || print(sub.endpoint) !== mine.peek().told) await enrol();
    if (count === unseen.peek()) return;
    count = unseen.peek();
    const s = await ask({ do: 'seen', badge: count }, init);
    if (s.on) standing.value = s;
    else await enrol(); // it has forgotten this device, or could not deliver to where it was
  } catch {
    count = -1; // another time
  }
}

export function start(): void {
  if (!('serviceWorker' in navigator)) return;
  let clock = 0;
  const soon = (ms = 1500) => {
    clearTimeout(clock);
    clock = window.setTimeout(() => {
      clock = 0;
      void tell();
    }, ms);
  };
  effect(() => {
    void about.value;
    void unseen.value;
    if (on.value) soon();
  });
  effect(() => {
    if (on.value) void navigator.setAppBadge?.(unseen.value).catch(() => undefined);
  });
  const look = async () => {
    permission.value = saidYes();
    count = -1;
    await settled();
    soon(300);
    if (!account.peek() || mine.peek().on) return;
    if (mine.peek().owed) return void settle();
    // The phone has cleared what the app knew, but not where it takes in notifications: they never stopped coming.
    if (saidYes() === 'granted' && (await worker().then((r) => r.pushManager.getSubscription()).catch(() => null))) keep({ on: true, offered: true });
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') return void look();
    if (!clock) return;
    clearTimeout(clock); // the phone will not wait for the clock
    clock = 0;
    void tell({ keepalive: true });
  });
  void look();
}

/** Somebody who could have notifications hears of it once, when the calendars are there and the app has come to rest. `show` says whether there was room for it. */
export function offer(show: () => boolean): void {
  const could = computed(() => mode.value === 'icloud' && able.value === 'yes' && !mine.value.on && !mine.value.offered && sync.value.phase === 'idle' && !!sync.value.last);
  effect(() => {
    if (could.value) setTimeout(() => could.peek() && show() && keep({ offered: true }), 4000);
  });
}
