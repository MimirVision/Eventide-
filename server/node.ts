/** Runs Eventide on any computer: serves the built app and the gateway. `npm start`, then open the address it prints. */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { bags, bells } from './boxes.ts';
import { gateway, type Env } from './gateway.ts';
import { SECURITY } from './headers.ts';
import { fetchPublic } from './public.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const files = join(root, 'dist');
const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '127.0.0.1';

const secretFile = process.env.SECRET_FILE ?? join(root, '.data', 'session-secret');
/** Without a secret of its own, the server makes one and keeps it next to the app. */
function secret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = secretFile;
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, randomBytes(32).toString('base64url'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8').trim();
}

const { ALLOWED_USERS, CALDAV_SERVERS, ALLOW_HTTP, CHECK_EVERY, PUSH_SERVERS, ROUTE_SERVERS } = process.env;
const env: Env = { SESSION_SECRET: secret(), ALLOWED_USERS, CALDAV_SERVERS, ALLOW_HTTP, CHECK_EVERY, PUSH_SERVERS, ROUTE_SERVERS, fetchPublic };
// What notifications need, and what goes along from device to device: kept beside the secret, sealed with it.
env.bell = bells(join(dirname(secretFile), 'bell'), env);
env.bag = bags(join(dirname(secretFile), 'bag'), env);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};
const packed = new Map<string, { at: number; raw: Buffer; br: Buffer | null }>();

async function serve(path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let name = '';
  try {
    name = decodeURIComponent(path);
  } catch {
    return void res.writeHead(404).end(); // "%zz" is no address
  }
  let file = normalize(join(files, name));
  if (file !== files && !file.startsWith(files + sep)) return void res.writeHead(404).end();
  let info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    if (extname(file)) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    file = join(files, 'index.html');
    info = await stat(file).catch(() => null);
    if (!info) return void res.writeHead(500, { 'content-type': 'text/plain' }).end('The app has not been built yet. Run: npm run build');
  }
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  let hit = packed.get(file);
  if (!hit || hit.at !== info.mtimeMs) {
    const raw = await readFile(file);
    const br = /text|javascript|json|svg|manifest/.test(type) ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : null;
    packed.set(file, (hit = { at: info.mtimeMs, raw, br }));
  }
  const br = hit.br && /\bbr\b/.test(String(req.headers['accept-encoding'] ?? ''));
  res.writeHead(200, {
    ...SECURITY,
    'content-type': type,
    'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    vary: 'accept-encoding',
    ...(br ? { 'content-encoding': 'br' } : {}),
  });
  res.end(req.method === 'HEAD' ? undefined : br ? hit.br : hit.raw);
}

async function api(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Behind a proxy that adds https (Tailscale, Caddy and the like), it says so in this header.
  const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim() === 'https' ? 'https' : 'http';
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 2_100_000) return void res.writeHead(413).end();
    chunks.push(c as Buffer);
  }
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks);
  const out = await gateway(new Request(new URL(req.url ?? '/', `${proto}://${req.headers.host ?? 'localhost'}`), { method: req.method, headers, body }), env);
  const h: Record<string, string | string[]> = {};
  out.headers.forEach((v, k) => (h[k] = v));
  const set = out.headers.getSetCookie();
  if (set.length) h['set-cookie'] = set;
  res.writeHead(out.status, h);
  if (out.body) for await (const part of out.body) res.write(part);
  res.end();
}

const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  const job = path.startsWith('/api/') ? api(req, res) : req.method === 'GET' || req.method === 'HEAD' ? serve(path, req, res) : Promise.resolve(void res.writeHead(405).end());
  job.catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});
server.listen(port, host, () => {
  console.log(`\n  Eventide is running at http://${host === '0.0.0.0' ? 'localhost' : host === '127.0.0.1' ? 'localhost' : host}:${port}\n`);
});
