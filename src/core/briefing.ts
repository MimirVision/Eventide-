/** The day in a sentence or two. Written to be read, not decoded. */
import { DAY_MS, type Day } from './cal.ts';
import { sunTimes } from './astro.ts';
import { span, within, type Names } from './locale.ts';
import { inShort, todoState, type Store } from './store.ts';
import type { Occ } from './types.ts';
import { SKY_NAME, type Forecast, type HourWx, type Place } from './weather.ts';
import { utcToWall, wallMinutes, type Zone } from './tz.ts';
import { tr } from './words.ts';

const count = (n: number) => ['0', tr`One`, tr`Two`, tr`Three`, tr`Four`, tr`Five`, tr`Six`, tr`Seven`, tr`Eight`, tr`Nine`][n] ?? String(n);

export interface BriefInput {
  day: Day;
  today: Day;
  now: number; // UTC ms
  store: Store;
  zone: Zone;
  names: Names;
  wx: Forecast | null;
  place: Place;
}

const timed = (list: Occ[]) => list.filter((o) => !o.allDay && !o.ev.free);

/** When something ends, said on `day`: "15:00", or "Friday" when that is days away. A night out until 02:00 is still tonight. */
export function endWords(o: Occ, day: Day, names: Names): string {
  const n = o.endDay - day;
  if (n <= 0 || (n === 1 && o.endMin <= 6 * 60)) return names.time(o.endMin);
  return n < 7 ? within(names.weekday(o.endDay)) : names.dayMonth(o.endDay);
}

export function briefing(b: BriefInput): string {
  const { day, today, now, store, names } = b;
  const list = store.day(day);
  const events = timed(list);
  const out: string[] = [];

  if (day === today) {
    const left = events.filter((o) => o.end > now);
    // A meeting says more about right now than a trip that lasts until Friday.
    const running = left.filter((o) => o.start <= now);
    const current = running.find((o) => o.endDay === day) ?? running[0];
    const next = left.find((o) => o.start > now);
    if (current) {
      out.push(tr`${inShort(current.ev.title)} until ${endWords(current, day, names)}.`);
      const at = next ? names.time(next.startMin) : '';
      out.push(!next ? tr`Nothing after that.` : next.start < current.end && current.endDay === day ? tr`${inShort(next.ev.title)} begins before that, at ${at}.` : tr`Then ${lower(inShort(next.ev.title))} at ${at}.`);
    } else if (next) {
      const mins = Math.max(1, Math.round((next.start - now) / 60_000));
      // Nothing yet today, or something that is over already.
      const all = events.length === left.length;
      out.push(left.length === 1 ? (all ? tr`One thing today.` : tr`One more today.`) : all ? tr`${count(left.length)} things today.` : tr`${count(left.length)} more today.`);
      const leave = next.ev.travel && mins > next.ev.travel ? tr`Leave by ${names.time(next.startMin - next.ev.travel)}.` : '';
      const [what, at] = [inShort(next.ev.title), names.time(next.startMin)];
      out.push(mins <= 90 ? tr`${what} is next, in ${span(mins)}.` : leave ? tr`${what} at ${at}.` : tr`${what} at ${at} is next.`);
      if (leave) out.push(leave);
    } else {
      out.push(events.length ? tr`That’s everything for today.` : tr`Nothing planned today.`);
      const tomorrow = timed(store.day(day + 1)).find((o) => o.day > day);
      if (tomorrow) out.push(tr`Tomorrow starts at ${names.time(tomorrow.startMin)} with ${lower(inShort(tomorrow.ev.title))}.`);
    }
  } else if (day > today) {
    if (!events.length) out.push(list.some((o) => o.allDay && !o.ev.free && !todoState(o.ev.title)) ? tr`No set times.` : tr`Nothing planned yet.`);
    else {
      const last = events.reduce((a, o) => (o.end > a.end ? o : a));
      // What is still going on from the day before has no start here.
      const over = events.filter((o) => o.day < day).reduce<Occ | null>((a, o) => (!a || o.end > a.end ? o : a), null);
      const begin = events.filter((o) => o.day >= day);
      if (over) out.push(tr`${inShort(over.ev.title)} until ${endWords(over, day, names)}.`);
      const first = begin.length ? names.time(begin[0].startMin) : '';
      if (begin.length === 1) out.push(over ? tr`One more, at ${first}.` : tr`One thing, at ${first}.`);
      else if (begin.length) out.push(over ? tr`${count(begin.length)} more, first at ${first}.` : tr`${count(begin.length)} things, first at ${first}.`);
      if (last.endDay === day && last.endMin < 17 * 60) out.push(tr`Free from ${names.time(last.endMin)}.`);
      else if (!over && begin[0].startMin >= 12 * 60) out.push(tr`The morning is free.`);
    }
  } else out.push(!events.length ? tr`A quiet day.` : events.length === 1 ? tr`One thing that day.` : tr`${count(events.length)} things that day.`);

  const sky = weatherLine(b);
  if (sky) out.push(sky);
  return out.join(' ');
}

