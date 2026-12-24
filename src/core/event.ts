/** VEVENT <-> model, expansion into occurrences, and edits that keep unknown data intact. */
import { DAY_MS, daysInMonth, dow, fromDay, type Day } from './cal.ts';
import { cloneComp, escapeText, formatDuration, parseDuration, parseICS, prop, readWhen, serialize, setProp, stamp, text, type Comp, type Prop } from './ics.ts';
import { answerIn, isMe, type Answer, type Me } from './guests.ts';
import { essence, follow, single } from './merge.ts';
import { countBefore, expandRule, firstOn, formatRule, parseRule, type RRule } from './rrule.ts';
import { deviceZoneId, UTC, utcToWall, vtimezone, wallDay, wallMinutes, wallToUtc, zoneFor, type Zone } from './tz.ts';
import type { Alarm, CalEvent, Draft, Occ, Person, Scope, When } from './types.ts';

export interface Parsed {
  key: string;
  calId: string;
  root: Comp;
  master: CalEvent | null;
  overrides: CalEvent[];
}

/** Device zone for floating times; overridable so tests do not depend on the machine. */
let homeZone: Zone = zoneFor(deviceZoneId()) ?? UTC;
export const setHomeZone = (id: string) => {
  homeZone = zoneFor(id) ?? UTC;
};
export const getHomeZone = () => homeZone;

/** Says what a copy in another calendar was made from. */
const COPY = 'X-EVENTIDE-COPY';

export function parseResource(calId: string, href: string, ics: string): Parsed {
  const key = `${calId}\n${href}`;
  const tree = parseICS(ics);
  const root = tree.find((c) => c.name === 'VCALENDAR') ?? { name: 'VCALENDAR', props: [], comps: [] };
  const vtz = zonesIn(root);
  const events = root.comps
    .filter((c) => c.name === 'VEVENT')
    .map((c) => readEvent(c, key, calId, vtz))
    .filter((e): e is CalEvent => !!e);
  const master = events.find((e) => e.recurrenceId === null) ?? null;
  for (const e of events) e.series = master?.rule ?? null;
  return { key, calId, root, master, overrides: events.filter((e) => e !== master) };
}
/** Whether a file is about several dates: by a rule, as a plain list, or because some were written out by themselves. */
export const isSeries = (p: Parsed): boolean => !!p.master && (!!p.master.rule || p.master.rdates.length + p.overrides.length > 0);

type Zones = Map<string, Comp>;
const zonesIn = (root: Comp): Zones => new Map(root.comps.filter((c) => c.name === 'VTIMEZONE').map((c) => [prop(c, 'TZID')?.value ?? '', c]));

const zoneOf = (w: When, vtz: Zones): Zone => (w.tz ? (zoneFor(w.tz, vtz.get(w.tz)) ?? homeZone) : homeZone);

function readEvent(c: Comp, key: string, calId: string, vtz: Zones): CalEvent | null {
  const ds = prop(c, 'DTSTART');
  const start = ds && readWhen(ds);
  if (!start) return null;
  const zone = zoneOf(start, vtz);
  const utc = (w: When) => (w.allDay ? w.ms : wallToUtc(zoneOf(w, vtz), w.ms));
  const startUtc = utc(start);

  let endUtc: number;
  let span: number;
  const de = prop(c, 'DTEND');
  const end = de && readWhen(de);
  if (end) {
    endUtc = utc(end);
    span = start.allDay ? end.ms - start.ms : utcToWall(zone, endUtc) - start.ms;
  } else {
    const dur = prop(c, 'DURATION');
    span = dur ? parseDuration(dur.value) * 60_000 : start.allDay ? DAY_MS : 0;
    endUtc = startUtc + span;
  }
  if (start.allDay) span = Math.max(DAY_MS, Math.round(span / DAY_MS) * DAY_MS);
  if (span < 0) span = 0;
  if (endUtc < startUtc) endUtc = startUtc;
  if (start.allDay) endUtc = startUtc + span;

  // Exceptions are matched on the instant for timed events and on the date for all-day ones.
  const list = (name: string) =>
    c.props
      .filter((p) => p.name === name)
      .flatMap((p) => p.value.split(',').map((v) => readWhen({ ...p, value: v.split('/')[0] })))
      .filter((w): w is When => !!w)
      .map((w) => (start.allDay ? Math.floor(w.ms / DAY_MS) * DAY_MS : w.allDay ? wallToUtc(zone, w.ms + (start.ms % DAY_MS)) : utc(w)));

  const rid = prop(c, 'RECURRENCE-ID');
  const ridWhen = rid && readWhen(rid);
  const rr = prop(c, 'RRULE');
  const geo = readGeo(c);
  return {
    key,
    calId,
    uid: prop(c, 'UID')?.value ?? key,
    title: text(c, 'SUMMARY').trim(),
    place: text(c, 'LOCATION').trim(),
    notes: text(c, 'DESCRIPTION'),
    url: prop(c, 'URL')?.value ?? '',
    allDay: start.allDay,
    start,
    span,
    startUtc,
    endUtc,
    rule: rr ? parseRule(rr.value) : null,
    series: null,
    exdates: new Set(list('EXDATE')),
    rdates: list('RDATE'),
    recurrenceId: ridWhen ? (ridWhen.allDay ? ridWhen.ms : utc(ridWhen)) : null,
    status: ({ TENTATIVE: 'tentative', CANCELLED: 'cancelled' } as const)[(prop(c, 'STATUS')?.value ?? '').toUpperCase() as 'TENTATIVE'] ?? 'confirmed',
    free: prop(c, 'TRANSP')?.value.toUpperCase() === 'TRANSPARENT',
    alarms: readAlarms(c),
    mute: isMute(c),
    people: readPeople(c),
    geo,
    travel: Math.max(0, parseDuration(prop(c, 'X-APPLE-TRAVEL-DURATION')?.value ?? '')),
    copyOf: prop(c, COPY)?.value ?? '',
    comp: c,
  };
}

function readGeo(c: Comp): [number, number] | null {
  const apple = prop(c, 'X-APPLE-STRUCTURED-LOCATION')?.value;
  const m = /^geo:(-?[\d.]+),(-?[\d.]+)/i.exec(apple ?? '') ?? /^(-?[\d.]+);(-?[\d.]+)$/.exec(prop(c, 'GEO')?.value ?? '');
  if (!m) return null;
  const lat = +m[1];
  const lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon) ? [lat, lon] : null;
}

