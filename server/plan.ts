/** What to notify of and when, worked out from the calendars. Nothing here waits for anything: language and time zone are set for one device at a time. */
import { weatherLine } from '../src/core/briefing.ts';
import { DAY_MS, isoDate, type Day } from '../src/core/cal.ts';
import { BORN, yearly } from '../src/core/cards.ts';
import { occurrences, parseResource, setHomeZone } from '../src/core/event.ts';
import { partyOf, isMe, type Me } from '../src/core/guests.ts';
import { Names, span } from '../src/core/locale.ts';
import type { Difference } from '../src/core/news.ts';
import { callOf, placeLine } from '../src/core/notes.ts';
import { linkTo, type Signup } from '../src/core/notify.ts';
import { titled } from '../src/core/people.ts';
import { plainTitle, Store, todoState } from '../src/core/store.ts';
import { dueOf, toldOf } from '../src/core/telling.ts';
import { UTC, utcToWall, wallDay, wallMinutes, wallToUtc, zoneFor, type Zone } from '../src/core/tz.ts';
import type { Calendar, Occ, Resource } from '../src/core/types.ts';
import { placeForZone, type Forecast } from '../src/core/weather.ts';
import { lang, tr } from '../src/core/words.ts';

export interface Notice {
  kind: 'event' | 'leave' | 'morning' | 'evening' | 'news' | 'word';
  at: number;
  /** After this it is of no use any more. */
  until: number;
  title: string;
  body: string;
  /** What a tap opens. */
  to: string;
  /** The call it is, and what the button for it says. */
  call?: { to: string; say: string };
}

const MIN = 60_000;
const HOUR = 60 * MIN;
export const zoneOf = (d: Signup): Zone => zoneFor(d.tz) ?? UTC;
export const dayIn = (z: Zone, now: number): Day => wallDay(utcToWall(z, now));
/** Whose language and clock hold from here on. Everything after it has to be done in one go. */
export function speak(d: Signup): { zone: Zone; names: Names } {
  lang.value = d.lang;
  setHomeZone(d.tz);
  return { zone: zoneOf(d), names: new Names(d.tag, d.h12) };
}

/** The calendars as this device has them. */
export function shelfOf(d: Signup, calendars: Calendar[], resources: Resource[]): Store {
  speak(d);
  const s = new Store();
  s.zone = zoneOf(d);
  s.hidden.value = new Set(d.off);
  const born: Calendar[] = d.born.length ? [{ id: BORN, name: '', color: '#888888', source: 'birthdays', readOnly: true, shared: false, order: 99 }] : [];
  s.reset([...calendars, ...born], [...resources, ...d.born.map(([title, date]) => yearly(BORN, title, date))].filter((r) => r.ics && !d.off.includes(r.calId)));
  return s;
}

const spot = (e: { place: string }) => placeLine(e.place);
const lines = (...l: (string | false | undefined | null)[]) => l.filter(Boolean).join('\n');

/** Somebody who said no, or a thing that is done, wants no reminder. */
const matters = (o: Occ, me: Me): boolean => o.ev.status !== 'cancelled' && todoState(o.ev.title) !== 'done' && !o.ev.people.some((p) => p.status === 'declined' && !p.organizer && isMe(p, me));

/** Everything that rings after `from` and until `to`. */
export function plan(d: Signup, store: Store, me: Me, from: number, to: number): Notice[] {
  const { zone, names } = speak(d);
  const w = d.wishes;
  const out: Notice[] = [];
  const add = (n: Notice) => n.at > from && n.at <= to && out.push(n);

  // An alert can be weeks ahead of what it is about.
  let ahead = 1;
  for (const { ev } of store.events()) for (const a of ev.alarms) if (a.min < 0) ahead = Math.max(ahead, Math.ceil(-a.min / 1440) + 1);
  const seen = new Set<string>();
  for (const o of store.range(dayIn(zone, from) - 1, dayIn(zone, to) + Math.min(ahead, 60))) {
    if (!matters(o, me)) continue;
    const twins = store.twins(o);
    const own = o.ev.alarms.length ? o : (twins.find((t) => t.ev.alarms.length) ?? o);
    const { alarms } = own.ev;
    if (!alarms.length && (o.ev.mute || twins.some((t) => t.ev.mute))) continue;
    const start = o.allDay ? wallToUtc(zone, o.day * DAY_MS) : o.start;
    const end = o.allDay ? wallToUtc(zone, (o.endDay + 1) * DAY_MS) : o.end;
    /** That many minutes after it begins, on the clock for whole days. */
    const at = (min: number, base = o.day) => (o.allDay ? wallToUtc(zone, base * DAY_MS + min * MIN) : start + min * MIN);
    const to = linkTo(o.ev.key, isoDate(o.day), o.rid);
    const leave = !o.allDay && w.leave && o.ev.travel > 0 ? o.start - o.ev.travel * MIN : null;
    const times = new Set(
      alarms.length
        ? alarms.map((a) => a.at ?? (a.related === 'END' ? (o.allDay ? at(a.min, o.endDay + 1) : o.end + a.min * MIN) : at(a.min)))
        : o.allDay
          ? w.whole === null ? [] : [at(w.whole)]
          : w.usual === null ? [] : [(leave ?? o.start) - w.usual * MIN],
    );
    for (const t of times) {
      if (seen.has(`${o.ev.key} ${o.start} ${t}`) || t === leave) continue;
      seen.add(`${o.ev.key} ${o.start} ${t}`);
      // An alert at a set time belongs to the event, not to each of its dates.
      if (alarms.some((a) => a.at === t) && o.repeats && seen.has(`${o.ev.key} ${t}`)) continue;
      seen.add(`${o.ev.key} ${t}`);
      const call = callOf(o.ev);
      add({
        kind: 'event', at: t, until: Math.max(t + 15 * MIN, o.allDay ? end : Math.min(end, start + 30 * MIN)), title: titled(store, o), to, ...(call && { call: { to: call, say: tr`Join the call` } }),
        body: lines(dueOf(o, names, dayIn(zone, t)), leave !== null && t < leave && tr`Leave by ${names.time(wallMinutes(utcToWall(zone, leave)))}.`, spot(o.ev)),
      });
    }
    if (leave !== null) add({ kind: 'leave', at: leave, until: Math.max(leave + 10 * MIN, o.start), title: tr`Time to leave: ${plainTitle(o.ev.title)}`, body: lines(dueOf(o, names, dayIn(zone, leave)), [spot(o.ev), tr`${span(o.ev.travel)} away`].filter(Boolean).join(', ')), to });
  }
  for (const [kind, min] of [['morning', w.morning], ['evening', w.evening]] as const)
    if (min !== null)
      for (let day = dayIn(zone, from); day <= dayIn(zone, to); day++) {
        const t = wallToUtc(zone, day * DAY_MS + min * MIN);
        add({ kind, at: t, until: t + 3 * HOUR, title: '', body: '', to: `/?day=${isoDate(kind === 'morning' ? day : day + 1)}` });
      }
  return out.sort((a, b) => a.at - b.at);
}

