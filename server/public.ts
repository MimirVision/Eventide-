/** Opens public calendar links from a computer at home, without ever reaching into the home itself. */
import { lookup } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';

/** Addresses inside a home or office, and other places a public calendar cannot be. */
export function isPrivate(ip: string): boolean {
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/i.exec(ip);
  if (v4) {
    const [a, b, c] = v4.slice(1).map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0 && c === 113);
  }
  return !/^[23][0-9a-f]{3}:/i.test(ip) || /^2001:(db8|0*):/i.test(ip) || /^2002:/i.test(ip); // only ordinary public IPv6
}

/** The address is checked at the moment of connecting, so a name cannot change its meaning in between. */
export function fetchPublic(url: string, headers: Record<string, string>): Promise<Response> {
  const u = new URL(url);
  return new Promise((ok, no) => {
    const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)(
      u,
      {
        headers,
        timeout: 25_000,
        lookup: (name, opts, cb) =>
          lookup(name, { ...opts, all: true }, (err, list) => {
            if (err) return cb(err, '', 0);
            const found = list as { address: string; family: number }[];
            const good = found.filter((x) => !isPrivate(x.address));
            if (!good.length || good.length !== found.length) return cb(new Error('private address'), '', 0);
            if (opts.all) (cb as (e: null, l: typeof good) => void)(null, good);
            else cb(null, good[0].address, good[0].family);
          }),
      },
      (res) => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(', ') : v);
        const empty = res.statusCode === 204 || res.statusCode === 304;
        ok(new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status: res.statusCode ?? 502, headers: h }));
      },
    );
    if (isIP(u.hostname)) req.destroy(new Error('numeric address'));
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', no);
    req.end();
  });
}
