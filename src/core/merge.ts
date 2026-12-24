/**
 * When the same event was changed here and somewhere else, both sets of changes are kept wherever
 * they touch different things. Where they touch the same thing, the change made here wins and the
 * caller is told which part, so the person can be told too.
 */
import { DAY_MS } from './cal.ts';
import { cloneComp, parseDuration, parseICS, prop, readWhen, serialize, setProp, shiftValue, type Comp, type Prop } from './ics.ts';
import { expandRule, parseRule } from './rrule.ts';
import { utcToWall, wallDay, wallToUtc, zoneFor } from './tz.ts';

/** Properties that only make sense together are taken together. */
const GROUP: Record<string, string> = {
  DTSTART: 'time', DTEND: 'time', DURATION: 'time',
  LOCATION: 'place', GEO: 'place', 'X-APPLE-STRUCTURED-LOCATION': 'place',
  SUMMARY: 'title', DESCRIPTION: 'notes', RRULE: 'repeat', EXRULE: 'repeat', URL: 'link', STATUS: 'status', TRANSP: 'status',
  'X-APPLE-TRAVEL-DURATION': 'travel time', 'X-APPLE-TRAVEL-START': 'travel time',
};
/** What can be said to clash, for the languages to know. */
export const PARTS = [...new Set(Object.values(GROUP)), 'details', 'alerts'];
const HOUSEKEEPING = new Set(['DTSTAMP', 'LAST-MODIFIED', 'SEQUENCE', 'CREATED', 'UID', 'RECURRENCE-ID']);
const DATES = new Set(['EXDATE', 'RDATE']);

const line = (p: Prop) => `${p.name}${Object.entries(p.params).map(([k, v]) => `;${k}=${v.join(',')}`).sort().join('')}:${p.value}`;
const lines = (p: Prop[]) => p.map(line).sort().join('\n');
const idOf = (c: Comp) => prop(c, 'RECURRENCE-ID')?.value ?? '';
const events = (root: Comp | undefined) => new Map((root?.comps ?? []).filter((c) => c.name === 'VEVENT').map((c) => [idOf(c), c]));
const calendar = (ics: string | null | undefined) => (ics ? parseICS(ics).find((c) => c.name === 'VCALENDAR') : undefined);

/** From when to when, in whichever way it is written: with an end or a length, by one name of the zone or another. */
function times(c: Comp | undefined): string {
  const s = start(c);
  if (!c || !s) return '';
  const e = prop(c, 'DTEND');
  const w = e && readWhen(e);
  const [here, there] = [zoneFor(s.tz), zoneFor(w?.tz)];
  const end = !w ? s.ms + (prop(c, 'DURATION') ? parseDuration(prop(c, 'DURATION')!.value) * 60_000 : s.allDay ? DAY_MS : 0) : w.tz === s.tz ? w.ms : here && there ? utcToWall(here, wallToUtc(there, w.ms)) : `${w.ms} ${w.tz}`;
  return `${s.allDay ? 'days' : (here?.id ?? s.tz ?? '')} ${s.ms} ${end}`;
}
/** When a file was last changed by somebody, in a form that sorts by itself. */
export const touched = (ics: string): string => [...ics.matchAll(/^(?:LAST-MODIFIED|DTSTAMP)[^:]*:(\d{8}T\d{6})/gm)].map((m) => m[1]).sort().at(-1) ?? '';
/** What a person would call the event: everything except bookkeeping. */
export const essence = (c: Comp): string => [times(c), lines(c.props.filter((p) => !HOUSEKEEPING.has(p.name) && GROUP[p.name] !== 'time')), ...c.comps.filter((x) => x.name === 'VALARM').map(alarm).sort()].join('\n');
const alarm = (a: Comp): string => lines(a.props.filter((p) => ['TRIGGER', 'ACTION'].includes(p.name)));

