/** Finds addresses and places in OpenStreetMap, through Photon, and writes them the way Apple's calendar and a car's navigation read them. */

export interface Found {
  /** What it is called: a name, or the street and number. */
  title: string;
  /** Where that is, on one line. */
  detail: string;
  /** What the event is given. A named place has its address on a second line, as Apple writes it. */
  place: string;
  /** Nothing when the number is only known from what was typed: the address is right then, and the middle of the street is not. */
  geo: [number, number] | null;
  /** That middle of the street, for whoever only needs to know about where it is. */
  near?: [number, number];
}

interface Feature {
  properties?: Partial<Record<'name' | 'housenumber' | 'street' | 'locality' | 'district' | 'city' | 'county' | 'state' | 'postcode' | 'country' | 'countrycode' | 'osm_key' | 'type', string>>;
  geometry?: { coordinates?: number[] };
}

/** Where people say "10 Downing Street". */
const NUMBER_FIRST = new Set(['AU', 'CA', 'FR', 'GB', 'IE', 'IL', 'IN', 'LU', 'MC', 'MY', 'NZ', 'PH', 'SG', 'US', 'ZA']);
/** Where the state belongs to the address. */
const STATES = new Set(['AU', 'CA', 'US']);

/** The number of the house in "Storgata 12b, Oslo", unless it is part of the street's own name, or the postcode. */
function numberIn(q: string, street: string, postcode: string, first: boolean): string {
  for (const m of q.matchAll(/(?<![\p{L}\d])(\d{1,5})(?:\s?([a-z]))?(?![\p{L}\d])/giu)) {
    if (m[1] === postcode || (m[1].length > 3 && !first) || new RegExp(`(?<!\\d)${m[1]}(?!\\d)`).test(street)) continue;
    return m[1] + (m[2] ?? '').toUpperCase();
  }
  return '';
}

export function readPlaces(json: unknown, q: string, n = 6): Found[] {
  const out: Found[] = [];
  for (const f of (json as { features?: Feature[] } | null)?.features ?? []) {
    const p = f.properties ?? {};
    const [lon, lat] = f.geometry?.coordinates ?? [];
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const cc = (p.countrycode ?? '').toUpperCase();
    const first = NUMBER_FIRST.has(cc);
    const road = p.type === 'street' || p.osm_key === 'highway';
    const street = road ? p.name : p.street;
    const guessed = road && street && !p.housenumber ? numberIn(q, street, p.postcode ?? '', first) : '';
    const nr = p.housenumber || guessed;
    const line = street && nr ? (first ? `${nr} ${street}` : `${street} ${nr}`) : (street ?? '');
    const name = road ? '' : (p.name ?? '');
    // A house without a street has a number in the village itself.
    const title = name || line || [p.locality ?? p.district ?? p.city, nr].filter(Boolean).join(' ');
    if (!title) continue;
    const city = p.city ?? p.locality ?? p.district ?? p.county ?? '';
    const area = STATES.has(cc) ? [city, [p.state, p.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ') : first && cc !== 'FR' ? [city, p.postcode].filter(Boolean).join(' ') : [p.postcode, city].filter(Boolean).join(' ');
    const rest = [...new Set([name && line, area || p.state, p.country])].filter((x) => x && x !== title) as string[];
    const detail = rest.join(', ');
    const place = name && detail ? `${title}\n${detail}` : [title, detail].filter(Boolean).join(', ');
    if (!out.some((x) => x.place === place)) out.push({ title, detail, place, geo: guessed ? null : [lat, lon], ...(guessed && { near: [lat, lon] }) });
  }
  return out.slice(0, n);
}

const known = new Map<string, Found[]>();
/** Around `near`, which is told only roughly. Throws when there is no answer. */
export async function searchPlaces(q: string, near: { lat: number; lon: number }, signal?: AbortSignal): Promise<Found[]> {
  const want = q.trim().replace(/\s+/g, ' ');
  const ask = String(new URLSearchParams({ q: want, limit: '10', lang: 'default', lat: near.lat.toFixed(1), lon: near.lon.toFixed(1), zoom: '9' }));
  const had = known.get(ask);
  if (had) return had;
  const r = await fetch(`https://photon.komoot.io/api/?${ask}`, { signal, referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error(`Address search answered ${r.status}`);
  const list = readPlaces(await r.json(), want);
  if (known.size > 40) known.clear();
  known.set(ask, list);
  return list;
}