function readAlarms(c: Comp): Alarm[] {
  return c.comps
    .filter((a) => a.name === 'VALARM' && prop(a, 'ACTION')?.value.toUpperCase() !== 'NONE')
    .map((a): Alarm | null => {
      const t = prop(a, 'TRIGGER');
      if (!t) return null;
      if (t.params.VALUE?.[0] === 'DATE-TIME' || /^\d{8}T/.test(t.value)) {
        const w = readWhen({ ...t, params: {} });
        // Apple writes a 1976 trigger to mean "no alert".
        return w && w.ms > Date.UTC(1990, 0, 1) ? { min: 0, at: w.ms } : null;
      }
      return { min: parseDuration(t.value), related: t.params.RELATED?.[0]?.toUpperCase() === 'END' ? 'END' : undefined };
    })
    .filter((a): a is Alarm => !!a);
}

/** Apple's way to say "no alert": one that does nothing, or that rang in 1976. */
const isMute = (c: Comp): boolean => !readAlarms(c).length && c.comps.some((a) => a.name === 'VALARM' && (prop(a, 'ACTION')?.value.toUpperCase() === 'NONE' || /^19\d{6}T/.test(prop(a, 'TRIGGER')?.value ?? '')));

/**
 * Everybody who is invited. Some servers name people by an address of their own, /aMTIz/principal/, and say who that is
 * beside it. Whoever invites is often invited as well, and is then the same person, however each line writes them.
 */
