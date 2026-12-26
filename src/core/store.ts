/** The calendar in memory: parsed files, a per-year index, and undoable changes. */
import { batch, signal } from '@preact/signals';
import { fromDay, toDay, type Day } from './cal.ts';
import { again, occurrences, parseResource, type Change, type Parsed } from './event.ts';
import { UTC, type Zone } from './tz.ts';
import { resKey, type Calendar, type CalEvent, type Occ, type Resource } from './types.ts';
import { tr } from './words.ts';

interface Entry {
  res: Resource;
  p: Parsed;
}
interface YearIndex {
  days: Map<Day, Occ[]>;
  byKey: Map<string, Occ[]>;
}

export class Store {
  calendars = signal<Calendar[]>([]);
  /** Calendars switched off by the person. */
  hidden = signal<ReadonlySet<string>>(new Set());
  /** Events that are left out wherever they are, such as invitations one has said no to. The search still finds them. */
  skip = signal<((ev: CalEvent) => boolean) | null>(null);
  /** What stands in several calendars at the same time is shown once. */
  once = signal(true);
  /** Bumped whenever events change. Every reader below reads it too, so whatever shows a day hears of changes to it. */
  version = signal(0);
  zone: Zone = UTC;

  private entries = new Map<string, Entry>();
  private singles = new Map<number, Set<string>>(); // year -> keys of one-off events
  private series = new Set<string>();
  private years = new Map<number, YearIndex>();
  private loads = new Map<string, number>();
  private loadVersion = -1;

  get size() {
    return this.entries.size;
  }

  setZone(z: Zone): void {
    this.zone = z;
    this.years.clear();
    this.reindexSingles();
    this.version.value = this.version.peek() + 1;
  }

  reset(calendars: Calendar[], resources: Resource[]): void {
    batch(() => {
      this.calendars.value = calendars;
      this.entries.clear();
      this.singles.clear();
      this.series.clear();
      this.years.clear();
      this.add(resources);
      // Also when nothing comes in its place: an empty calendar lies flat.
      this.version.value = this.version.peek() + 1;
    });
  }

  /** Insert or replace files, touching only what changed. */
  add(resources: Resource[]): void {
    for (const res of resources) {
      const key = resKey(res.calId, res.href);
      this.drop(key);
      let p: Parsed;
      try {
        p = parseResource(res.calId, res.href, res.ics);
      } catch {
        continue; // one broken file must not take the calendar down
      }
      this.entries.set(key, { res, p });
      this.file(key, p);
      for (const [y, idx] of this.years) this.indexEntry(idx, y, key, p);
    }
    if (resources.length) this.version.value = this.version.peek() + 1;
  }

  remove(keys: string[]): void {
    for (const k of keys) this.drop(k);
    if (keys.length) this.version.value = this.version.peek() + 1;
  }

  removeCalendar(calId: string): void {
    this.remove([...this.entries.values()].filter((e) => e.res.calId === calId).map((e) => resKey(e.res.calId, e.res.href)));
  }

  get(key: string): Parsed | undefined {
    void this.version.value;
    return this.entries.get(key)?.p;
  }
  resource(key: string): Resource | undefined {
    void this.version.value;
    return this.entries.get(key)?.res;
  }
  resources(): Resource[] {
    void this.version.value;
    return [...this.entries.values()].map((e) => e.res);
  }
  calendar(id: string): Calendar | undefined {
    return this.calendars.value.find((c) => c.id === id);
  }

  /** Apply edits locally and return the changes that would undo them. */
  apply(changes: Change[]): Change[] {
    const undo: Change[] = [];
    for (const c of changes) {
      const was = this.entries.get(resKey(c.calId, c.href));
      undo.unshift({ calId: c.calId, href: c.href, ics: was ? was.res.ics : null });
    }
    this.remove(changes.filter((c) => c.ics === null).map((c) => resKey(c.calId, c.href)));
    this.add(changes.filter((c) => c.ics !== null).map((c) => ({ calId: c.calId, href: c.href, ics: c.ics!, etag: this.entries.get(resKey(c.calId, c.href))?.res.etag })));
    return undo;
  }

