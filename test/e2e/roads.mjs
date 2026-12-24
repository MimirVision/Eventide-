/** Stands in for the service that knows the roads (OSRM), and writes its answers as the real one does. */
import { createServer } from 'node:http';

export async function roads(port) {
  const here = {
    url: `http://localhost:${port}`,
    /** What it was asked, with the headers that came along. */
    asked: [],
    down: false,
    /** Seconds from a place, by its latitude. A place without any lies on an island. */
    secs: {},
    usual: 1100,
    close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }),
  };
  const server = createServer((req, res) => {
    here.asked.push({ url: req.url, headers: req.headers });
    const say = (status, body) => void res.writeHead(status, { 'content-type': 'application/json; charset=UTF-8' }).end(JSON.stringify(body));
    if (here.down) return void res.writeHead(503, { 'content-type': 'text/html' }).end('<h1>Sorry</h1>');
    const points = /^\/route\/v1\/driving\/([\d.,;-]+)\?overview=false&continue_straight=false$/.exec(req.url)?.[1].split(';').map((p) => p.split(',').map(Number));
    if (!points || points.length < 2) return say(400, { message: 'URL string malformed close to position 1: "/"', code: 'InvalidUrl' });
    const time = ([, lat]) => (lat in here.secs ? here.secs[lat] : here.usual);
    if (points.some((p) => time(p) === null)) return say(400, { message: 'Impossible route between points', code: 'NoRoute' });
    const legs = points.slice(1).map((_, i) => ({ steps: [], weight: time(points[i]), summary: '', duration: time(points[i]), distance: time(points[i]) * 14 }));
    const sum = (k) => legs.reduce((n, l) => n + l[k], 0);
    say(200, { code: 'Ok', routes: [{ legs, weight_name: 'routability', weight: sum('weight'), duration: sum('duration'), distance: sum('distance') }], waypoints: points.map((location) => ({ hint: 'AAAA', location, name: 'Storgata', distance: 7.5 })) });
  });
  await new Promise((ok) => server.listen(port, ok));
  return here;
}
