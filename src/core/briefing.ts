/** The day in a sentence or two. Written to be read, not decoded. */
import { DAY_MS, type Day } from './cal.ts';
import { sunTimes } from './astro.ts';
import { span, type Names } from './locale.ts';
import { plainTitle, todoState, type Store } from './store.ts';
import type { Occ } from './types.ts';
import { SKY_NAME, type Forecast, type HourWx, type Place } from './weather.ts';
import { utcToWall, wallMinutes, type Zone } from './tz.ts';

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const count = (n: number) => WORDS[n] ?? String(n);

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
  return n < 7 ? names.weekday(o.endDay) : names.dayMonth(o.endDay);
}

export function briefing(b: BriefInput): string {
  const { day, today, now, store, names } = b;
  const list = store.day(day);
  const events = timed(list);
  const out: string[] = [];

  if (day === today) {
    const left = events.filter((o) => o.end > now);
    const current = left.find((o) => o.start <= now);
    const next = left.find((o) => o.start > now);
    if (current) {
      out.push(`${plainTitle(current.ev.title)} until ${endWords(current, day, names)}.`);
      if (next) out.push(`Then ${lower(plainTitle(next.ev.title))} at ${names.time(next.startMin)}.`);
      else out.push('Nothing after that.');
    } else if (next) {
      const mins = Math.max(1, Math.round((next.start - now) / 60_000));
      const lead = left.length === 1 ? (events.length > 1 ? 'One more today.' : 'One thing today.') : `${count(left.length)}${events.length > left.length ? ' more' : ' things'} today.`;
      out.push(lead);
      const leave = next.ev.travel && mins > next.ev.travel ? ` Leave by ${names.time(next.startMin - next.ev.travel)}.` : '';
      out.push(mins <= 90 ? `${plainTitle(next.ev.title)} is next, in ${span(mins)}.${leave}` : `${plainTitle(next.ev.title)} at ${names.time(next.startMin)}${leave ? `.${leave}` : ' is next.'}`);
    } else {
      out.push(events.length ? 'That’s everything for today.' : 'Nothing planned today.');
      const tomorrow = timed(store.day(day + 1)).find((o) => o.day > day);
      if (tomorrow) out.push(`Tomorrow starts at ${names.time(tomorrow.startMin)} with ${lower(plainTitle(tomorrow.ev.title))}.`);
    }
  } else if (day > today) {
    if (!events.length) out.push(list.some((o) => o.allDay && !o.ev.free && !todoState(o.ev.title)) ? 'No set times.' : 'Nothing planned yet.');
    else {
      const last = events.reduce((a, o) => (o.end > a.end ? o : a));
      // What is still going on from the day before has no start here.
      const over = events.filter((o) => o.day < day).reduce<Occ | null>((a, o) => (!a || o.end > a.end ? o : a), null);
      const begin = events.filter((o) => o.day >= day);
      if (over) out.push(`${plainTitle(over.ev.title)} until ${endWords(over, day, names)}.`);
      if (begin.length === 1) out.push(`One ${over ? 'more' : 'thing'}, at ${names.time(begin[0].startMin)}.`);
      else if (begin.length) out.push(`${count(begin.length)} ${over ? 'more' : 'things'}, first at ${names.time(begin[0].startMin)}.`);
      if (last.endDay === day && last.endMin < 17 * 60) out.push(`Free from ${names.time(last.endMin)}.`);
      else if (!over && begin[0].startMin >= 12 * 60) out.push('The morning is free.');
    }
  } else out.push(events.length ? `${count(events.length)} ${events.length === 1 ? 'thing' : 'things'} that day.` : 'A quiet day.');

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

function weatherLine(b: BriefInput): string {
  const hrs = hoursOf(b.wx, b.day, b.zone);
  if (!hrs.length || b.day < b.today) return '';
  const nowMin = b.day === b.today ? wallMinutes(utcToWall(b.zone, b.now)) : -1;
  const rest = hrs.filter((h) => h.min >= nowMin - 30 && h.min < 23 * 60);
  const wet = (h: HourWx) => WET.has(h.sky) && (h.rain >= 0.1 || h.prob >= 50);
  const first = rest.findIndex(wet);
  if (first >= 0) {
    const kind = SKY_NAME[rest[first].sky];
    const dry = rest.findIndex((h, i) => i > first && !wet(h));
    if (first === 0 && b.day === b.today) return dry > 0 ? `${kind} until ${b.names.time(rest[dry].min)}.` : `${kind} for the rest of the day.`;
    return `${kind} from ${b.names.time(rest[first].min)}.`;
  }
  const s = sunTimes(b.day, b.place.lat, b.place.lon);
  const day = b.wx!.days.find((d) => d.day === b.day);
  if (b.day === b.today && s.set && s.set > b.now && s.set - b.now < 4 * 3_600_000) return `Dry. Sunset at ${b.names.time(wallMinutes(utcToWall(b.zone, s.set)))}.`;
  if (!day) return '';
  return day.sky === 'clear' ? 'Clear skies.' : day.sky === 'partly' ? 'Some sun.' : day.sky === 'fog' ? 'Foggy.' : 'Dry and grey.';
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
