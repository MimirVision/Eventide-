import type { Comp } from './ics.ts';
import type { RRule } from './rrule.ts';
import type { Day } from './cal.ts';

export type Source = 'local' | 'icloud' | 'feed' | 'holidays' | 'birthdays';

export interface Calendar {
  id: string;
  name: string;
  color: string;
  source: Source;
  /** CalDAV collection or feed address. */
  url?: string;
  readOnly: boolean;
  /** It could be changed, but whoever uses this device chose only to look. */
  locked?: boolean;
  /** True when more than one person sees it. */
  shared: boolean;
  owner?: string;
  order: number;
}

/** One .ics object: a single event, or a series together with its exceptions. */
export interface Resource {
  calId: string;
  href: string;
  etag?: string;
  ics: string;
}
export const resKey = (calId: string, href: string) => `${calId}\n${href}`;

/** A wall-clock moment in some zone. `ms` is the wall time written as if it were UTC. */
export interface When {
  ms: number;
  allDay: boolean;
  tz?: string; // undefined = floating, 'UTC' = Z
}

export interface Alarm {
  /** Minutes relative to the start; negative is before. */
  min: number;
  /** Set when the alarm fires at a fixed time instead. */
  at?: number;
  related?: 'END';
}

export interface Person {
  /** Empty when the file gives neither a name nor an address that people would know. */
  name: string;
  email: string;
  /** What the calendar server calls them. */
  at: string;
  status: 'accepted' | 'declined' | 'tentative' | 'waiting';
  organizer?: boolean;
}

export interface CalEvent {
  key: string;
  calId: string;
  uid: string;
  title: string;
  place: string;
  notes: string;
  url: string;
  allDay: boolean;
  start: When;
  /** Length in wall-clock ms (exclusive end minus start). */
  span: number;
  startUtc: number;
  endUtc: number;
  rule: RRule | null;
  /** The rule of the series it belongs to, also for one of its dates that was changed by itself. */
  series: RRule | null;
  exdates: Set<number>;
  rdates: number[];
  recurrenceId: number | null;
  status: 'confirmed' | 'tentative' | 'cancelled';
  free: boolean;
  alarms: Alarm[];
  /** Somebody said that this one is to have no alert, not even the usual one. */
  mute: boolean;
  people: Person[];
  geo: [number, number] | null;
  travel: number;
  /** The id of the event it was copied from, for one put into another calendar. */
  copyOf: string;
  /** The parsed component this came from, for lossless edits. */
  comp: Comp;
}

/** One occurrence placed on the day axis of the display time zone. */
export interface Occ {
  id: string;
  ev: CalEvent;
  start: number;
  end: number;
  day: Day;
  endDay: Day;
  startMin: number;
  endMin: number;
  allDay: boolean;
  repeats: boolean;
  /** Original start of this occurrence: the key used for exceptions. */
  rid: number;
}

export type Scope = 'this' | 'future' | 'all';

/** What the editor produces. Times are wall-clock in `tz`. */
export interface Draft {
  title: string;
  calId: string;
  allDay: boolean;
  start: number;
  end: number; // exclusive for timed events; for all-day, midnight after the last day
  tz: string;
  place: string;
  geo: [number, number] | null;
  notes: string;
  url: string;
  rule: RRule | null;
  alarms: number[];
  /** Not even the usual alert. */
  mute?: boolean;
  travel: number;
}
