/** VEVENT <-> model, expansion into occurrences, and edits that keep unknown data intact. */
import { DAY_MS, daysInMonth, dow, fromDay, toDay, type Day } from './cal.ts';
import { cloneComp, escapeText, formatDuration, parseDuration, parseICS, prop, serialize, setProp, text, type Comp, type Prop } from './ics.ts';
import { countBefore, expandRule, formatRule, parseRule, type RRule } from './rrule.ts';
import { deviceZoneId, UTC, utcToWall, vtimezone, wallDay, wallMinutes, wallToUtc, zoneFor, type Zone } from './tz.ts';
import type { Alarm, CalEvent, Draft, Occ, Person, Scope, When } from './types.ts';

export interface Parsed {
  key: string;
  calId: string;
  root: Comp;
  master: CalEvent | null;
  overrides: CalEvent[];
}

const RE_TIME = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/;

function readWhen(p: Prop): When | null {
  const m = RE_TIME.exec(p.value.trim());
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), Math.min(59, +(m[6] ?? 0)));
  return { ms, allDay: m[4] === undefined, tz: m[7] ? 'UTC' : p.params.TZID?.[0] };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
export function stamp(ms: number, allDay = false): string {
  const d = new Date(ms);
  const date = `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
  return allDay ? date : `${date}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

/** Device zone for floating times; overridable so tests do not depend on the machine. */
let homeZone: Zone = zoneFor(deviceZoneId()) ?? UTC;
export const setHomeZone = (id: string) => {
  homeZone = zoneFor(id) ?? UTC;
};
export const getHomeZone = () => homeZone;

export function parseResource(calId: string, href: string, ics: string): Parsed {
  const key = `${calId}\n${href}`;
  const tree = parseICS(ics);
  const root = tree.find((c) => c.name === 'VCALENDAR') ?? { name: 'VCALENDAR', props: [], comps: [] };
  const vtz = new Map(root.comps.filter((c) => c.name === 'VTIMEZONE').map((c) => [prop(c, 'TZID')?.value ?? '', c]));
  const events = root.comps
    .filter((c) => c.name === 'VEVENT')
    .map((c) => readEvent(c, key, calId, vtz))
    .filter((e): e is CalEvent => !!e);
  const master = events.find((e) => e.recurrenceId === null) ?? null;
  return { key, calId, root, master, overrides: events.filter((e) => e !== master) };
}

const zoneOf = (w: When, vtz: Map<string, Comp>): Zone => (w.tz ? (zoneFor(w.tz, vtz.get(w.tz)) ?? homeZone) : homeZone);

function readEvent(c: Comp, key: string, calId: string, vtz: Map<string, Comp>): CalEvent | null {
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
    exdates: new Set(list('EXDATE')),
    rdates: list('RDATE'),
    recurrenceId: ridWhen ? (ridWhen.allDay ? ridWhen.ms : utc(ridWhen)) : null,
    status: ({ TENTATIVE: 'tentative', CANCELLED: 'cancelled' } as const)[(prop(c, 'STATUS')?.value ?? '').toUpperCase() as 'TENTATIVE'] ?? 'confirmed',
    free: prop(c, 'TRANSP')?.value.toUpperCase() === 'TRANSPARENT',
    alarms: readAlarms(c),
    people: readPeople(c),
    geo,
    travel: Math.max(0, parseDuration(prop(c, 'X-APPLE-TRAVEL-DURATION')?.value ?? '')),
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

function readPeople(c: Comp): Person[] {
  const mail = (v: string) => v.replace(/^mailto:/i, '').trim();
  // Quotes in a name are written ^' (RFC 6868).
  const name = (p: Prop) => (p.params.CN?.[0] ?? '').replace(/\^(['n^])/g, (_, x) => (x === 'n' ? ' ' : x === "'" ? '"' : x)).trim();
  const org = prop(c, 'ORGANIZER');
  const orgMail = org ? mail(org.value).toLowerCase() : '';
  const out: Person[] = c.props
    .filter((p) => p.name === 'ATTENDEE' && !/^(ROOM|RESOURCE)$/i.test(p.params.CUTYPE?.[0] ?? ''))
    .map((p) => {
      const email = p.params.EMAIL?.[0] ?? mail(p.value);
      const st = (p.params.PARTSTAT?.[0] ?? '').toUpperCase();
      return {
        name: name(p) || email.split('@')[0],
        email,
        status: st === 'ACCEPTED' ? 'accepted' : st === 'DECLINED' ? 'declined' : st === 'TENTATIVE' ? 'tentative' : 'waiting',
        organizer: email.toLowerCase() === orgMail,
      } as Person;
    });
  if (org && !out.some((p) => p.organizer) && out.length) out.unshift({ name: name(org) || orgMail.split('@')[0], email: orgMail, status: 'accepted', organizer: true });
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
  for (const o of p.overrides) push(o, o.startUtc, o.endUtc, o.recurrenceId ?? o.startUtc, !!p.master);
  const m = p.master;
  if (!m) return out;
  if (!m.rule && !m.rdates.length) {
    if (!moved.has(m.startUtc)) push(m, m.startUtc, m.endUtc, m.startUtc, false);
    return out;
  }
  const vtz = new Map(p.root.comps.filter((c) => c.name === 'VTIMEZONE').map((c) => [prop(c, 'TZID')?.value ?? '', c]));
  const ez = zoneOf(m.start, vtz);
  const day0 = wallDay(m.start.ms);
  const tod = m.start.ms - day0 * DAY_MS;
  const reach = Math.ceil(m.span / DAY_MS) + 1;
  const toUtc = (d: Day) => (m.allDay ? d * DAY_MS : wallToUtc(ez, d * DAY_MS + tod));
  const until = m.rule?.until ? untilMs(m.rule.until, m, ez) : Infinity;
  const starts = m.rule ? expandRule(m.rule, day0, from - reach, to + 1, (d) => toUtc(d) <= until).map(toUtc) : [m.startUtc];
  for (const s of new Set([...starts, ...m.rdates])) {
    if (m.exdates.has(s) || moved.has(s)) continue;
    // Keep the wall-clock length across a clock change, as people expect.
    const end = m.allDay ? s + m.span : m.start.tz === 'UTC' ? s + m.span : wallToUtc(ez, utcToWall(ez, s) + m.span);
    push(m, s, Math.max(s, end), s, true);
  }
  return out;
}

/** The day a rule that ends on a date says it ends. */
export function lastDay(until: string, zone: Zone): Day | null {
  const w = readWhen({ name: 'UNTIL', params: {}, value: until });
  return w && wallDay(w.tz === 'UTC' ? utcToWall(zone, w.ms) : w.ms);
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
  const live = (ev: CalEvent, rid: number) => (ev.status === 'cancelled' ? null : place(ev, ev.startUtc, ev.endUtc, rid, !!m && ev !== m, zone));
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

function timeProps(c: Comp, d: Pick<Draft, 'allDay' | 'start' | 'end' | 'tz'>): void {
  const params: Record<string, string[]> = d.allDay ? { VALUE: ['DATE'] } : d.tz === 'UTC' ? {} : { TZID: [d.tz] };
  const z = !d.allDay && d.tz === 'UTC' ? 'Z' : '';
  setProp(c, 'DTSTART', stamp(d.start, d.allDay) + z, params);
  setProp(c, 'DTEND', stamp(d.end, d.allDay) + z, params);
  setProp(c, 'DURATION', null);
}

function applyDraft(c: Comp, d: Draft, now: number): void {
  setProp(c, 'SUMMARY', escapeText(d.title.trim()));
  timeProps(c, d);
  const placeWas = text(c, 'LOCATION').trim();
  setProp(c, 'LOCATION', d.place.trim() ? escapeText(d.place.trim()) : null);
  if (d.place.trim() !== placeWas || !d.place.trim()) {
    setProp(c, 'X-APPLE-STRUCTURED-LOCATION', null);
    setProp(c, 'GEO', null);
    if (d.geo && d.place.trim())
      setProp(c, 'X-APPLE-STRUCTURED-LOCATION', `geo:${d.geo[0].toFixed(6)},${d.geo[1].toFixed(6)}`, {
        VALUE: ['URI'],
        'X-APPLE-RADIUS': ['100'],
        'X-TITLE': [d.place.trim().replace(/["\r\n]+/g, ' ')],
      });
  }
  if (d.notes !== text(c, 'DESCRIPTION')) setProp(c, 'DESCRIPTION', d.notes.trim() ? escapeText(d.notes) : null);
  if (d.url !== (prop(c, 'URL')?.value ?? '')) setProp(c, 'URL', d.url.trim() || null, d.url.trim() ? { VALUE: ['URI'] } : {});
  setProp(c, 'X-APPLE-TRAVEL-DURATION', d.travel ? formatDuration(d.travel) : null, d.travel ? { VALUE: ['DURATION'] } : {});
  // Only rewrite alarms when they changed, so Apple's own alarm details survive.
  const had = readAlarms(c).filter((a) => a.at === undefined && !a.related).map((a) => a.min).sort((a, b) => a - b).join();
  if ([...d.alarms].sort((a, b) => a - b).join() !== had) {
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

/** Fill in what servers insist on, then write the file. */
function finish(root: Comp): string {
  ensureEnds(root);
  ensureZones(root);
  return serialize(root);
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

/** The rule as it has to be written for this draft: the end in the same form as the start, and never before it. */
function ruleFor(d: Draft, rule = d.rule): string | null {
  if (!rule?.until) return rule && formatRule(rule);
  const zone = zoneFor(d.tz) ?? homeZone;
  const last = lastDay(rule.until, zone);
  const on = wallDay(d.start);
  return formatRule(last === null || (last >= on && /T/.test(rule.until) === !d.allDay) ? rule : { ...rule, until: untilOn(Math.max(last, on), d.allDay, zone) });
}

export function createIcs(d: Draft, now = Date.now(), uid = newUid()): { uid: string; ics: string } {
  const ev: Comp = { name: 'VEVENT', props: [], comps: [] };
  setProp(ev, 'UID', uid);
  setProp(ev, 'CREATED', utcStamp(now));
  applyDraft(ev, d, now);
  setProp(ev, 'SEQUENCE', '0');
  setProp(ev, 'RRULE', ruleFor(d));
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

/** Draft that reproduces an occurrence, ready to edit. */
export function draftOf(o: Occ): Draft {
  const ev = o.ev;
  const tz = ev.allDay ? getHomeZone().id : (zoneFor(ev.start.tz)?.id ?? getHomeZone().id);
  const zone = zoneFor(tz) ?? getHomeZone();
  return {
    title: ev.title,
    calId: ev.calId,
    allDay: ev.allDay,
    start: ev.allDay ? o.start : utcToWall(zone, o.start),
    end: ev.allDay ? o.end : utcToWall(zone, o.end),
    tz,
    place: ev.place,
    geo: ev.geo,
    notes: ev.notes,
    url: ev.url,
    rule: ev.rule,
    alarms: ev.alarms.filter((a) => a.at === undefined && !a.related).map((a) => a.min),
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
  const together: (keyof Draft)[][] = [['title'], ['calId'], ['allDay', 'start', 'end', 'tz'], ['place', 'geo'], ['notes'], ['url'], ['rule'], ['alarms'], ['travel']];
  for (const keys of together)
    if (keys.some((k) => JSON.stringify(mine[k]) !== JSON.stringify(base[k]))) Object.assign(out, Object.fromEntries(keys.map((k) => [k, mine[k]])));
  return out;
}

const splitKey = (key: string): [string, string] => {
  const i = key.indexOf('\n');
  return [key.slice(0, i), key.slice(i + 1)];
};

/** Recurrence id written the same way as the series' DTSTART. */
function ridProp(master: CalEvent, rid: number): Prop {
  if (master.allDay) return { name: 'RECURRENCE-ID', params: { VALUE: ['DATE'] }, value: stamp(rid, true) };
  const tz = master.start.tz;
  if (!tz) return { name: 'RECURRENCE-ID', params: {}, value: stamp(utcToWall(homeZone, rid)) };
  if (tz === 'UTC') return { name: 'RECURRENCE-ID', params: {}, value: utcStamp(rid) };
  return { name: 'RECURRENCE-ID', params: { TZID: [tz] }, value: stamp(utcToWall(zoneFor(tz) ?? homeZone, rid)) };
}

const sameRid = (e: CalEvent | null, rid: number) => e?.recurrenceId === rid;

function overrideComp(p: Parsed, root: Comp, rid: number): Comp {
  const i = p.overrides.findIndex((o) => sameRid(o, rid));
  if (i >= 0) return root.comps[p.root.comps.indexOf(p.overrides[i].comp)];
  const c = cloneComp(p.master!.comp);
  c.props = c.props.filter((x) => !['RRULE', 'EXDATE', 'RDATE', 'EXRULE'].includes(x.name));
  const r = ridProp(p.master!, rid);
  setProp(c, r.name, r.value, r.params);
  root.comps.push(c);
  return c;
}

/** The series ends just before `rid`. Exceptions from there on are dropped. */
function truncate(p: Parsed, root: Comp, rid: number, now: number): void {
  const m = root.comps[p.root.comps.indexOf(p.master!.comp)];
  const rule: RRule = { ...p.master!.rule!, count: undefined, until: p.master!.allDay ? stamp(rid - DAY_MS, true) : utcStamp(rid - 1000) };
  setProp(m, 'RRULE', formatRule(rule));
  touch(m, now);
  const gone = new Set(p.overrides.filter((o) => (o.recurrenceId ?? 0) >= rid).map((o) => root.comps[p.root.comps.indexOf(o.comp)]));
  root.comps = root.comps.filter((c) => !gone.has(c));
}

export function saveEdit(p: Parsed, o: Occ, d: Draft, scope: Scope, now = Date.now(), uid = newUid()): Change[] {
  const [calId, href] = splitKey(p.key);
  const root = cloneComp(p.root);
  const at = (c: Comp) => root.comps[p.root.comps.indexOf(c)];
  const m = p.master;
  const first = m ? o.rid === m.startUtc : true;
  if (scope === 'future' && first) scope = 'all';

  let changes: Change[];
  if (!m?.rule || !o.repeats) {
    const c = at(o.ev.comp);
    applyDraft(c, d, now);
    if (!o.repeats) setProp(c, 'RRULE', ruleFor(d));
    changes = [{ calId, href, ics: finish(root) }];
  } else if (scope === 'this') {
    applyDraft(overrideComp(p, root, o.rid), d, now);
    changes = [{ calId, href, ics: finish(root) }];
  } else if (scope === 'future') {
    truncate(p, root, o.rid, now);
    const next = cloneComp(m.comp);
    next.props = next.props.filter((x) => !['EXDATE', 'RDATE'].includes(x.name));
    setProp(next, 'UID', uid);
    applyDraft(next, d, now);
    let rule = d.rule ? { ...d.rule } : null;
    if (rule && m.rule.count && rule.count === m.rule.count) {
      const zone = zoneFor(m.start.tz) ?? homeZone;
      const wall = m.allDay ? o.rid : utcToWall(zone, o.rid);
      rule.count = Math.max(1, m.rule.count - countBefore(m.rule, wallDay(m.start.ms), wallDay(wall)));
    }
    if (rule) rule = followStart(rule, m, o, d);
    setProp(next, 'RRULE', ruleFor(d, rule));
    const nr: Comp = { name: 'VCALENDAR', props: root.props.map((x) => ({ ...x })), comps: [next] };
    changes = [
      { calId, href, ics: finish(root) },
      { calId, href: newHref(href, uid), ics: finish(nr) },
    ];
  } else {
    // Whole series: shift the first occurrence by however far this one moved.
    const c = at(m.comp);
    const zone = zoneFor(m.start.tz) ?? homeZone;
    const was = m.allDay ? o.start : utcToWall(zoneFor(d.tz) ?? zone, o.start);
    const baseWall = m.allDay ? m.start.ms : utcToWall(zoneFor(d.tz) ?? zone, m.startUtc);
    const typeChanged = d.allDay !== m.allDay;
    const delta = typeChanged ? Math.floor(d.start / DAY_MS) * DAY_MS - Math.floor((m.allDay ? was : utcToWall(zone, o.start)) / DAY_MS) * DAY_MS : d.start - was;
    const start = typeChanged ? Math.floor((m.allDay ? m.start.ms : utcToWall(zone, m.startUtc)) / DAY_MS) * DAY_MS + delta + (d.start % DAY_MS) : baseWall + delta;
    applyDraft(c, { ...d, start, end: start + (d.end - d.start) }, now);
    const rule = d.rule ? followStart({ ...d.rule }, m, o, d) : null;
    if (rule?.until && rule.until === m.rule.until && delta > 0 && !d.allDay && !m.allDay) {
      // Some calendars end a series at the very minute of its last start. That one is not to be lost when all move later.
      const end = utcToWall(zone, untilMs(rule.until, m, zone));
      if ((end - m.start.ms) % DAY_MS === 0) rule.until = utcStamp(wallToUtc(zoneFor(d.tz) ?? zone, end + delta));
    }
    setProp(c, 'RRULE', ruleFor(d, rule));
    if (typeChanged || !rule) {
      c.props = c.props.filter((x) => x.name !== 'EXDATE' && x.name !== 'RDATE');
      root.comps = root.comps.filter((x) => x.name !== 'VEVENT' || x === c);
    } else if (delta || d.tz !== zone.id) {
      for (const x of c.props)
        if (x.name === 'EXDATE' || x.name === 'RDATE') {
          x.value = x.value.split(',').map((v) => shiftValue(v, delta)).join(',');
        }
      for (const x of p.overrides) {
        const oc = at(x.comp);
        const r = prop(oc, 'RECURRENCE-ID');
        if (r) r.value = shiftValue(r.value, delta);
      }
    }
    // Title, place and so on follow into exceptions that had not changed them.
    for (const x of p.overrides) {
      const oc = at(x.comp);
      if (!root.comps.includes(oc)) continue;
      for (const f of ['SUMMARY', 'LOCATION', 'X-APPLE-STRUCTURED-LOCATION']) {
        const old = prop(m.comp, f);
        const cur = prop(oc, f);
        const nw = prop(c, f);
        if ((old?.value ?? '') === (cur?.value ?? '')) setProp(oc, f, nw?.value ?? null, nw?.params ?? {});
      }
    }
    changes = [{ calId, href, ics: finish(root) }];
  }

  if (d.calId !== calId) {
    // Moving to another calendar is a new copy there, and only then a delete here.
    const last = changes[changes.length - 1];
    if (scope === 'all' || !m?.rule || !o.repeats) {
      changes = [
        { calId: d.calId, href: newHref(href, uid), ics: withUid(last.ics!, uid) },
        { calId, href, ics: null },
      ];
    } else if (scope === 'future') last.calId = d.calId;
    else {
      const { ics } = createIcs({ ...d, rule: null }, now, uid);
      changes = [{ calId: d.calId, href: newHref(href, uid), ics }, ...removeOcc(p, o, 'this', now)];
    }
  }
  return changes;
}

const newHref = (href: string, uid: string) => href.slice(0, href.lastIndexOf('/') + 1) + uid + '.ics';

function shiftValue(v: string, delta: number): string {
  const w = readWhen({ name: 'X', params: {}, value: v });
  return w ? stamp(w.ms + delta, w.allDay) + (w.tz === 'UTC' ? 'Z' : '') : v;
}

/** When the start day moves, weekly/monthly/yearly parts of the rule move with it. */
function followStart(rule: RRule, m: CalEvent, o: Occ, d: Draft): RRule {
  if (!m.rule || formatRule({ ...rule, count: undefined, until: undefined }) !== formatRule({ ...m.rule, count: undefined, until: undefined })) return rule;
  const zone = zoneFor(m.start.tz) ?? homeZone;
  return moveRule(rule, m.allDay ? wallDay(o.start) : wallDay(utcToWall(zone, o.start)), wallDay(d.start));
}

/** "example.com/tickets" is meant as an address on the web, whatever is left out in front of it. */
export function asLink(s: string): string {
  const t = s.trim();
  return /^(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+\p{L}{2,}(?::\d+)?(?:[/?#]\S*)?$/u.test(t) ? `https://${t}` : t;
}

/** The rule of a series that is moved from one day to another: "the second Tuesday" may become the third Friday. */
export function moveRule(was: RRule, oldDay: Day, newDay: Day): RRule {
  const rule = { ...was };
  const shift = newDay - oldDay;
  if (!shift) return rule;
  const nd = fromDay(newDay);
  const od = fromDay(oldDay);
  if (rule.byday.length) {
    if (rule.freq === 'WEEKLY') rule.byday = rule.byday.map((b) => ({ n: 0, wd: (((b.wd + shift) % 7) + 7) % 7 }));
    else if (rule.byday.length === 1) {
      // Not every month has a fifth Friday, but each has a last one.
      const last = nd.d + 7 > daysInMonth(nd.y, nd.m);
      const n = rule.byday[0].n;
      rule.byday = [{ n: n === 0 ? 0 : (n < 0 && last) || nd.d > 28 ? -1 : Math.ceil(nd.d / 7), wd: dow(newDay) }];
    }
  }
  if (rule.bymonthday.length === 1 && rule.bymonthday[0] === od.d) rule.bymonthday = [nd.d];
  if (rule.bymonth.length === 1 && rule.bymonth[0] === od.m) rule.bymonth = [nd.m];
  return rule;
}

export function removeOcc(p: Parsed, o: Occ, scope: Scope, now = Date.now()): Change[] {
  const [calId, href] = splitKey(p.key);
  const m = p.master;
  if (!m?.rule || !o.repeats || scope === 'all' || (scope === 'future' && o.rid === m.startUtc)) return [{ calId, href, ics: null }];
  const root = cloneComp(p.root);
  if (scope === 'future') truncate(p, root, o.rid, now);
  else {
    const c = root.comps[p.root.comps.indexOf(m.comp)];
    const r = ridProp(m, o.rid);
    c.props.push({ name: 'EXDATE', params: r.params, value: r.value });
    touch(c, now);
    const gone = p.overrides.filter((x) => sameRid(x, o.rid)).map((x) => root.comps[p.root.comps.indexOf(x.comp)]);
    root.comps = root.comps.filter((x) => !gone.includes(x));
  }
  return [{ calId, href, ics: finish(root) }];
}

export { toDay };
