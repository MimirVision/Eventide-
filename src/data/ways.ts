/** How long the drive is, asked through our own server. Roads do not move, so what was said once is good for a month. */
import { computed, signal } from '@preact/signals';
import { roughly, type Point } from '../core/drive.ts';
import { mark } from '../core/news.ts';
import { local, PREVIEW } from '../state.ts';
import { account } from './account.ts';
import { api, bodyOf, isJson, Trouble } from './dav.ts';

const KEY = 'eventide.ways';
const MONTH = 30 * 86_400_000;
const MOST = 400;

/** The server answers only those who are signed in. */
export const able = computed(() => PREVIEW || !!account.value);

/** By a short mark of the two places: seconds, and when that was said. */
const ways = signal<Record<string, [number, number]>>(local.get(KEY) ?? {});
const name = (from: Point, to: Point) => `${mark(from.join())}-${mark(to.join())}`;

/** In seconds. Below zero when no road leads there; undefined when it is not known yet, or no longer. */
export function drive(from: Point, to: Point): number | undefined {
  if (PREVIEW) return roughly(from, to);
  const [secs, at] = ways.value[name(from, to)] ?? [];
  return at && at > Date.now() - MONTH ? secs : undefined;
}

/** Finds out how long it is from each of them. Throws when nobody can say. */
export async function measure(from: Point[], to: Point): Promise<void> {
  const r = await api('drive', { method: 'POST', body: JSON.stringify({ from, to }), headers: { 'content-type': 'application/json' } });
  if (!r.ok || !isJson(r)) throw new Trouble('server', 'The driving time could not be looked up.', r.status);
  const { secs } = JSON.parse(await bodyOf(r)) as { secs: (number | null)[] };
  if (!account.peek()) return; // signed out in the meantime
  const t = Date.now();
  const all = { ...ways.peek() };
  from.forEach((p, i) => typeof secs[i] === 'number' && (all[name(p, to)] = [secs[i], t]));
  keep(Object.fromEntries(Object.entries(all).filter(([, [, at]]) => at > t - MONTH).sort(([, [, a]], [, [, b]]) => b - a).slice(0, MOST)));
}
function keep(all: Record<string, [number, number]>): void {
  ways.value = all;
  local.set(KEY, all);
}
/** On signing out. */
export function forget(): void {
  ways.value = {};
  local.drop(KEY);
}
