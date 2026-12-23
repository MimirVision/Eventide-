import { describe, expect, it } from 'vitest';
import { parseResource } from '../src/core/event.ts';
import { isMe, partyOf } from '../src/core/guests.ts';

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
