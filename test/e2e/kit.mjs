/** Shared by the browser tests: starts the stand-in iCloud and the real server, and drives the app like a person would. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeICloud } from './fake-icloud.mjs';
import { postOffice } from './post-office.mjs';
import { roads } from './roads.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');

let bad = 0;
let good = 0;
/** Runs parts side by side, each with servers and people of its own, and prints them in order. */
export async function runAll(parts, { only = [], lanes = 5, ...setup } = {}) {
  const chosen = parts.filter((p) => !only.length || only.some((o) => p.name.startsWith(o)));
  // TIMES=10 repeats them, to catch what goes wrong only now and then.
  const list = Array.from({ length: Number(process.env.TIMES ?? 1) }, () => chosen.map((p) => ({ ...p }))).flat();
  const out = new Map();
  let at = 0;
  let shown = 0;
  const lane = async (n) => {
    while (at < list.length) {
      const p = list[at++];
      const lines = [];
      const check = (what, ok, extra = '') => {
        // A failed wait gives its reason as text.
        const fine = ok === true || (typeof ok !== 'string' && !!ok);
        if (fine) good++;
        else bad++;
        // CLOCK=1 says when each of them was through, to see what takes long.
        lines.push(`${process.env.CLOCK ? `${((Date.now() - t) / 1000).toFixed(1).padStart(5)} s` : ''}${fine ? '  ok  ' : ' FAIL '} ${what}${fine ? '' : `   ${typeof ok === 'string' ? ok : extra}`}`);
      };
      const t = Date.now();
      let w;
      try {
        w = await world({ main: 5400 + n * 10, pod: 5401 + n * 10, port: 8800 + n, whole: p.whole, ...setup });
        await p.run(w, check);
        check('no errors in the browser', !w.errors.length, w.errors.slice(0, 5).join(' // '));
      } catch (e) {
        check('ran to the end', false, String(e?.stack ?? e).replace(/\x1b\[\d+m/g, '').split('\n').filter((l) => !/node_modules|node:/.test(l)).slice(0, 7).join('\n        '));
        for (const [i, page] of (w?.pages ?? []).entries()) {
          await page.screenshot({ path: `${process.env.SHOTS ?? tmpdir()}/fail-${p.name.replace(/\W+/g, '-')}-${i}.png` }).catch(() => undefined);
          lines.push(`        last touched, window ${i}: ${await page.evaluate(() => window.touched?.join('  ')).catch(() => '?')}`);
        }
        if (w?.errors.length) lines.push(`        in the browser: ${w.errors.slice(0, 5).join(' // ')}`);
      }
      await w?.close();
      out.set(p, `\n${p.name}  (${((Date.now() - t) / 1000).toFixed(1)} s)\n${lines.join('\n')}`);
      while (out.has(list[shown])) console.log(out.get(list[shown++]));
    }
  };
  await Promise.all(Array.from({ length: Math.min(lanes, list.length) }, (_, n) => lane(n)));
  for (const b of Object.values(browsing)) await (await b).close();
  console.log(`\n${good} passed, ${bad} failed`);
  process.exitCode = bad ? 1 : 0;
}

const browsing = {};
/** `whole`: in the whole browser. The small one that Playwright takes by itself is quicker, and cannot show notifications. */
export async function world({ main = 5401, pod = 5402, port = 8790, servers, whole = false } = {}) {
  const cloud = fakeICloud({ main, pod });
  const post = await postOffice(port + 1000);
  const road = await roads(port + 1500);
  const tmp = mkdtempSync(join(tmpdir(), 'eventide-'));
  const env = { ...process.env, PORT: String(port), SECRET_FILE: join(tmp, 'secret'), CALDAV_SERVERS: servers ?? `http://localhost:${main},http://localhost:${pod}`, PUSH_SERVERS: post.url, ROUTE_SERVERS: road.url, CHECK_EVERY: '0.02' };
  for (const k of Object.keys(env)) if (/_proxy$/i.test(k)) delete env[k];
  let server;
  const start = () =>
    new Promise((ok, no) => {
      // The same tests can be pointed at the Cloudflare version: WORKER=1 node test/e2e/sync.mjs
      const worker = ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(port + 500), '--persist-to', join(tmp, 'state'), '--var', 'SESSION_SECRET:only-for-tests-0123456789abcdef', '--var', `CALDAV_SERVERS:${env.CALDAV_SERVERS}`, '--var', `PUSH_SERVERS:${env.PUSH_SERVERS}`, '--var', `ROUTE_SERVERS:${env.ROUTE_SERVERS}`, '--var', `CHECK_EVERY:${env.CHECK_EVERY}`, '--show-interactive-dev-session=false'];
      server = spawn('node', process.env.WORKER ? worker : [join(root, 'dist-server/node.js')], { cwd: root, env: { ...env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: ['ignore', 'pipe', process.env.WORKER ? 'pipe' : 'inherit'] });
      server.stdout.on('data', (d) => /running|Ready on/.test(String(d)) && ok());
      server.stderr?.on('data', (d) => /ERROR/i.test(String(d)) && console.log(String(d)));
      server.on('exit', (c) => c && no(new Error(`server stopped: ${c}`)));
    });
  const stop = () => new Promise((ok) => { server.once('exit', ok); server.kill(); });
  await start();
  const browser = await (browsing[whole] ??= chromium.launch(whole ? { channel: 'chromium' } : {}));
  const url = `http://localhost:${port}`;
  const errors = [];
  const pages = [];
  const contexts = [];

  /** One person's phone. */
  async function phone(name, { at = url, ...options } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Europe/Oslo', locale: 'en-GB', ...options });
    // The weather comes from elsewhere; these tests stay on this machine.
    await ctx.route(/open-meteo\.com|photon\.komoot\.io/, (r) => r.abort());
    ctx.setDefaultTimeout(6000);
    // The last things that were pressed and where they landed, for when something goes wrong.
    await ctx.addInitScript(() => {
      const list = (window.touched = []);
      const name = (e) => `${e.tagName?.toLowerCase()}.${e.className?.baseVal ?? e.className ?? ''}:${(e.getAttribute?.('aria-label') ?? e.innerText ?? '').slice(0, 18).replace(/\n/g, ' ')}`;
      for (const t of ['mousedown', 'mouseup', 'click', 'keydown'])
        addEventListener(t, (e) => { list.push(`[${Math.round(e.timeStamp)} ${t} ${e.key ?? ''}${e.target.closest ? name(e.target.closest('button,input,.layer') ?? e.target) : ''}]`); list.splice(0, list.length - 14); }, true);
    });
    contexts.push(ctx);
    const page = await ctx.newPage();
    pages.push(page);
    watch(page, name);
    // While the app starts, a picture of it stands in front. The tests want the app itself.
    for (const way of ['goto', 'reload']) {
      const go = page[way].bind(page);
      page[way] = async (...x) => {
        const r = await go(...x);
        await page.waitForFunction(() => !document.getElementById('first')?.firstChild, null, { timeout: 9000 }).catch(() => undefined);
        return r;
      };
    }
    await page.goto(at);
    return { ctx, page, name };
  }
  function watch(page, name) {
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
  }
  const close = async () => {
    for (const c of contexts) await c.close();
    await stop();
    await post.close();
    await road.close();
    cloud.close();
    rmSync(tmp, { recursive: true, force: true });
  };
  return { cloud, post, road, tmp, phone, watch, close, url, errors, pages, main, port, server: { start, stop }, browser };
}

/**
 * Stands between the app and its server, to do what lines and servers do now and then.
 * `mode`: 'pass' hands everything on, 'hang' takes requests and never answers, 'next' pretends a new version was put online.
 * `rule` looks at each request first: 'hang', 'drop', an answer of its own ({ status, headers, body }), or nothing to let it through.
 */
export async function front(port, to) {
  const f = { mode: 'pass', rule: null, seen: [], url: `http://localhost:${port}`, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }) };
  const server = createServer((req, res) => {
    f.seen.push(`${req.method} ${req.url}`);
    const own = f.rule?.(req);
    if (f.mode === 'hang' || own === 'hang') return;
    if (own === 'drop') return void req.socket.destroy();
    if (own) return void res.writeHead(own.status, own.headers).end(own.body);
    const headers = { ...req.headers, 'accept-encoding': 'identity' };
    if (f.mode === 'next') for (const h of ['if-none-match', 'if-modified-since']) delete headers[h]; // or the server says that nothing has changed
    const up = request({ port: to, host: 'localhost', path: req.url, method: req.method, headers }, (r) => {
      // Its script has another address, as that of a new version has.
      const change = f.mode === 'next' && r.statusCode === 200 && {
        '/': (t) => t.replace(/<title>.*?</, '<title>Eventide, next<').replace(/(\/assets\/index-[\w-]+\.js)"/, '$1?next"'),
        '/sw.js': (t) => t.replace(/V='eventide-\w+'/, "V='eventide-next'"),
      }[req.url];
      if (!change) return void r.pipe(res.writeHead(r.statusCode, r.headers));
      const parts = [];
      r.on('data', (d) => parts.push(d)).on('end', () => {
        const { 'content-length': _, etag: __, ...headers } = r.headers;
        res.writeHead(200, headers).end(change(Buffer.concat(parts).toString()));
      });
    });
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  await new Promise((ok) => server.listen(port, ok));
  return f;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(f, ms = 6000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await f();
    if (v) return v;
    await sleep(40);
  }
  return v;
}

const top = (page) => page.locator('.layer').last();
/** Waits until no sheet is moving: this kit is quicker than a finger, and could press and release on different things. */
export const atRest = (page) => page.waitForFunction(() => !document.getAnimations().some((x) => x.playState === 'running' && x.effect?.target?.classList?.contains('sheet')), null, { timeout: 5000 });
/** Waits until every sheet has finished leaving. */
export const calmPage = (page) => page.waitForFunction(() => !document.querySelector('.layer'), null, { timeout: 5000 });

export async function connect(page, user, pass, { welcome = true, server } = {}) {
  if (welcome) await page.getByRole('button', { name: 'Connect my calendar' }).click();
  const where = page.getByLabel('Where your calendars are');
  await where.selectOption(server ?? { index: 1 });
  await page.getByLabel('Name', { exact: true }).fill(user);
  await page.getByLabel('Password', { exact: true }).fill(pass);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
}
export const toast = (page) => page.locator('.toast').first().innerText().catch(() => '');
/** Waits for a message at the bottom of the screen; gives back what was there when it is not the right one. */
export const says = async (page, what, ms = 6000) => {
  const all = new Set();
  const ok = await until(async () => {
    const t = await toast(page);
    if (t) all.add(t.replace(/\n/g, ' '));
    return what.test(t);
  }, ms);
  return ok ? true : `heard: ${[...all].join(' / ') || 'nothing'}`;
};
/** Back to the plain view, whatever is open. */
export async function clear(page) {
  for (let i = 0; i < 6 && (await page.locator('.layer').count()); i++) {
    await page.keyboard.press('Escape');
    await sleep(60);
  }
  await calmPage(page);
}
/** Presses a button of the view that is on screen; the others sit beside it. */
export async function press(page, label) {
  const at = await page.evaluate((l) => {
    for (const b of document.querySelectorAll(`button[aria-label^="${l}"]`)) {
      const r = b.getBoundingClientRect();
      if (r.width && r.left >= 0 && r.right <= innerWidth) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
  }, label);
  await page.mouse.click(at.x, at.y);
}
export async function menu(page) {
  await clear(page);
  await press(page, 'Calendars and settings');
  await page.getByRole('dialog', { name: 'Calendars', exact: true }).waitFor();
  await atRest(page);
}
/** The state of the connection as the menu words it. */
export async function line(page) {
  await menu(page);
  const t = await page.locator('.syncline em').first().innerText();
  await page.keyboard.press('Escape');
  await calmPage(page);
  return t;
}
/** Presses "check now" and waits for it to finish. */
export async function syncNow(page) {
  await menu(page);
  await page.getByRole('button', { name: 'Check iCloud now' }).click();
  await until(async () => !(await page.locator('.syncline .spin').count()), 10_000);
  await page.keyboard.press('Escape');
  await calmPage(page);
}
export async function quick(page, text) {
  await clear(page);
  await page.keyboard.press('n');
  await page.getByLabel('Describe it').fill(text);
  await page.keyboard.press('Enter');
  await calmPage(page);
}
/** Names of everything the search finds. */
export async function found(page, text) {
  await clear(page);
  await page.keyboard.press('/');
  await page.getByRole('searchbox').fill(text);
  await sleep(80);
  const all = await page.locator('.found .fbody').allInnerTexts();
  await page.keyboard.press('Escape');
  await calmPage(page);
  return all.map((x) => x.replace(/\s*\n\s*/g, ' | '));
}
export async function open(page, title) {
  await clear(page);
  await page.keyboard.press('/');
  await page.getByRole('searchbox').fill(title);
  await page.locator('.found button', { hasText: title }).first().click();
  await page.getByRole('dialog', { name: title }).waitFor();
  await atRest(page);
}
/** Changes fields through the editor. `scope` answers the question for repeating events. */
export async function edit(page, title, fields, scope) {
  await open(page, title);
  await top(page).getByRole('button', { name: 'Edit' }).click();
  const form = page.locator('.layer.editor');
  await form.waitFor();
  await atRest(page);
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'Calendar') await form.getByRole('radio', { name: v }).click();
    else await form.getByLabel(k, { exact: true }).fill(v);
  }
  await form.getByRole('button', { name: 'Save' }).click();
  if (scope) await page.getByRole('button', { name: scope }).click();
  await sleep(350);
  await page.keyboard.press('Escape');
  await calmPage(page);
}
export async function remove(page, title, scope) {
  await open(page, title);
  await top(page).getByRole('button', { name: 'Delete' }).click();
  if (scope) await page.getByRole('button', { name: scope }).click();
  await sleep(350);
  await page.keyboard.press('Escape');
  await calmPage(page);
}
export const stored = (page, name) =>
  page.evaluate(
    (s) =>
      new Promise((ok) => {
        const r = indexedDB.open('eventide', 1);
        r.onsuccess = () => {
          const q = r.result.transaction(s).objectStore(s).getAll();
          q.onsuccess = () => { r.result.close(); ok(q.result); };
        };
      }),
    name,
  );
const pad = (n) => String(n).padStart(2, '0');
/** A date some days from now, the way calendar files write it. */
export function ymd(days) {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}
