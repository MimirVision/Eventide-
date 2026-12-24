/** Who you have seen lately, worked out from event titles and invitations. */
import { DAY_MS, fromDay, type Day } from './cal.ts';
import { plainTitle, type Store } from './store.ts';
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

/** Names with an s of their own at the end: in the north and in German, all others get it when something is theirs. */
const OWN_S = /(?:^|[\s-])(?:agnes|alexis|anders|andr[eé]as|aris|barnabas|boris|carlos|charles|chris|claus|cornelius|denn?is|doris|elias|esaias|frans|hann?es|hans|ines|iris|james|janis|jens|jeremias|johannes|jonas|joris|julius|klaus|kornelius|kris|lars|laurits|linus|lis|louis|lu[ck]as|luis|mads|magnus|mar[ck]us|marius|mat[th]?ias|matt?h?ias|mats|nic?k?las|nikolas|nicholas|niels|nils|rasmus|sakarias|silas|thomas|titus|tob[iy]as|tomas|zacharias)$/i;
/** "Mia’s birthday", "Mias bursdag" and "Bursdag Mia" are all about Mia. */
export const whose = (title: string): string => {
  const m = new RegExp(`^(.+?)([’']s?)?\\s+(${BIRTHDAY})$`, 'i').exec(title);
  if (m) return !m[2] && /s$/.test(m[1]) && /^(?:bursdag|fødselsdag|födelsedag|geburtstag)/i.test(m[3]) && !OWN_S.test(m[1]) ? m[1].slice(0, -1) : m[1];
  return title.replace(new RegExp(`^(?:${BIRTHDAY})\\s+(?:(?:of|de|di|van|von|til|for)\\s+)?(?=\\S)`, 'i'), '');
};
const NAMED = new RegExp(`(?<!\\p{L})(?:${BIRTHDAY})(?!\\p{L})`, 'iu');
export const fromContacts = (store: Store, o: Occ): boolean => store.calendar(o.ev.calId)?.source === 'birthdays';
/** From the contacts, or written down as an event of its own. */
export const isBirthday = (store: Store, o: Occ): boolean => fromContacts(store, o) || (o.ev.allDay && NAMED.test(o.ev.title));
/** Age on this occurrence, when the series began in the birth year. */
export function ageOf(store: Store, o: Occ): number | null {
  const p = store.get(o.ev.key);
  if (!p?.master?.rule || p.master.rule.freq !== 'YEARLY') return null;
  const n = fromDay(o.day).y - fromDay(Math.floor(p.master.startUtc / DAY_MS)).y;
  return n > 0 && n < 120 ? n : null;
}
/** "Mia’s birthday, 8". Everything else as it is called. `cake`: that stands beside it, and a name from the contacts is enough. */
export function titled(store: Store, o: Occ, cake = false): string {
  const age = o.allDay && isBirthday(store, o) ? ageOf(store, o) : null;
  const title = plainTitle(o.ev.title);
  return (cake && fromContacts(store, o) ? whose(title) : title) + (age ? `, ${age}` : '');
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

// ---------------------------------------------------------------- the family

/** The letter that stands for each of them, or two where the first is not enough: Emma and Emil are Em and Ei. */
export function lettersOf(names: string[]): string[] {
  const all = names.map((n) => [...n.trim()]);
  const low = (c: string | undefined) => c?.toLowerCase();
  return all.map((me, i) => {
    const first = (me[0] ?? '').toUpperCase();
    const rivals = all.filter((x, j) => j !== i && low(x[0]) === low(me[0]));
    if (!rivals.length) return first;
    const k = me.findIndex((c, at) => at > 0 && rivals.every((r) => low(r[at]) !== low(c)));
    return first + (low(me[k > 0 ? k : 1]) ?? '');
  });
}

/** Names that are words as well count only with their capital: "Dag" is somebody, "første dag på skolen" is not. */
const WORDS = new Set('dag mai juni august april may june bjørn stein liv sol storm saga even vår jan my odd ask grace faith hope joy will mark rose art bill'.split(' '));

/** Who of them a title is about, as their letters in the order they come. When it is all of a larger family, that is nobody in particular. */
export function finder(names: string[]): (title: string) => string[] {
  const letters = lettersOf(names);
  const forms = names.map((n) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(n.trim())}(?:[’']?s|[’'])?(?![\\p{L}\\p{N}])`, WORDS.has(n.trim().toLowerCase()) ? 'u' : 'iu'));
  const known = new Map<string, string[]>();
  return (title) => {
    let hit = known.get(title);
    if (!hit) {
      hit = forms.map((f, i) => [f.exec(title)?.index ?? -1, letters[i]] as const).filter(([at]) => at >= 0).sort(([a], [b]) => a - b).map(([, l]) => l);
      if (names.length > 2 && hit.length === names.length) hit = [];
      if (known.size > 5000) known.clear();
      known.set(title, hit);
    }
    return hit;
  };
}

const CAPITAL = /(?<![\p{L}\p{N}’'-])\p{Lu}\p{Ll}[\p{L}’'-]*/gu;
/** After these comes a place, or somebody who is visited. */
const BEFORE = new RegExp(`(?<!\\p{L})(?:${WITH}|i|på|til|fra|ved|in|at|to|from|on|near|im|am|nach|zu|en|à|a|de)\\s+$`, 'iu');

/** First names that stand in titles by themselves and keep coming back: "Football Emma", "Emma to the dentist". */
export function suggestFamily(store: Store, have: string[], today: Day): string[] {
  const tally = new Map<string, { titles: Set<string>; n: number }>();
  const begins = new Map<string, Set<string>>();
  const known = new Set(have.map((n) => n.toLowerCase()));
  for (const o of store.range(today - 200, today + 120)) {
    const cal = store.calendar(o.ev.calId);
    if (cal?.source === 'feed' || cal?.source === 'birthdays') continue;
    const title = plainTitle(o.ev.title);
    const where = o.ev.place.toLowerCase();
    for (const m of title.matchAll(CAPITAL)) {
      const word = m[0].replace(/[’']s$/, '');
      const low = word.toLowerCase();
      if (STOP.has(low) || known.has(low) || known.has(low.replace(/s$/, '')) || where.includes(low) || BIRTH.test(word)) continue;
      const lead = title.slice(0, m.index);
      // At the start of a sentence every word has a capital.
      if (!/[\p{L}\p{N},&+/]\s*$/u.test(lead)) {
        begins.set(word, (begins.get(word) ?? new Set()).add(title));
        continue;
      }
      // "Kari Nordmann" is somebody from outside, and "to Bergen" is a place.
      if (BEFORE.test(lead) || /^\s+\p{Lu}/u.test(title.slice(m.index + m[0].length)) || /\S\s+\p{Lu}[\p{L}’'-]*\s+$/u.test(lead)) continue;
      const t = tally.get(word) ?? { titles: new Set(), n: 0 };
      tally.set(word, { titles: t.titles.add(title), n: t.n + 1 });
    }
  }
  return [...tally]
    .map(([w, t]) => ({ w, n: t.n, titles: new Set([...t.titles, ...(begins.get(w) ?? [])]).size }))
    .filter((x) => x.titles > 1 || x.n > 2)
    .sort((a, b) => b.titles - a.titles || b.n - a.n)
    .slice(0, 6)
    .map((x) => x.w);
}
const BIRTH = new RegExp(`^(?:${BIRTHDAY})$`, 'i');