const SHOWN = 6;
/** The day at a glance: what the weather does, and what is on. Written when it is sent. */
export function summary(d: Signup, store: Store, me: Me, kind: 'morning' | 'evening', now: number, wx: Forecast | null): { title: string; body: string } {
  const { zone, names } = speak(d);
  const today = dayIn(zone, now);
  const day = kind === 'morning' ? today : today + 1;
  const list = store.day(day).filter((o) => o.ev.status !== 'cancelled' && todoState(o.ev.title) !== 'done' && !(o.ev.people.length && !matters(o, me)));
  const whole = list.filter((o) => o.allDay);
  const timed = list.filter((o) => !o.allDay && (o.end > now || o.start === o.end));
  const sky = weatherLine({ day, today, now, store, zone, names, wx, place: d.place ?? placeForZone(d.tz) });
  const items = [
    ...(whole.length ? [whole.map((o) => titled(store, o)).join(', ')] : []),
    ...timed.map((o) => `${o.day < day ? `– ${names.time(o.endMin)}` : names.time(o.startMin)} ${plainTitle(o.ev.title)}${spot(o.ev) ? `, ${spot(o.ev)}` : ''}`),
  ];
  const shown = items.length > SHOWN ? items.slice(0, SHOWN - 1) : items;
  const title = kind === 'morning' ? names.full(day) : tr`Tomorrow, ${names.day(day, { weekday: 'long', day: 'numeric', month: 'long' })}`;
  return { title, body: lines(!items.length && (kind === 'morning' ? tr`Nothing planned today.` : tr`Nothing planned yet.`), ...shown, items.length > shown.length && tr`and ${items.length - shown.length} more`, sky) };
}

/** Something that others did, as far as this device wants to hear of it. */
export interface Happened {
  d: Difference;
  key: string;
  cal: Calendar;
  /** Who did it, where the calendar server says so. */
  by: string;
  after: string | null;
}
/** Whether somebody asks me to come and waits for my answer. */
export function asked(key: string, ics: string | null, me: Me): { host: string } | null {
  if (!ics) return null;
  try {
    const p = parseResource(key.slice(0, key.indexOf('\n')), key.slice(key.indexOf('\n') + 1), ics);
    const ev = p.master ?? p.overrides[0];
    const host = ev && partyOf(ev, me)?.host;
    return host && ev.status !== 'cancelled' && ev.people.some((x) => isMe(x, me) && x.status === 'waiting') ? { host: host.name || host.email } : null;
  } catch {
    return null;
  }
}
export function newsOf(d: Signup, h: Happened, me: Me, now: number): Notice {
  const { zone, names } = speak(d);
  const today = dayIn(zone, now);
  const g = h.d.now;
  const invited = h.d.kind !== 'deleted' ? asked(h.key, h.after, me) : null;
  const what = invited ? tr`Invitation from ${invited.host}` : toldOf(h.d, names, today);
  return {
    kind: 'news', at: now, until: now + 2 * DAY_MS, title: g.title,
    body: lines(`${what}. ${dueOf(g, names, today)}`.replace(/\.\. /, '. '), g.place && h.d.kind !== 'deleted' && !h.d.parts.includes('place') && spot(g), [h.cal.name, !invited && h.by].filter(Boolean).join(', ')),
    to: h.d.kind === 'deleted' ? '/?news' : linkTo(h.key, isoDate(g.day)),
  };
}
/** Many at once are told as one. */
export function together(d: Signup, list: Notice[]): Notice {
  speak(d);
  const names = [...new Set(list.map((n) => n.title))];
  return { ...list[0], title: tr`${list.length} changes in your calendars`, body: lines(...names.slice(0, 5), names.length > 5 && tr`and ${names.length - 5} more`), to: '/?news' };
}

/** Whether anything of it is still to come, so that it is worth keeping. */
export function lasts(calId: string, href: string, ics: string, zone: Zone, now: number): boolean {
  setHomeZone(zone.id);
  try {
    const p = parseResource(calId, href, ics);
    const today = dayIn(zone, now);
    return ((p.master ?? p.overrides[0])?.startUtc ?? 0) > now || occurrences(p, today - 1, today + 400, zone).length > 0;
  } catch {
    return false;
  }
}
