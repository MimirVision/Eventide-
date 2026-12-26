/** Forecasts from Open-Meteo (free, no key), plus believable sample weather for the preview. */
import { DAY_MS, fromDay, type Day } from './cal.ts';
import { seeded } from './waves.ts';
import { sunTimes } from './astro.ts';
import { tr } from './words.ts';

export type Sky = 'clear' | 'partly' | 'cloud' | 'fog' | 'drizzle' | 'rain' | 'sleet' | 'snow' | 'storm';

export interface HourWx {
  t: number; // UTC ms
  temp: number;
  feels: number;
  rain: number; // mm (water equivalent)
  prob: number; // %
  sky: Sky;
  wind: number; // m/s
  humidity: number;
  cloud: number;
}
export interface DayWx {
  day: Day;
  sky: Sky;
  hi: number;
  lo: number;
  rain: number;
  prob: number;
  wind: number;
  uv: number;
}
export interface Forecast {
  lat: number;
  lon: number;
  /** The time zone its days are cut by. */
  tz?: string;
  fetched: number;
  sample: boolean;
  days: DayWx[];
  hours: HourWx[];
}
export interface Place {
  name: string;
  lat: number;
  lon: number;
}

export function skyFromCode(code: number): Sky {
  if (code <= 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloud';
  if (code <= 48) return 'fog';
  if (code <= 55) return 'drizzle';
  if (code === 56 || code === 57 || code === 66 || code === 67) return 'sleet';
  if (code <= 65 || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  return 'storm';
}

export const SKY_NAME: Record<Sky, string> = {
  clear: 'Clear', partly: 'Partly cloudy', cloud: 'Overcast', fog: 'Fog', drizzle: 'Drizzle', rain: 'Rain', sleet: 'Sleet', snow: 'Snow', storm: 'Thunder',
};

const MS = new Set(['NO', 'SE', 'DK', 'FI', 'IS', 'FO', 'GL', 'SJ', 'AX', 'EE', 'LV', 'LT', 'RU', 'BY', 'UA', 'JP', 'KR', 'CN', 'TW']);
/** Wind as people say it where they live: m/s in the north, mph in Britain and America, km/h elsewhere. */
export function showWind(ms: number, region: string, fahrenheit: boolean): string {
  const [k, unit] = fahrenheit || region === 'GB' ? [2.23694, 'mph'] : MS.has(region) ? [1, 'm/s'] : [3.6, 'km/h'];
  return `${Math.round(ms * k)}\u00a0${unit}`;
}
export function showRain(mm: number, fahrenheit: boolean): string {
  if (!fahrenheit) return `${mm < 10 ? +mm.toFixed(1) : Math.round(mm)}\u00a0mm`;
  return `${Math.max(0.01, mm / 25.4).toFixed(mm < 25 ? 2 : 1)}\u00a0in`;
}

export async function fetchForecast(lat: number, lon: number, tz: string, signal?: AbortSignal): Promise<Forecast> {
  const q = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    hourly: 'temperature_2m,apparent_temperature,precipitation,precipitation_probability,weather_code,wind_speed_10m,relative_humidity_2m,cloud_cover',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,uv_index_max',
    wind_speed_unit: 'ms',
    timeformat: 'unixtime',
    timezone: tz,
    past_days: '1',
    forecast_days: '15',
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal });
  if (!r.ok) throw new Error(`Weather service answered ${r.status}`);
  return { ...readForecast(await r.json(), lat, lon), tz };
}

interface OpenMeteo {
  utc_offset_seconds: number;
  hourly: Record<string, (number | null)[]>;
  daily: Record<string, (number | null)[]>;
}

