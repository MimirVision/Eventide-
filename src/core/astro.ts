/** Sun and moon, computed on the device. Good to about a minute for the sun. */
import { DAY_MS, type Day } from './cal.ts';

const RAD = Math.PI / 180;
const J1970 = 2440587.5;
const mod = (a: number, b: number) => ((a % b) + b) % b;

function solar(jd: number) {
  const t = (jd - 2451545) / 36525;
  const L0 = mod(280.46646 + t * (36000.76983 + t * 0.0003032), 360);
  const M = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const C =
    Math.sin(M * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * t) + Math.sin(3 * M * RAD) * 0.000289;
  const om = 125.04 - 1934.136 * t;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(om * RAD);
  const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om * RAD);
  const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD)) / RAD;
  const y = Math.tan((eps / 2) * RAD) ** 2;
  const eqt =
    (4 / RAD) *
    (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD));
  return { decl, eqt, lambda: mod(lambda, 360) };
}

export interface SunTimes {
  /** UTC ms, or null when the sun does not cross that altitude today. */
  rise: number | null;
  set: number | null;
  dawn: number | null;
  dusk: number | null;
  noon: number;
  /** 'up' or 'down' for places above the polar circles. */
  polar: 'up' | 'down' | null;
  /** Hours of daylight, 0..24. */
  hours: number;
}

/** `day` is the local calendar day; `lon` positions its noon. */
export function sunTimes(day: Day, lat: number, lon: number): SunTimes {
  const noonGuess = day * DAY_MS + (720 - 4 * lon) * 60_000;
  const at = (alt: number, sign: 1 | -1): number | null => {
    let t = noonGuess;
    for (let i = 0; i < 4; i++) {
      const { decl, eqt } = solar(t / DAY_MS + J1970);
      const cosH = (Math.sin(alt * RAD) - Math.sin(lat * RAD) * Math.sin(decl * RAD)) / (Math.cos(lat * RAD) * Math.cos(decl * RAD));
      if (cosH > 1 || cosH < -1) return null;
      const H = Math.acos(cosH) / RAD;
      t = day * DAY_MS + (720 - 4 * (lon - sign * H) - eqt) * 60_000;
    }
    return t;
  };
  const { decl, eqt } = solar(noonGuess / DAY_MS + J1970);
  const rise = at(-0.833, -1);
  const set = at(-0.833, 1);
  const noonAlt = 90 - Math.abs(lat - decl);
  const polar = rise === null || set === null ? (noonAlt > -0.833 && Math.sign(lat) === Math.sign(decl) ? 'up' : 'down') : null;
  return {
    rise,
    set,
    dawn: at(-6, -1),
    dusk: at(-6, 1),
    noon: day * DAY_MS + (720 - 4 * lon - eqt) * 60_000,
    polar,
    hours: rise !== null && set !== null ? (set - rise) / 3_600_000 : polar === 'up' ? 24 : 0,
  };
}

/** Sun altitude in degrees at an instant. */
export function sunAltitude(utc: number, lat: number, lon: number): number {
  const { decl, eqt } = solar(utc / DAY_MS + J1970);
  const minutes = mod(utc / 60_000, 1440) + eqt + 4 * lon;
  const H = minutes / 4 - 180;
  return Math.asin(Math.sin(lat * RAD) * Math.sin(decl * RAD) + Math.cos(lat * RAD) * Math.cos(decl * RAD) * Math.cos(H * RAD)) / RAD;
}

/** Moon phase 0..1: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
export function moonPhase(utc: number): number {
  const jd = utc / DAY_MS + J1970;
  const d = jd - 2451545;
  const t = d / 36525;
  const L = 218.3164477 + 13.17639648 * d;
  const D = (297.8501921 + 445267.1114034 * t) * RAD;
  const M = (357.5291092 + 35999.0502909 * t) * RAD;
  const Mm = (134.9633964 + 477198.8675055 * t) * RAD;
  const F = (93.272095 + 483202.0175233 * t) * RAD;
  const lon =
    L +
    6.288774 * Math.sin(Mm) + 1.274027 * Math.sin(2 * D - Mm) + 0.658314 * Math.sin(2 * D) + 0.213618 * Math.sin(2 * Mm) -
    0.185116 * Math.sin(M) - 0.114332 * Math.sin(2 * F) + 0.058793 * Math.sin(2 * D - 2 * Mm) + 0.057066 * Math.sin(2 * D - M - Mm) +
    0.053322 * Math.sin(2 * D + Mm) + 0.045758 * Math.sin(2 * D - M) - 0.040923 * Math.sin(M - Mm) - 0.03472 * Math.sin(D) - 0.030383 * Math.sin(M + Mm);
  return mod(lon - solar(jd).lambda, 360) / 360;
}

export type MoonEvent = 'new' | 'first' | 'full' | 'last';
/** The principal phase that falls on this local day, if any. `offset` is the zone offset in ms. */
export function moonEvent(day: Day, offset: number): MoonEvent | null {
  const a = moonPhase(day * DAY_MS - offset);
  const b = moonPhase((day + 1) * DAY_MS - offset);
  if (b < a) return 'new';
  for (const [v, name] of [[0.25, 'first'], [0.5, 'full'], [0.75, 'last']] as const) if (a < v && b >= v) return name;
  return null;
}

export const moonName = (p: number): string =>
  ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'][Math.round(p * 8) % 8];
