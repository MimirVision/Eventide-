/** How long it takes to drive somewhere. Free services on top of OpenStreetMap know that. They are asked from here, so they see two places and which server asks, and no more. */
import { capped, Problem, type Env } from './common.ts';

type Point = [number, number];
interface Answer {
  code?: string;
  routes?: { legs?: { duration?: number }[] }[];
  /** How far each point is from the nearest road, m. */
  waypoints?: { distance?: number }[];
}

/** They speak the same language (OSRM), and the second stands in for the first. */
const USUAL = ['https://routing.openstreetmap.de/routed-car', 'https://router.project-osrm.org'];
const PATIENCE = 6_000;
/** Farther from a road than this, one does not get there by car: an island, a mountain. */
const OFF = 1_500;
const MOST = 3;

const isPoint = (x: unknown): x is Point => Array.isArray(x) && x.length === 2 && x.every((n) => typeof n === 'number' && Number.isFinite(n)) && Math.abs(x[0]) <= 90 && Math.abs(x[1]) <= 180;

/** In seconds, one for each of `from`: -1 when no road leads there, null when that could not be said. */
async function ask(from: Point[], to: Point, services: string[]): Promise<(number | null)[]> {
  // One question for all of them, to spare the service: there from the first, back to the second, and there again.
  const way = from.flatMap((p) => [p, to]).map(([lat, lon]) => `${lon.toFixed(5)},${lat.toFixed(5)}`).join(';');
  for (const at of services) {
    try {
      const r = await fetch(`${at}/route/v1/driving/${way}?overview=false&continue_straight=false`, {
        headers: { 'user-agent': 'Eventide/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(PATIENCE),
      });
      const a = JSON.parse(new TextDecoder().decode(await capped(r, 200_000))) as Answer;
      // One place without a road spoils it for the others. Then only the likeliest is asked for.
      if (a.code === 'NoRoute' || a.code === 'NoSegment') return from.length > 1 ? [...(await ask(from.slice(0, 1), to, [at])), ...from.slice(1).map(() => null)] : [-1];
      const legs = a.routes?.[0]?.legs;
      if (a.code !== 'Ok' || legs?.length !== from.length * 2 - 1) continue;
      const far = (i: number) => (a.waypoints?.[i]?.distance ?? 0) > OFF;
      return from.map((_, i) => (far(2 * i) || far(2 * i + 1) ? -1 : Math.round(legs[2 * i].duration!)));
    } catch {
      /* then the other one */
    }
  }
  return from.map(() => null);
}

export async function drives(m: Record<string, unknown>, env: Env): Promise<{ secs: (number | null)[] }> {
  const { from, to } = m;
  if (!Array.isArray(from) || !from.length || from.length > MOST || !from.every(isPoint) || !isPoint(to)) throw new Problem(400, 'form', 'That request could not be read.');
  const own = env.ROUTE_SERVERS?.split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  const secs = await ask(from, to, own?.length ? own : USUAL);
  if (secs.every((s) => s === null || !Number.isFinite(s))) throw new Problem(502, 'drive', 'The driving time could not be looked up.');
  return { secs };
}
