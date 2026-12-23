/** Time zones built on Intl, with cached transitions so conversion is plain arithmetic. */
import { DAY_MS, type Day } from './cal.ts';
import type { Comp } from './ics.ts';

export interface Zone {
  id: string;
  /** Offset from UTC in ms at a UTC instant (positive east of Greenwich). */
  offset(utc: number): number;
}

interface Transition {
  at: number;
  off: number;
}

class IntlZone implements Zone {
  private fmt: Intl.DateTimeFormat;
  private years = new Map<number, Transition[]>();
  id: string;

  constructor(id: string) {
    this.id = id;
    this.fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: id,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      era: 'short',
    });
  }

  private raw(utc: number): number {
    const p: Record<string, string> = {};
    for (const part of this.fmt.formatToParts(utc)) p[part.type] = part.value;
    const year = p.era?.startsWith('B') ? 1 - +p.year : +p.year;
    const wall = Date.UTC(year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    return wall - Math.floor(utc / 1000) * 1000;
  }

  private build(year: number): Transition[] {
    const start = Date.UTC(year, 0, 1);
    const end = Date.UTC(year + 1, 0, 1);
    const list: Transition[] = [{ at: start, off: this.raw(start) }];
    const step = 5 * DAY_MS;
    let prev = start;
    let prevOff = list[0].off;
    for (let t = start + step; prev < end; t += step) {
      const at = Math.min(t, end);
      const off = this.raw(at);
      if (off !== prevOff) {
        let lo = prev;
        let hi = at;
        while (hi - lo > 60_000) {
          const mid = Math.floor((lo + hi) / 2 / 60_000) * 60_000;
          if (mid <= lo) break;
          if (this.raw(mid) === prevOff) lo = mid;
          else hi = mid;
        }
        if (hi < end) list.push({ at: hi, off: this.raw(hi) });
        prevOff = off;
      }
      prev = at;
    }
    return list;
  }

  offset(utc: number): number {
    const year = new Date(utc).getUTCFullYear();
    let list = this.years.get(year);
    if (!list) this.years.set(year, (list = this.build(year)));
    let off = list[0].off;
    for (let i = 1; i < list.length && list[i].at <= utc; i++) off = list[i].off;
    return off;
  }
}

export const UTC: Zone = { id: 'UTC', offset: () => 0 };

const zones = new Map<string, Zone | null>([['UTC', UTC]]);

function intlZone(id: string): Zone | null {
  let z = zones.get(id);
  if (z === undefined) {
    try {
      z = new IntlZone(id);
    } catch {
      z = null;
    }
    zones.set(id, z);
  }
  return z;
}

