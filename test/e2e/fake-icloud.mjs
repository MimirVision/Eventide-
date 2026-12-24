/**
 * A stand-in for iCloud's calendar server, with the habits that differ from the standard: accounts that
 * live on a second host, no version number after saving, refusals of events without an end, bare 412s
 * for a reused id, and so on. Two people, one calendar shared between them.
 */
import { createServer } from 'node:http';

const NS = 'xmlns="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:s="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/"';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function fakeICloud({ main = 5401, pod = 5402 } = {}) {
  const people = {
    'ada@example.com': { pass: 'aaaa-bbbb-cccc-dddd', id: '1001', name: 'Ada' },
    'ben@example.com': { pass: 'eeee-ffff-gggg-hhhh', id: '1002', name: 'Ben' },
  };
  const cals = []; // { slug: {1001:'home'}, name, color, files: Map(name -> {ics, etag, rev}), log: [{rev, name, gone}], rev, readOnly:Set }
  let etagN = 1000;
  const add = (o) => {
    const c = { files: new Map(), log: [], rev: 1, readOnly: new Set(), comps: ['VEVENT'], oldest: 0, ...o };
    cals.push(c);
    return c;
  };
  /** `by`: the number of whoever wrote it. */
  const save = (c, name, ics, by) => {
    c.rev++;
    const f = { ics, etag: `"m${++etagN}"`, rev: c.rev, by };
    c.files.set(name, f);
    c.log.push({ rev: c.rev, name });
    return f;
  };
  const drop = (c, name) => {
    c.rev++;
    c.files.delete(name);
    c.log.push({ rev: c.rev, name, gone: true });
  };
  const uidOf = (ics) => /^UID:(.+?)\r?$/m.exec(ics)?.[1];

  const seen = []; // every request, for the tests to look at
  /** What guests get in the post: iCloud writes to them by itself, at the moment an event is saved or deleted. */
  const mails = [];
  const post = (what, ics, me) => {
    // What a guest changes is for whoever invited: the answer, and nothing else.
    const flat = ics.replace(/\r\n[ \t]/g, '');
    const own = (l) => l.toLowerCase().includes(Object.keys(people).find((x) => people[x] === me));
    const host = /^ORGANIZER.*$/m.exec(flat)?.[0];
    const mine = [...flat.matchAll(/^ATTENDEE.*$/gm)].map((m) => m[0]).filter(own);
    if (host && !own(host) && mine.length) return void mails.push({ what: 'answer', to: [host.replace(/^.*mailto:/, '').trim()], title: /^SUMMARY:(.*?)\r?$/m.exec(ics)?.[1], says: what === 'cancelled' ? ['DECLINED'] : mine.map((l) => /PARTSTAT=([\w-]+)/.exec(l)?.[1]) });
    const to = [...ics.matchAll(/^ATTENDEE[^:]*:(?:mailto:)?(\S+)/gm)].map((m) => m[1]);
    if (to.length) mails.push({ what, to, title: /^SUMMARY:(.*?)\r?$/m.exec(ics)?.[1] });
  };
  /** Cards by whose they are: name of the file, and what is in it. */
  const cards = { 1001: new Map(), 1002: new Map() };
  const tricks = { cards: 'asks', etagOnPut: false, breakAnswer: 0, fail: [], wait: 0, absolute: true, redirectTo: null, twist: null, weak: false, alone: false, who: 'silent' }; // cards: 'asks' answers who has a birthday, 'list' only knows them one by one, 'no' lets nobody read them // who: 'silent', 'says' who changed an event, or 'refuses' to be asked // twist: (request, answer) => another body

  const find = (id, slug) => cals.find((c) => c.slug[id] === slug);
  const own = (id, c) => `/${id}/calendars/${c.slug[id]}/`;
  const wrap = (path) => (tricks.absolute ? `http://localhost:${main}${path}` : path); // names the wrong host on purpose
  const answer = (items, token) => `<?xml version="1.0" encoding="UTF-8"?><multistatus ${NS}>${items.join('')}${token ? `<sync-token>${token}</sync-token>` : ''}</multistatus>`;
  const ok = (href, prop) => `<response><href>${esc(href)}</href><propstat><prop>${prop}</prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
  const calProps = (id, c) => {
    const others = Object.keys(c.slug).filter((x) => x !== id);
    const owner = c.owner ?? id;
    const type = others.length ? (owner === id ? '<s:shared-owner/>' : '<s:shared/>') : '';
    const nameOf = (x) => Object.values(people).find((p) => p.id === x).name;
    const invite = others.length
      ? `<s:invite><s:organizer><href>/${owner}/principal/</href><s:common-name>${nameOf(owner)}</s:common-name></s:organizer>${Object.keys(c.slug).filter((x) => x !== owner).map((x) => `<s:user><href>/${x}/principal/</href><s:common-name>${nameOf(x)}</s:common-name><s:invite-accepted/><s:access><s:read-write/></s:access></s:user>`).join('')}</s:invite>`
      : '';
    const rights = c.readOnly.has(id) ? '<privilege><read/></privilege>' : '<privilege><read/></privilege><privilege><write/></privilege><privilege><bind/></privilege>';
    if (c.source) return `<resourcetype><collection/><s:subscribed/></resourcetype><displayname>${esc(c.name)}</displayname><a:calendar-color>${c.color}</a:calendar-color><s:source><href>${esc(c.source)}</href></s:source>`;
    return `<resourcetype><collection/><c:calendar/>${type}</resourcetype><displayname>${esc(c.name)}</displayname><a:calendar-color symbolic-color="custom">${c.color}</a:calendar-color><a:calendar-order>${c.order ?? 1}</a:calendar-order><s:getctag>FT=-@RU=${c.slug[id]}@S=${c.rev}</s:getctag><sync-token>HwoQEgwAA${c.rev}</sync-token><current-user-privilege-set>${rights}</current-user-privilege-set>${invite}<c:supported-calendar-component-set>${c.comps.map((x) => `<c:comp name="${x}"/>`).join('')}</c:supported-calendar-component-set>`;
  };

  function handle(host, method, path, headers, body) {
    const auth = Buffer.from((headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString();
    const me = people[auth.slice(0, auth.indexOf(':'))];
    if (!me || me.pass !== auth.slice(auth.indexOf(':') + 1)) return { status: 401, headers: { 'www-authenticate': 'Basic realm="MMCalDav"' }, body: '' };
    if (headers['if-match'] === '*') return { status: 412, body: '' };
    const parts = path.split('/').filter(Boolean).map(decodeURIComponent);

    if (host === 'main') {
      if (path === '/' && method === 'PROPFIND') return { status: 207, body: answer([ok('/principal/', `<current-user-principal><href>/${me.id}/principal/</href></current-user-principal>`)]) };
      if (path === `/${me.id}/principal/` && method === 'PROPFIND') {
        if (headers.depth !== '0') return { status: 400, body: '' };
        if (/addressbook-home-set/.test(body)) return { status: 207, body: answer([ok('/principal/', `<addressbook-home-set xmlns="urn:ietf:params:xml:ns:carddav"><href xmlns="DAV:">http://localhost:${pod}/${me.id}/carddavhome/</href></addressbook-home-set>`)]) };
        return { status: 207, body: answer([ok('/principal/', `<calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">http://localhost:${pod}/${me.id}/calendars/</href></calendar-home-set>`)]) };
      }
      return { status: 404, body: '' };
    }
    if (path === '/.well-known/carddav') return { status: 301, headers: { location: `http://localhost:${main}/` }, body: '' };
    if (parts[0] === me.id && parts[1] === 'carddavhome') {
      const base = `/${me.id}/carddavhome/`;
      const V = 'xmlns:v="urn:ietf:params:xml:ns:carddav"';
      if (tricks.cards === 'no') return { status: 401, body: '' };
      if (parts.length === 2) return method === 'PROPFIND' ? { status: 207, body: answer([ok(base, '<resourcetype><collection/></resourcetype>'), ok(`${base}card/`, `<resourcetype><collection/><v:addressbook ${V}/></resourcetype><s:getctag>${[...cards[me.id].values()].join('').length}-${cards[me.id].size}</s:getctag>`)]) } : { status: 405, body: '' };
      const card = ([n, vcf]) => ok(`${base}card/${n}`, `<getetag>"c1"</getetag><v:address-data ${V}>${esc(vcf)}</v:address-data>`);
      const all = [...cards[me.id]];
      if (method === 'PROPFIND') return { status: 207, body: answer([ok(`${base}card/`, `<resourcetype><collection/><v:addressbook ${V}/></resourcetype>`), ...all.map(([n]) => ok(`${base}card/${n}`, '<getetag>"c1"</getetag><resourcetype/>'))]) };
      if (/addressbook-query/.test(body)) return tricks.cards === 'asks' ? { status: 207, body: answer(all.filter(([, v]) => /^BDAY/m.test(v)).map(card)) } : { status: 501, body: '' };
      if (/addressbook-multiget/.test(body)) return { status: 207, body: answer([...body.matchAll(/href>([^<]+)</g)].map((m) => decodeURIComponent(m[1].split('/').pop())).flatMap((n) => (cards[me.id].has(n) ? [card([n, cards[me.id].get(n)])] : []))) };
      return { status: 405, body: '' };
    }
    if (parts[0] !== me.id || parts[1] !== 'calendars') return { status: 403, body: '' };

    if (parts.length === 2) {
      if (method !== 'PROPFIND') return { status: 405, body: '' };
      if (!/resourcetype/.test(body)) return { status: 400, body: '' };
      const mine = cals.filter((c) => c.slug[me.id]);
      return {
        status: 207,
        type: 'text/html', // not to be trusted either
        body: answer([
          ok(`/${me.id}/calendars/`, '<resourcetype><collection/></resourcetype><displayname/>'),
          ok(`/${me.id}/calendars/inbox/`, '<resourcetype><collection/><c:schedule-inbox/></resourcetype>'),
          ok(`/${me.id}/calendars/outbox/`, '<resourcetype><collection/><c:schedule-outbox/></resourcetype>'),
          ...mine.map((c) => ok(own(me.id, c), calProps(me.id, c)) .replace('</propstat>', '</propstat><propstat><prop><s:source/></prop><status>HTTP/1.1 404 Not Found</status></propstat>')),
        ]),
      };
    }

    const c = find(me.id, parts[2]);
    if (!c) return { status: 404, body: '' };
    const base = own(me.id, c);
    const hrefOf = (name) => base + encodeURIComponent(name).replace(/%40/g, '@');

    if (parts.length === 3) {
      if (method === 'PROPFIND') return { status: 207, body: answer([ok(base, `<getetag>"c${c.rev}"</getetag><resourcetype><collection/><c:calendar/></resourcetype>`), ...[...c.files].map(([n, f]) => ok(hrefOf(n), `<getetag>${esc(f.etag)}</getetag><resourcetype/>`))]) };
      if (method !== 'REPORT') return { status: 405, body: '' };
      if (/sync-collection/.test(body)) {
        const from = Number(/HwoQEgwAA(\d+)/.exec(body)?.[1] ?? NaN);
        if (!(from >= c.oldest)) return { status: 403, body: `<error ${NS}><valid-sync-token/></error>` };
        const last = new Map();
        for (const l of c.log) if (l.rev > from) last.set(l.name, l);
        return {
          status: 207,
          body: answer(
            [`<response><href>${wrap(base)}</href><propstat><prop><getetag/></prop><status>HTTP/1.1 404 Not Found</status></propstat></response>`, ...[...last.values()].map((l) => (l.gone ? `<response><href>${wrap(hrefOf(l.name))}</href><status>HTTP/1.1 404 Not Found</status></response>` : ok(wrap(hrefOf(l.name)), `<getetag>${esc(c.files.get(l.name).etag)}</getetag>`)))],
            `HwoQEgwAA${c.rev}`,
          ),
        };
      }
      if (tricks.alone && /calendar-(multiget|query)/.test(body)) return { status: 403, body: '' };
      if (/calendar-multiget/.test(body)) {
        const names = [...body.matchAll(/href>([^<]+)</g)].map((m) => decodeURIComponent(m[1].split('/').pop()));
        const asked = /updated-by/.test(body);
        if (asked && tricks.who === 'refuses') return { status: 400, body: '' };
        const who = (f) => {
          const [mail, p] = Object.entries(people).find(([, x]) => x.id === f.by) ?? [];
          return asked && p && tricks.who === 'says' ? `<s:updated-by><s:first-name>${p.name}</s:first-name><s:last-name>Berg</s:last-name><s:dtstamp>20261224T080000Z</s:dtstamp><href>mailto:${mail}</href></s:updated-by>` : '';
        };
        return { status: 207, body: answer(names.map((n) => (c.files.has(n) ? ok(hrefOf(n), `<getetag>${esc(c.files.get(n).etag)}</getetag><c:calendar-data>${n.length % 2 ? `<![CDATA[${c.files.get(n).ics}]]>` : esc(c.files.get(n).ics)}</c:calendar-data>${who(c.files.get(n))}`) : `<response><href>${esc(hrefOf(n))}</href><status>HTTP/1.1 404 Not Found</status></response>`))) };
      }
      if (/prop-filter name="UID"/.test(body)) return { status: 412, body: '' };
      if (/calendar-query/.test(body)) {
        // Rough, but enough: single events inside the range, and every series.
        const [, a, b] = /start="(\d{8})\w*" end="(\d{8})/.exec(body);
        return { status: 207, body: answer([...c.files].filter(([, f]) => /BEGIN:VEVENT[^]*RRULE/.test(f.ics) || [...f.ics.matchAll(/^DTSTART[^:]*:(\d{8})/gm)].some((m) => m[1] >= a && m[1] < b)).map(([n, f]) => ok(hrefOf(n), `<getetag>${esc(f.etag)}</getetag><c:calendar-data>${esc(f.ics)}</c:calendar-data>`))) };
      }
      return { status: 400, body: '' };
    }

    const name = parts[3];
    const f = c.files.get(name);
    if (method === 'GET') return f ? { status: 200, body: f.ics, headers: { etag: f.etag } } : { status: 404, body: '' };
    if (c.readOnly.has(me.id)) return { status: 403, body: '' };
    if (method === 'DELETE') {
      if (!f) return { status: 404, body: '' };
      if (headers['if-match'] && headers['if-match'] !== f.etag) return { status: 412, body: '' };
      drop(c, name);
      post('cancelled', f.ics, me);
      return { status: 204, body: '' };
    }
    if (method === 'PUT') {
      if (headers['if-none-match'] === '*' && f) return { status: 412, body: '' };
      if (headers['if-match'] && headers['if-match'] !== f?.etag) return { status: 412, body: '' };
      if (!/^text\/calendar/.test(headers['content-type'] ?? '')) return { status: 415, body: '' };
      const events = body.split('BEGIN:VEVENT').slice(1);
      if (!events.length || events.some((e) => !/^(DTEND|DURATION)/m.test(e))) return { status: 403, body: '' };
      const uid = uidOf(body);
      for (const other of cals.filter((x) => (x.owner ?? me.id) === (c.owner ?? me.id))) for (const [n, g] of other.files) if (uidOf(g.ics) === uid && !(other === c && n === name)) return { status: 412, body: '' };
      if ((/^TZID=|;TZID=([^:;]+)/m.exec(body)?.[1] ?? '') && !/BEGIN:VTIMEZONE/.test(body)) return { status: 403, body: '' };
      const g = save(c, name, body.replace(/END:VEVENT/, 'X-APPLE-CREATOR-TEAM-IDENTITY:0000000000\r\nEND:VEVENT'), me.id);
      post(f ? 'changed' : 'invited', body, me);
      return { status: f ? 204 : 201, headers: tricks.etagOnPut ? { etag: g.etag } : {}, body: '' };
    }
    return { status: 405, body: '' };
  }

  const serve = (host) =>
    createServer(async (req, res) => {
      let body = '';
      for await (const x of req) body += x;
      const path = req.url;
      seen.push({ host, method: req.method, path, headers: req.headers, body });
      if (tricks.wait) await new Promise((r) => setTimeout(r, tricks.wait));
      const planned = tricks.fail.findIndex((f) => (!f.method || f.method === req.method) && (!f.path || path.includes(f.path)));
      if (planned >= 0) {
        const f = tricks.fail[planned];
        if (--f.times <= 0) tricks.fail.splice(planned, 1);
        if (f.drop) return void req.socket.destroy();
        return void res.writeHead(f.status, f.headers ?? {}).end();
      }
      const out = handle(host, req.method, path, req.headers, body);
      // What packs an answer anew on the way marks its version as a weak one.
      if (tricks.weak && out.headers?.etag) out.headers = { ...out.headers, etag: `W/${out.headers.etag}` };
      out.body = tricks.twist?.({ method: req.method, path, body }, out.body) || out.body;
      if (tricks.breakAnswer > 0 && (req.method === 'PUT' || req.method === 'DELETE')) {
        tricks.breakAnswer--;
        return void req.socket.destroy(); // done, but the answer never arrives
      }
      res.writeHead(out.status, { 'content-type': out.type ?? 'text/xml; charset=UTF-8', ...out.headers }).end(out.body);
    });
  const servers = [serve('main').listen(main), serve('pod').listen(pod)];
  return { people, cals, cards, add, save, drop, seen, mails, tricks, close: () => servers.forEach((s) => { s.closeAllConnections(); s.close(); }) };
}

