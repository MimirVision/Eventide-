/** What the interface needs to know about the connection. The engine behind it is in icloud.ts. */
import { signal } from '@preact/signals';

export interface Account {
  /** The Apple Account the calendars come from, shown in Settings. */
  user: string;
  since: number;
  /** Folder on the server that holds this account's calendars. */
  home?: string;
  /** Set when the calendars are not at Apple. */
  server?: string;
}
export const account = signal<Account | null>(null);

export interface SyncState {
  phase: 'idle' | 'working' | 'offline' | 'problem' | 'signin';
  /** When everything last matched the server. */
  last: number | null;
  /** Edits not yet accepted by the server. */
  waiting: number;
  note: string;
}
export const sync = signal<SyncState>({ phase: 'idle', last: null, waiting: 0, note: '' });
export const setSync = (p: Partial<SyncState>) => (sync.value = { ...sync.value, ...p });

/** In localStorage from the moment someone signs out until both this device and the server are done with it. */
export const LEAVING = 'eventide.leaving';

/** Edits the server turned down. They stay on this device until the person decides. */
export interface Stuck {
  key: string;
  title: string;
  why: string;
}
export const stuck = signal<Stuck[]>([]);

/** For each subscribed calendar when its link last answered, and whether it still does. */
export const links = signal<Record<string, { read: number; mute: boolean }>>({});

/** Why what goes along to other devices is not up to date, in words for heard(). */
export const behind = signal<string | null>(null);
/** Calendars of Eventide's own that are too large to go along. */
export const alone = signal<readonly string[]>([]);

/** Calendar servers besides Apple's that this installation accepts. */
export const servers = signal<string[]>([]);

/** What the server last said about itself, and when. */
export interface House {
  at: number;
  /** Its owner did not say whose accounts it is for. */
  open: boolean;
  /** It knows who we are. */
  user: boolean;
  /** The key it signs notifications with, if it can send any. */
  bell?: string;
  /** It can keep what goes along from device to device. */
  bag?: boolean;
}
export const house = signal<House | null>(null);

/** Filled in by icloud.ts in the installed app; the preview has no server to talk to. */
export const remote: {
  connect?: (user: string, password: string, server?: string) => Promise<number>;
  retry?: (key: string) => void;
  putBack?: (key: string) => void;
  disconnect?: () => Promise<void>;
  now?: (byHand?: boolean) => Promise<void>;
  subscribe?: (url: string) => Promise<string>;
  /** Makes a calendar of the birthdays in the contacts, and says how many there are. */
  birthdays?: () => Promise<number>;
  /** Whether links, own calendars and settings are the same on every device. */
  together?: (on: boolean) => Promise<void>;
} = {};