/** Zone names Outlook and Exchange put in invitations. */
const WINDOWS: Record<string, string> = {
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Helsinki',
  'GTB Standard Time': 'Europe/Bucharest',
  'Russian Standard Time': 'Europe/Moscow',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Israel Standard Time': 'Asia/Jerusalem',
  'South Africa Standard Time': 'Africa/Johannesburg',
  'Egypt Standard Time': 'Africa/Cairo',
  'W. Central Africa Standard Time': 'Africa/Lagos',
  'E. Africa Standard Time': 'Africa/Nairobi',
  'Arabian Standard Time': 'Asia/Dubai',
  'Arab Standard Time': 'Asia/Riyadh',
  'Pakistan Standard Time': 'Asia/Karachi',
  'India Standard Time': 'Asia/Kolkata',
  'Bangladesh Standard Time': 'Asia/Dhaka',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'Singapore Standard Time': 'Asia/Singapore',
  'China Standard Time': 'Asia/Shanghai',
  'Taipei Standard Time': 'Asia/Taipei',
  'W. Australia Standard Time': 'Australia/Perth',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'E. Australia Standard Time': 'Australia/Brisbane',
  'Cen. Australia Standard Time': 'Australia/Adelaide',
  'AUS Central Standard Time': 'Australia/Darwin',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'Azores Standard Time': 'Atlantic/Azores',
  'Cape Verde Standard Time': 'Atlantic/Cape_Verde',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Argentina Standard Time': 'America/Buenos_Aires',
  'SA Eastern Standard Time': 'America/Cayenne',
  'Greenland Standard Time': 'America/Godthab',
  'Newfoundland Standard Time': 'America/St_Johns',
  'Atlantic Standard Time': 'America/Halifax',
  'SA Western Standard Time': 'America/La_Paz',
  'Pacific SA Standard Time': 'America/Santiago',
  'Eastern Standard Time': 'America/New_York',
  'US Eastern Standard Time': 'America/Indianapolis',
  'SA Pacific Standard Time': 'America/Bogota',
  'Central Standard Time': 'America/Chicago',
  'Central America Standard Time': 'America/Guatemala',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'Canada Central Standard Time': 'America/Regina',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Afghanistan Standard Time': 'Asia/Kabul',
  'Alberta Standard Time': 'America/Edmonton',
  'Aleutian Standard Time': 'America/Adak',
  'Altai Standard Time': 'Asia/Barnaul',
  'Arabic Standard Time': 'Asia/Baghdad',
  'Astrakhan Standard Time': 'Europe/Astrakhan',
  'Aus Central W. Standard Time': 'Australia/Eucla',
  'Azerbaijan Standard Time': 'Asia/Baku',
  'Bahia Standard Time': 'America/Bahia',
  'Belarus Standard Time': 'Europe/Minsk',
  'Bougainville Standard Time': 'Pacific/Bougainville',
  'British Columbia Standard Time': 'America/Vancouver',
  'Caucasus Standard Time': 'Asia/Yerevan',
  'Central Asia Standard Time': 'Asia/Bishkek',
  'Central Brazilian Standard Time': 'America/Cuiaba',
  'Central Pacific Standard Time': 'Pacific/Guadalcanal',
  'Chatham Islands Standard Time': 'Pacific/Chatham',
  'Cuba Standard Time': 'America/Havana',
  'Easter Island Standard Time': 'Pacific/Easter',
  'Eastern Standard Time (Mexico)': 'America/Cancun',
  'Ekaterinburg Standard Time': 'Asia/Yekaterinburg',
  'Fiji Standard Time': 'Pacific/Fiji',
  'Georgian Standard Time': 'Asia/Tbilisi',
  'Haiti Standard Time': 'America/Port-au-Prince',
  'Iran Standard Time': 'Asia/Tehran',
  'Jordan Standard Time': 'Asia/Amman',
  'Kaliningrad Standard Time': 'Europe/Kaliningrad',
  'Libya Standard Time': 'Africa/Tripoli',
  'Line Islands Standard Time': 'Pacific/Kiritimati',
  'Lord Howe Standard Time': 'Australia/Lord_Howe',
  'Magadan Standard Time': 'Asia/Magadan',
  'Magallanes Standard Time': 'America/Punta_Arenas',
  'Manitoba Standard Time': 'America/Winnipeg',
  'Marquesas Standard Time': 'Pacific/Marquesas',
  'Mauritius Standard Time': 'Indian/Mauritius',
  'Middle East Standard Time': 'Asia/Beirut',
  'Montevideo Standard Time': 'America/Montevideo',
  'Morocco Standard Time': 'Africa/Casablanca',
  'Mountain Standard Time (Mexico)': 'America/Mazatlan',
  'Myanmar Standard Time': 'Asia/Yangon',
  'N. Central Asia Standard Time': 'Asia/Novosibirsk',
  'Namibia Standard Time': 'Africa/Windhoek',
  'Nepal Standard Time': 'Asia/Kathmandu',
  'Norfolk Standard Time': 'Pacific/Norfolk',
  'North Asia East Standard Time': 'Asia/Irkutsk',
  'North Asia Standard Time': 'Asia/Krasnoyarsk',
  'North Korea Standard Time': 'Asia/Pyongyang',
  'Omsk Standard Time': 'Asia/Omsk',
  'Pacific Standard Time (Mexico)': 'America/Tijuana',
  'Paraguay Standard Time': 'America/Asuncion',
  'Qyzylorda Standard Time': 'Asia/Qyzylorda',
  'Russia Time Zone 10': 'Asia/Srednekolymsk',
  'Russia Time Zone 11': 'Asia/Kamchatka',
  'Russia Time Zone 3': 'Europe/Samara',
  'Saint Pierre Standard Time': 'America/Miquelon',
  'Sakhalin Standard Time': 'Asia/Sakhalin',
  'Samoa Standard Time': 'Pacific/Apia',
  'Sao Tome Standard Time': 'Africa/Sao_Tome',
  'Saratov Standard Time': 'Europe/Saratov',
  'South Sudan Standard Time': 'Africa/Juba',
  'Sri Lanka Standard Time': 'Asia/Colombo',
  'Sudan Standard Time': 'Africa/Khartoum',
  'Syria Standard Time': 'Asia/Damascus',
  'Tasmania Standard Time': 'Australia/Hobart',
  'Tocantins Standard Time': 'America/Araguaina',
  'Tomsk Standard Time': 'Asia/Tomsk',
  'Tonga Standard Time': 'Pacific/Tongatapu',
  'Transbaikal Standard Time': 'Asia/Chita',
  'Turks And Caicos Standard Time': 'America/Grand_Turk',
  'Ulaanbaatar Standard Time': 'Asia/Ulaanbaatar',
  'Venezuela Standard Time': 'America/Caracas',
  'Vladivostok Standard Time': 'Asia/Vladivostok',
  'Volgograd Standard Time': 'Europe/Volgograd',
  'W. Mongolia Standard Time': 'Asia/Hovd',
  'West Asia Standard Time': 'Asia/Tashkent',
  'West Bank Standard Time': 'Asia/Hebron',
  'West Pacific Standard Time': 'Pacific/Port_Moresby',
  'Yakutsk Standard Time': 'Asia/Yakutsk',
  'Yukon Standard Time': 'America/Whitehorse',
  'Coordinated Universal Time': 'UTC',
  'tzone://Microsoft/Utc': 'UTC',
};

