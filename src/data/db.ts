/** On-device storage. Falls back to memory when the browser refuses IndexedDB. */
import type { Calendar, Resource } from '../core/types.ts';
import { resKey } from '../core/types.ts';

export interface Queued {
  key: string;
  calId: string;
  href: string;
  /** null means delete. */
  ics: string | null;
  /** The server's version the edit was made from; undefined for something new. */
  etag?: string;
  /** Its content, so that two people's changes can be told apart. */
  base?: string | null;
  /** When it was last edited, to tell a newer edit from the one that was sent. */
  rev?: number;
  /** What was tried before and may have arrived although no answer came, and the number each of them had. */
  sent?: (string | null)[];
  nos?: number[];
  /** Wait until this other entry has gone through. */
  after?: string;
  /** Attempts within one sending, to stop two devices from chasing each other. */
  rounds?: number;
  /** Already given a new id once. */
  renamed?: boolean;
  /** Kept so a failed save can be explained and retried. */
  error?: string;
  tries: number;
  at: number;
  /** Not to be sent before this moment. */
  hold?: number;
}
type Row = { key: string; [k: string]: unknown };

const NAME = 'eventide';
const STORES = ['resources', 'calendars', 'queue', 'meta'] as const;
type StoreName = (typeof STORES)[number];

let opening: Promise<IDBDatabase | null> | null = null;
/** It has worked before, so memory is no substitute: that would be gone with the next start. */
let had = false;
const memory: Record<StoreName, Map<string, unknown>> = { resources: new Map(), calendars: new Map(), queue: new Map(), meta: new Map() };

function open(): Promise<IDBDatabase | null> {
  return (opening ??= new Promise((ok) => {
    try {
      const r = indexedDB.open(NAME, 1);
      r.onupgradeneeded = () => {
        for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'key' });
      };
      r.onsuccess = () => {
        r.result.onversionchange = () => r.result.close();
        r.result.onclose = () => (opening = null);
        had = true;
        ok(r.result);
      };
      r.onerror = r.onblocked = () => ok(null);
    } catch {
      ok(null);
    }
  }));
}

/**
 * One transaction, or the same in memory. While the app sleeps in the background, iOS may drop the connection to the
 * storage: whatever is asked next fails, so it is opened again and asked once more.
 */
async function run<T>(ask: (db: IDBDatabase, ok: (v: T) => void, no: (e: unknown) => void) => void, inMemory: () => T): Promise<T> {
  for (let go = 0; ; go++) {
    const db = await open();
    if (!db && !had) return inMemory();
    try {
      if (!db) throw new Error('The storage of this device cannot be opened.');
      return await new Promise<T>((ok, no) => ask(db, ok, no));
    } catch (e) {
      opening = null;
      if (go || noRoom(e)) throw e;
    }
  }
}

/** Nothing more will be asked. Said at once, it is kept even if the page is closed the next moment. */
function finish(tx: IDBTransaction, ok: () => void, no: (e: unknown) => void): void {
  tx.oncomplete = ok;
  tx.onerror = tx.onabort = () => no(tx.error);
  tx.commit();
}

const all = <T>(store: StoreName): Promise<T[]> =>
  run<T[]>(
    (db, ok, no) => {
      const r = db.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => ok(r.result as T[]);
      r.onerror = () => no(r.error);
    },
    () => [...memory[store].values()] as T[],
  );

const write = (store: StoreName, put: Row[], del: string[] = [], clear = false): Promise<void> =>
  run<void>(
    (db, ok, no) => {
      const tx = db.transaction(store, 'readwrite');
      const s = tx.objectStore(store);
      if (clear) s.clear();
      for (const k of del) s.delete(k);
      for (const r of put) s.put(r);
      finish(tx, ok, no);
    },
    () => {
      if (clear) memory[store].clear();
      for (const k of del) memory[store].delete(k);
      for (const r of put) memory[store].set(r.key, r);
    },
  );

/** Deletes from several stores in one go: all of it goes, or nothing does. */
const sweep = (gone: Partial<Record<StoreName, string[] | 'all'>>): Promise<void> =>
  run<void>(
    (db, ok, no) => {
      const tx = db.transaction(STORES, 'readwrite');
      for (const s of STORES) {
        const keys = gone[s] ?? [];
        if (keys === 'all') tx.objectStore(s).clear();
        else for (const k of keys) tx.objectStore(s).delete(k);
      }
      finish(tx, ok, no);
    },
    () => {
      for (const s of STORES) {
        const keys = gone[s] ?? [];
        if (keys === 'all') memory[s].clear();
        else for (const k of keys) memory[s].delete(k);
      }
    },
  );