const lower = (s: string) => (/^(the|a|an|my|our)\s/i.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

export function hoursOf(wx: Forecast | null, day: Day, zone: Zone): (HourWx & { min: number })[] {
  if (!wx) return [];
  const out: (HourWx & { min: number })[] = [];
  for (const h of wx.hours) {
    const wall = utcToWall(zone, h.t);
    if (Math.floor(wall / DAY_MS) === day) out.push({ ...h, min: wallMinutes(wall) });
  }
  return out;
}

const WET = new Set(['drizzle', 'rain', 'sleet', 'snow', 'storm']);

export function weatherLine(b: BriefInput): string {
  const hrs = hoursOf(b.wx, b.day, b.zone);
  if (!hrs.length || b.day < b.today) return '';
  const nowMin = b.day === b.today ? wallMinutes(utcToWall(b.zone, b.now)) : -1;
  const rest = hrs.filter((h) => h.min >= nowMin - 30 && h.min < 23 * 60);
  const wet = (h: HourWx) => WET.has(h.sky) && (h.rain >= 0.1 || h.prob >= 50);
  const first = rest.findIndex(wet);
  if (first >= 0) {
    const kind = tr(SKY_NAME[rest[first].sky]);
    const dry = rest.findIndex((h, i) => i > first && !wet(h));
    if (first === 0 && b.day === b.today) return dry > 0 ? tr`${kind} until ${b.names.time(rest[dry].min)}.` : tr`${kind} for the rest of the day.`;
    return tr`${kind} from ${b.names.time(rest[first].min)}.`;
  }
  const s = sunTimes(b.day, b.place.lat, b.place.lon);
  const day = b.wx!.days.find((d) => d.day === b.day);
  if (b.day === b.today && s.set && s.set > b.now && s.set - b.now < 4 * 3_600_000) return tr`Dry. Sunset at ${b.names.time(wallMinutes(utcToWall(b.zone, s.set)))}.`;
  if (!day) return '';
  return day.sky === 'clear' ? tr`Clear skies.` : day.sky === 'partly' ? tr`Some sun.` : day.sky === 'fog' ? tr`Foggy.` : tr`Dry and grey.`;
}

/** Gaps of at least `min` minutes inside the waking hours. */
export function gaps(store: Store, day: Day, from: number, to: number, min = 45): [number, number][] {
  const out: [number, number][] = [];
  let at = from;
  for (const o of timed(store.day(day))) {
    const a = o.day < day ? 0 : o.startMin - o.ev.travel;
    const b = o.endDay > day ? 1440 : o.endMin;
    if (a - at >= min) out.push([at, Math.min(a, to)]);
    at = Math.max(at, b);
    if (at >= to) break;
  }
  if (to - at >= min) out.push([at, to]);
  return out.filter(([a, b]) => b - a >= min);
}
