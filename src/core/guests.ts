/** Who hears of it when an event changes: a calendar server writes to everybody who is invited. */
import type { CalEvent, Person } from './types.ts';

export type Answer = 'accepted' | 'tentative' | 'declined';

export interface Me {
  /** The address the account is signed in with. */
  user: string;
  /** Where its calendars are: /1234567890/calendars/ */
  home?: string;
}

/** Apple writes people as /1234567890/principal/, or with that number in base64 after an "a": /aMTIzNDU2Nzg5MA/principal/ */
function numberIn(address: string): string {
  const [, first = ''] = address.split('/');
  if (/^\d+$/.test(first)) return first;
  try {
    return /^\d{5,}/.exec(atob(first.slice(1).replace(/-/g, '+').replace(/_/g, '/')))?.[0] ?? '';
  } catch {
    return '';
  }
}

export function isMe(p: Pick<Person, 'at' | 'email'>, me: Me): boolean {
  if (p.email.toLowerCase() === me.user.toLowerCase()) return true;
  const mine = numberIn(me.home ?? '');
  return !!mine && numberIn(p.at) === mine;
}

export interface Party {
  /** How many are invited, besides me and whoever invites. */
  guests: number;
  /** Set when somebody else invited me. */
  host: Person | null;
}
/** Null when nobody else has to do with it. */
export function partyOf(ev: CalEvent, me: Me): Party | null {
  const host = ev.people.find((p) => p.organizer);
  const invited = !!host && !isMe(host, me) && ev.people.some((p) => isMe(p, me));
  const guests = ev.people.filter((p) => !p.organizer && !isMe(p, me)).length;
  return invited || guests ? { guests, host: invited ? host : null } : null;
}
/** What I have said to an invitation, which may be nothing yet. Null where nobody else has invited me. */
export function answerIn(ev: CalEvent, me: Me): Person['status'] | null {
  if (!ev.people.length || !partyOf(ev, me)?.host) return null;
  return ev.people.find((p) => !p.organizer && isMe(p, me))!.status;
}