type Who = Pick<Person, 'at' | 'email' | 'name'>;
function readPerson(p: Prop): Who {
  const at = p.value.replace(/^mailto:/i, '').trim();
  const email = (p.params.EMAIL?.[0] ?? at).trim();
  // Quotes in a name are written ^' (RFC 6868).
  const name = (p.params.CN?.[0] ?? '').replace(/\^(['n^])/g, (_, x) => (x === 'n' ? ' ' : x === "'" ? '"' : x)).trim();
  const mail = email.includes('@') ? email : '';
  return { at, email: mail, name: (/^\/|\/principals?\//.test(name) ? '' : name) || mail.split('@')[0] };
}
function readPeople(c: Comp): Person[] {
  const line = prop(c, 'ORGANIZER');
  const org = line && readPerson(line);
  const same = (a: { at: string; email: string }, b: { at: string; email: string }) => a.at.toLowerCase() === b.at.toLowerCase() || (!!a.email && a.email.toLowerCase() === b.email.toLowerCase());
  const out = c.props
    .filter((p) => p.name === 'ATTENDEE' && !/^(ROOM|RESOURCE)$/i.test(p.params.CUTYPE?.[0] ?? ''))
    .map((p): Person => {
      const st = (p.params.PARTSTAT?.[0] ?? '').toUpperCase();
      const who = readPerson(p);
      return { ...who, status: st === 'ACCEPTED' ? 'accepted' : st === 'DECLINED' ? 'declined' : st === 'TENTATIVE' ? 'tentative' : 'waiting', organizer: !!org && same(who, org) };
    });
  if (!org || !out.length) return out;
  const own = out.find((p) => p.organizer);
  if (own) own.name ||= org.name;
  else out.unshift({ ...org, status: 'accepted', organizer: true });
  return out;
}

// ---------------------------------------------------------------- occurrences

/** Occurrences of one resource that touch any day in [from, to], in the display zone. */
export function occurrences(p: Parsed, from: Day, to: Day, zone: Zone): Occ[] {
  const out: Occ[] = [];
  const push = (ev: CalEvent, start: number, end: number, rid: number, repeats: boolean) => {
    if (ev.status === 'cancelled') return;
    const o = place(ev, start, end, rid, repeats, zone);
    if (o.day <= to && o.endDay >= from) out.push(o);
  };
  const moved = new Set(p.overrides.map((o) => o.recurrenceId));
  const series = isSeries(p);
  for (const o of p.overrides) push(o, o.startUtc, o.endUtc, o.recurrenceId ?? o.startUtc, series);
  const m = p.master;
  if (!m) return out;
  if (!m.rule && !m.rdates.length) {
    if (!moved.has(m.startUtc) && !m.exdates.has(m.startUtc)) push(m, m.startUtc, m.endUtc, m.startUtc, series);
    return out;
  }
  const plan = planOf(m, zonesIn(p.root));
  const reach = Math.ceil(m.span / DAY_MS) + 1;
  for (const s of new Set([...plan.days(from - reach, to + 1).map(plan.at), ...m.rdates])) if (!m.exdates.has(s) && !moved.has(s)) push(m, s, plan.end(s), s, true);
  return out;
}

/** On which days a series falls, and when on them. */
interface Plan {
  zone: Zone;
  first: Day;
  days: (from: Day, to: Day) => Day[];
  /** The day of a moment, on the clock the series is kept on. */
  day: (utc: number) => Day;
  at: (d: Day) => number;
  end: (start: number) => number;
}
function planOf(m: CalEvent, vtz: Zones): Plan {
  const zone = zoneOf(m.start, vtz);
  const first = wallDay(m.start.ms);
  const time = m.start.ms - first * DAY_MS;
  const at = (d: Day) => (m.allDay ? d * DAY_MS : wallToUtc(zone, d * DAY_MS + time));
  const until = m.rule?.until ? untilMs(m.rule.until, m, zone) : Infinity;
  return {
    zone,
    first,
    at,
    days: (from, to) => (m.rule ? expandRule(m.rule, first, from, to, (d) => at(d) <= until) : first >= from && first <= to ? [first] : []),
    day: (utc) => wallDay(m.allDay ? utc : utcToWall(zone, utc)),
    // It keeps its length on the clock when the hour changes, as people expect.
    end: (s) => (m.allDay || m.start.tz === 'UTC' ? s + m.span : Math.max(s, wallToUtc(zone, utcToWall(zone, s) + m.span))),
  };
}

/** The last day on which an event with this rule can fall. One that starts at ten is over for good the day before when its rule ends at nine. */
export function lastDay(until: string, zone: Zone, clock = 0): Day | null {
  const w = readWhen({ name: 'UNTIL', params: {}, value: until });
  return w && wallDay((w.tz === 'UTC' ? utcToWall(zone, w.ms) : w.ms) - (w.allDay ? 0 : clock));
}
/** A last day the way the standard wants it: as a date for all-day events, otherwise as the last second of that day in UTC. */
export const untilOn = (last: Day, allDay: boolean, zone: Zone): string => (allDay ? stamp(last * DAY_MS, true) : utcStamp(wallToUtc(zone, (last + 1) * DAY_MS - 1000)));

function untilMs(raw: string, m: CalEvent, zone: Zone): number {
  const w = readWhen({ name: 'UNTIL', params: {}, value: raw });
  if (!w) return Infinity;
  if (m.allDay) return Math.floor(w.ms / DAY_MS) * DAY_MS;
  if (w.allDay) return wallToUtc(zone, w.ms + DAY_MS - 1);
  return w.tz === 'UTC' ? w.ms : wallToUtc(zone, w.ms);
}

export function place(ev: CalEvent, start: number, end: number, rid: number, repeats: boolean, zone: Zone): Occ {
  const id = `${ev.key}@${rid}`;
  if (ev.allDay) {
    const day = Math.floor(start / DAY_MS);
    return { id, ev, start, end, day, endDay: Math.max(day, Math.ceil(end / DAY_MS) - 1), startMin: 0, endMin: 1440, allDay: true, repeats, rid };
  }
  const ws = utcToWall(zone, start);
  const we = utcToWall(zone, end);
  const day = wallDay(ws);
  let endDay = wallDay(we);
  let endMin = wallMinutes(we);
  // Ending exactly at midnight belongs to the day before.
  if (endMin === 0 && endDay > day) {
    endDay--;
    endMin = 1440;
  }
  return { id, ev, start, end, day, endDay, startMin: wallMinutes(ws), endMin, allDay: false, repeats, rid };
}

/** The same occurrence in the file as it is now, which may have changed since `o` was read; null when it is gone. */
export function again(p: Parsed, o: Occ, zone: Zone): Occ | null {
  const m = p.master;
  const live = (ev: CalEvent, rid: number) => (ev.status === 'cancelled' || ev.exdates.has(rid) ? null : place(ev, ev.startUtc, ev.endUtc, rid, isSeries(p), zone));
  const own = p.overrides.find((x) => x.recurrenceId === o.rid);
  if (own) return live(own, o.rid);
  if (!m) return null;
  if (!m.rule && !m.rdates.length) {
    // What was a series may be a single event by now: then only one of its days is left.
    const x = live(m, m.startUtc);
    return x && o.repeats && x.rid !== o.rid && x.day !== o.day ? null : x;
  }
  const near = (d: Day) => occurrences(p, d - 1, d + 1, zone);
  // Or the whole series has moved to another hour.
  return near(wallDay(o.rid)).find((x) => x.rid === o.rid) ?? near(o.day).find((x) => x.day === o.day) ?? null;
}

// ---------------------------------------------------------------- edits

export interface Change {
  calId: string;
  href: string;
  /** New content, or null to delete. */
  ics: string | null;
}

export const newUid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().toUpperCase()
    : 'x-xxxx-xxxx-xxxx'.replace(/x/g, () => Math.random().toString(16).slice(2, 10)).toUpperCase();

const utcStamp = (ms: number) => stamp(ms) + 'Z';

type Times = Pick<Draft, 'allDay' | 'start' | 'end' | 'tz'>;
/** Writes from when to when. What nobody touched stays as it was written: the landing of a flight on the clock over there, or a time that is tied to no zone at all. */
function timeProps(c: Comp, d: Times, vtz: Zones): void {
  const e = readEvent(c, '', '', vtz);
  const was = e && draftOf(place(e, e.startUtc, e.endUtc, e.startUtc, false, homeZone));
  const kept = !!was && was.tz === d.tz && !was.allDay && !d.allDay;
  if (was && was.allDay === d.allDay && was.start === d.start && was.end === d.end && (d.allDay || kept)) return;
  const write = (name: string, ms: number, tz?: string) => setProp(c, name, stamp(ms, d.allDay) + (!d.allDay && tz === 'UTC' ? 'Z' : ''), d.allDay ? { VALUE: ['DATE'] } : tz && tz !== 'UTC' ? { TZID: [tz] } : {});
  const landing = kept ? readWhen(prop(c, 'DTEND') ?? prop(c, 'DTSTART')!)?.tz : undefined;
  const there = landing && landing !== e!.start.tz ? zoneFor(landing) : null;
  const tz = kept && !e!.start.tz ? undefined : d.tz;
  write('DTSTART', d.start, tz);
  if (there) write('DTEND', utcToWall(there, wallToUtc(zoneFor(d.tz) ?? homeZone, d.end)), there.id);
  else write('DTEND', d.end, tz);
  setProp(c, 'DURATION', null);
}

function applyDraft(c: Comp, d: Draft, now: number, vtz: Zones = new Map()): void {
  setProp(c, 'SUMMARY', escapeText(d.title.trim()));
  timeProps(c, d, vtz);
  const placeWas = text(c, 'LOCATION').trim();
  setProp(c, 'LOCATION', d.place.trim() ? escapeText(d.place.trim()) : null);
  if (d.place.trim() !== placeWas || !d.place.trim() || (d.geo && d.geo.join() !== readGeo(c)?.join())) {
    // The first line is its name, the rest its address. Apple shows the map only if this says the same as LOCATION.
    const [name, ...address] = d.place.trim().split('\n').map((x) => x.replace(/["\r]+/g, ' ').trim()).filter(Boolean);
    setProp(c, 'X-APPLE-STRUCTURED-LOCATION', null);
    setProp(c, 'GEO', null);
    if (d.geo && d.place.trim())
      setProp(c, 'X-APPLE-STRUCTURED-LOCATION', `geo:${d.geo[0].toFixed(6)},${d.geo[1].toFixed(6)}`, {
        VALUE: ['URI'],
        'X-APPLE-RADIUS': ['100'],
        ...(address.length && { 'X-ADDRESS': [address.join(', ')] }),
        'X-TITLE': [name],
      });
  }
  if (d.notes !== text(c, 'DESCRIPTION')) setProp(c, 'DESCRIPTION', d.notes.trim() ? escapeText(d.notes) : null);
  if (d.url !== (prop(c, 'URL')?.value ?? '')) setProp(c, 'URL', d.url.trim() || null, d.url.trim() ? { VALUE: ['URI'] } : {});
  setProp(c, 'X-APPLE-TRAVEL-DURATION', d.travel ? formatDuration(d.travel) : null, d.travel ? { VALUE: ['DURATION'] } : {});
  // Only rewrite alarms when they changed, so Apple's own alarm details survive.
  const had = readAlarms(c).filter((a) => a.at === undefined && !a.related).map((a) => a.min).sort((a, b) => a - b).join();
  if ([...d.alarms].sort((a, b) => a - b).join() !== had || (!!d.mute && !d.alarms.length) !== isMute(c)) {
    c.comps = c.comps.filter((a) => a.name !== 'VALARM');
    for (const min of d.alarms) {
      const uid = newUid();
      c.comps.push({
        name: 'VALARM',
        comps: [],
        props: [
          { name: 'UID', params: {}, value: uid },
          { name: 'X-WR-ALARMUID', params: {}, value: uid },
          { name: 'ACTION', params: {}, value: 'DISPLAY' },
          { name: 'DESCRIPTION', params: {}, value: 'Reminder' },
          { name: 'TRIGGER', params: {}, value: formatDuration(min) },
        ],
      });
    }
    // The way Apple writes it, so that its own calendar stays silent as well.
    if (d.mute && !d.alarms.length) c.comps.push({ name: 'VALARM', comps: [], props: [{ name: 'UID', params: {}, value: newUid() }, { name: 'ACTION', params: {}, value: 'NONE' }, { name: 'TRIGGER', params: { VALUE: ['DATE-TIME'] }, value: '19760401T005545Z' }] });
  }
  touch(c, now);
}

function touch(c: Comp, now: number): void {
  setProp(c, 'DTSTAMP', utcStamp(now));
  setProp(c, 'LAST-MODIFIED', utcStamp(now));
  setProp(c, 'SEQUENCE', String((Number(prop(c, 'SEQUENCE')?.value) || 0) + 1));
}

/** Apple's server refuses events that say when they start but not when they end. */
function ensureEnds(root: Comp): void {
  for (const c of root.comps) {
    const s = c.name === 'VEVENT' ? prop(c, 'DTSTART') : undefined;
    const w = s && readWhen(s);
    if (!s || !w || prop(c, 'DTEND') || prop(c, 'DURATION')) continue;
    setProp(c, 'DTEND', w.allDay ? stamp(w.ms + DAY_MS, true) : s.value, s.params);
  }
}

/** When the only date left of a series is one that was changed by itself, then that is the event. */
function loneDate(root: Comp): void {
  const all = root.comps.filter((c) => c.name === 'VEVENT');
  const own = all.find((c) => prop(c, 'RECURRENCE-ID'));
  const rest = all.find((c) => c !== own);
  if (!own || !rest || all.length > 2 || ['RRULE', 'RDATE', 'RECURRENCE-ID'].some((n) => prop(rest, n)) || prop(own, 'RECURRENCE-ID')!.value !== prop(rest, 'DTSTART')?.value) return;
  root.comps = root.comps.filter((c) => c !== rest);
  setProp(own, 'RECURRENCE-ID', null);
}

/** Fill in what servers insist on, then write the file. */
function finish(root: Comp): string {
  loneDate(root);
  ensureEnds(root);
  ensureZones(root);
  return serialize(root);
}

/** Some events of a file in one of their own, with the zones they need. */
function apart(root: Comp, comps: Comp[]): string {
  const used = new Set(comps.flatMap((c) => c.props.flatMap((p) => p.params.TZID ?? [])));
  return finish({ name: 'VCALENDAR', props: root.props.map((p) => ({ ...p })), comps: [...root.comps.filter((c) => c.name === 'VTIMEZONE' && used.has(prop(c, 'TZID')?.value ?? '')).map(cloneComp), ...comps] });
}

/** The same event as a new one: a copy in another calendar may not share its id with the original. */
export function withUid(ics: string, uid: string): string {
  const root = parseICS(ics).find((c) => c.name === 'VCALENDAR');
  if (!root) return ics;
  for (const c of root.comps) if (c.name === 'VEVENT') setProp(c, 'UID', uid);
  return serialize(root);
}

/** Make sure every TZID used in the file has its definition. */
function ensureZones(root: Comp): void {
  const have = new Set(root.comps.filter((c) => c.name === 'VTIMEZONE').map((c) => prop(c, 'TZID')?.value));
  const need = new Map<string, number>();
  for (const c of root.comps)
    if (c.name === 'VEVENT')
      for (const p of c.props) {
        const id = p.params.TZID?.[0];
        if (id && !have.has(id)) need.set(id, Math.min(need.get(id) ?? 9999, Number(p.value.slice(0, 4)) || 2000));
      }
  for (const [id, year] of need) {
    const v = vtimezone(id, year);
    if (v) root.comps.unshift(v);
  }
}

/** Writes how often it repeats: the end in the same form as the start, and never before it. */
function ruleProp(c: Comp, d: Draft, rule = d.rule): void {
  let until = rule?.until;
  if (until) {
    const zone = zoneFor(d.tz) ?? homeZone;
    const on = wallDay(d.start);
    const last = lastDay(until, zone, d.start - on * DAY_MS);
    if (last !== null && (last < on || /T/.test(until) === d.allDay)) until = untilOn(Math.max(last, on), d.allDay, zone);
    const s = readWhen(prop(c, 'DTSTART')!);
    if (s && !s.allDay && !s.tz) until = until.replace(/^(\d{8}T\d{6})Z$/, (z) => stamp(utcToWall(zone, readWhen({ name: 'UNTIL', params: {}, value: z })!.ms)));
  }
  setProp(c, 'RRULE', rule && formatRule({ ...rule, until }));
}

export function createIcs(d: Draft, now = Date.now(), uid = newUid()): { uid: string; ics: string } {
  const ev: Comp = { name: 'VEVENT', props: [], comps: [] };
  setProp(ev, 'UID', uid);
  setProp(ev, 'CREATED', utcStamp(now));
  applyDraft(ev, d, now);
  setProp(ev, 'SEQUENCE', '0');
  ruleProp(ev, d);
  const root: Comp = {
    name: 'VCALENDAR',
    props: [
      { name: 'VERSION', params: {}, value: '2.0' },
      { name: 'PRODID', params: {}, value: '-//Eventide//Calendar 1.0//EN' },
      { name: 'CALSCALE', params: {}, value: 'GREGORIAN' },
    ],
    comps: [ev],
  };
  return { uid, ics: finish(root) };
}

/** What goes along when an event is copied for other people to see. */
const TOLD = new Set(['DTSTART', 'DTEND', 'DURATION', 'RRULE', 'EXDATE', 'RDATE', 'RECURRENCE-ID', 'SUMMARY', 'LOCATION', 'GEO', 'X-APPLE-STRUCTURED-LOCATION', 'STATUS', 'TRANSP']);
/**
 * The same event for another calendar, as a thing of its own: title, time and place. Notes, links, guests and alerts stay
 * behind. `as`: what it says there instead of its title, and then the place is left out too. `all`: with every date of its series.
 */
export function copyIcs(p: Parsed, o: Occ, all: boolean, as: string | null, now = Date.now(), uid = newUid()): { uid: string; ics: string } {
  const from = p.master?.uid ?? o.ev.uid;
  const root = cloneComp(p.root);
  root.props = root.props.filter((x) => x.name !== 'METHOD' && !x.name.startsWith('X-WR-'));
  if (!all) {
    const d = draftOf(o);
    const made = createIcs({ ...d, rule: null, notes: '', url: '', alarms: [], travel: 0, ...(as === null ? {} : { title: as, place: '', geo: null }) }, now, uid);
    root.comps = parseICS(made.ics).find((c) => c.name === 'VCALENDAR')!.comps;
  }
  for (const c of root.comps) {
    if (c.name !== 'VEVENT') continue;
    if (all) {
      c.comps = [];
      c.props = c.props.filter((x) => TOLD.has(x.name) && !(as !== null && ['LOCATION', 'GEO', 'X-APPLE-STRUCTURED-LOCATION'].includes(x.name)));
      setProp(c, 'UID', uid);
      setProp(c, 'CREATED', utcStamp(now));
      setProp(c, 'SEQUENCE', '0');
      touch(c, now);
      if (as !== null) setProp(c, 'SUMMARY', escapeText(as));
    }
    setProp(c, COPY, from);
  }
  return { uid, ics: finish(root) };
}

/** When a date of a series is by the rule, also when it was moved by itself. */
export function meant(o: Occ): number {
  const { allDay, start, recurrenceId } = o.ev;
  const at = recurrenceId === null ? o.start : o.rid;
  return allDay ? at : utcToWall(zoneFor(start.tz) ?? getHomeZone(), at);
}

/** Draft that reproduces an occurrence, ready to edit. */
export function draftOf(o: Occ): Draft {
  const ev = o.ev;
  const tz = ev.allDay ? getHomeZone().id : (zoneFor(ev.start.tz)?.id ?? getHomeZone().id);
  const zone = zoneFor(tz) ?? getHomeZone();
  const start = ev.allDay ? o.start : utcToWall(zone, o.start);
  const due = wallDay(meant(o));
  return {
    title: ev.title,
    calId: ev.calId,
    allDay: ev.allDay,
    start,
    end: ev.allDay ? o.end : utcToWall(zone, o.end),
    tz,
    place: ev.place,
    geo: ev.geo,
    notes: ev.notes,
    url: ev.url,
    // Moved from its Tuesday to a Wednesday, it is still one of every Tuesday.
    rule: ev.series && due !== wallDay(start) ? spelled(ev.series, due) : ev.series,
    alarms: ev.alarms.filter((a) => a.at === undefined && !a.related).map((a) => a.min),
    ...(ev.mute && { mute: true }),
    travel: ev.travel,
  };
}

/**
 * The end when only its hour is changed, in ms on the clock. It stays on its day, unless that would be before the start: then it is the
 * next such hour. An evening that went on past midnight and is cut short ends on its own day again. `was`: the end so far.
 */
export function endAt(min: number, start: number, was: number): number {
  const here = wallDay(was) * DAY_MS + min * 60_000;
  const eve = here - DAY_MS;
  if (was - start < DAY_MS && eve > start && was - eve < here - was) return eve;
  if (here > start) return here;
  const next = wallDay(start) * DAY_MS + min * 60_000;
  return next > start ? next : next + DAY_MS;
}

/** What was changed in `mine` since `base`, on top of `now`: whatever somebody else has changed in the meantime stays. */
export function rebase(mine: Draft, base: Draft, now: Draft): Draft {
  const out = { ...now };
  const together: (keyof Draft)[][] = [['title'], ['calId'], ['allDay', 'start', 'end', 'tz'], ['place', 'geo'], ['notes'], ['url'], ['rule'], ['alarms', 'mute'], ['travel']];
  for (const keys of together)
    if (keys.some((k) => JSON.stringify(mine[k]) !== JSON.stringify(base[k]))) Object.assign(out, Object.fromEntries(keys.map((k) => [k, mine[k]])));
  return out;
}

const splitKey = (key: string): [string, string] => {
  const i = key.indexOf('\n');
  return [key.slice(0, i), key.slice(i + 1)];
};

/** One date of a series, written the same way as its DTSTART. */
function ridProp(master: CalEvent, rid: number, vtz: Zones): Prop {
  if (master.allDay) return { name: 'RECURRENCE-ID', params: { VALUE: ['DATE'] }, value: stamp(rid, true) };
  const tz = master.start.tz;
  if (tz === 'UTC') return { name: 'RECURRENCE-ID', params: {}, value: utcStamp(rid) };
  return { name: 'RECURRENCE-ID', params: tz ? { TZID: [tz] } : {}, value: stamp(utcToWall(zoneOf(master.start, vtz), rid)) };
}

const sameRid = (e: CalEvent | null, rid: number) => e?.recurrenceId === rid;

function overrideComp(p: Parsed, root: Comp, rid: number): Comp {
  const i = p.overrides.findIndex((o) => sameRid(o, rid));
  if (i >= 0) return root.comps[p.root.comps.indexOf(p.overrides[i].comp)];
  const r = ridProp(p.master!, rid, zonesIn(p.root));
  const c = single(p.master!.comp, r.value)!;
  setProp(c, r.name, r.value, r.params);
  root.comps.push(c);
  return c;
}

/** Leaves out every date of a series from `rid` on, or before it. */
const trim = (c: Comp, zone: Zone, stays: (utc: number) => boolean): void => {
  const at = (p: Prop, v: string) => {
    const w = readWhen({ ...p, value: v });
    return w ? (w.allDay ? w.ms : wallToUtc(w.tz ? (zoneFor(w.tz) ?? zone) : zone, w.ms)) : null;
  };
  c.props = c.props.flatMap((p) => {
    if (p.name !== 'RDATE') return [p];
    const left = p.value.split(',').filter((v) => {
      const t = at(p, v.split('/')[0]);
      return t === null || stays(t);
    });
    return left.length ? [{ ...p, value: left.join(',') }] : [];
  });
};

/** The series ends just before `rid`. Exceptions from there on are dropped. */
function truncate(p: Parsed, root: Comp, rid: number, now: number): void {
  const was = p.master!;
  const m = root.comps[p.root.comps.indexOf(was.comp)];
  const zone = zoneOf(was.start, zonesIn(p.root));
  const plan = planOf(was, zonesIn(p.root));
  // Up to and including the day before, which is also how people say it. An extra date may come later on the day of a usual one.
  const day = plan.day(rid);
  const last = plan.at(day) < rid ? day : day - 1;
  const until = was.allDay || was.start.tz ? untilOn(last, was.allDay, zone) : stamp((last + 1) * DAY_MS - 1000);
  if (was.rule) setProp(m, 'RRULE', formatRule({ ...was.rule, count: undefined, until }));
  trim(m, zone, (t) => t < rid);
  touch(m, now);
  const gone = new Set(p.overrides.filter((o) => (o.recurrenceId ?? 0) >= rid).map((o) => root.comps[p.root.comps.indexOf(o.comp)]));
  root.comps = root.comps.filter((c) => !gone.has(c));
}

/** Whether any date of a series is left when only some of them count. */
function anyLeft(p: Parsed, counts: (rid: number) => boolean): boolean {
  const m = p.master!;
  if (p.overrides.some((o) => o.status !== 'cancelled' && counts(o.recurrenceId ?? o.startUtc))) return true;
  const own = new Set(p.overrides.map((o) => o.recurrenceId));
  const there = (s: number) => !m.exdates.has(s) && !own.has(s) && counts(s);
  if (m.rdates.some(there)) return true;
  const plan = planOf(m, zonesIn(p.root));
  // Of one without an end a few years are plenty: nobody deletes all of those by hand.
  const endless = m.rule && !m.rule.until && !m.rule.count;
  return plan.days(plan.first, endless ? plan.first + 4000 : Infinity).some((d) => there(plan.at(d)));
}
/** Is this the first date of its series that is still there? Then "this one and all after it" is all of them. */
export const opens = (p: Parsed, o: Occ): boolean => !p.master || o.rid <= p.master.startUtc || !anyLeft(p, (rid) => rid < o.rid);

/** What was changed about a date that has things of its own, as a change to its series. What it had before is not for the others. */
function lend(d: Draft, was: Draft, usual: Draft): Draft {
  const out = rebase(d, was, usual);
  if (d.allDay !== was.allDay || was.allDay !== usual.allDay) return out;
  const [from, to] = [zoneFor(d.tz), zoneFor(usual.tz)];
  const here = (ms: number) => (d.allDay || d.tz === usual.tz || !from || !to ? ms : utcToWall(to, wallToUtc(from, ms)));
  // Another day or another time: what was left as it was says nothing about the others.
  const [now, then] = [here(d.start), here(was.start)];
  const [day, due] = [wallDay(now), wallDay(usual.start)];
  const moved = day !== wallDay(then);
  const clock = now - then === (day - wallDay(then)) * DAY_MS ? usual.start - due * DAY_MS : now - day * DAY_MS;
  const start = (moved ? day : due) * DAY_MS + clock;
  const length = d.end - d.start === was.end - was.start ? usual.end - usual.start : d.end - d.start;
  return { ...out, start, end: start + length, tz: usual.tz };
}

/** How often it repeats, whatever its end. */
export const rhythm = (r: RRule | null): string => (r ? formatRule({ ...r, count: undefined, until: undefined }) : '');
const SERIES = new Set(['RRULE', 'EXRULE', 'EXDATE', 'RDATE', 'RECURRENCE-ID']);
/** One date of a series as an event of its own, with everything that is attached to it. */
function alone(o: Occ, d: Draft, now: number, vtz: Zones): Comp {
  const c = cloneComp(o.ev.comp);
  c.props = c.props.filter((x) => !SERIES.has(x.name));
  applyDraft(c, d, now, vtz);
  return c;
}

/** Changes a series, or all of it from one date on. */
function saveSeries(p: Parsed, o: Occ, d: Draft, whole: boolean, now: number, uid: string): Change[] {
  const [calId, href] = splitKey(p.key);
  const m = p.master!;
  const vtz = zonesIn(p.root);
  const plan = planOf(m, vtz);
  const usual = draftOf(place(m, o.rid, plan.end(o.rid), o.rid, true, plan.zone));
  const all = o.ev === m ? d : lend(d, draftOf(o), usual);
  const root = cloneComp(p.root);
  const at = (c: Comp) => root.comps[p.root.comps.indexOf(c)];
  const pair = (comps: Comp[]): Change[] => {
    if (whole) return [{ calId, href, ics: finish({ ...root, comps: [...root.comps.filter((c) => c.name !== 'VEVENT'), ...comps] }) }];
    truncate(p, root, o.rid, now);
    for (const c of comps) setProp(c, 'UID', uid);
    return [{ calId, href, ics: finish(root) }, { calId, href: newHref(href, uid), ics: apart(root, comps) }];
  };
  // It repeats no longer: the one that is left is the one this was asked of.
  if (!d.rule && m.rule) return pair([alone(o, d, now, vtz)]);

  // Where the first of them goes: as far as this one was moved.
  const zone = zoneFor(all.tz) ?? homeZone;
  const recast = all.allDay !== m.allDay;
  const days = wallDay(all.start) - wallDay(usual.start);
  const time = all.start - wallDay(all.start) * DAY_MS;
  const shift = all.start - usual.start;
  let start = !whole ? all.start : recast ? (plan.first + days) * DAY_MS + time : (m.allDay ? m.start.ms : utcToWall(zone, m.startUtc)) + shift;
  const from = whole ? plan.first : plan.day(o.rid);
  // Left as it was, the rhythm moves along: "the second Tuesday" may become the third Friday.
  const along = m.rule && moveRule(m.rule, wallDay(usual.start), wallDay(all.start));
  const kept = !newRhythm(o, d) || rhythm(d.rule) === rhythm(along);
  const rule = d.rule && { ...(kept ? along! : d.rule), count: d.rule.count, until: d.rule.until };
  // The second Wednesday is not in every month the day after the second Tuesday. A new rhythm was chosen on this date, so this date is part of it.
  const lead = wallDay(start);
  if (rule && !kept) start += (opening(rule, lead, wallDay(all.start)) - lead) * DAY_MS;
  else if (rule && firstOn(m.rule!, plan.first) === plan.first) start += (nearest(rule, lead) - lead) * DAY_MS;
  const first = wallDay(start);

  const c = whole ? at(m.comp) : cloneComp(m.comp);
  if (!whole) c.props = c.props.filter((x) => x.name !== 'EXDATE' && x.name !== 'RDATE');
  applyDraft(c, { ...all, start, end: start + (all.end - all.start) }, now, vtz);
  if (!whole && rule?.count && rule.count === m.rule?.count) rule.count = Math.max(1, rule.count - countBefore(m.rule, plan.first, from));
  const write = (r: RRule | null) => {
    ruleProp(c, all, r);
    const e = readEvent(c, p.key, calId, vtz)!;
    return { e, plan: planOf(e, vtz) };
  };
  let next = write(rule);
  if (kept && rule?.until && rule.until === m.rule?.until && (days || shift || recast)) {
    // The last day moves along, so that there are as many of them as before, on whichever days they fall now.
    const n = plan.days(from, Infinity).length;
    const end = lastDay(rule.until, plan.zone, m.start.ms - plan.first * DAY_MS)! + days;
    next = write({ ...rule, until: untilOn(end, all.allDay, zone) });
    if (next.plan.days(first, Infinity).length !== n) {
      const last = expandRule({ ...rule, until: undefined, count: n }, first, first, Infinity).pop() ?? first;
      next = write({ ...rule, until: untilOn(last, all.allDay, zone) });
    }
  }

  // Dates that were left out, added or changed by themselves go where their neighbours go.
  const odd = p.overrides.filter((x) => x.recurrenceId !== null && x.recurrenceId >= (whole ? -Infinity : o.rid));
  const far = Math.max(from, ...[...m.exdates, ...m.rdates, ...odd.map((x) => x.recurrenceId!)].map(plan.day));
  const then = plan.days(from, far);
  const r = next.e.rule;
  const nth = !kept ? [] : r ? expandRule({ ...r, count: Math.min(then.length, r.count ?? Infinity) }, first, first, Infinity, (x) => next.plan.days(x, x).length > 0) : [first];
  const goes = (rid: number): number | null => {
    const on = plan.day(rid);
    const i = m.rdates.includes(rid) ? -1 : then.indexOf(on);
    // An extra date, which the rule knows nothing of.
    if (i < 0) return recast ? next.plan.at(on + days) : all.allDay ? rid + shift : wallToUtc(zone, utcToWall(zone, rid) + shift);
    if (kept) return nth[i] === undefined ? null : next.plan.at(nth[i]);
    return next.plan.days(on + days, on + days).length ? next.plan.at(on + days) : null;
  };
  if (!whole || shift || recast || !kept || all.tz !== plan.zone.id) {
    c.props = c.props.filter((x) => x.name !== 'EXDATE' && x.name !== 'RDATE');
    for (const [name, list] of [['EXDATE', [...m.exdates]], ['RDATE', m.rdates]] as const)
      for (const rid of list.filter((x) => whole || x >= o.rid).sort((a, b) => a - b)) {
        const to = goes(rid);
        if (to !== null && !(name === 'RDATE' && to === next.e.startUtc)) c.props.push({ ...ridProp(next.e, to, vtz), name });
      }
  }
  const own: Comp[] = [];
  for (const x of odd) {
    const to = goes(x.recurrenceId!);
    if (to === null) continue; // there is no such date any more
    const id = ridProp(next.e, to, vtz);
    const mine = cloneComp(x.comp);
    if (x.recurrenceId === o.rid) applyDraft(mine, d, now, vtz);
    // Whatever was not changed by itself follows the rest.
    const [before, after] = [single(m.comp, ridProp(m, x.recurrenceId!, vtz).value), single(c, id.value)];
    const out = before && after ? follow(before, mine, after) : mine;
    const s = readWhen(prop(out, 'DTSTART')!);
    if (s && s.allDay !== all.allDay) {
      const on = wallDay(s.ms) * DAY_MS + time;
      timeProps(out, { allDay: all.allDay, tz: all.tz, start: on, end: on + (all.end - all.start) }, vtz);
    }
    if (after && essence(out) === essence(after)) continue; // nothing of its own is left
    setProp(out, id.name, id.value, id.params);
    if (essence(out) !== essence(x.comp)) touch(out, now);
    own.push(out);
  }
  return pair([c, ...own]);
}

export function saveEdit(p: Parsed, o: Occ, d: Draft, scope: Scope, now = Date.now(), uid = newUid()): Change[] {
  const [calId, href] = splitKey(p.key);
  const vtz = zonesIn(p.root);
  const one = !isSeries(p);
  if (one || (scope === 'future' && opens(p, o))) scope = 'all';

  let changes: Change[];
  if (one || scope === 'this') {
    const root = cloneComp(p.root);
    const c = one ? root.comps[p.root.comps.indexOf(o.ev.comp)] : overrideComp(p, root, o.rid);
    applyDraft(c, d, now, vtz);
    if (p.master && one) ruleProp(c, d);
    changes = [{ calId, href, ics: finish(root) }];
  } else changes = saveSeries(p, o, d, scope === 'all', now, uid);

  if (d.calId !== calId) {
    // Moving to another calendar is a new copy there, and only then a delete here.
    const last = changes[changes.length - 1];
    if (scope === 'future') last.calId = d.calId;
    else if (scope === 'all' && (p.master || p.overrides.length < 2))
      changes = [
        { calId: d.calId, href: newHref(href, uid), ics: withUid(last.ics!, uid) },
        { calId, href, ics: null },
      ];
    else {
      const c = alone(o, d, now, vtz);
      setProp(c, 'UID', uid);
      changes = [{ calId: d.calId, href: newHref(href, uid), ics: apart(p.root, [c]) }, ...removeOcc(p, o, 'this', now)];
    }
  }
  return changes;
}

/**
 * My answer to an invitation, for one date or for all of them. It takes along what Apple's calendar server takes from a guest: the
 * answer itself, whether the time is taken, and when it was given. Everything else belongs to whoever invited, the version number too.
 */
export function answerOcc(p: Parsed, o: Occ, me: Me, to: Answer, all: boolean, now = Date.now()): Change[] {
  const [calId, href] = splitKey(p.key);
  const root = cloneComp(p.root);
  const at = (ev: CalEvent) => root.comps[p.root.comps.indexOf(ev.comp)];
  const m = p.master;
  let list: Comp[];
  if (m && isSeries(p) && !all) list = [overrideComp(p, root, o.rid)];
  else if (!m) list = [at(o.ev)];
  else {
    // A date that got an answer of its own keeps it, unless this was asked of that very one.
    const was = answerIn(m, me);
    list = [at(m), ...p.overrides.filter((x) => x === o.ev || [was, 'waiting'].includes(answerIn(x, me))).map(at)];
  }
  for (const c of list) {
    const mine = c.props.find((x) => x.name === 'ATTENDEE' && isMe(readPerson(x), me));
    if (!mine) continue;
    const { RSVP: _, ...params } = mine.params;
    mine.params = { ...params, PARTSTAT: [to.toUpperCase()] };
    setProp(c, 'TRANSP', to === 'declined' ? 'TRANSPARENT' : 'OPAQUE');
    setProp(c, 'X-APPLE-NEEDS-REPLY', null);
    setProp(c, 'DTSTAMP', utcStamp(now));
    setProp(c, 'LAST-MODIFIED', utcStamp(now));
  }
  return [{ calId, href, ics: finish(root) }];
}

const newHref = (href: string, uid: string) => href.slice(0, href.lastIndexOf('/') + 1) + uid + '.ics';

/** "example.com/tickets" is meant as an address on the web, whatever is left out in front of it. */
export function asLink(s: string): string {
  const t = s.trim();
  return /^(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}{2,}(?::\d+)?(?:[/?#]\S*)?$/u.test(t) ? `https://${t}` : t;
}

/** Outlook gives two links to a published calendar, a page to look at and a file to read. Either will do: they differ in the last word. */
export function calendarLink(s: string): string {
  const url = asLink(s);
  return isOutlook(url) ? url.replace(/\.html(?=$|[?#])/i, '.ics') : url;
}
export const isOutlook = (url: string): boolean => /^(?:https?|webcals?):\/\/(?:[\w-]+\.)*(?:outlook\.(?:com|office\.com|office365\.com|live\.com)|office365\.(?:com|us)|outlook\.cn)\//i.test(url);

/** The rule of a series that is moved from one day to another: "the second Tuesday" may become the third Friday. */
export function moveRule(was: RRule, oldDay: Day, newDay: Day): RRule {
  const rule = { ...was };
  const shift = newDay - oldDay;
  if (!shift) return rule;
  const nd = fromDay(newDay);
  const od = fromDay(oldDay);
  const by = (wd: number) => (((wd + shift) % 7) + 7) % 7;
  if (rule.byday.length === 1 && rule.freq !== 'WEEKLY') {
    // Not every month has a fifth Friday, but each has a last one.
    const last = nd.d + 7 > daysInMonth(nd.y, nd.m);
    const n = rule.byday[0].n;
    rule.byday = [{ n: n === 0 ? 0 : (n < 0 && last) || nd.d > 28 ? -1 : Math.ceil(nd.d / 7), wd: dow(newDay) }];
  } else if (rule.byday.length && !rule.bysetpos.length) {
    rule.byday = rule.byday.map((b) => ({ n: b.n, wd: by(b.wd) }));
    // Every other week on two days: the week itself moves along, or the two would fall into different ones.
    if (rule.freq === 'WEEKLY' && rule.interval > 1 && rule.byday.length > 1) rule.wkst = by(rule.wkst);
  }
  if (rule.bymonthday.length === 1 || (rule.freq === 'MONTHLY' && !rule.bymonthday.length && !rule.byday.length)) {
    const [d = od.d] = rule.bymonthday;
    // The last day of the month, two days earlier: the third to last.
    if (d < 0 && d + shift < 0) rule.bymonthday = [d + shift];
    // The first of the month, a day earlier: the last one, whichever that is. Not every month has a 31st.
    else if (rule.freq === 'MONTHLY' && d === od.d && d + shift < 1) rule.bymonthday = [nd.d - daysInMonth(nd.y, nd.m) - 1];
    else if (rule.bymonthday.length && (d === od.d || d < 0)) rule.bymonthday = [nd.d];
  }
  if (rule.bymonth.length === 1 && rule.bymonth[0] === od.m) rule.bymonth = [nd.m];
  return rule;
}
/** The rule with what it leaves unsaid: "every week" is every Tuesday when it is said of one. */
function spelled(r: RRule, on: Day): RRule {
  const { m, d } = fromDay(on);
  if (r.byday.length || r.bymonthday.length || r.byweekno.length || r.byyearday.length) return r;
  if (r.freq === 'WEEKLY') return { ...r, byday: [{ n: 0, wd: dow(on) }] };
  if (r.freq === 'MONTHLY') return { ...r, bymonthday: [d] };
  return r.freq === 'YEARLY' ? { ...r, bymonth: r.bymonth.length ? r.bymonth : [m], bymonthday: [d] } : r;
}
/** Has the person chosen another rhythm for the series than the one it has? Moving it to another day is none. */
export function newRhythm(o: Occ, d: Draft): boolean {
  const { rule, start } = draftOf(o);
  if (!d.rule || !rule) return d.rule !== rule;
  if (rhythm(d.rule) === rhythm(rule)) return false;
  const [due, on] = [wallDay(meant(o)), wallDay(d.start)];
  const own = on === wallDay(start) ? spelled(rule, due) : spelled(moveRule(rule, due, on), on);
  return rhythm(spelled(d.rule, on)) !== rhythm(own);
}
/** The first day from `from` on where a series can start that has this day in it, or else the next one that fits the rule. Counted to the end before it gets there, it starts here. */
function opening(rule: RRule, from: Day, on: Day): Day {
  const r = { ...spelled(rule, on), count: undefined, until: undefined };
  const goal = firstOn(r, on);
  const has = (d: Day, count?: number) => expandRule({ ...r, count }, d, goal, goal).length > 0;
  for (let d = firstOn(r, Math.min(from, goal)), i = 0; d < goal && i < 800; d = firstOn(r, d + 1), i++) if (has(d)) return has(d, rule.count) ? d : goal;
  return goal;
}
/** The day next to this one on which the rule falls. */
function nearest(r: RRule, day: Day): Day {
  for (let i = 0; i <= 200; i++) for (const d of [day + i, day - i]) if (firstOn(r, d) === d) return d;
  return day;
}

export function removeOcc(p: Parsed, o: Occ, scope: Scope, now = Date.now()): Change[] {
  const [calId, href] = splitKey(p.key);
  const m = p.master;
  const series = isSeries(p);
  // With the last of them goes the file: what is left would be nowhere to be seen.
  const all = !series ? !p.overrides.some((x) => x !== o.ev && x.status !== 'cancelled') : scope === 'all' || (scope === 'future' ? opens(p, o) : !anyLeft(p, (rid) => rid !== o.rid));
  if (all) return [{ calId, href, ics: null }];
  const root = cloneComp(p.root);
  if (!series || !m) {
    // Invited to some dates of a series only: each of them is by itself.
    const own = root.comps[p.root.comps.indexOf(o.ev.comp)];
    return [{ calId, href, ics: finish({ ...root, comps: root.comps.filter((x) => x !== own) }) }];
  }
  if (scope === 'future') truncate(p, root, o.rid, now);
  else {
    const c = root.comps[p.root.comps.indexOf(m.comp)];
    c.props.push({ ...ridProp(m, o.rid, zonesIn(p.root)), name: 'EXDATE' });
    touch(c, now);
    const gone = p.overrides.filter((x) => sameRid(x, o.rid)).map((x) => root.comps[p.root.comps.indexOf(x.comp)]);
    root.comps = root.comps.filter((x) => !gone.includes(x));
  }
  return [{ calId, href, ics: finish(root) }];
}