/** For what nobody waits for: a failure is noted and goes no further. */
export const later = (p: Promise<unknown>): void => void p.catch((e) => console.warn('Not stored:', e));
export const noRoom = (e: unknown): boolean => (e as DOMException | null)?.name === 'QuotaExceededError';

const row = (r: Resource): Row => ({ ...r, key: resKey(r.calId, r.href) });

export interface CalendarRow extends Calendar {
  key: string;
  /** Collection version markers from the server. For a calendar of Eventide's own, `token` says which bag it is in (bag.ts). */
  ctag?: string;
  token?: string;
  /** One of Eventide's own that is too large to go along to other devices. */
  alone?: boolean;
  /** Everything in it has been fetched at least once. */
  full?: boolean;
  /** Last time the whole list was compared, ms. */
  checked?: number;
  /** A link: when it last answered, ms, and whether it has failed since. */
  read?: number;
  mute?: boolean;
  /** The last answer left something out, or called it empty although it was not. Said twice, it is believed. */
  doubt?: boolean;
}

export const db = {
  resources: () => all<Resource>('resources'),
  putResources: (r: Resource[]) => write('resources', r.map(row)),
  deleteResources: (keys: string[]) => write('resources', [], keys),
  replaceResources: (r: Resource[]) => write('resources', r.map(row), [], true),
  calendars: () => all<CalendarRow>('calendars'),
  putCalendars: (c: Omit<CalendarRow, 'key'>[], replace = false) => write('calendars', c.map((x) => ({ ...x, key: x.id })), [], replace),
  deleteCalendar: (id: string, entries: string[]) => sweep({ calendars: [id], resources: entries }),
  queue: () => all<Queued>('queue'),
  putQueue: (q: Queued[]) => write('queue', q as unknown as Row[]),
  deleteQueue: (keys: string[]) => write('queue', [], keys),
  /** Takes an edit off the queue, unless another window has put a newer one in its place. */
  doneQueue: (key: string, rev = 0) =>
    run<void>(
      (db, ok, no) => {
        const tx = db.transaction('queue', 'readwrite');
        const s = tx.objectStore('queue');
        const r = s.get(key);
        r.onsuccess = () => void (((r.result as Queued | undefined)?.rev ?? 0) <= rev && s.delete(key));
        tx.oncomplete = () => ok();
        tx.onerror = tx.onabort = () => no(tx.error);
      },
      () => void memory.queue.delete(key),
    ),
  async meta<T>(key: string): Promise<T | undefined> {
    return (await all<{ key: string; value: T }>('meta')).find((r) => r.key === key)?.value;
  },
  setMeta: (key: string, value: unknown) => write('meta', [{ key, value }]),
  /** Reads and writes in one go, so that no other window comes between. */
  changeMeta: <T>(key: string, change: (was: T | undefined) => T): Promise<T> =>
    run<T>(
      (db, ok, no) => {
        const tx = db.transaction('meta', 'readwrite');
        const s = tx.objectStore('meta');
        let value: T;
        const r = s.get(key);
        r.onsuccess = () => void s.put({ key, value: (value = change((r.result as { value: T } | undefined)?.value)) });
        tx.oncomplete = () => ok(value);
        tx.onerror = tx.onabort = () => no(tx.error);
      },
      () => {
        const value = change((memory.meta.get(key) as { value: T } | undefined)?.value);
        memory.meta.set(key, { key, value });
        return value;
      },
    ),
  wipe: () => sweep({ resources: 'all', calendars: 'all', queue: 'all', meta: 'all' }),
  /** Deletes everything that a server has as well. What is only on this device stays, and is told; `any` says whether something went. */
  async leave(): Promise<{ any: boolean; stay: string[] }> {
    const [cals, res, queue] = await Promise.all([all<CalendarRow>('calendars'), all<Row & Resource>('resources'), all<Queued>('queue')]);
    const only = new Set([...res.filter((r) => !r.etag), ...queue].map((x) => x.calId));
    const own = new Set(cals.filter((c) => c.source === 'local' && (!c.token || only.has(c.id))).map((c) => c.id));
    const theirs = cals.filter((c) => !own.has(c.id));
    // What the server said about their versions was said to somebody who has gone.
    await write('resources', res.filter((r) => own.has(r.calId) && r.etag).map(({ etag: _, ...r }) => r));
    await write('calendars', cals.filter((c) => own.has(c.id) && c.token).map(({ token: _, ...c }) => c as CalendarRow & Row));
    await sweep({ resources: res.filter((r) => !own.has(r.calId)).map((r) => r.key), calendars: theirs.map((c) => c.key), queue: 'all', meta: 'all' });
    return { any: theirs.length > 0, stay: [...own] };
  },
};
