import { describe, expect, it } from 'vitest';
import { parseXml } from '../server/xml.ts';
import { answers, C, changesIn, D, eventsIn, readCalendars, S, versionsIn } from '../src/core/caldav.ts';

const wrap = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?>\r\n<multistatus xmlns="DAV:" xmlns:c="${C}" xmlns:s="${S}">${inner}</multistatus>`;
const read = (inner: string) => answers(parseXml(wrap(inner)))!;

describe('reading XML', () => {
  it('knows names by what they stand for, not by how they are written', () => {
    const a = parseXml('<d:a xmlns:d="DAV:"><d:b x="1 &amp; 2" y=\'3\'/><b xmlns="other">t</b><c/></d:a>')!;
    expect([a.localName, a.namespaceURI]).toEqual(['a', 'DAV:']);
    expect(Array.from(a.children, (c) => [c.localName, c.namespaceURI])).toEqual([['b', 'DAV:'], ['b', 'other'], ['c', null]]);
    expect([a.children[0].getAttribute('x'), a.children[0].getAttribute('y'), a.children[0].getAttribute('z')]).toEqual(['1 & 2', '3', null]);
  });
  it('gives the text as it was meant', () => {
    expect(parseXml('<a>1 &lt; 2 &amp;amp; <!-- no --><b>x</b><![CDATA[<raw> &amp;]]>&#229;&#x1F600;&nbsp;</a>')!.textContent).toBe('1 < 2 &amp; x<raw> &amp;å😀&nbsp;');
    expect(parseXml('<a>one\r\ntwo\rthree&#13;</a>')!.textContent).toBe('one\ntwo\nthree\r');
    expect(parseXml('﻿<!DOCTYPE a><a/>')!.textContent).toBe('');
  });
  it('takes no half answers', () => {
    for (const bad of ['', 'hello', '<a>', '<a></b>', '<a/><b/>', '<a><b></a></b>', '<a>1 < 2</a>', '<a x=1/>', '<html><br></html>', '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>']) expect([bad, parseXml(bad)]).toEqual([bad, null]);
  });
  it('is quick with a large calendar', () => {
    const one = `<response><href>/1/c/x.ics</href><propstat><prop><getetag>"1"</getetag><c:calendar-data>${'BEGIN:VCALENDAR\r\nSUMMARY:a &amp; b\r\n'.repeat(30)}</c:calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
    const t = performance.now();
    expect(eventsIn(read(one.repeat(4000)).items)).toHaveLength(4000);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});

describe('what a calendar server says', () => {
  it('about its calendars', () => {
    const { list, unclear } = readCalendars(
      read(`<response><href>/1/calendars/</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>
        <response><href>https://p42.example/1/calendars/a%2Db/</href><propstat><prop><resourcetype><collection/><c:calendar/><s:shared/></resourcetype><displayname>Family &amp; co</displayname><sync-token>t1</sync-token><s:getctag>c1</s:getctag>
          <s:invite><s:organizer><s:common-name>Ada</s:common-name></s:organizer></s:invite></prop><status>HTTP/1.1 200 OK</status></propstat><propstat><prop><current-user-privilege-set/></prop><status>HTTP/1.1 404 Not Found</status></propstat></response>
        <response><href>/1/calendars/quiet/</href><status>HTTP/1.1 503 Busy</status></response>`).items,
      '/1/calendars/', () => '#123456');
    expect(list).toEqual([{ cal: { id: 'ic:/1/calendars/a-b/', name: 'Family & co', color: '#123456', source: 'icloud', url: '/1/calendars/a-b/', readOnly: false, shared: true, owner: 'Ada', order: 1 }, ctag: 'c1', token: 't1' }]);
    expect(unclear).toEqual(['/1/calendars/quiet/']);
  });
  it('about what changed, and who did it', () => {
    const { items } = read(`<response><href>/1/c/a.ics</href><propstat><prop><getetag>W/"2"</getetag><c:calendar-data>BEGIN:VCALENDAR</c:calendar-data>
        <s:updated-by><s:first-name>Ben</s:first-name><s:last-name>Berg</s:last-name><s:dtstamp>20261224T100000Z</s:dtstamp><href>mailto:ben@example.com</href></s:updated-by></prop><status>HTTP/1.1 200 OK</status></propstat></response>
      <response><href>/1/c/b.ics</href><status>HTTP/1.1 404 Not Found</status></response><response><href>/1/c/</href><status>HTTP/1.1 507 Insufficient Storage</status></response>`);
    expect(eventsIn(items)).toEqual([{ href: '/1/c/a.ics', etag: '"2"', ics: 'BEGIN:VCALENDAR', by: { name: 'Ben Berg', at: 'ben@example.com' } }]);
    expect(changesIn(items, '/1/c/')).toEqual({ changed: [['/1/c/a.ics', '"2"']], gone: ['/1/c/b.ics'], more: true });
    expect([...versionsIn(items)]).toEqual([['/1/c/a.ics', '"2"']]);
    expect(D).toBe('DAV:');
  });
});