/** A minimal event, the way an iPhone would write it. */
export function event({ uid, title, start, end, tz = 'Europe/Oslo', more = '' }) {
  const allDay = start.length === 8;
  const zone = allDay || tz === 'UTC' ? '' : `BEGIN:VTIMEZONE\r\nTZID:Europe/Oslo\r\nBEGIN:DAYLIGHT\r\nTZOFFSETFROM:+0100\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nDTSTART:19810329T020000\r\nTZNAME:CEST\r\nTZOFFSETTO:+0200\r\nEND:DAYLIGHT\r\nBEGIN:STANDARD\r\nTZOFFSETFROM:+0200\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nDTSTART:19961027T030000\r\nTZNAME:CET\r\nTZOFFSETTO:+0100\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n`;
  const p = allDay ? ';VALUE=DATE:' : tz === 'UTC' ? ':' : `;TZID=${tz}:`;
  const z = !allDay && tz === 'UTC' ? 'Z' : '';
  return `BEGIN:VCALENDAR\r\nCALSCALE:GREGORIAN\r\nPRODID:-//Apple Inc.//iPhone OS 27.1//EN\r\nVERSION:2.0\r\n${zone}BEGIN:VEVENT\r\nCREATED:20261201T080000Z\r\nDTSTAMP:20261201T080000Z\r\nLAST-MODIFIED:20261201T080000Z\r\nSEQUENCE:0\r\nUID:${uid}\r\nDTSTART${p}${start}${z}\r\nDTEND${p}${end}${z}\r\nSUMMARY:${title}\r\n${more}END:VEVENT\r\nEND:VCALENDAR\r\n`;
}