  private drop(key: string): void {
    if (!this.entries.delete(key)) return;
    this.series.delete(key);
    for (const s of this.singles.values()) s.delete(key);
    for (const idx of this.years.values()) {
      const old = idx.byKey.get(key);
      if (!old) continue;
      idx.byKey.delete(key);
      for (const o of old)
        for (let d = o.day; d <= o.endDay; d++) {
          const list = idx.days.get(d);
          if (list) {
            const next = list.filter((x) => x.ev.key !== key);
            if (next.length) idx.days.set(d, next);
            else idx.days.delete(d);
          }
        }
    }
  }

  private file(key: string, p: Parsed): void {
    const m = p.master;
    if (m && (m.rule || m.rdates.length)) {
      this.series.add(key);
      return;
    }
    // A margin of a day covers any display time zone.
    for (const e of [...(m ? [m] : []), ...p.overrides]) {
      const a = new Date(e.startUtc - 86_400_000).getUTCFullYear();
      const b = new Date(e.endUtc + 86_400_000).getUTCFullYear();
      for (let y = a; y <= Math.min(b, a + 60); y++) {
        let s = this.singles.get(y);
        if (!s) this.singles.set(y, (s = new Set()));
        s.add(key);
      }
    }
  }

  private reindexSingles(): void {
    this.singles.clear();
    this.series.clear();
    for (const [k, e] of this.entries) this.file(k, e.p);
  }

  private indexEntry(idx: YearIndex, year: number, key: string, p: Parsed): void {
    const from = toDay(year, 1, 1);
    const to = toDay(year + 1, 1, 1) - 1;
    const occ = occurrences(p, from, to, this.zone);
    if (!occ.length) return;
    idx.byKey.set(key, occ);
    for (const o of occ)
      for (let d = Math.max(from, o.day); d <= Math.min(to, o.endDay); d++) {
        const list = idx.days.get(d);
        if (list) {
          list.push(o);
          if (list.length > 1) list.sort(order);
        } else idx.days.set(d, [o]);
      }
  }

  private year(y: number): YearIndex {
    let idx = this.years.get(y);
    if (!idx) {
      idx = { days: new Map(), byKey: new Map() };
      for (const k of [...(this.singles.get(y) ?? []), ...this.series]) {
        const e = this.entries.get(k);
        if (e) this.indexEntry(idx, y, k, e.p);
      }
      this.years.set(y, idx);
    }
    return idx;
  }

  hasYear(y: number): boolean {
    return this.years.has(y);
  }

  /** Visible events on a day: all-day first, then by time. */
  day(d: Day, only?: string | null): Occ[] {
    void this.version.value;
    const hidden = this.hidden.value;
    const skip = this.skip.value;
    let list = this.year(fromDay(d).y).days.get(d);
    if (list && skip && list.some((o) => skip(o.ev))) list = list.filter((o) => !skip(o.ev));
    if (!list) return [];
    if (only) return list.filter((o) => o.ev.calId === only);
    const seen = hidden.size ? list.filter((o) => !hidden.has(o.ev.calId)) : list;
    if (!this.once.value || seen.length < 2) return seen;
    const lone = seen.filter((o) => !seen.some((x) => alike(o, x) && this.before(x, o)));
    return lone.length < seen.length ? lone : seen;
  }

  /** Which of two that are the same stands for both: an original before its copy, one that can be edited, the calendar further up. */
  private before(a: Occ, b: Occ): boolean {
    const rank = (o: Occ) => {
      const i = this.calendars.value.findIndex((c) => c.id === o.ev.calId);
      return (o.ev.copyOf ? 1e6 : 0) + (this.calendars.value[i]?.readOnly ? 1e3 : 0) + i;
    };
    const d = rank(a) - rank(b);
    return d < 0 || (d === 0 && a.id < b.id);
  }

  /** The same thing in other calendars that are shown. */
  twins(o: Occ): Occ[] {
    void this.version.value;
    if (!this.once.value) return [];
    const hidden = this.hidden.value;
    const skip = this.skip.value;
    return (this.year(fromDay(o.day).y).days.get(o.day) ?? []).filter((x) => !hidden.has(x.ev.calId) && !skip?.(x.ev) && alike(o, x));
  }

  /** Each visible occurrence touching the range, once. */
  range(from: Day, to: Day): Occ[] {
    const seen = new Set<string>();
    const out: Occ[] = [];
    for (let d = from; d <= to; d++)
      for (const o of this.day(d))
        if (!seen.has(o.id)) {
          seen.add(o.id);
          out.push(o);
        }
    return out;
  }

