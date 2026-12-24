/**
 * Draws what an iPhone shows from the tap on the icon until the app is there: the first screen without a word on it (public/launch).
 * The phone takes only a picture of exactly its own size. Needs `npm run build` and Playwright. `node scripts/launch.mjs`
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Width, height, pixels to a px, and the room at the top and the bottom that the phone keeps for itself. */
const PHONES = [
  [375, 667, 2, 20, 0], // SE
  [375, 812, 3, 50, 34], // XS, 11 Pro, 12 mini, 13 mini
  [414, 896, 2, 48, 34], // XR, 11
  [414, 896, 3, 44, 34], // XS Max, 11 Pro Max
  [390, 844, 3, 47, 34], // 12, 13, 14, 16e, 17e
  [428, 926, 3, 47, 34], // 12 Pro Max, 13 Pro Max, 14 Plus
  [393, 852, 3, 59, 34], // 14 Pro, 15, 15 Pro, 16
  [430, 932, 3, 59, 34], // 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
  [402, 874, 3, 62, 34], // 16 Pro, 17, 17 Pro
  [420, 912, 3, 68, 34], // Air
  [440, 956, 3, 62, 34], // 16 Pro Max, 17 Pro Max
];

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

/** The same picture in a file a third of the size: every line is written as what differs from the one above it, where that is shorter. */
function pack(png) {
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  const bpp = { 2: 3, 6: 4 }[png[25]];
  const parts = [];
  for (let at = 8; at < png.length; ) {
    const n = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + n));
    at += n + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const line = w * bpp;
  const px = Buffer.alloc(line * h);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < h; y++) {
    const f = raw[y * (line + 1)];
    for (let i = 0; i < line; i++) {
      const o = y * line + i;
      const a = i >= bpp ? px[o - bpp] : 0;
      const b = y ? px[o - line] : 0;
      const c = y && i >= bpp ? px[o - line - bpp] : 0;
      px[o] = raw[y * (line + 1) + 1 + i] + [0, a, b, (a + b) >> 1, paeth(a, b, c)][f];
    }
  }
  const out = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const at = y * (w * 3 + 1);
    let [plain, up] = [0, 0];
    const rgb = (yy, x, k) => (yy < 0 ? 0 : px[yy * line + x * bpp + k]);
    for (let x = 0; x < w; x++)
      for (let k = 0; k < 3; k++) {
        plain += rgb(y, x, k) !== (x ? rgb(y, x - 1, k) : 0);
        up += rgb(y, x, k) !== rgb(y - 1, x, k);
      }
    const above = up <= plain;
    out[at] = above ? 2 : 1;
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) out[at + 1 + x * 3 + k] = rgb(y, x, k) - (above ? rgb(y - 1, x, k) : x ? rgb(y, x - 1, k) : 0);
  }
  const crcs = Array.from({ length: 256 }, (_, n) => Array.from({ length: 8 }).reduce((c) => (c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1), n) >>> 0);
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE((body.reduce((c, b) => crcs[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0);
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.from(png.subarray(16, 29));
  head[9] = 2;
  return Buffer.concat([png.subarray(0, 8), chunk('IHDR', head), chunk('IDAT', deflateSync(out, { level: 9, memLevel: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const browser = await chromium.launch();
mkdirSync(join(root, 'public/launch'), { recursive: true });
let total = 0;
for (const [w, h, dpr, top, bottom] of PHONES)
  for (const tone of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, colorScheme: tone, isMobile: true, hasTouch: true, locale: 'en-GB', timezoneId: 'Europe/Oslo', reducedMotion: 'reduce', serviceWorkers: 'block' });
    // A Sunday, so that the days after it go from light to deep, and the sun as high as it gets.
    await page.clock.setFixedTime(new Date('2026-06-21T12:30:00+02:00'));
    await page.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'eventide.test') return r.abort();
      try {
        const file = join(root, 'dist', u.pathname === '/' ? 'index.html' : u.pathname);
        return r.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] });
      } catch {
        return r.fulfill({ status: 404, body: '' });
      }
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom } });
    // Nothing planned on any day: the calendars of the sample are switched off.
    await page.addInitScript(() => localStorage.setItem('eventide.settings', JSON.stringify({ form: 1, welcomed: true, brief: false, sun: false, moon: false, rain: false, start: 'timeline', hidden: ['home', 'personal', 'work', 'birthdays'] })));
    await page.goto('https://eventide.test/');
    await page.waitForSelector('.band');
    await page.addStyleTag({ content: '.thead, .status-strip, .tonow, .toast, .skywords, .band > .sways ~ *, .pill > *, .add > * { visibility: hidden !important; }' });
    await page.waitForTimeout(400);
    const png = pack(await page.screenshot());
    const name = `${w}x${h}-${dpr}x${tone === 'dark' ? '-dark' : ''}.png`;
    writeFileSync(join(root, 'public/launch', name), png);
    total += png.length;
    console.log(name, `${(png.length / 1024).toFixed(0)} kB`);
    await page.close();
  }
await browser.close();
console.log(`${(total / 1024).toFixed(0)} kB in all`);
