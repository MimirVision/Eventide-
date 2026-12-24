/** Where a notification leads: to its event, to a day, or to what is new. */
import { DAY_MS, parseIsoDate, type Day } from '../core/cal.ts';
import { again } from '../core/event.ts';
import { readLink, type Target } from '../core/notify.ts';
import type { Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { remote, sync } from '../data/account.ts';
import { fresh, look } from '../data/journal.ts';
import { goTo, openDay, openedDay, popAll, push, say, store, toast, today, zone } from '../state.ts';

/** The date it was about, as it is now. Something that happens once may have moved since. */
function find(t: Target, day: Day): Occ | null {
  const p = store.get(t.key!);
  const series = !!(p?.master?.rule || p?.master?.rdates.length);
  return p ? again(p, { rid: t.rid ?? day * DAY_MS, day, repeats: series } as Occ, zone.peek()) : null;
}

export async function arrive(search: string): Promise<void> {
  const t = readLink(search);
  if (!t) return;
  popAll();
  if (t.news) return push({ kind: 'news' });
  const day = (t.day && parseIsoDate(t.day)) || today.peek();
  goTo(day, false);
  if (!t.key) return openDay(day);
  openedDay.value = null;
  let occ = find(t, day);
  if (!occ) {
    // Somebody has just made it, and this device has not heard of it yet.
    say(tr`Fetching it`, undefined, 20_000);
    await Promise.race([remote.now?.(), new Promise((r) => setTimeout(r, 20_000))]);
    occ = find(t, day);
    toast.value = null;
    if (!occ) return say(sync.peek().phase === 'idle' ? tr`That event is no longer there` : tr`It could not be fetched. Check the connection`);
  }
  goTo(occ.day, false);
  // An alert knows which date it was about. What has only changed needs no other alert.
  push({ kind: 'event', occ, rung: t.rid !== undefined });
  // Whoever has read what is new about it has seen it.
  if (fresh.peek().length && fresh.peek().every((e) => e.key === t.key)) look();
}