  /** How full a day is, 0 (open) to 1 (packed). Drives wave height everywhere. */
  load(d: Day, only?: string | null): number {
    if (this.loadVersion !== this.version.value) {
      this.loads.clear();
      this.loadVersion = this.version.value;
    }
    const key = `${d}|${only ?? [...this.hidden.value].join()}`;
    let v = this.loads.get(key);
    if (v === undefined) this.loads.set(key, (v = loadOf(this.day(d, only), d)));
    return v;
  }

  occurrence(id: string, near: Day): Occ | undefined {
    void this.version.value;
    for (const d of [near, near - 1, near + 1]) {
      const o = this.year(fromDay(d).y).days.get(d)?.find((x) => x.id === id && !this.hidden.value.has(x.ev.calId));
      if (o) return o;
    }
    return undefined;
  }

  /** The same occurrence as it is now: something may have come in since `o` was read. Undefined when it is gone. */
  current(o: Occ): Occ | undefined {
    const p = this.get(o.ev.key);
    return (p && again(p, o, this.zone)) || undefined;
  }

  /** Every event definition, for search and suggestions. */
  *events(): Generator<{ ev: CalEvent; p: Parsed }> {
    void this.version.value;
    for (const { p } of this.entries.values()) {
      if (p.master) yield { ev: p.master, p };
      for (const o of p.overrides) yield { ev: o, p };
    }
  }
}

const name = (o: Occ) => o.ev.title.trim().toLowerCase();
/** The same thing in two calendars: one a copy of the other, or by the same name at the same time. */
export const alike = (a: Occ, b: Occ): boolean =>
  a.start === b.start && a.end === b.end && a.allDay === b.allDay && a.ev.calId !== b.ev.calId && (name(a) === name(b) || a.ev.copyOf === b.ev.uid || b.ev.copyOf === a.ev.uid);

export const order = (a: Occ, b: Occ): number =>
  a.allDay !== b.allDay ? (a.allDay ? -1 : 1) : a.allDay ? a.day - b.day || b.endDay - a.endDay || a.ev.title.localeCompare(b.ev.title) : a.start - b.start || b.end - a.end || a.ev.title.localeCompare(b.ev.title);

export function loadOf(list: Occ[], d: Day): number {
  const spans: [number, number][] = [];
  let count = 0;
  let soft = 0;
  for (const o of list) {
    if (o.allDay) {
      soft += o.ev.free ? 0.03 : 0.08;
      continue;
    }
    if (o.ev.free) continue;
    count++;
    const a = o.day < d ? 0 : o.startMin;
    const b = o.endDay > d ? 1440 : o.endMin;
    spans.push([a, Math.max(b, a + 15)]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  let busy = 0;
  let edge = 0;
  for (const [a, b] of spans) {
    if (b <= edge) continue;
    busy += b - Math.max(a, edge);
    edge = b;
  }
  return Math.min(1, (busy / 60 / 9) * 0.62 + (count / 6) * 0.5 + Math.min(0.2, soft));
}

// ---------------------------------------------------------------- to-dos live in the calendar

const TODO = /^\s*(☐|☑|✅|\[ ?\]|\[x\])\s*/i;
export type TodoState = 'open' | 'done' | null;
export const todoState = (title: string): TodoState => {
  const m = TODO.exec(title);
  return m ? (/☐|\[ ?\]/.test(m[1]) ? 'open' : 'done') : null;
};
export const plainTitle = (title: string): string => title.replace(TODO, '') || tr`Untitled`;
/** As one says it in passing. A long title ends where the details begin, or after a word: "Interview: senior developer (candidate 3, second round)" is "Interview: senior developer". */
export function inShort(title: string, most = 40): string {
  const t = plainTitle(title).trim();
  if (t.length <= most) return t;
  const ends = [...t.matchAll(/:\s|;\s|,\s|\s[–—|-]\s|\s[([]/g)].map((m) => m.index).filter((i) => i >= 6 && i <= most);
  const word = t.slice(0, most).lastIndexOf(' ');
  const cut = t.slice(0, ends.at(-1) ?? (word > 8 ? word : most));
  // Not in the middle of what stands in brackets.
  const open = /\s*[([][^)\]]*$/.exec(cut);
  return open && open.index >= 6 ? cut.slice(0, open.index) : ends.length ? cut : `${cut.replace(/[\s,;:–—-]+$/, '')}…`;
}
export const asTodo = (title: string, done: boolean): string => `${done ? '☑' : '☐'} ${title.replace(TODO, '')}`;
