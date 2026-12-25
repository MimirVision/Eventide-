/** Whole calendar files: split into one file per event, or joined back into a single backup. */
import { newUid, parseResource } from './event.ts';
import { parseICS, prop, serialize, setProp, text, type Comp } from './ics.ts';
import type { Resource } from './types.ts';

export interface Opened {
  name: string;
  color?: string;
  resources: Resource[];
  /** Pieces that had no usable date. */
  skipped: number;
}

const STAMPS = new Set(['DTSTAMP', 'CREATED', 'LAST-MODIFIED', 'SEQUENCE']);
const says = (cs: Comp[]) => cs.map((c) => serialize({ ...c, props: c.props.filter((p) => !STAMPS.has(p.name)) })).join('');
const version = (c: Comp) => Number(prop(c, 'SEQUENCE')?.value) || 0;

/** Some files give the same UID to several events. Each gets one of its own then, unless it is an older version or a copy of another. */
function tellApart(uid: string, comps: Comp[], taken: (uid: string) => boolean): Map<string, Comp[]> {
  const sets: Comp[][] = [];
  const early: Comp[] = [];
  for (const c of comps)
    if (!prop(c, 'RECURRENCE-ID')) sets.push([c]);
    else (sets.at(-1) ?? early).push(c);
  if (sets.length < 2) return new Map([[uid, comps]]);
  sets[0].push(...early);
  const newest = Math.max(...sets.map(([c]) => version(c)));
  const [first, ...others] = new Map(sets.filter(([c]) => version(c) === newest).map((s) => [says(s), s])).values();
  const out = new Map([[uid, first]]);
  for (const set of others) {
    // Said by its date, so that it is the same one when the file is read again.
    let own = `${uid}-${prop(set[0], 'DTSTART')?.value}`;
    while (out.has(own) || taken(own)) own += '+';
    for (const c of set) setProp(c, 'UID', own);
    out.set(own, set);
  }
  return out;
}

/** One file per UID, the way calendar servers keep them, each with only the zones it needs. */
export function splitIcs(source: string, calId: string, fallback = 'Imported'): Opened {
  const roots = parseICS(source).filter((c) => c.name === 'VCALENDAR');
  const zones = new Map<string, Comp>();
  const groups = new Map<string, Comp[]>();
  let name = '';
  let color: string | undefined;
  for (const root of roots) {
    name ||= text(root, 'X-WR-CALNAME').trim() || text(root, 'NAME').trim();
    color ??= /^#[0-9a-f]{6}/i.exec(prop(root, 'X-APPLE-CALENDAR-COLOR')?.value ?? prop(root, 'COLOR')?.value ?? '')?.[0];
    for (const c of root.comps) {
      if (c.name === 'VTIMEZONE') zones.set(prop(c, 'TZID')?.value ?? '', c);
      if (c.name !== 'VEVENT') continue;
      let uid = prop(c, 'UID')?.value.trim();
      if (!uid) setProp(c, 'UID', (uid = newUid()));
      const g = groups.get(uid);
      if (g) g.push(c);
      else groups.set(uid, [c]);
    }
  }
  const resources: Resource[] = [];
  let skipped = 0;
  for (const [uid, comps] of [...groups].flatMap(([uid, cs]) => [...tellApart(uid, cs, (x) => groups.has(x))])) {
    const need = new Set(comps.flatMap((c) => c.props.flatMap((p) => p.params.TZID ?? [])));
    const root: Comp = {
      name: 'VCALENDAR',
      props: [
        { name: 'VERSION', params: {}, value: '2.0' },
        { name: 'PRODID', params: {}, value: '-//Eventide//Calendar 1.0//EN' },
      ],
      comps: [...[...need].map((z) => zones.get(z)).filter((z): z is Comp => !!z), ...comps],
    };
    const res: Resource = { calId, href: `/${calId}/${encodeURIComponent(uid)}.ics`, ics: serialize(root) };
    const p = parseResource(calId, res.href, res.ics);
    if (p.master || p.overrides.length) resources.push(res);
    else skipped++;
  }
  return { name: name || fallback, color, resources, skipped };
}

/**
 * An event from a file, for one of the calendars there are. Whoever is invited stays behind: a calendar server
 * would take it for an invitation of ours, and write to them. `uid`: when it has to be told apart from another.
 */
export function adopt(ics: string, uid?: string): string {
  const root = parseICS(ics).find((c) => c.name === 'VCALENDAR');
  for (const c of root?.comps ?? []) {
    if (c.name !== 'VEVENT') continue;
    c.props = c.props.filter((p) => p.name !== 'ORGANIZER' && p.name !== 'ATTENDEE');
    if (uid) setProp(c, 'UID', uid);
  }
  return root ? serialize(root) : ics;
}

/** Everything in one file any calendar app can open. */
export function joinIcs(resources: Resource[], name: string): string {
  const root: Comp = {
    name: 'VCALENDAR',
    props: [
      { name: 'VERSION', params: {}, value: '2.0' },
      { name: 'PRODID', params: {}, value: '-//Eventide//Calendar 1.0//EN' },
      { name: 'X-WR-CALNAME', params: {}, value: name.replace(/[\r\n]/g, ' ') },
    ],
    comps: [],
  };
  const zones = new Map<string, Comp>();
  const events: Comp[] = [];
  for (const r of resources)
    for (const c of parseICS(r.ics).flatMap((x) => (x.name === 'VCALENDAR' ? x.comps : []))) {
      if (c.name === 'VTIMEZONE') zones.set(prop(c, 'TZID')?.value ?? '', c);
      else if (c.name === 'VEVENT') events.push(c);
    }
  root.comps = [...zones.values(), ...events];
  return serialize(root);
}
