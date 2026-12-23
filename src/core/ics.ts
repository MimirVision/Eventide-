/**
 * iCalendar text <-> a plain tree. Everything unknown is kept as is, so editing an
 * event never loses what another app (or Apple) stored in it.
 */
import type { When } from './types.ts';

export interface Prop {
  name: string;
  params: Record<string, string[]>;
  value: string; // still escaped, exactly as in the file
}
export interface Comp {
  name: string;
  props: Prop[];
  comps: Comp[];
}

/**
 * The text of a calendar file. They should be in UTF-8, but older exports often are not: a file without a single letter
 * beyond ASCII that makes sense as UTF-8, and with some that do not, was written in another way.
 */
export function decodeIcs(bytes: Uint8Array, charset = ''): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const s = new TextDecoder().decode(bytes);
  if (!/\ufffd/.test(s) || /[^\x00-\x7f\ufffd]/.test(s)) return s;
  try {
    return new TextDecoder(charset && !/^(?:utf-?8|us-ascii)$/i.test(charset) ? charset : 'windows-1252').decode(bytes);
  } catch {
    return s; // an alphabet the browser has not heard of
  }
}

export function parseICS(text: string): Comp[] {
  const lines = text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const root: Comp = { name: 'ROOT', props: [], comps: [] };
  const stack: Comp[] = [root];
  for (const line of lines) {
    if (!line.trim()) continue;
    const p = parseLine(line);
    if (!p) continue;
    const top = stack[stack.length - 1];
    if (p.name === 'BEGIN') {
      const c: Comp = { name: p.value.trim().toUpperCase(), props: [], comps: [] };
      top.comps.push(c);
      stack.push(c);
    } else if (p.name === 'END') {
      const name = p.value.trim().toUpperCase();
      const at = stack.map((c) => c.name).lastIndexOf(name);
      if (at > 0) stack.length = at;
    } else top.props.push(p);
  }
  return root.comps;
}

function parseLine(line: string): Prop | null {
  let i = 0;
  while (i < line.length && line[i] !== ';' && line[i] !== ':') i++;
  if (i === line.length) return null;
  const name = line.slice(0, i).toUpperCase();
  const params: Record<string, string[]> = {};
  while (line[i] === ';') {
    let j = i + 1;
    while (j < line.length && line[j] !== '=' && line[j] !== ':' && line[j] !== ';') j++;
    const key = line.slice(i + 1, j).toUpperCase();
    const values: string[] = [];
    if (line[j] === '=') {
      do {
        j++;
        if (line[j] === '"') {
          const end = line.indexOf('"', j + 1);
          if (end < 0) return null;
          values.push(line.slice(j + 1, end));
          j = end + 1;
        } else {
          // Exchange forgets the quotes around the one name with a colon in it: TZID=tzone://Microsoft/Utc:20270107T110000
          let k = line.startsWith('tzone://', j) ? j + 8 : j;
          while (k < line.length && line[k] !== ',' && line[k] !== ';' && line[k] !== ':') k++;
          values.push(line.slice(j, k));
          j = k;
        }
      } while (line[j] === ',');
    }
    params[key] = values;
    i = j;
  }
  if (line[i] !== ':') return null;
  return { name, params, value: line.slice(i + 1) };
}

export function serialize(comp: Comp): string {
  const out: string[] = [];
  const walk = (c: Comp) => {
    out.push(`BEGIN:${c.name}`);
    for (const p of c.props) {
      let head = p.name;
      for (const [k, vs] of Object.entries(p.params)) head += `;${k}=${vs.map((v) => (/[:;,]/.test(v) ? `"${v}"` : v)).join(',')}`;
      out.push(fold(`${head}:${p.value}`));
    }
    c.comps.forEach(walk);
    out.push(`END:${c.name}`);
  };
  walk(comp);
  return out.join('\r\n') + '\r\n';
}

const enc = new TextEncoder();

/** Lines are limited to 75 octets; never split a multi-byte character. */
function fold(line: string): string {
  if (line.length <= 60 || (line.length <= 75 && enc.encode(line).length <= 75)) return line;
  let out = '';
  let size = 0;
  for (const ch of line) {
    const n = ch.charCodeAt(0) < 0x80 ? 1 : enc.encode(ch).length;
    if (size + n > 74) {
      out += '\r\n ';
      size = 1;
    }
    out += ch;
    size += n;
  }
  return out;
}

export const unescapeText = (s: string): string => s.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
export const escapeText = (s: string): string =>
  s.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');

export const prop = (c: Comp, name: string): Prop | undefined => c.props.find((p) => p.name === name);
export const text = (c: Comp, name: string): string => unescapeText(prop(c, name)?.value ?? '');

export function setProp(c: Comp, name: string, value: string | null, params: Record<string, string[]> = {}): void {
  const at = c.props.findIndex((p) => p.name === name);
  if (value === null) {
    c.props = c.props.filter((p) => p.name !== name);
    return;
  }
  const next = { name, params, value };
  if (at < 0) c.props.push(next);
  else {
    c.props[at] = next;
    c.props = c.props.filter((p, i) => p.name !== name || i === at);
  }
}

export const cloneComp = (c: Comp): Comp => ({
  name: c.name,
  props: c.props.map((p) => ({ name: p.name, value: p.value, params: Object.fromEntries(Object.entries(p.params).map(([k, v]) => [k, [...v]])) })),
  comps: c.comps.map(cloneComp),
});

/** ISO 8601 durations as used by iCalendar, in minutes. */
export function parseDuration(s: string): number {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s.trim());
  if (!m) return 0;
  const min = +(m[2] ?? 0) * 10080 + +(m[3] ?? 0) * 1440 + +(m[4] ?? 0) * 60 + +(m[5] ?? 0) + +(m[6] ?? 0) / 60;
  return m[1] === '-' ? -min : min;
}

export function formatDuration(min: number): string {
  const neg = min < 0;
  let n = Math.abs(Math.round(min));
  if (n === 0) return 'PT0S';
  const d = Math.floor(n / 1440);
  n -= d * 1440;
  const h = Math.floor(n / 60);
  n -= h * 60;
  return `${neg ? '-' : ''}P${d ? `${d}D` : ''}${h || n ? `T${h ? `${h}H` : ''}${n ? `${n}M` : ''}` : ''}`;
}

// ---------------------------------------------------------------- dates

const RE_TIME = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/;

export function readWhen(p: Prop): When | null {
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

/** A date as written in a file, moved on the clock. */
export function shiftValue(v: string, delta: number): string {
  const w = readWhen({ name: 'X', params: {}, value: v });
  return w ? stamp(w.ms + delta, w.allDay) + (w.tz === 'UTC' ? 'Z' : '') : v;
}