/** Says nothing that would not hold without it. */
const USUAL = new Set(['TRANSP:OPAQUE', 'STATUS:CONFIRMED', 'CLASS:PUBLIC', 'PRIORITY:0']);
/** Parameters that change what a line means; the rest is small print. */
const TELLING: Record<string, string> = { ATTENDEE: 'PARTSTAT', EXDATE: 'TZID', RDATE: 'TZID', TRIGGER: 'RELATED' };
/** The same without what servers add or rewrite on their own: private marks, parameters, the order of things. */
function gist(c: Comp): string {
  const put = (p: Prop) => `${p.name}${p.params[TELLING[p.name] ?? '']?.map((v) => `;${v}`) ?? ''}:${p.name === 'RRULE' ? p.value.split(';').sort().join(';') : p.value}`;
  const own = c.props.filter((p) => !HOUSEKEEPING.has(p.name) && GROUP[p.name] !== 'time' && (GROUP[p.name] || !p.name.startsWith('X-')));
  const alarms = c.comps.filter((x) => x.name === 'VALARM').map((a) => a.props.filter((p) => ['TRIGGER', 'ACTION'].includes(p.name)).map(put).sort().join());
  return [times(c), ...own.map(put).filter((x) => !USUAL.has(x)).sort(), ...alarms.sort()].join('\n');
}
/** True when two versions say the same thing, whatever the server did to the formatting. */
export function sameEvent(a: string, b: string): boolean {
  if (a === b) return true;
  const x = events(calendar(a));
  const y = events(calendar(b));
  return x.size === y.size && [...x].every(([id, c]) => !!y.get(id) && gist(c) === gist(y.get(id)!));
}

function mergeEvent(base: Comp | undefined, mine: Comp, theirs: Comp, clash: Set<string>): Comp {
  const out = cloneComp(theirs);
  const names = new Set([...mine.props, ...theirs.props, ...(base?.props ?? [])].map((p) => p.name));
  const keys = new Map<string, string[]>();
  for (const n of names) if (!HOUSEKEEPING.has(n)) keys.set(GROUP[n] ?? n, [...(keys.get(GROUP[n] ?? n) ?? []), n]);

  for (const [key, group] of keys) {
    const of = (c: Comp | undefined) => (c ? c.props.filter((p) => group.includes(p.name)) : []);
    const [b, m, t] = [of(base), of(mine), of(theirs)];
    const [bs, ms, ts] = key === 'time' ? [times(base), times(mine), times(theirs)] : [lines(b), lines(m), lines(t)];
    if (ms === ts || (base && ms === bs)) continue; // theirs is already in place
    let take = m;
    if (DATES.has(group[0])) {
      // Dates left out of a series: keep both people's.
      const known = new Set(m.map(line));
      const was = new Set(b.map(line));
      take = [...m, ...t.filter((p) => !known.has(line(p)) && !was.has(line(p)))];
    } else if (key === 'ATTENDEE') {
      // Everybody answers for themselves.
      const [was, own] = [b, m].map((l) => new Map(l.map((p) => [p.value.toLowerCase(), p])));
      const same = (x?: Prop, y?: Prop) => (x && line(x)) === (y && line(y));
      const kept = t.flatMap((p) => {
        const v = p.value.toLowerCase();
        const [x, y] = [was.get(v), own.get(v)];
        if (same(x, y) || same(y, p)) return [p];
        if (!same(x, p)) clash.add('details');
        return y ? [y] : [];
      });
      const there = new Set(t.map((p) => p.value.toLowerCase()));
      take = [...kept, ...m.filter((p) => !there.has(p.value.toLowerCase()) && !was.has(p.value.toLowerCase()))];
    } else if (!base || ts !== bs) clash.add(GROUP[group[0]] ? key : 'details');
    const at = out.props.findIndex((p) => group.includes(p.name));
    out.props = out.props.filter((p) => !group.includes(p.name));
    out.props.splice(at < 0 ? out.props.length : at, 0, ...take.map((p) => ({ ...p })));
  }

  const bells = (c: Comp | undefined) => (c?.comps ?? []).filter((x) => x.name === 'VALARM');
  const sig = (c: Comp | undefined) => bells(c).map(alarm).sort().join('\n--\n');
  if (sig(mine) !== sig(theirs) && !(base && sig(mine) === sig(base))) {
    if (!base || sig(theirs) !== sig(base)) clash.add('alerts');
    out.comps = [...out.comps.filter((x) => x.name !== 'VALARM'), ...bells(mine).map(cloneComp)];
  }

  const seq = (c: Comp) => Number(prop(c, 'SEQUENCE')?.value) || 0;
  setProp(out, 'SEQUENCE', String(Math.max(seq(mine), seq(theirs)) + 1));
  for (const n of ['DTSTAMP', 'LAST-MODIFIED']) {
    const p = prop(mine, n);
    if (p) setProp(out, n, p.value, p.params);
  }
  return out;
}