/** Resolve a TZID from a calendar file. Falls back to the VTIMEZONE it came with. */
export function zoneFor(tzid: string | undefined, vtimezone?: Comp): Zone | null {
  if (!tzid) return null;
  const name = tzid.replace(/^"|"$/g, '');
  if (/^(etc\/)?(utc|gmt|z|zulu|universal)$/i.test(name)) return UTC;
  const direct = intlZone(WINDOWS[name] ?? name);
  if (direct) return direct;
  // Some producers prefix the real name, e.g. "/citadel.org/20210210_1/Europe/Oslo".
  const parts = name.split('/').filter(Boolean);
  for (let i = 1; i < parts.length; i++) {
    const z = parts.length - i >= 2 ? intlZone(parts.slice(i).join('/')) : null;
    if (z) return z;
  }
  return vtimezone ? new RuleZone(name, vtimezone) : null;
}

/** Offsets read from a VTIMEZONE block, for custom zone names nobody else knows. */
class RuleZone implements Zone {
  id: string;
  private rules: { off: number; start: number; month?: number; nth?: number; wd?: number; yearly: boolean }[] = [];
  private cache = new Map<number, Transition[]>();

  constructor(id: string, comp: Comp) {
    this.id = id;
    for (const c of comp.comps) {
      const get = (n: string) => c.props.find((p) => p.name === n)?.value ?? '';
      const o = /^([+-])(\d\d)(\d\d)(\d\d)?/.exec(get('TZOFFSETTO'));
      const f = /^([+-])(\d\d)(\d\d)(\d\d)?/.exec(get('TZOFFSETFROM'));
      const s = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)?/.exec(get('DTSTART'));
      if (!o || !s) continue;
      const ms = (m: RegExpExecArray) => (m[1] === '-' ? -1 : 1) * (+m[2] * 3600 + +m[3] * 60 + +(m[4] ?? 0)) * 1000;
      const off = ms(o);
      const from = f ? ms(f) : off;
      const start = Date.UTC(+s[1], +s[2] - 1, +s[3], +s[4], +s[5]) - from;
      const rr = get('RRULE');
      const by = /BYDAY=([+-]?\d)(MO|TU|WE|TH|FR|SA|SU)/.exec(rr);
      this.rules.push({
        off,
        start,
        yearly: /FREQ=YEARLY/.test(rr) && !!by,
        month: +(/BYMONTH=(\d+)/.exec(rr)?.[1] ?? s[2]),
        nth: by ? +by[1] : undefined,
        wd: by ? ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'].indexOf(by[2]) : undefined,
      });
    }
    this.rules.sort((a, b) => a.start - b.start);
  }

  private build(year: number): Transition[] {
    const out: Transition[] = [];
    for (const r of this.rules) {
      if (!r.yearly) {
        out.push({ at: r.start, off: r.off });
        continue;
      }
      const base = new Date(r.start);
      for (const y of [year - 1, year, year + 1]) {
        if (y < base.getUTCFullYear()) continue;
        const first = Date.UTC(y, r.month! - 1, 1);
        const len = (Date.UTC(y, r.month!, 1) - first) / DAY_MS;
        const wd0 = (new Date(first).getUTCDay() + 6) % 7;
        let d = 1 + ((r.wd! - wd0 + 7) % 7);
        if (r.nth! > 0) d += (r.nth! - 1) * 7;
        else {
          while (d + 7 <= len) d += 7;
          d += (r.nth! + 1) * 7;
        }
        // Keep the transition's own UTC time of day from DTSTART.
        const tod = ((r.start % DAY_MS) + DAY_MS) % DAY_MS;
        const dayShift = Math.floor(r.start / DAY_MS) - Math.floor(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()) / DAY_MS);
        out.push({ at: first + (d - 1 + dayShift) * DAY_MS + tod, off: r.off });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }

  offset(utc: number): number {
    if (!this.rules.length) return 0;
    const year = new Date(utc).getUTCFullYear();
    let list = this.cache.get(year);
    if (!list) this.cache.set(year, (list = this.build(year)));
    let off = list[0]?.off ?? 0;
    for (const t of list) if (t.at <= utc) off = t.off;
    return off;
  }
}