export function readForecast(j: OpenMeteo, lat: number, lon: number): Forecast {
  const h = j.hourly;
  const d = j.daily;
  const n = (a: (number | null)[] | undefined, i: number) => a?.[i] ?? 0;
  // Far ahead, or while a model is being updated, parts can be missing. No forecast beats 0°.
  const known = (t: number | null, i: number, ...all: ((number | null)[] | undefined)[]) => t !== null && all.every((a) => typeof a?.[i] === 'number');
  return {
    lat,
    lon,
    fetched: Date.now(),
    sample: false,
    hours: h.time.map((t, i) => known(t, i, h.temperature_2m, h.weather_code) && ({
      t: t! * 1000,
      temp: n(h.temperature_2m, i),
      feels: h.apparent_temperature?.[i] ?? n(h.temperature_2m, i),
      rain: n(h.precipitation, i),
      prob: n(h.precipitation_probability, i),
      sky: skyFromCode(n(h.weather_code, i)),
      wind: n(h.wind_speed_10m, i),
      humidity: n(h.relative_humidity_2m, i),
      cloud: n(h.cloud_cover, i),
    })).filter((x) => !!x),
    days: d.time.map((t, i) => known(t, i, d.temperature_2m_max, d.temperature_2m_min, d.weather_code) && ({
      day: Math.floor((t! + j.utc_offset_seconds) / 86_400),
      sky: skyFromCode(n(d.weather_code, i)),
      hi: n(d.temperature_2m_max, i),
      lo: n(d.temperature_2m_min, i),
      rain: n(d.precipitation_sum, i),
      prob: n(d.precipitation_probability_max, i),
      wind: n(d.wind_speed_10m_max, i),
      uv: n(d.uv_index_max, i),
    })).filter((x) => !!x),
  };
}

/** Wet hours in a row are one shower: it covers their time and is as thick as the rain is heavy. */
export function showers(hours: (HourWx & { min: number })[]): { from: number; to: number; snow: boolean; fade: string }[] {
  const out: { from: number; to: number; snow: boolean; mm: number[] }[] = [];
  for (const h of hours) {
    if (h.rain <= 0) continue;
    const snow = h.sky === 'snow' || h.sky === 'sleet';
    const last = out[out.length - 1];
    if (last && last.to === h.min && last.snow === snow) {
      last.to += 60;
      last.mm.push(h.rain);
    } else out.push({ from: h.min, to: h.min + 60, snow, mm: [h.rain] });
  }
  return out.map(({ mm, ...s }) => {
    const black = (v: number) => `rgb(0 0 0/${v.toFixed(2)})`;
    const k = mm.map((x) => Math.min(1, 0.34 + Math.sqrt(x) * 0.36));
    const stops = k.map((v, i) => `${black(v)} ${(((i + 0.5) / k.length) * 100).toFixed(1)}%`);
    return { ...s, fade: `linear-gradient(${[black(k[0] * 0.25), ...stops, black(k[k.length - 1] * 0.25)].join()})` };
  });
}

