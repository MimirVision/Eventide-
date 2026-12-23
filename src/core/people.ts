/** Who you have seen lately, worked out from event titles and invitations. */
import type { Day } from './cal.ts';
import type { Store } from './store.ts';
import { BIRTHDAY, WITH } from './talk.ts';
import type { Occ } from './types.ts';

export interface Friend {
  name: string;
  /** How often you want to see them, in days. */
  every: number;
}
export interface Contact extends Friend {
  last: Occ | null;
  next: Occ | null;
  /** 0 = just seen, 1 = due now, above 1 = drifting. */
  drift: number;
  count: number;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function mentions(o: Occ, name: string): boolean {
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?![\\p{L}\\p{N}])`, 'iu');
  return re.test(o.ev.title) || o.ev.people.some((p) => re.test(p.name));
}

/** A birthday in the calendar is not a meeting. */
const seeing = (o: Occ, name: string) => !new RegExp(BIRTHDAY, 'i').test(o.ev.title) && mentions(o, name);

export function contacts(store: Store, friends: Friend[], today: Day, now: number): Contact[] {
  const past = store.range(today - 400, today);
  const ahead = store.range(today, today + 200);
  return friends
    .map((f) => {
      const hits = past.filter((o) => o.start <= now && seeing(o, f.name));
      const last = hits.reduce<Occ | null>((a, o) => (!a || o.start > a.start ? o : a), null);
      const next = ahead.filter((o) => o.start > now && seeing(o, f.name)).reduce<Occ | null>((a, o) => (!a || o.start < a.start ? o : a), null);
      return { ...f, last, next, count: hits.length, drift: last ? (today - last.day) / f.every : 2 };
    })
    .sort((a, b) => b.drift - a.drift);
}

const STOP = new Set('the a an my our family team work client office school kids everyone friends mum dad mom granny grandma grandpa january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday'.split(' '));
const NAME = '(\\p{Lu}[\\p{L}’\'-]+)';
// The small words may be written with a capital, names have to be.
const MET = new RegExp(`(?<![\\p{L}\\p{N}])(?:${WITH.split('|').map((x) => `[${x[0]}${x[0].toUpperCase()}]${x.slice(1)}`).join('|')})\\s+${NAME}(?:\\s*(?:&|,|and|og|och|und|et|y|e|en)\\s*${NAME})?`, 'u');

/** Names that follow "with" (or belong to invitees) and keep coming back. */
export function suggestFriends(store: Store, have: Friend[], today: Day): string[] {
  const tally = new Map<string, number>();
  const known = new Set(have.map((f) => f.name.toLowerCase()));
  const add = (n: string) => {
    const name = n.trim();
    if (name.length > 1 && !STOP.has(name.toLowerCase()) && !known.has(name.toLowerCase())) tally.set(name, (tally.get(name) ?? 0) + 1);
  };
  for (const o of store.range(today - 300, today + 60)) {
    const m = MET.exec(o.ev.title);
    if (m) {
      add(m[1]);
      if (m[2]) add(m[2]);
    }
    for (const p of o.ev.people) if (!p.organizer) add(p.name);
  }
  return [...tally].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n]) => n);
}