/** Wall-clock time in a zone, expressed as if it were UTC, to a real UTC instant. */
export function wallToUtc(zone: Zone, wall: number): number {
  const before = zone.offset(wall - DAY_MS);
  const after = zone.offset(wall + DAY_MS);
  if (before === after) return wall - before;
  const early = wall - before;
  if (zone.offset(early) === before) return early; // also picks the first of two repeated hours
  const late = wall - after;
  if (zone.offset(late) === after) return late;
  return early; // inside the skipped hour: use the offset from before the change
}

export const utcToWall = (zone: Zone, utc: number): number => utc + zone.offset(utc);

export const wallDay = (wall: number): Day => Math.floor(wall / DAY_MS);
export const wallMinutes = (wall: number): number => Math.floor((wall - Math.floor(wall / DAY_MS) * DAY_MS) / 60_000);

export function deviceZoneId(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Build a VTIMEZONE so other apps can read the events we create. */
export function vtimezone(id: string, year: number): Comp | null {
  const zone = zoneFor(id);
  if (!zone || zone === UTC) return null;
  const fmtOff = (ms: number) => {
    const s = Math.abs(ms) / 1000;
    const p = (n: number) => String(Math.floor(n)).padStart(2, '0');
    return `${ms < 0 ? '-' : '+'}${p(s / 3600)}${p((s % 3600) / 60)}${s % 60 ? p(s % 60) : ''}`;
  };
  const fmtWall = (wall: number) => new Date(wall).toISOString().replace(/[-:]/g, '').slice(0, 15);
  const transitions = (y: number): { at: number; from: number; to: number }[] => {
    const out: { at: number; from: number; to: number }[] = [];
    let t = Date.UTC(y, 0, 1);
    const end = Date.UTC(y + 1, 0, 1);
    let off = zone.offset(t);
    for (t += DAY_MS; t <= end; t += DAY_MS) {
      const o = zone.offset(t);
      if (o !== off) {
        let lo = t - DAY_MS;
        let hi = t;
        while (hi - lo > 60_000) {
          const mid = Math.floor((lo + hi) / 2 / 60_000) * 60_000;
          if (mid <= lo) break;
          if (zone.offset(mid) === off) lo = mid;
          else hi = mid;
        }
        out.push({ at: hi, from: off, to: o });
        off = o;
      }
    }
    return out;
  };
  const describe = (wall: number) => {
    const d = new Date(wall);
    const len = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const wd = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][d.getUTCDay()];
    const last = d.getUTCDate() + 7 > len;
    const nth = last ? -1 : Math.ceil(d.getUTCDate() / 7);
    return `FREQ=YEARLY;BYMONTH=${d.getUTCMonth() + 1};BYDAY=${nth}${wd}`;
  };
  const tz: Comp = { name: 'VTIMEZONE', props: [{ name: 'TZID', params: {}, value: id }], comps: [] };
  const add = (from: number, to: number, wall: number, rule: string | null, std: boolean) =>
    tz.comps.push({
      name: std ? 'STANDARD' : 'DAYLIGHT',
      comps: [],
      props: [
        { name: 'TZOFFSETFROM', params: {}, value: fmtOff(from) },
        ...(rule ? [{ name: 'RRULE', params: {}, value: rule }] : []),
        { name: 'DTSTART', params: {}, value: fmtWall(wall) },
        { name: 'TZOFFSETTO', params: {}, value: fmtOff(to) },
      ],
    });
  const now = transitions(year);
  const next = transitions(year + 1);
  const regular =
    now.length === 2 && next.length === 2 && now.every((t, i) => describe(t.at + t.from) === describe(next[i].at + next[i].from));
  if (!now.length && !next.length) {
    const off = zone.offset(Date.UTC(year, 0, 1));
    add(off, off, Date.UTC(1970, 0, 1), null, true);
  } else if (regular) {
    const std = Math.min(now[0].to, now[1].to);
    for (const t of now) {
      // Anchor the rule a few decades back so older occurrences resolve too.
      const rule = describe(t.at + t.from);
      const wall = t.at + t.from;
      add(t.from, t.to, firstMatch(wall, rule), rule, t.to === std);
    }
  } else {
    const off = zone.offset(Date.UTC(year, 0, 1));
    add(off, off, Date.UTC(year, 0, 1), null, true);
    for (let y = year; y < year + 5; y++) for (const t of transitions(y)) add(t.from, t.to, t.at + t.from, null, t.to < t.from);
  }
  return tz;
}

function firstMatch(wall: number, rule: string): number {
  const m = /BYMONTH=(\d+);BYDAY=(-?\d)(\w\w)/.exec(rule)!;
  const month = +m[1] - 1;
  const wd = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'].indexOf(m[3]);
  const year = 2007; // the year the current US rule began; EU rules are older
  const len = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const days: number[] = [];
  for (let d = 1; d <= len; d++) if (new Date(Date.UTC(year, month, d)).getUTCDay() === wd) days.push(d);
  const d = +m[2] === -1 ? days[days.length - 1] : days[+m[2] - 1];
  return Date.UTC(year, month, d) + (((wall % DAY_MS) + DAY_MS) % DAY_MS);
}