export async function findPlaces(q: string, lang: string): Promise<(Place & { detail: string })[]> {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: q, count: '6', language: lang.slice(0, 2), format: 'json' })}`);
  if (!r.ok) throw new Error(`Place search answered ${r.status}`);
  const j = (await r.json()) as { results?: { name: string; latitude: number; longitude: number; country?: string; admin1?: string }[] };
  return (j.results ?? []).map((x) => ({ name: x.name, lat: x.latitude, lon: x.longitude, detail: [x.admin1, x.country].filter(Boolean).join(', ') }));
}

/** Plausible weather from latitude, season and a fixed seed. Only used with sample events. */
export function sampleForecast(place: Place, today: Day, offset: number): Forecast {
  const { m, d } = fromDay(today);
  const north = place.lat >= 0;
  const season = Math.cos((((m - 1) * 30.4 + d - 20) / 365) * Math.PI * 2) * (north ? -1 : 1); // -1 winter … 1 summer
  const a = Math.abs(place.lat);
  const base = 27 - Math.max(0, a - 15) * 0.42 + season * Math.min(13, a * 0.2);
  const days: DayWx[] = [];
  const hours: HourWx[] = [];
  const STORY = [0.62, 0.5, 0.28, 0.12, 0.2, 0.45, 0.7, 0.85, 0.55, 0.3, 0.15, 0.35, 0.6, 0.75, 0.4, 0.25];
  for (let i = -1; i < 15; i++) {
    const day = today + i;
    const wet = STORY[(i + 16) % 16] * 0.8 + seeded(day, 9) * 0.2;
    const swing = 2.2 + (1 - wet) * 4.5;
    const mean = base + (seeded(day, 11) - 0.5) * 5 - i * 0.12;
    const s = sunTimes(day, place.lat, place.lon);
    const rainAt = 13 + Math.floor(seeded(day, 12) * 5);
    let rainSum = 0;
    let prob = 0;
    const own: HourWx[] = [];
    for (let h = 0; h < 24; h++) {
      const t = day * DAY_MS + h * 3_600_000 - offset;
      const warm = Math.cos(((h - 14.5) / 24) * Math.PI * 2);
      const temp = mean + warm * swing;
      const near = Math.exp(-(((h - rainAt) / 3.4) ** 2)) + 0.45 * Math.exp(-(((h - rainAt + 10) / 2.2) ** 2));
      const p = Math.min(96, Math.max(2, (wet - 0.32) * 150 * near));
      const rain = p > 38 ? +((p / 100) ** 2 * 3.1 * (0.6 + seeded(day * 24 + h, 5) * 0.8)).toFixed(1) : 0;
      const cloud = Math.min(100, Math.max(0, wet * 105 + (seeded(day * 24 + h, 6) - 0.5) * 30));
      const sky: Sky = rain > 0 ? (temp < -0.2 ? 'snow' : temp < 1.6 ? 'sleet' : rain < 0.6 ? 'drizzle' : 'rain') : cloud > 78 ? 'cloud' : cloud > 32 ? 'partly' : 'clear';
      const wind = 1.6 + wet * 6 + seeded(day * 24 + h, 7) * 2;
      own.push({ t, temp, feels: temp - wind * 0.45, rain, prob: Math.round(p), sky, wind, humidity: Math.round(58 + wet * 35), cloud });
      rainSum += rain;
      prob = Math.max(prob, p);
    }
    hours.push(...own);
    const light = own.filter((x) => s.rise !== null && s.set !== null && x.t >= s.rise && x.t <= s.set);
    const count = (k: Sky[]) => own.filter((x) => k.includes(x.sky)).length;
    const wetSky: Sky = count(['snow']) >= Math.max(1, count(['rain', 'drizzle', 'sleet'])) ? 'snow' : count(['sleet']) > count(['rain', 'drizzle']) ? 'sleet' : rainSum < 2 ? 'drizzle' : 'rain';
    const mid = (light.length ? light : own).reduce((x, y) => x + y.cloud, 0) / (light.length || 24);
    days.push({
      day,
      sky: rainSum > 0.6 ? wetSky : mid > 78 ? 'cloud' : mid > 34 ? 'partly' : 'clear',
      hi: Math.max(...own.map((x) => x.temp)),
      lo: Math.min(...own.map((x) => x.temp)),
      rain: +rainSum.toFixed(1),
      prob: Math.round(prob),
      wind: Math.max(...own.map((x) => x.wind)),
      uv: Math.max(0, Math.round((s.hours - 6) * 0.7 * (1 - wet * 0.5))),
    });
  }
  return { lat: place.lat, lon: place.lon, fetched: Date.now(), sample: true, days, hours };
}

/** A sensible starting place from the clock, so nothing has to ask for location. */
export const CITIES: Record<string, [string, number, number]> = {
  'Europe/Oslo': ['Oslo', 59.91, 10.75], 'Europe/Stockholm': ['Stockholm', 59.33, 18.07], 'Europe/Copenhagen': ['Copenhagen', 55.68, 12.57], 'Europe/Helsinki': ['Helsinki', 60.17, 24.94],
  'Atlantic/Reykjavik': ['Reykjavík', 64.15, -21.94], 'Europe/London': ['London', 51.51, -0.13], 'Europe/Dublin': ['Dublin', 53.35, -6.26], 'Europe/Amsterdam': ['Amsterdam', 52.37, 4.9],
  'Europe/Brussels': ['Brussels', 50.85, 4.35], 'Europe/Paris': ['Paris', 48.86, 2.35], 'Europe/Berlin': ['Berlin', 52.52, 13.4], 'Europe/Zurich': ['Zürich', 47.37, 8.54],
  'Europe/Vienna': ['Vienna', 48.21, 16.37], 'Europe/Prague': ['Prague', 50.08, 14.44], 'Europe/Warsaw': ['Warsaw', 52.23, 21.01], 'Europe/Budapest': ['Budapest', 47.5, 19.04],
  'Europe/Madrid': ['Madrid', 40.42, -3.7], 'Europe/Lisbon': ['Lisbon', 38.72, -9.14], 'Europe/Rome': ['Rome', 41.9, 12.5], 'Europe/Athens': ['Athens', 37.98, 23.73],
  'Europe/Bucharest': ['Bucharest', 44.43, 26.1], 'Europe/Sofia': ['Sofia', 42.7, 23.32], 'Europe/Kiev': ['Kyiv', 50.45, 30.52], 'Europe/Kyiv': ['Kyiv', 50.45, 30.52], 'Europe/Istanbul': ['Istanbul', 41.01, 28.98],
  'Europe/Riga': ['Riga', 56.95, 24.11], 'Europe/Tallinn': ['Tallinn', 59.44, 24.75], 'Europe/Vilnius': ['Vilnius', 54.69, 25.28], 'Europe/Moscow': ['Moscow', 55.76, 37.62],
  'America/New_York': ['New York', 40.71, -74.01], 'America/Detroit': ['Detroit', 42.33, -83.05], 'America/Chicago': ['Chicago', 41.88, -87.63], 'America/Denver': ['Denver', 39.74, -104.99],
  'America/Phoenix': ['Phoenix', 33.45, -112.07], 'America/Los_Angeles': ['Los Angeles', 34.05, -118.24], 'America/Anchorage': ['Anchorage', 61.22, -149.9], 'Pacific/Honolulu': ['Honolulu', 21.31, -157.86],
  'America/Toronto': ['Toronto', 43.65, -79.38], 'America/Vancouver': ['Vancouver', 49.28, -123.12], 'America/Halifax': ['Halifax', 44.65, -63.58], 'America/Edmonton': ['Edmonton', 53.55, -113.49],
  'America/Mexico_City': ['Mexico City', 19.43, -99.13], 'America/Bogota': ['Bogotá', 4.71, -74.07], 'America/Lima': ['Lima', -12.05, -77.04], 'America/Santiago': ['Santiago', -33.45, -70.67],
  'America/Sao_Paulo': ['São Paulo', -23.55, -46.63], 'America/Argentina/Buenos_Aires': ['Buenos Aires', -34.6, -58.38], 'Africa/Johannesburg': ['Johannesburg', -26.2, 28.05], 'Africa/Cairo': ['Cairo', 30.04, 31.24],
  'Africa/Lagos': ['Lagos', 6.52, 3.38], 'Africa/Nairobi': ['Nairobi', -1.29, 36.82], 'Asia/Dubai': ['Dubai', 25.2, 55.27], 'Asia/Jerusalem': ['Jerusalem', 31.77, 35.21], 'Asia/Kolkata': ['Mumbai', 19.08, 72.88],
  'Asia/Calcutta': ['Mumbai', 19.08, 72.88], 'Asia/Bangkok': ['Bangkok', 13.76, 100.5], 'Asia/Singapore': ['Singapore', 1.35, 103.82], 'Asia/Hong_Kong': ['Hong Kong', 22.32, 114.17], 'Asia/Shanghai': ['Shanghai', 31.23, 121.47],
  'Asia/Taipei': ['Taipei', 25.03, 121.57], 'Asia/Seoul': ['Seoul', 37.57, 126.98], 'Asia/Tokyo': ['Tokyo', 35.68, 139.69], 'Asia/Jakarta': ['Jakarta', -6.21, 106.85], 'Asia/Manila': ['Manila', 14.6, 120.98],
  'Australia/Perth': ['Perth', -31.95, 115.86], 'Australia/Adelaide': ['Adelaide', -34.93, 138.6], 'Australia/Melbourne': ['Melbourne', -37.81, 144.96], 'Australia/Sydney': ['Sydney', -33.87, 151.21],
  'Australia/Brisbane': ['Brisbane', -27.47, 153.03], 'Pacific/Auckland': ['Auckland', -36.85, 174.76],
};
/** Cities the app knows without asking anyone; the nearest first where nothing has been typed. */
export function knownPlaces(q: string, here?: Place): (Place & { detail: string })[] {
  const f = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const want = f(q.trim());
  const seen = new Set<string>();
  return Object.entries(CITIES)
    .filter(([, [name]]) => [name, tr(name)].some((x) => f(x).startsWith(want)) && !seen.has(name) && seen.add(name))
    .map(([tz, [name, lat, lon]]) => ({ name: tr(name), lat, lon, detail: tr(tz.split('/')[0]) }))
    .sort((a, b) => (here && !want ? far(a, here) - far(b, here) : a.name.localeCompare(b.name)));
}
/** Enough of a distance to put places in order. */
const far = (a: Place, b: Place) => Math.hypot(a.lat - b.lat, ((((a.lon - b.lon + 540) % 360) - 180) * Math.cos(((a.lat + b.lat) / 360) * Math.PI)));
export function placeForZone(tz: string): Place {
  const c = CITIES[tz] ?? CITIES['Europe/London'];
  return { name: tr(c[0]), lat: c[1], lon: c[2] };
}

export const showTemp = (c: number, f: boolean): string => {
  const v = Math.round(f ? (c * 9) / 5 + 32 : c);
  return `${v < 0 ? '−' + -v : v === 0 ? 0 : v}°`;
};