// ---------------------------------------------------------------- series

const start = (c: Comp | undefined) => {
  const p = c && prop(c, 'DTSTART');
  return p ? readWhen(p) : null;
};
/** How far a series was moved as a whole, in ms on the clock. */
function moved(from: Comp | undefined, to: Comp | undefined): number {
  const [a, b] = [start(from), start(to)];
  return a && b && a.allDay === b.allDay && a.tz === b.tz ? b.ms - a.ms : 0;
}
/** Dates left out of a series or added to it, one per line, moved by `by`. */
const withDates = (c: Comp, by: number): Comp => ({
  ...c,
  props: c.props.flatMap((p) => (DATES.has(p.name) ? p.value.split(',').map((v) => ({ ...p, value: shiftValue(v, by) })) : [p])),
});
const datesIn = (c: Comp | undefined, name = ''): string[] => (c ? withDates(c, 0).props.filter((p) => (name ? p.name === name : DATES.has(p.name))).map((p) => p.value) : []);

/** Whether a series has a date at this moment. `out`: the ones that were left out. */
function falls(series: Comp, id: string, out: Set<string>): boolean {
  const s = start(series);
  const at = readWhen({ name: 'RECURRENCE-ID', params: {}, value: id });
  if (!s || !at || out.has(id)) return false;
  const rule = parseRule(prop(series, 'RRULE')?.value ?? '');
  if (!rule) return s.ms === at.ms;
  const last = rule.until ? readWhen({ name: 'UNTIL', params: {}, value: rule.until }) : null;
  const zone = zoneFor(s.tz);
  const end = !last ? Infinity : last.allDay ? last.ms + DAY_MS - 1 : last.tz === 'UTC' && zone ? utcToWall(zone, last.ms) : last.ms;
  const [first, on] = [wallDay(s.ms), wallDay(at.ms)];
  return expandRule(rule, first, on, on, (d) => d * DAY_MS + s.ms - first * DAY_MS <= end).includes(on);
}

/** One date of a series, written out the way it is when somebody changes only that one. */
export function single(series: Comp | undefined, id: string): Comp | undefined {
  const s = start(series);
  const at = readWhen({ name: 'RECURRENCE-ID', params: {}, value: id });
  if (!series || !s || !at || at.allDay !== s.allDay || (at.tz === 'UTC') !== (s.tz === 'UTC')) return undefined;
  const c = cloneComp(series);
  c.props = c.props.filter((p) => !['RRULE', 'EXRULE', 'EXDATE', 'RDATE'].includes(p.name));
  for (const p of c.props) if (p.name === 'DTSTART' || p.name === 'DTEND') p.value = shiftValue(p.value, at.ms - s.ms);
  return c;
}

/** A date that was changed by itself, after a change to its series: whatever was not its own is now as in the series. */
export const follow = (before: Comp, own: Comp, after: Comp): Comp => mergeEvent(before, own, after, new Set());

