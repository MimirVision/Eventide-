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
  for (const [uid, comps] of groups) {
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
