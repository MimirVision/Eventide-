/**
 * When the same event was changed here and somewhere else, both sets of changes are kept wherever
 * they touch different things. Where they touch the same thing, the change made here wins and the
 * caller is told which part, so the person can be told too.
 */
import { cloneComp, parseICS, prop, serialize, setProp, type Comp, type Prop } from './ics.ts';

/** Properties that only make sense together are taken together. */
const GROUP: Record<string, string> = {
  DTSTART: 'time', DTEND: 'time', DURATION: 'time',
  LOCATION: 'place', GEO: 'place', 'X-APPLE-STRUCTURED-LOCATION': 'place',
  SUMMARY: 'title', DESCRIPTION: 'notes', RRULE: 'repeat', EXRULE: 'repeat', URL: 'link', STATUS: 'status', TRANSP: 'status',
  'X-APPLE-TRAVEL-DURATION': 'travel time', 'X-APPLE-TRAVEL-START': 'travel time',
};
const HOUSEKEEPING = new Set(['DTSTAMP', 'LAST-MODIFIED', 'SEQUENCE', 'CREATED', 'UID', 'RECURRENCE-ID']);
const DATES = new Set(['EXDATE', 'RDATE']);

const line = (p: Prop) => `${p.name}${Object.entries(p.params).map(([k, v]) => `;${k}=${v.join(',')}`).sort().join('')}:${p.value}`;
const lines = (p: Prop[]) => p.map(line).sort().join('\n');
const idOf = (c: Comp) => prop(c, 'RECURRENCE-ID')?.value ?? '';
const events = (root: Comp | undefined) => new Map((root?.comps ?? []).filter((c) => c.name === 'VEVENT').map((c) => [idOf(c), c]));
const calendar = (ics: string | null | undefined) => (ics ? parseICS(ics).find((c) => c.name === 'VCALENDAR') : undefined);

/** What a person would call the event: everything except bookkeeping. */
const essence = (c: Comp): string => [lines(c.props.filter((p) => !HOUSEKEEPING.has(p.name))), ...c.comps.filter((x) => x.name === 'VALARM').map(alarm).sort()].join('\n');
const alarm = (a: Comp): string => lines(a.props.filter((p) => ['TRIGGER', 'ACTION'].includes(p.name)));

/** True when two versions say the same thing, whatever the server did to the formatting. */
export function sameEvent(a: string, b: string): boolean {
  const x = events(calendar(a));
  const y = events(calendar(b));
  return x.size === y.size && [...x].every(([id, c]) => !!y.get(id) && essence(c) === essence(y.get(id)!));
}

function mergeEvent(base: Comp | undefined, mine: Comp, theirs: Comp, clash: Set<string>): Comp {
  const out = cloneComp(theirs);
  const names = new Set([...mine.props, ...theirs.props, ...(base?.props ?? [])].map((p) => p.name));
  const keys = new Map<string, string[]>();
  for (const n of names) if (!HOUSEKEEPING.has(n)) keys.set(GROUP[n] ?? n, [...(keys.get(GROUP[n] ?? n) ?? []), n]);

  for (const [key, group] of keys) {
    const of = (c: Comp | undefined) => (c ? c.props.filter((p) => group.includes(p.name)) : []);
    const [b, m, t] = [of(base), of(mine), of(theirs)];
    const [bs, ms, ts] = [lines(b), lines(m), lines(t)];
    if (ms === ts || (base && ms === bs)) continue; // theirs is already in place
    let take = m;
    if (DATES.has(group[0])) {
      // Dates left out of a series: keep both people's.
      const known = new Set(m.map(line));
      const was = new Set(b.map(line));
      take = [...m, ...t.filter((p) => !known.has(line(p)) && !was.has(line(p)))];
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

export function merge3(base: string | null | undefined, mine: string, theirs: string): { ics: string; clash: string[] } {
  const [rb, rm, rt] = [calendar(base), calendar(mine), calendar(theirs)];
  if (!rm) return { ics: theirs, clash: [] };
  if (!rt) return { ics: mine, clash: [] };
  const [b, m, t] = [events(rb), events(rm), events(rt)];
  const clash = new Set<string>();
  const kept: Comp[] = [];
  for (const id of new Set([...t.keys(), ...m.keys()])) {
    const [eb, em, et] = [b.get(id), m.get(id), t.get(id)];
    if (em && et) kept.push(mergeEvent(eb, em, et, clash));
    else if (em) {
      // Gone on their side: stays only if it is new here or was changed here.
      if (!eb || essence(em) !== essence(eb)) kept.push(cloneComp(em));
    } else if (et && !eb) kept.push(cloneComp(et)); // new on their side; if it was removed here it stays removed
  }
  const zones = new Map<string, Comp>();
  for (const root of [rt, rm]) for (const c of root.comps) if (c.name === 'VTIMEZONE' && !zones.has(prop(c, 'TZID')?.value ?? '')) zones.set(prop(c, 'TZID')?.value ?? '', c);
  const used = new Set(kept.flatMap((c) => c.props.flatMap((p) => p.params.TZID ?? [])));
  const out: Comp = { name: 'VCALENDAR', props: rt.props.map((p) => ({ ...p })), comps: [...[...zones].filter(([id]) => used.has(id)).map(([, c]) => cloneComp(c)), ...kept] };
  return { ics: serialize(out), clash: [...clash] };
}