export function merge3(base: string | null | undefined, mine: string, theirs: string): { ics: string; clash: string[] } {
  const [rb, rm, rt] = [calendar(base), calendar(mine), calendar(theirs)];
  if (!rm) return { ics: theirs, clash: [] };
  if (!rt) return { ics: mine, clash: [] };
  const was = events(rb);
  const series = was.get('');
  // A series that is moved takes the dates of its exceptions along. They are compared by where they stood before.
  const ids = (x: Map<string, Comp>) => [...[...x.keys()].filter(Boolean), ...datesIn(x.get(''))];
  const known = new Set(ids(was));
  const level = (x: Map<string, Comp>) => {
    const by = moved(series, x.get(''));
    const hits = (d: number) => ids(x).filter((v) => known.has(shiftValue(v, -d))).length;
    const d = hits(by) < hits(0) ? 0 : by; // unless whoever moved it left them behind
    return new Map([...x].map(([id, c]) => (id ? [shiftValue(id, -d), c] : ['', withDates(c, -d)])));
  };
  const [b, m, t] = [level(was), level(events(rm)), level(events(rt))];
  const clash = new Set<string>();
  /** What a date is like for someone who has nothing of its own for it. */
  const plain = (x: Map<string, Comp>, id: string): Comp | undefined => {
    const all = x.get('');
    const at = shiftValue(id, moved(series, all));
    return all && falls(all, at, new Set(datesIn(withDates(all, moved(series, all)), 'EXDATE'))) ? single(all, at) : undefined;
  };
  /** Nothing was changed about this date by itself: at most it followed what was changed for all. */
  const same = (now: Comp, then: Comp, allThen?: Comp, allNow?: Comp) => essence(now) === essence(allThen && allNow ? mergeEvent(allThen, then, allNow, new Set()) : then);

  const kept = new Map<string, Comp>();
  for (const id of new Set([...t.keys(), ...m.keys()])) {
    const like = (x: Map<string, Comp>) => x.get(id) ?? (id ? plain(x, id) : undefined);
    const [eb, em, et] = [like(b), like(m), like(t)];
    if (em && et) kept.set(id, mergeEvent(eb, em, et, clash));
    // Gone on their side: stays only if it is new here or was changed here.
    else if (em && (!b.has(id) || !same(em, b.get(id)!, plain(b, id), plain(m, id)))) kept.set(id, cloneComp(em));
    // Gone here: comes back only if it is new on their side.
    else if (et && !b.has(id)) kept.set(id, cloneComp(et));
  }

  const whole = kept.get('');
  const by = moved(series, whole);
  const now = new Set<string>();
  for (const [id, c] of [...kept]) {
    if (!id) continue;
    const at = shiftValue(id, by);
    const usual = whole && single(whole, at);
    if (usual && essence(usual) === essence(c)) {
      kept.delete(id); // like all the others by now
      continue;
    }
    now.add(at);
    setProp(c, 'RECURRENCE-ID', at, prop((m.get(id) ?? t.get(id))!, 'RECURRENCE-ID')!.params);
  }
  // A date that one left out and the other changed is there.
  if (whole) kept.set('', { ...whole, props: withDates(whole, by).props.filter((p) => p.name !== 'EXDATE' || !now.has(p.value)) });

  const zones = new Map<string, Comp>();
  for (const root of [rt, rm]) for (const c of root.comps) if (c.name === 'VTIMEZONE' && !zones.has(prop(c, 'TZID')?.value ?? '')) zones.set(prop(c, 'TZID')?.value ?? '', c);
  const all = [...kept.values()];
  const used = new Set(all.flatMap((c) => c.props.flatMap((p) => p.params.TZID ?? [])));
  const out: Comp = { name: 'VCALENDAR', props: rt.props.map((p) => ({ ...p })), comps: [...[...zones].filter(([id]) => used.has(id)).map(([, c]) => cloneComp(c)), ...all] };
  return { ics: serialize(out), clash: [...clash] };
}
