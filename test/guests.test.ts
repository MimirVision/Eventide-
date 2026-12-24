import { describe, expect, it } from 'vitest';
import { DAY_MS, toDay } from '../src/core/cal.ts';
import { answerOcc, occurrences, parseResource, setHomeZone, type Parsed } from '../src/core/event.ts';
import { find } from '../src/core/find.ts';
import { answerIn, isMe, partyOf, type Answer } from '../src/core/guests.ts';
import { merge3 } from '../src/core/merge.ts';
import { Store } from '../src/core/store.ts';
import { zoneFor } from '../src/core/tz.ts';

const me = { user: 'ada@example.com', home: '/1234567890/calendars/' };
const read = (people: string) => {
  const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:X\r\nDTSTAMP:20261220T100000Z\r\nDTSTART;TZID=Europe/Oslo:20270103T100000\r\nDTEND;TZID=Europe/Oslo:20270103T150000\r\nSUMMARY:Ski trip\r\n${people.replace(/\n/g, '\r\n')}END:VEVENT\r\nEND:VCALENDAR\r\n`;
  return parseResource('c', '/c/X.ics', ics)!.master!;
};
const names = (people: string) => read(people).people.map((p) => `${p.name || '?'}${p.organizer ? ', who invites' : ''}`);

describe('who is invited', () => {
  it('reads people the way most servers write them', () => {
    expect(names('ORGANIZER;CN=Ada:mailto:ada@example.com\nATTENDEE;CN=Ada;PARTSTAT=ACCEPTED:mailto:ada@example.com\nATTENDEE;CN=Per:mailto:per@example.com\n')).toEqual(['Ada, who invites', 'Per']);
  });
  it('and the way iCloud does, with an address of its own', () => {
    expect(names('ORGANIZER;CN=Ada;EMAIL=ada@example.com:/1234567890/principal/\nATTENDEE;CN=Ada;EMAIL=ada@example.com;ROLE=CHAIR:/1234567890/principal/\nATTENDEE;CN=Per:mailto:per@example.com\n')).toEqual(['Ada, who invites', 'Per']);
    expect(names('ORGANIZER;CN=Ada;EMAIL=ada@example.com:/aMTIzNDU2Nzg5MA/principal/\nATTENDEE;CN=Ada;EMAIL=ada@example.com:mailto:ada@example.com\nATTENDEE;CN=Per:mailto:per@example.com\n')).toEqual(['Ada, who invites', 'Per']);
  });
  it('never takes a technical address for a name', () => {
    expect(names('ORGANIZER:/aMTIzNDU2Nzg5MA/principal/\nATTENDEE;CN=Per:mailto:per@example.com\n')).toEqual(['?, who invites', 'Per']);
    expect(names('ATTENDEE:urn:uuid:0A1B\nATTENDEE:mailto:per@example.com\n')).toEqual(['?', 'per']);
  });
});

describe('who hears of a change', () => {
  const party = (people: string) => {
    const p = partyOf(read(people), me);
    return p && { guests: p.guests, host: p.host?.name ?? null };
  };
  it('nobody, without guests', () => {
    expect(party('')).toBeNull();
    expect(party('ORGANIZER;CN=Ada:mailto:ada@example.com\nATTENDEE;CN=Ada:mailto:ada@example.com\n')).toBeNull();
    expect(party('ORGANIZER;CN=Ada:/1234567890/principal/\nATTENDEE;CN=Ada:/aMTIzNDU2Nzg5MA/principal/\n')).toBeNull();
  });
  it('those I have invited', () => {
    expect(party('ORGANIZER;CN=Ada;EMAIL=ada@example.com:/1234567890/principal/\nATTENDEE;CN=Per:mailto:per@example.com\nATTENDEE;CN=Kim:mailto:kim@example.com\n')).toEqual({ guests: 2, host: null });
    expect(party('ORGANIZER:/aMTIzNDU2Nzg5MA/principal/\nATTENDEE;CN=Per:mailto:per@example.com\n')).toEqual({ guests: 1, host: null });
    expect(party('ORGANIZER;CN=Ada:MAILTO:ADA@example.com\nATTENDEE;CN=Per:mailto:per@example.com\n')).toEqual({ guests: 1, host: null });
  });
  it('whoever has invited me', () => {
    expect(party('ORGANIZER;CN=Kari:mailto:kari@example.com\nATTENDEE;CN=Kari:mailto:kari@example.com\nATTENDEE;CN=Ada:mailto:ada@example.com\n')).toEqual({ guests: 0, host: 'Kari' });
    expect(party('ORGANIZER;CN=Kari:/9876543210/principal/\nATTENDEE;CN=Ada:/1234567890/principal/\nATTENDEE;CN=Per:mailto:per@example.com\n')).toEqual({ guests: 1, host: 'Kari' });
  });
  it('the guests of whoever shares the calendar with me', () => {
    // I am not among them: a change of mine goes out in the name of the one who invited.
    expect(party('ORGANIZER;CN=Kari:mailto:kari@example.com\nATTENDEE;CN=Per:mailto:per@example.com\n')).toEqual({ guests: 1, host: null });
  });
  it('and knows me by my number, whatever the address', () => {
    const [p] = read('ATTENDEE;CN=Ada:/aMTIzNDU2Nzg5MA/principal/\n').people;
    expect(isMe(p, me)).toBe(true);
    expect(isMe(p, { user: 'ada@example.com' })).toBe(false);
    expect(isMe(p, { user: 'ada@example.com', home: '/1234/calendars/' })).toBe(false);
  });
});

describe('answering an invitation', () => {
  const zone = zoneFor('Europe/Oslo')!;
  setHomeZone('Europe/Oslo');
  const NOW = Date.UTC(2026, 11, 24, 10);
  const PEOPLE = 'ORGANIZER;CN=Kari:mailto:kari@example.com\r\nATTENDEE;CN=Kari;PARTSTAT=ACCEPTED:mailto:kari@example.com\r\nATTENDEE;CN=Ada;EMAIL=ada@example.com;PARTSTAT=NEEDS-ACTION;ROLE=REQ-PARTICIPANT;RSVP=TRUE:/aMTIzNDU2Nzg5MA/principal/\r\nATTENDEE;CN=Per;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:per@example.com\r\n';
  const file = (more = '', extra = '') =>
    `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//x//EN\r\nBEGIN:VEVENT\r\nUID:X\r\nDTSTAMP:20261220T100000Z\r\nDTSTART;TZID=Europe/Oslo:20270104T100000\r\nDTEND;TZID=Europe/Oslo:20270104T110000\r\nSUMMARY:Board meeting\r\nSEQUENCE:3\r\nX-APPLE-NEEDS-REPLY:TRUE\r\n${PEOPLE}${more}END:VEVENT\r\n${extra}END:VCALENDAR\r\n`;
  const read = (ics: string) => parseResource('c', '/c/X.ics', ics);
  const datesOf = (p: Parsed) => occurrences(p, toDay(2027, 1, 1), toDay(2027, 1, 31), zone).sort((a, b) => a.start - b.start);
  const dates = (ics: string) => datesOf(read(ics));
  const say = (ics: string, to: Answer, nth = 0, all = true) => {
    const p = read(ics);
    return answerOcc(p, datesOf(p)[nth], me, to, all, NOW)[0].ics!;
  };
  const answers = (ics: string) => dates(ics).map((o) => `${new Date(o.day * DAY_MS).getUTCDate()} ${answerIn(o.ev, me)}`);
  const lines = (ics: string) => ics.replace(/\r\n /g, '').split('\r\n');

  it('changes the one line that is mine, and what goes with it', () => {
    const [was, is] = [lines(file()), lines(say(file(), 'accepted'))];
    expect(is.filter((l) => !was.includes(l) && !/^(BEGIN|END|TZ|DTSTART|RRULE|X-LIC)/.test(l))).toEqual([
      'DTSTAMP:20261224T100000Z', 'ATTENDEE;CN=Ada;EMAIL=ada@example.com;PARTSTAT=ACCEPTED;ROLE=REQ-PARTICIPANT:/aMTIzNDU2Nzg5MA/principal/', 'TRANSP:OPAQUE', 'LAST-MODIFIED:20261224T100000Z',
    ]);
    expect(was.filter((l) => !is.includes(l))).toEqual(['DTSTAMP:20261220T100000Z', 'X-APPLE-NEEDS-REPLY:TRUE', expect.stringMatching(/^ATTENDEE;CN=Ada/)]);
    expect(is).toContain('SEQUENCE:3');
  });
  it('gives the time free again with a no', () => {
    const no = say(file(), 'declined');
    expect([answerIn(dates(no)[0].ev, me), dates(no)[0].ev.free]).toEqual(['declined', true]);
    const yes = say(no, 'tentative');
    expect([answerIn(dates(yes)[0].ev, me), dates(yes)[0].ev.free]).toEqual(['tentative', false]);
  });
  it('for one date of a series, or for all of them', () => {
    const weekly = file('RRULE:FREQ=WEEKLY;COUNT=4\r\n');
    expect(answers(say(weekly, 'accepted'))).toEqual(['4 accepted', '11 accepted', '18 accepted', '25 accepted']);
    const one = say(weekly, 'declined', 1, false);
    expect(answers(one)).toEqual(['4 waiting', '11 declined', '18 waiting', '25 waiting']);
    // A date with an answer of its own keeps it, unless it is the one that was asked.
    expect(answers(say(one, 'accepted'))).toEqual(['4 accepted', '11 declined', '18 accepted', '25 accepted']);
    expect(answers(say(one, 'accepted', 1))).toEqual(['4 accepted', '11 accepted', '18 accepted', '25 accepted']);
    expect(answers(say(one, 'accepted', 1, false))).toEqual(['4 waiting', '11 accepted', '18 waiting', '25 waiting']);
  });
  it('for a date that was moved and asks anew', () => {
    const moved = file('RRULE:FREQ=WEEKLY;COUNT=2\r\n', `BEGIN:VEVENT\r\nUID:X\r\nDTSTAMP:20261220T100000Z\r\nRECURRENCE-ID;TZID=Europe/Oslo:20270111T100000\r\nDTSTART;TZID=Europe/Oslo:20270112T100000\r\nDTEND;TZID=Europe/Oslo:20270112T110000\r\nSUMMARY:Board meeting\r\n${PEOPLE}END:VEVENT\r\n`);
    expect(answers(say(moved, 'accepted'))).toEqual(['4 accepted', '12 accepted']);
    expect(answers(say(moved, 'declined', 1, false))).toEqual(['4 waiting', '12 declined']);
  });
  it('where only single dates of a series were sent', () => {
    const date = (d: number) => `BEGIN:VEVENT\r\nUID:X\r\nDTSTAMP:20261220T100000Z\r\nRECURRENCE-ID;TZID=Europe/Oslo:202701${d}T100000\r\nDTSTART;TZID=Europe/Oslo:202701${d}T100000\r\nDTEND;TZID=Europe/Oslo:202701${d}T110000\r\nSUMMARY:Board meeting\r\n${PEOPLE}END:VEVENT\r\n`;
    const two = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${date(11)}${date(18)}END:VCALENDAR\r\n`;
    expect(answers(say(two, 'accepted', 1))).toEqual(['11 waiting', '18 accepted']);
  });
  it('is nothing for those who were not asked', () => {
    const [ev] = [dates(file())[0].ev];
    expect(answerIn(ev, { user: 'someone@example.com' })).toBeNull();
    expect(answerIn(ev, { user: 'kari@example.com' })).toBeNull();
    expect(answerIn(dates(file().replace(PEOPLE, ''))[0].ev, me)).toBeNull();
  });
  it('keeps what others have answered in the meantime', () => {
    const base = file();
    const theirs = base.replace('ATTENDEE;CN=Per;PARTSTAT=NEEDS-ACTION;RSVP=TRUE', 'ATTENDEE;CN=Per;PARTSTAT=DECLINED').replace('END:VEVENT', 'ATTENDEE;CN=Kim:mailto:kim@example.com\r\nEND:VEVENT');
    const r = merge3(base, say(base, 'accepted'), theirs);
    expect(dates(r.ics)[0].ev.people.map((p) => [p.name, p.status])).toEqual([['Kari', 'accepted'], ['Ada', 'accepted'], ['Per', 'declined'], ['Kim', 'waiting']]);
    expect(r.clash).toEqual([]);
  });
  it('and a clash is only one where both answered for the same person', () => {
    const base = file();
    const r = merge3(base, say(base, 'accepted'), say(base, 'declined'));
    expect(answers(r.ics)).toEqual(['4 accepted']);
    expect(r.clash).toContain('details');
  });
  it('is not among the days after a no, though it is still there', () => {
    const s = new Store();
    s.zone = zone;
    s.skip.value = (ev) => answerIn(ev, me) === 'declined';
    const cal = { id: 'c', name: 'Home', color: '#fff', source: 'icloud', readOnly: false, order: 0 } as never;
    s.reset([cal], [{ calId: 'c', href: '/c/X.ics', ics: say(file('RRULE:FREQ=WEEKLY;COUNT=3\r\n'), 'declined', 1, false) }]);
    expect(s.range(toDay(2027, 1, 1), toDay(2027, 1, 31)).map((o) => new Date(o.day * DAY_MS).getUTCDate())).toEqual([4, 18]);
    expect(s.day(toDay(2027, 1, 11), 'c')).toEqual([]);
    expect(s.load(toDay(2027, 1, 11))).toBe(0);
    const found = (q: string) => find(s, q, toDay(2026, 12, 24), NOW).ahead.map((o) => `${new Date(o.day * DAY_MS).getUTCDate()} ${answerIn(o.ev, me)}`);
    expect(found('board')).toEqual(['4 waiting', '11 declined', '18 waiting']);
    s.reset([cal], [{ calId: 'c', href: '/c/X.ics', ics: say(file('RRULE:FREQ=WEEKLY;COUNT=3\r\n'), 'declined') }]);
    expect(s.range(toDay(2027, 1, 1), toDay(2027, 1, 31))).toEqual([]);
    expect(found('board')).toEqual(['4 declined', '11 declined', '18 declined']);
  });
});
