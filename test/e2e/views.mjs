/** Fingers, keys and speed, on the sample calendar. Run with: npm run test:views (needs Playwright). Names of parts run only those. */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { NB } = await import('../../src/core/nb.ts');
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const page0 = pathToFileURL(join(root, 'dist-preview/index.html')).href;
const NOW = '2026-12-22T10:35:00Z';
// Days are counted from 1970: 20809 is that Tuesday.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let good = 0;
let bad = 0;
const parts = [];
const part = (name, run, options = {}) => parts.push({ name, run, options });

/** Real touches, sent to the browser's own input queue, so scrolling behaves as under a finger. */
async function fingers(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
  const drag = async (from, to, { ms = 160, hold = 0, steps = 10, rest = 0, lift = true } = {}) => {
    await send('touchStart', [from]);
    if (hold) await sleep(hold);
    for (let i = 1; i <= steps; i++) {
      await send('touchMove', [[from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]]);
      await sleep(ms / steps);
    }
    if (rest) await sleep(rest);
    if (lift) await send('touchEnd', []);
  };
  /** Quick, and at its own pace however busy the page is: nothing here waits for an answer. */
  const flick = async (from, to, ms = 56) => {
    const start = performance.now();
    const sent = [send('touchStart', [from])];
    const n = Math.round(ms / 8);
    for (let i = 1; i <= n; i++) {
      while (performance.now() - start < i * 8) await new Promise(setImmediate);
      sent.push(send('touchMove', [[from[0] + ((to[0] - from[0]) * i) / n, from[1] + ((to[1] - from[1]) * i) / n]]));
    }
    await Promise.all([...sent, send('touchEnd', [])]);
  };
  const pinch = async ([x, y], a, b, { steps = 12, up = true } = {}) => {
    await send('touchStart', [[x, y - a / 2]]);
    await send('touchStart', [[x, y - a / 2], [x, y + a / 2]]);
    for (let i = 1; i <= steps; i++) {
      const g = a + ((b - a) * i) / steps;
      await send('touchMove', [[x, y - g / 2], [x, y + g / 2]]);
      await sleep(16);
    }
    if (up) await send('touchEnd', []);
  };
  const hold = async (p, ms = 520) => {
    await send('touchStart', [p]);
    await sleep(ms);
    await send('touchEnd', []);
  };
  return { send, drag, flick, pinch, hold };
}
const middle = async (loc) => {
  const b = await loc.boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
};
/** A phone opens a week on the cards. These have chosen the hours before. */
const HOURS = { stored: { form: 1, week: 'hours' } };
/** Waits until whatever is scrolling has come to rest. */
const still = (page, selector, pause = 60) =>
  page.locator(selector).first().evaluate(
    (e, pause) =>
      new Promise((ok) => {
        let last = '';
        let since = performance.now();
        const look = () => {
          const at = `${e.scrollLeft}:${e.scrollTop}`;
          if (at !== last) [last, since] = [at, performance.now()];
          if (performance.now() - since > pause) ok();
          else requestAnimationFrame(look);
        };
        look();
      }),
    pause,
  );
const dock = (page) => page.locator('.pill button.on').innerText();
/** Whether the way back to today is offered. */
const away = async (page) => !!(await page.locator('.tonow.on').count());
const says = (page) => page.locator('.toast').first().innerText().catch(() => '');
const until = async (f, ms = 4000) => {
  const end = Date.now() + ms;
  let v;
  do {
    v = await f();
    if (v) return v;
    await sleep(40);
  } while (Date.now() < end);
  return v;
};

// ---------------------------------------------------------------- the four views

part('swiping between the views', async ({ page, f, check }) => {
  check('starts on the days', (await dock(page)) === 'Days');
  await f.drag([330, 500], [60, 505]);
  check('left goes to the week', await until(async () => (await dock(page)) === 'Week'));
  await sleep(500);
  await f.drag([60, 60], [370, 64], { ms: 120 });
  check('right goes back', await until(async () => (await dock(page)) === 'Days'), await dock(page));
  await sleep(500);
  await f.drag([60, 500], [340, 504]);
  check('and on to the month', await until(async () => (await dock(page)) === 'Month'), await dock(page));
});

part('a month and a year aside', async ({ page, f, check }) => {
  await page.keyboard.press('m');
  await until(async () => (await dock(page)) === 'Month');
  await sleep(600);
  await f.drag([60, 420], [340, 424]);
  check('right on a month goes to the year', await until(async () => (await dock(page)) === 'Year'), await dock(page));
  await sleep(500);
  await f.drag([330, 420], [60, 424]);
  check('left on a year comes back', await until(async () => (await dock(page)) === 'Month'), await dock(page));
  await sleep(500);
  await f.drag([330, 420], [60, 424]);
  check('and on to the days', await until(async () => (await dock(page)) === 'Days'), await dock(page));
});

part('quick flicks in a row', async ({ page, f, check }) => {
  for (const [key, name, pages, from, to] of [
    ['w', 'week', '.week .pages', [300, 420], [90, 424]],
    ['m', 'month', '.month .pages', [200, 480], [200, 250]],
    ['y', 'year', '.year .pages', [200, 480], [200, 250]],
    ['d', 'day', '.dayroom .pages', [300, 420], [90, 424]],
  ]) {
    await page.keyboard.press(key);
    await page.locator(pages).waitFor();
    await sleep(900);
    const at = () => page.locator(pages).evaluate((e) => Math.round(e.scrollLeft / e.clientWidth + e.scrollTop / e.clientHeight));
    const seen = [await at()];
    for (const way of [1, 1, 1, -1, -1, -1]) {
      await (way > 0 ? f.flick(from, to) : f.flick(to, from));
      await sleep(620);
      seen.push(await at());
    }
    check(`each turns one ${name}`, seen.every((x, i) => !i || x - seen[i - 1] === (i < 4 ? 1 : -1)), seen.map((x) => x - seen[0]).join(' '));
  }
});

part('the views agree on the day', async ({ page, f, check }) => {
  const list = () => page.evaluate(() => [...document.querySelectorAll('.timeline [data-day]')].find((e) => e.getBoundingClientRect().bottom > 90)?.dataset.day);
  const title = (v) => page.locator(v === 'timeline' ? '.thead .head-title' : `.${v} .head-title`).innerText().then((t) => t.replace(/\s+/g, ' ').trim());
  await page.keyboard.press('m');
  await sleep(700);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('ArrowRight');
    await sleep(500);
  }
  await page.locator('.month .page:not([inert]) [data-day="20890"]').click();
  await sleep(400);
  // The list is there before the finger has let go.
  await f.drag([330, 430], [150, 434], { lift: false });
  check('swiped in, the list is on the day chosen in the month', (await list()) === '20890' && /March/.test(await title('timeline')), `${await list()} ${await title('timeline')}`);
  await f.send('touchMove', [[60, 434]]);
  await f.send('touchEnd', []);
  await until(async () => (await dock(page)) === 'Days');
  check('and offers the way back to today', await until(() => away(page)));
  await sleep(500);
  check('and stays on it', (await list()) === '20890', await list());
  await f.drag([330, 430], [50, 434]);
  await sleep(900);
  check('the week goes along', /Week 10/.test(await title('week')), await title('week'));
  await page.locator('.dock button', { hasText: 'Year' }).click();
  await sleep(1100);
  await page.locator('.year .page:not([inert]) .ridge').nth(7).click();
  await sleep(1200);
  check('a month from the year', /August/.test(await title('month')), await title('month'));
  await page.locator('.dock button', { hasText: 'Days' }).click();
  await sleep(1100);
  check('is where the list is, too', /August/.test(await title('timeline')), await title('timeline'));
  await page.locator('.tonow').click();
  await sleep(1300);
  check('Today leads back', (await list()) === '20809' && /December/.test(await title('timeline')), `${await list()} ${await title('timeline')}`);
  await page.locator('.dock button', { hasText: 'Month' }).click();
  await sleep(1000);
  check('for all of them', /December/.test(await title('month')), await title('month'));
});

part('interrupted between two views', async ({ page, f, check }) => {
  const at = () => page.locator('.pager').evaluate((e) => e.scrollLeft / e.clientWidth);
  // More than halfway to the month, then rest: nothing may move away from under the finger.
  await f.drag([60, 500], [330, 502], { lift: false });
  const a = await at();
  await sleep(700);
  const b = await at();
  check('it stays under a finger that rests', a < 1.5 && Math.abs(a - b) < 0.03, `${a.toFixed(3)} -> ${b.toFixed(3)}`);
  await f.send('touchEnd', []);
  check('and arrives when that lifts', await until(async () => (await dock(page)) === 'Month' && Math.abs((await at()) - 1) < 0.01), `${await at()}`);
  await sleep(500);
  let worst = 0;
  for (let i = 0; i < 4; i++) {
    await f.drag([330, 420], [200, 424], { ms: 90 });
    await sleep(i * 45);
    await page.keyboard.press('Tab');
    await sleep(1300);
    const p = await at();
    worst = Math.max(worst, Math.abs(p - Math.round(p)));
    await page.keyboard.press('m');
    await sleep(600);
  }
  check('it arrives even when the focus moves on meanwhile', worst < 0.004, String(worst));
});

part('scrolling the days', async ({ page, f, check }) => {
  const title = () => page.locator('.timeline .head-title').innerText();
  for (let i = 0; i < 4; i++) await f.drag([200, 700], [200, 120], { ms: 90 });
  await sleep(900);
  check('the month in the header follows', /January/.test(await title()), await title());
  check('the way back is offered, and the tab keeps its name', (await away(page)) && (await dock(page)) === 'Days', await dock(page));
  // Looks at the list after each picture on the way there.
  await page.evaluate(() => {
    const seen = (window.seen = { pictures: 0, empty: 0, bare: 0 });
    const look = () => {
      seen.pictures++;
      const under = (y) => document.elementsFromPoint(200, y).some((e) => e.closest('[data-day], .skypanel'));
      if (!under(300) || !under(500)) seen.empty++;
      const head = document.querySelector('.timeline .thead');
      const [day] = document.elementsFromPoint(200, 40).map((e) => e.closest('[data-day]')).filter(Boolean);
      if (day && getComputedStyle(head.firstElementChild).opacity !== '1') seen.bare++;
      if (seen.pictures < 60) requestAnimationFrame(() => setTimeout(look));
    };
    look();
  });
  await page.locator('.tonow').click();
  await sleep(1000);
  check('and brings today back', !(await away(page)) && /December/.test(await title()));
  const seen = await page.evaluate(() => window.seen);
  check('without an empty picture on the way, or days behind the heading', seen.pictures > 20 && !seen.empty && !seen.bare, JSON.stringify(seen));
  await page.locator('.dock button').nth(1).click();
  await sleep(700);
  const chosen = await page.locator('.month .page:not([inert]) .cell[aria-pressed="true"]').evaluateAll((l) => l.map((e) => e.dataset.day).join());
  check('today is the day the other views know about, not one that was passed', chosen === '20809', chosen);
  await page.locator('.dock button').nth(2).click();
  await sleep(700);
  for (let i = 0; i < 3; i++) await f.drag([200, 160], [200, 720], { ms: 90 });
  await sleep(700);
  check('the past is above', await away(page));
  await page.locator('.pill button.on').click();
  await sleep(1000);
  check('one more tap on the tab leads back as well', !(await away(page)) && /December/.test(await title()), await title());
});

part('opening a day and pulling it away', async ({ page, f, check }) => {
  const band = await page.locator('.timeline [data-day="20810"]').boundingBox();
  await page.touchscreen.tap(40, band.y + 45);
  const room = page.locator('.dayroom');
  await room.waitFor();
  await sleep(800);
  check('tomorrow is open', /23 December/.test(await room.getAttribute('aria-label')), await room.getAttribute('aria-label'));
  await f.drag([340, 420], [40, 424]);
  check('a swipe turns to the next day', await until(async () => /24 December/.test(await room.getAttribute('aria-label'))));
  await sleep(500);
  await f.drag([40, 420], [350, 424]);
  await sleep(500);
  await f.drag([40, 420], [350, 424]);
  check('and back again', await until(async () => /22 December/.test(await room.getAttribute('aria-label'))), await room.getAttribute('aria-label'));
  await sleep(500);
  await f.drag([200, 200], [205, 300], { ms: 200, rest: 60 });
  await sleep(600);
  check('a short pull springs back', (await room.count()) === 1);
  await f.drag([200, 200], [205, 560], { ms: 200 });
  check('a long pull closes it', await until(async () => (await room.count()) === 0));
  check('the days are there again', (await dock(page)) === 'Days');
});

// ---------------------------------------------------------------- holding and dragging

part('holding an event', async ({ page, f, check }) => {
  const row = page.locator('.timeline [data-occ]', { hasText: 'Lunch with Maya' }).first();
  await f.hold(await middle(row));
  const m = page.locator('.menu, [role=menu]').first();
  await m.waitFor();
  const t = await m.innerText();
  check('opens its menu', /Edit/.test(t) && /Delete/.test(t) && /(Copy|Duplicate)/.test(t), t.replace(/\n/g, ' / '));
  check('without opening the event', (await page.locator('.layer').count()) === 0);
  await page.touchscreen.tap(20, 830);
  check('a tap outside closes it', await until(async () => !(await page.locator('[role=menu]').count())));
});

part('dragging an event to another day', async ({ page, f, check }) => {
  const row = page.locator('.timeline [data-day="20809"] [data-occ]', { hasText: 'Lunch with Maya' }).first();
  const to = page.locator('.timeline [data-day="20811"]').first();
  const a = await middle(row);
  const b = await middle(to);
  await f.drag(a, b, { hold: 480, ms: 500, steps: 24, rest: 150 });
  check('moves it', await until(async () => (await page.locator('.timeline [data-day="20811"] [data-occ]', { hasText: 'Lunch with Maya' }).count()) === 1));
  check('says so', /Lunch with Maya moved to Thursday/.test(await says(page)), await says(page));
  check('it is gone from today', (await page.locator('.timeline [data-day="20809"] [data-occ]', { hasText: 'Lunch with Maya' }).count()) === 0);
  await page.locator('.toast button').click();
  check('undo brings it back', await until(async () => (await page.locator('.timeline [data-day="20809"] [data-occ]', { hasText: 'Lunch with Maya' }).count()) === 1));
  await sleep(300);
  // Held at the lower edge the list moves on, for as long as it takes: past the days that were on the screen, and past today leaving the page.
  const c = await middle(row);
  await f.drag(c, [c[0], 764], { hold: 480, ms: 300, steps: 16, lift: false });
  const far = () => page.locator('.timeline .drop').first().getAttribute('data-day').then(Number, () => 0);
  check('held at the edge, the list scrolls on', await until(async () => (await far()) > 20816, 9000), String((await far()) - 20809));
  await f.send('touchMove', [[c[0], 560]]);
  await sleep(200);
  const day = await far();
  await f.send('touchEnd', []);
  check('and it lands on the far day', await until(async () => /Lunch with Maya moved to/.test(await says(page))) && day > 20813 && (await until(async () => (await page.locator(`.timeline [data-day="${day}"] [data-occ]`, { hasText: 'Lunch with Maya' }).count()) === 1)), `${day - 20809} ${await says(page)}`);
  await page.locator('.toast button').click();
  await page.keyboard.press('t');
  await until(async () => (await page.locator('.timeline [data-day="20809"] [data-occ]', { hasText: 'Lunch with Maya' }).count()) === 1);
  await sleep(1000);
  // Yesterday lies above the sky. The way there leads over it, where there is no day.
  const d = await middle(row);
  await f.drag(d, [d[0], 60], { hold: 480, ms: 300, steps: 16, lift: false });
  check('held over the sky, the days before come down', await until(async () => (await page.locator('.timeline .drop').count()) && (await far()) < 20809, 7000), String((await page.locator('.timeline .drop').count()) && (await far()) - 20809));
  const before = await far();
  await f.send('touchEnd', []);
  check('and take it', await until(async () => (await page.locator(`.timeline [data-day="${before}"] [data-occ]`, { hasText: 'Lunch with Maya' }).count()) === 1), `${before - 20809} ${await says(page)}`);
});

part('days stay in place while others come and go', async ({ page, check }) => {
  const kept = await page.evaluate(async () => {
    const el = document.querySelector('.timeline .scroller');
    const day = (d) => document.querySelector(`.timeline [data-day="${d}"]`);
    const seen = [20811, 20812, 20813].map(day);
    const first = document.querySelector('.timeline .band').dataset.day;
    for (let i = 0; i < 26; i++) {
      el.scrollTop += 16;
      await new Promise(requestAnimationFrame);
    }
    await new Promise((r) => setTimeout(r, 120));
    return { shifted: document.querySelector('.timeline .band').dataset.day !== first, same: seen.every((e, i) => e && e === day(20811 + i)) };
  });
  check('the days in the page have changed', kept.shifted);
  check('the ones that stay are not drawn anew', kept.same);
});

part('carrying an event across a view', async ({ page, f, check }) => {
  await page.keyboard.press('m');
  await until(async () => (await dock(page)) === 'Month');
  await sleep(700);
  const day = (d) => page.locator(`.month .page:not([inert]) [data-day="${d}"]`).first();
  await f.drag(await middle(page.locator('.panel li', { hasText: 'Lunch with' }).first()), await middle(day(20812)), { hold: 480, ms: 500, steps: 24, rest: 150 });
  check('from the foot of the month up to a day', await until(async () => /Lunch with Maya moved to Friday/.test(await says(page))), await says(page));
  await page.locator('.toast button').click();
  await page.keyboard.press('w');
  await sleep(900);
  await page.locator('.week [role=radio]', { hasText: 'Cards' }).tap();
  await sleep(700);
  const card = (d) => page.locator(`.week .page:not([inert]) .wcard[data-day="${d}"]`).first();
  await f.drag(await middle(card(20809).locator('li', { hasText: 'Lunch with' }).first()), await middle(card(20810)), { hold: 480, ms: 500, steps: 24, rest: 150 });
  check('from card to card', await until(async () => /Lunch with Maya moved to Wednesday/.test(await says(page))), await says(page));
  await page.locator('.toast button').click();
  await sleep(300);
  await page.locator('.week .page:not([inert]) .wcard[data-day="20809"] header button').first().tap();
  await page.locator('.dayroom .page:not([inert]) .dcard').first().waitFor();
  await sleep(900);
  const lunch = page.locator('.dayroom .page:not([inert]) .dcard', { hasText: 'Lunch with' }).first();
  await f.drag(await middle(lunch), await middle(page.locator('.strip7 [data-day="20813"]')), { hold: 480, ms: 500, steps: 24, rest: 150 });
  check('from the page of a day to another in the week above', await until(async () => /Lunch with Maya moved to Saturday/.test(await says(page))), await says(page));
  await page.locator('.toast button').click();
  check('and Undo brings it back', await until(async () => (await lunch.count()) === 1));
  await sleep(300);
  await f.hold(await middle(lunch));
  await page.locator('[role=menu]').waitFor();
  check('a hold without moving still opens the menu', (await page.locator('.layer').count()) === 0);
});

part('the whole days of a week', async ({ page, f, check }) => {
  await page.keyboard.press('w');
  await sleep(1300);
  const bar = (t) => page.locator('.week .page:not([inert]) .abar', { hasText: t });
  const head = (d) => page.locator(`.week .page:not([inert]) .wday[data-day="${d}"]`);
  const parcel = await middle(bar('Return').first());
  await f.hold(parcel);
  check('holding one opens its menu', await until(async () => /Return the parcel/.test(await page.locator('.menu').innerText().catch(() => ''))));
  await page.keyboard.press('Escape');
  await sleep(300);
  // Wednesday's to-do goes to Friday, along the row of whole days.
  const [x] = await middle(head(20812));
  await f.drag(parcel, [x, parcel[1]], { hold: 480, ms: 260, steps: 16, rest: 120 });
  check('and it can be carried along', await until(async () => /Return the parcel moved to Friday 25 Dec/.test(await says(page))), await says(page));
  await page.locator('.toast button').click();
  await sleep(400);
  // Down into the hours it stays a whole day.
  await f.drag(await middle(bar('Return').first()), [x, 520], { hold: 480, ms: 260, steps: 16, rest: 120 });
  check('also over the hours', await until(async () => /Return the parcel moved to Friday 25 Dec/.test(await says(page))), await says(page));
  await page.locator('.toast button').click();
  await sleep(400);
  // Something with a time, dropped on the name of a day, keeps its time.
  const lunch = page.locator('.week .page:not([inert]) .blk', { hasText: 'Lunch' }).first();
  await f.drag(await middle(lunch), [x, 150], { hold: 480, ms: 300, steps: 16, rest: 120 });
  check('an event goes up to a day and keeps its hour', (await until(async () => /Lunch with Maya moved to Friday 25 Dec/.test(await says(page)))) && /12:15/.test(await lunch.getAttribute('aria-label')), `${await says(page)} ${await lunch.getAttribute('aria-label')}`);
  await f.hold([x, 150]);
  check('holding the name of a day adds something to it', await until(async () => /Fri 25 Dec|25 Dec/.test(await page.locator('.quick').innerText().catch(() => ''))), await page.locator('.quick').innerText().catch(() => ''));
}, HOURS);

part('carrying an event to another week', async ({ page, f, check }) => {
  await page.keyboard.press('w');
  await sleep(1300);
  const week = () => page.locator('.week .head-title').innerText().then((t) => Number(/Week (\d+)/.exec(t)?.[1]));
  const lunch = (rest = '') => page.locator(`.week .page:not([inert]) ${rest} .blk`, { hasText: 'Lunch' }).first();
  const a = await middle(lunch('[data-day="20809"]'));
  // Resting where it was picked up turns nothing, however long.
  await f.drag(a, [a[0] + 20, a[1]], { hold: 480, ms: 100, rest: 900, lift: false });
  check('it stays in its week while it is only moved about', (await week()) === 52);
  const go = async (x, y, steps = 12) => {
    for (let i = 1; i <= steps; i++) {
      await f.send('touchMove', [[a[0] + 20 + ((x - a[0] - 20) * i) / steps, a[1] + ((y - a[1]) * i) / steps]]);
      await sleep(14);
    }
  };
  await go(388, a[1]);
  check('held at the side, the next week comes', await until(async () => (await week()) === 53, 2500), String(await week()));
  check('and the one after it', await until(async () => (await week()) === 1, 2500), String(await week()));
  // Longer than any page stays by itself: the finger still has to be heard.
  check('and one more', await until(async () => (await week()) === 2, 2500), String(await week()));
  await f.send('touchMove', [[300, a[1]]]);
  await sleep(1000);
  check('away from the side it stops', (await week()) <= 3, String(await week()));
  const cols = page.locator('.week .page:not([inert]) .hcol');
  const [x] = await middle(cols.nth(2));
  await f.send('touchMove', [[x, a[1]]]);
  await sleep(120);
  const day = Number(await cols.nth(2).getAttribute('data-day'));
  await f.send('touchEnd', []);
  check('it lands on the day of that week', (await until(async () => (await lunch(`[data-day="${day}"]`).count()) === 1)) && /Lunch with Maya moved to Wednesday/.test(await says(page)), `${day - 20809} ${await says(page)}`);
  check('nothing is left of the way there', (await page.locator('.ghost, .blk.hover, .drop, .lifted').count()) === 0 && (await page.locator('.week .page').count()) === 3, String(await page.locator('.week .page').count()));
  await page.locator('.toast button').click();
  await page.keyboard.press('t');
  await sleep(1300);
  check('undo puts it back', await until(async () => (await lunch('[data-day="20809"]').count()) === 1));

  await page.keyboard.press('m');
  await sleep(1300);
  const row = await middle(page.locator('.panel [data-occ]', { hasText: 'Lunch' }).first());
  await f.drag(row, [389, 420], { hold: 480, ms: 220, steps: 14, lift: false });
  const month = () => page.locator('.month .head-title').innerText();
  check('the month turns the same way', await until(async () => /January/.test(await month()), 2500), await month());
  const cell = page.locator('.month .page:not([inert]) [data-day="20839"]');
  await f.send('touchMove', [await middle(cell)]);
  await sleep(700);
  await f.send('touchMove', [await middle(cell)]);
  await sleep(100);
  await f.send('touchEnd', []);
  check('and takes the event', await until(async () => /Lunch with Maya moved to Thursday 21 Jan/.test(await says(page))), await says(page));
}, HOURS);

part('holding an empty day', async ({ page, f, check }) => {
  const box = await page.locator('.timeline [data-day="20811"]').boundingBox();
  await f.hold([40, box.y + 45]);
  const quick = page.getByLabel('Describe it');
  await quick.waitFor();
  check('starts something new on that day', /24/.test(await page.locator('.layer').last().innerText()), await page.locator('.layer').last().innerText());
});

part('the week by hand', async ({ page, f, check }) => {
  await page.keyboard.press('w');
  await sleep(900);
  const grid = page.locator('.page:not([inert]) .hgrid');
  const g = await grid.boundingBox();
  const col = (i) => g.x + 29 + ((g.width - 29) / 7) * (i + 0.5);
  // A quarter of an hour is 12 px high here. Close is good enough for a finger, further away is not.
  const short = await page.locator('.page:not([inert]) .blk', { hasText: 'Stand-up' }).first().boundingBox();
  const beside = async (dy) => {
    await f.hold([short.x + short.width / 2, short.y + dy], 40);
    await sleep(700);
    const n = await page.getByRole('dialog', { name: 'Stand-up' }).count();
    if (await page.locator('.layer').count()) await page.keyboard.press('Escape');
    await until(async () => !(await page.locator('.layer').count()));
    return n;
  };
  check('a short event is as good as hit just above it', short.height < 16 && (await beside(-10)) === 1);
  check('but not from far above', (await beside(-30)) === 0);
  const lunch = page.locator('.page:not([inert]) .blk', { hasText: 'Lunch with' }).first();
  const a = await middle(lunch);
  const before = await lunch.getAttribute('aria-label');
  await f.drag(a, [col(4), a[1] + 52], { hold: 460, ms: 500, steps: 24, rest: 150 });
  check('hold and drag moves day and time', await until(async () => /moved to Friday/.test(await says(page))), await says(page));
  const after = await page.locator('.page:not([inert]) .blk', { hasText: 'Lunch with' }).first().getAttribute('aria-label');
  check('an hour later', before !== after && /13:15/.test(after), `${before} -> ${after}`);
  // An empty place: hold, draw downwards, let go.
  const top = (await page.locator('.page:not([inert]) .vscroll').boundingBox()).y;
  await f.drag([col(3), top + 170], [col(3), top + 170 + 78], { hold: 460, ms: 400, steps: 16, rest: 100 });
  await page.getByLabel('Describe it').waitFor();
  await sleep(300);
  const text = await page.locator('.layer').last().innerText();
  check('drawing a time starts an event there', /24/.test(text), text.replace(/\n/g, ' / '));
  await page.keyboard.press('Escape');
  await sleep(500);
  // Scrolling still scrolls.
  const s = () => page.locator('.page:not([inert]) .vscroll').evaluate((e) => e.scrollTop);
  const s0 = await s();
  await f.drag([col(2), 560], [col(2), 360], { ms: 140 });
  await sleep(500);
  check('a plain swipe scrolls the hours', Math.abs((await s()) - s0) > 80, `${s0} -> ${await s()}`);
}, HOURS);

part('pinching the hours', async ({ page, f, check }) => {
  await page.keyboard.press('w');
  await sleep(900);
  const px = () => page.locator('.page:not([inert]) .hgrid').evaluate((e) => parseFloat(getComputedStyle(e).getPropertyValue('--px')));
  const hourAt = (y) => page.locator('.page:not([inert]) .hgrid').evaluate((e, yy) => (yy - e.getBoundingClientRect().top) / parseFloat(getComputedStyle(e).getPropertyValue('--px')), y);
  const p0 = await px();
  const h0 = await hourAt(480);
  await f.pinch([200, 480], 90, 160);
  await sleep(200);
  const p1 = await px();
  const h1 = await hourAt(480);
  check('apart makes them taller', p1 > p0 * 1.5, `${p0} -> ${p1}`);
  check('the hour under the fingers stays put', Math.abs(h1 - h0) < 0.35, `${h0.toFixed(2)} -> ${h1.toFixed(2)}`);
  check('nothing was opened or moved by it', (await page.locator('.layer, [role=menu]').count()) === 0 && !(await says(page)), await says(page));
  await f.pinch([200, 480], 220, 70);
  await sleep(200);
  check('together makes them shorter', (await px()) < p1 * 0.6, `${p1} -> ${await px()}`);
  const zoom = await page.evaluate(() => visualViewport.scale);
  check('the page itself never zooms', zoom === 1, String(zoom));
  await page.reload();
}, HOURS);

part('the month by hand', async ({ page, f, check }) => {
  await page.keyboard.press('m');
  await sleep(900);
  const title = () => page.locator('.month .head-title').innerText();
  await f.drag([200, 480], [204, 180], { ms: 110 });
  check('a swipe up goes to the next month', await until(async () => /January/.test(await title())), await title());
  await sleep(700);
  await f.drag([200, 200], [204, 500], { ms: 110 });
  check('and down comes back', await until(async () => /December/.test(await title())), await title());
  await still(page, '.month .pages', 200);
  const cell = (d) => page.locator(`.page:not([inert]) [data-day="${d}"]`).first();
  const a = await middle(cell(20804));
  const b = await middle(cell(20807));
  await page.evaluate(() => {
    window.read = [];
    new MutationObserver(() => {
      // While one washes over the other there are two; the one on top is meant.
      const t = [...document.querySelectorAll('.panel header')].at(-1).textContent.match(/\d+/)[0];
      if (window.read.at(-1) !== t) window.read.push(t);
    }).observe(document.querySelector('.panel'), { subtree: true, childList: true, characterData: true });
  });
  await f.drag(a, b, { hold: 260, ms: 600, steps: 24, rest: 100 });
  await sleep(200);
  const read = await page.evaluate(() => window.read.join(' '));
  check('a finger sliding along a week reads each day', read === '17 18 19 20', read);
  // Nothing is planned on that Sunday, so all of the panel is empty.
  await f.hold(await middle(page.locator('.panel')));
  check('holding the day below adds something to it', await until(async () => /Sun 20 Dec/.test(await page.locator('.quick').innerText().catch(() => ''))), await page.locator('.quick').innerText().catch(() => 'nothing'));
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer').count()));
  await f.pinch([200, 380], 90, 200);
  await sleep(500);
  check('two fingers apart bring out the titles', await page.locator('.month.detail').count() === 1);
  // Now that events can be told apart, they are what is held.
  const museum = page.locator('.month .page:not([inert]) .tt', { hasText: 'Museum' });
  await f.hold(await middle(museum));
  check('holding a title opens its menu', await until(async () => /^Museum/.test(await page.locator('.menu').innerText().catch(() => ''))));
  await page.keyboard.press('Escape');
  await sleep(300);
  const [cx, cy] = await middle(cell(20803));
  await f.drag(await middle(museum), [cx, cy], { hold: 480, ms: 300, steps: 16, rest: 120 });
  check('and it can be carried to another day', await until(async () => /Museum moved to Wednesday 16 Dec/.test(await says(page))), await says(page));
  await page.locator('.toast button').click();
  await sleep(400);
  const [ex, ey] = await middle(cell(20807));
  await f.hold([ex, ey + 20]);
  check('holding an empty place adds something there', await until(async () => /Sun 20 Dec/.test(await page.locator('.quick').innerText().catch(() => ''))), await page.locator('.quick').innerText().catch(() => 'nothing'));
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer').count()));
  await f.pinch([200, 420], 220, 80);
  await sleep(500);
  check('together they sink again', await page.locator('.month.detail').count() === 0);
});

part('the year', async ({ page, f, check }) => {
  await page.keyboard.press('y');
  await still(page, '.pager', 250);
  await sleep(500);
  const title = () => page.locator('.year .head-title, .year h1').first().innerText();
  const t0 = await title();
  // More than half the page, so that it turns even when a busy machine makes the finger slow.
  await f.drag([200, 660], [204, 130], { ms: 110 });
  check('a swipe up goes to the next year', await until(async () => /2027/.test(await title())), `${t0} -> ${await title()}`);
});

// ---------------------------------------------------------------- sheets and keys

part('sheets by hand', async ({ page, f, check }) => {
  await page.getByRole('button', { name: 'Add something' }).click();
  const quick = page.getByLabel('Describe it');
  await quick.waitFor();
  await quick.fill('Coffee with Sam tomorrow at 10');
  await page.keyboard.press('Enter');
  check('a sentence becomes an event', await until(async () => /Added Coffee with Sam, tomorrow/.test(await says(page))), await says(page));
  await sleep(500);
  await page.locator('.timeline [data-occ]', { hasText: 'Coffee with Sam' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Coffee with Sam' });
  await sheet.waitFor();
  await sleep(700);
  const b = await sheet.boundingBox();
  await f.drag([200, b.y + 40], [204, b.y + 340], { ms: 160 });
  check('pulling a sheet down closes it', await until(async () => !(await page.locator('.layer').count())));
});

part('closed by a slip', async ({ page, f, check }) => {
  const words = page.locator('.quick textarea');
  const toast = page.locator('.toast');
  await page.keyboard.press('n');
  await words.waitFor();
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer').count()));
  check('an empty entry just closes', !(await says(page)), await says(page));
  await page.keyboard.press('n');
  await words.fill('Dinner with Kim tomorrow at 19');
  await sleep(500);
  await page.touchscreen.tap(200, 800);
  check('what was typed is not lost', await until(async () => /Not added/.test(await says(page))), await says(page));
  await toast.getByRole('button', { name: 'Keep writing' }).click();
  check('and can be gone on with', await until(async () => (await words.inputValue({ timeout: 500 }).catch(() => '')) === 'Dinner with Kim tomorrow at 19'));
  check('the message has done its work then', !(await says(page)), await says(page));
  await page.keyboard.press('Enter');
  check('once added there is nothing left over', await until(async () => /Added Dinner with Kim/.test(await says(page))), await says(page));
  await toast.locator('span').click();
  await sleep(300);
  check('a finger that just misses Undo does not take it away', /Added Dinner with Kim/.test(await says(page)), await says(page));

  const title = page.locator('.editor .bigtitle');
  await page.locator('.timeline [data-occ]', { hasText: 'Lunch with Maya' }).first().click();
  await page.locator('.layer.event').getByRole('button', { name: 'Edit' }).click();
  await title.waitFor();
  await sleep(750);
  await page.keyboard.press('Escape');
  await until(async () => !(await title.count()));
  check('an editor in which nothing was changed just closes', !/Not saved/.test(await says(page)));
  await page.locator('.layer.event').getByRole('button', { name: 'Edit' }).click();
  await title.waitFor();
  await sleep(750);
  await title.fill('Long lunch with Maya');
  await title.blur();
  await f.drag([200, 130], [200, 700], { ms: 220 });
  check('changes in the editor are not lost either', await until(async () => /Not saved/.test(await says(page))), await says(page));
  await until(async () => !(await title.count()));
  await toast.getByRole('button', { name: 'Keep editing' }).click();
  check('they are there again', await until(async () => (await title.inputValue({ timeout: 500 }).catch(() => '')) === 'Long lunch with Maya'));
  await sleep(750);
  await page.locator('.editor').getByRole('button', { name: 'Save' }).click();
  check('and can be saved', await until(async () => (await page.locator('.timeline [data-occ]', { hasText: 'Long lunch with Maya' }).count()) === 1) && /Saved/.test(await says(page)), await says(page));
});

// What a picker or a keyboard passes on along the way: the hour before the one that is meant, and nothing at all when it is emptied.
part('links, files and hidden calendars', async ({ page, check }) => {
  const shut = async () => {
    while (await page.locator('.layer').count()) await page.keyboard.press('Escape').then(() => sleep(400));
  };
  const add = async (text) => {
    await page.keyboard.press('n');
    await page.locator('.quick textarea').fill(text);
  };
  // ---- a link in quick entry
  await add('Webinar https://ex.com/2026/12/24/live friday 10');
  const chips = () => page.locator('.quick .qchips .chip').allInnerTexts();
  check('a link is a link, not a date', (await chips()).some((x) => x.trim() === 'ex.com/2026/12/24/live') && /25/.test((await chips())[0]), (await chips()).join(' | '));
  await page.locator('.quick .chip', { hasText: 'ex.com' }).click();
  await page.keyboard.press('Enter');
  check('taken back, it stays where it was written', await until(async () => /Added Webinar https:/.test(await says(page))), await says(page));
  await page.locator('.toast button').click();
  await add('Webinar https://ex.com/2026/12/24/live friday 10');
  await page.keyboard.press('Enter');
  check('left alone, it is no part of the name', await until(async () => /Added Webinar, Fri 25 Dec/.test(await says(page))), await says(page));
  await page.locator('.timeline [data-occ]', { hasText: 'Webinar' }).first().click();
  await page.locator('.layer.event').waitFor();
  check('it can be followed', (await page.locator('.layer.event a').first().getAttribute('href')) === 'https://ex.com/2026/12/24/live');
  await page.locator('.layer.event').getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Link', { exact: true }).fill('example.com/tickets?id=4');
  await page.locator('.editor').getByRole('button', { name: 'Save' }).click();
  await until(async () => !(await page.locator('.layer').count()));
  await page.locator('.timeline [data-occ]', { hasText: 'Webinar' }).first().click();
  await page.locator('.layer.event').waitFor();
  check('nobody has to type https', (await page.locator('.layer.event a').first().getAttribute('href')) === 'https://example.com/tickets?id=4');
  await shut();

  // ---- into a calendar that is hidden
  const menu = () => page.getByRole('button', { name: 'Calendars and settings' }).first().click();
  await menu();
  const name = (await page.locator('.cals .cname', { hasText: 'new events go here' }).locator('b').innerText()).trim();
  await page.getByLabel(`Show ${name}`, { exact: true }).evaluate((e) => e.click());
  await shut();
  await add('Haircut tomorrow 10');
  await page.keyboard.press('Enter');
  check('something added to a hidden calendar does not just vanish', await until(async () => (await says(page)).includes(`Added Haircut, tomorrow. ${name} is hidden`)), await says(page));
  await menu();
  await page.getByLabel(`Show ${name}`, { exact: true }).evaluate((e) => e.click());
  await shut();

  // ---- files
  const ics = (title, extra = '') => Buffer.from(`BEGIN:VCALENDAR\r\nX-WR-CALNAME:Rowing\r\n${extra}BEGIN:VEVENT\r\nUID:${title}\r\nDTSTART:20261224T100000Z\r\nDTEND:20261224T110000Z\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`, 'latin1');
  const open = async (...files) => {
    await shut();
    await menu();
    await page.locator('.menusheet').getByRole('button', { name: /Use my calendar|Connect or import/ }).click();
    await page.locator('.connect input[type=file]').setInputFiles(files.map(([n, buffer]) => ({ name: n, mimeType: 'text/calendar', buffer })));
  };
  await open(['good.ics', ics('Row')], ['bad.pdf', Buffer.from('%PDF-1.7')]);
  await page.locator('.connect .oops').waitFor();
  check('with a wrong file among them, none is taken', /bad\.pdf is not a calendar file/.test(await page.locator('.connect .oops').innerText()) && !(await page.locator('.timeline [data-occ]', { hasText: /^.*Row$/ }).count()));
  await open(['old.ics', ics('Rot\u00f8r p\u00e5 \u00c5sen')]);
  check('an older file keeps its letters', await until(async () => /Rowing: 1 entry added/.test(await says(page))) && (await until(async () => (await page.locator('.timeline [data-occ]', { hasText: 'Rot\u00f8r p\u00e5 \u00c5sen' }).count()) === 1)), await says(page));
  await open(['good.ics', ics('Row')]);
  const sheet = page.locator('.layer.filesheet');
  await sheet.waitFor();
  check('with calendars of one\u2019s own there it asks where to', /Row/.test(await sheet.innerText()) && (await sheet.getByRole('radio').count()) > 1, (await sheet.innerText()).replace(/\n/g, ' / '));
  await sheet.getByRole('radio', { name: 'A calendar of its own' }).click();
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  check('two of the same name can be told apart', await until(async () => /Rowing 2: 1 entry added/.test(await says(page))), await says(page));

  // ---- calendars of one's own
  await menu();
  for (const x of ['Garden', 'Boat']) {
    await page.getByRole('button', { name: 'New calendar, on this device only' }).click();
    await page.getByLabel('Name of the calendar').fill(x);
    await page.keyboard.press('Enter');
    await page.getByLabel(`Show ${x}`, { exact: true }).waitFor({ state: 'attached' });
  }
  const colours = await page.locator('.cals .box:not(.plus)').evaluateAll((l) => l.map((e) => e.style.getPropertyValue('--c').toLowerCase()));
  check('each gets a colour of its own', new Set(colours).size === colours.length, colours.join(' '));
  await page.getByRole('button', { name: 'Options for Garden' }).click();
  const field = page.locator('.calsheet .bigname');
  await field.fill('   ');
  await field.press('Enter');
  check('an emptied name stays as it was', await until(async () => (await field.inputValue()) === 'Garden'), await field.inputValue());
  await field.fill('Allotment');
  await field.press('Enter');
  await page.keyboard.press('Escape');
  check('a new one is there at once', await until(async () => !!(await page.locator('.cals .cname b', { hasText: 'Allotment' }).count())));
});

part('sets of calendars', async ({ page, check }) => {
  const head = page.locator('.timeline button[aria-label^="Calendars and settings"]');
  const label = () => head.getAttribute('aria-label');
  const shut = async () => {
    await page.keyboard.press('Escape');
    await until(async () => !(await page.locator('.layer').count()));
  };
  const box = (name) => page.locator('.cals .box', { has: page.getByLabel(`Show ${name}`) });
  await head.click();
  await page.locator('.sets').waitFor();
  await box('Work').click();
  await box('Birthdays').click();
  await page.locator('.sets').getByRole('button', { name: 'Set', exact: true }).click();
  check('it says how many go in', /Name the 2 calendars/.test(await page.getByLabel('Name of the set').getAttribute('placeholder')));
  await page.keyboard.type('Family');
  await page.keyboard.press('Enter');
  check('what is shown gets a name', await until(async () => (await page.locator('.sets .chip.on').innerText()) === 'Family'));
  await shut();
  check('the head says that something is left out', /showing Family/.test(await label()) && (await page.locator('.timeline .part').innerText()) === 'Family', await label());
  const works = () => page.locator('.timeline [data-occ]', { hasText: 'Stand-up' }).count();
  check('and it is left out', (await works()) === 0);
  await page.keyboard.press('0');
  check('0 brings all back', (await until(works)) > 0 && !/showing/.test(await label()));
  await page.keyboard.press('1');
  check('1 the first set', await until(async () => !(await works()) && /showing Family/.test(await label())));
  await page.reload();
  await page.locator('.timeline [data-occ]').first().waitFor();
  check('it lasts', /showing Family/.test(await label()));
  await head.click();
  await box('Birthdays').click();
  await page.getByRole('button', { name: 'Make Family look like this' }).click();
  check('a set can be changed', await until(async () => (await page.locator('.sets .chip.on').innerText()) === 'Family'));
  await page.getByRole('button', { name: 'Remove the set Family' }).click();
  check('and removed, with a way back', await until(async () => /no longer a set/.test(await says(page))) && !(await page.locator('.sets .chip', { hasText: 'Family' }).count()));
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  check('taken', await until(async () => (await page.locator('.sets .chip.on').innerText()) === 'Family'));
  await page.locator('.sets').getByRole('button', { name: 'All', exact: true }).click();
  check('All ticks everything', await until(async () => (await page.locator('.cals input:checked').count()) === 4));
});

part('three days', async ({ page, f, check }) => {
  const title = async () => (await page.locator('.week .head-title').innerText()).replace(/\s+/g, ' ');
  const here = '.page:not([inert])';
  await page.keyboard.press('w');
  await sleep(900);
  await page.getByRole('radio', { name: '3 days' }).click();
  await page.locator(`${here} .hcol`).first().waitFor();
  await sleep(300);
  check('today and the two after it', (await page.locator(`${here} .hcol`).count()) === 3 && /^22–24 Dec Week 52/.test(await title()), await title());
  const fit = await page.locator('.week .tools').evaluate((t) => [t.querySelector('.chips').scrollWidth - t.querySelector('.chips').clientWidth, t.scrollWidth - t.clientWidth]);
  check('every button has room', fit.every((x) => x <= 0), String(fit));
  const grid = await page.locator(`${here} .hgrid`).boundingBox();
  const col = (i) => grid.x + 29 + ((grid.width - 29) / 3) * (i + 0.5);
  const heads = await page.locator(`${here} .wday`).evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; }));
  check('the dates stand above their days', heads.length === 3 && heads.every((x, i) => Math.abs(x - col(i)) < 4), `${heads} / ${[0, 1, 2].map(col)}`);
  const lunch = page.locator(`${here} .blk`, { hasText: 'Lunch with' }).first();
  await lunch.scrollIntoViewIfNeeded();
  const a = await middle(lunch);
  await f.drag(a, [col(2), a[1]], { hold: 460, ms: 500, steps: 24, rest: 150 });
  check('an event can be carried two days on', await until(async () => /moved to Thursday/.test(await says(page))), await says(page));
  await page.locator('.toast button').click();
  await sleep(300);
  await f.flick([330, 600], [40, 600]);
  await sleep(900);
  check('a swipe turns to the next three', /^25–27 Dec/.test(await title()), await title());
  await page.keyboard.press('ArrowLeft');
  await sleep(900);
  await page.keyboard.press('ArrowLeft');
  await sleep(900);
  check('the arrows go back', /^19–21 Dec/.test(await title()), await title());
  await page.keyboard.press('t');
  await sleep(900);
  check('t: today is first again', /^22–24 Dec/.test(await title()), await title());
  await page.reload();
  await page.locator('.timeline [data-occ]').first().waitFor();
  await page.keyboard.press('w');
  await sleep(900);
  check('it lasts', (await page.locator(`${here} .hcol`).count()) === 3);
  await page.setViewportSize({ width: 844, height: 390 });
  await sleep(700);
  check('on its side there is room for the week', (await page.locator(`${here} .hcol`).count()) === 7);
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(700);
  check('and back', (await page.locator(`${here} .hcol`).count()) === 3 && /^22–24 Dec/.test(await title()), await title());
});

part('a search that is a date', async ({ page, check }) => {
  const ask = async (text) => {
    await page.keyboard.press('/');
    await page.getByRole('searchbox').fill(text);
    await page.locator('.goal').waitFor();
    const t = await page.locator('.goal').innerText();
    await page.keyboard.press('Enter');
    await until(async () => !(await page.locator('.layer').count()));
    return t;
  };
  const t = await ask('12 march');
  check('it says which day', /Friday,? 12 March 2027/.test(t), t);
  check('and goes there', await until(async () => /12 March/.test(await page.locator('.dayroom').getAttribute('aria-label').catch(() => ''))), await page.locator('.dayroom').getAttribute('aria-label').catch(() => 'no day'));
  await page.keyboard.press('Escape');
  await sleep(600);
  await ask('june 2028');
  check('a month opens the month', await until(async () => /June/.test(await page.locator('.month .head-title').innerText())), await page.locator('.month .head-title').innerText());
  await page.keyboard.press('/');
  await page.getByRole('searchbox').fill('lunch');
  await page.locator('.found .fbody').first().waitFor();
  check('a word is no date', (await page.locator('.goal').count()) === 0);
});

part('what is new in the sample', async ({ page, check }) => {
  const head = page.locator('.timeline button[aria-label^="Calendars and settings"]');
  check('a dot', /, 3 new$/.test(await head.getAttribute('aria-label')) && (await page.locator('.timeline .new').count()) === 1, await head.getAttribute('aria-label'));
  await head.click();
  await page.locator('.menusheet').getByRole('button', { name: /^What’s new/ }).click();
  await page.locator('.newsheet').waitFor();
  check('three things', (await page.locator('.newsheet .news li').count()) === 3);
  await page.getByRole('button', { name: 'Put Flea market back' }).click();
  check('put back, it is no longer news', await until(async () => (await page.locator('.newsheet .news li').count()) === 2), await page.locator('.newsheet').innerText());
  await page.keyboard.press('Escape');
  await until(async () => (await page.locator('.layer').count()) === 1);
  check('the dot has gone', !/new/.test(await head.getAttribute('aria-label')));
  await page.locator('.menusheet').getByRole('button', { name: /^Recently deleted/ }).click();
  await page.getByRole('button', { name: 'Forget it' }).click();
  check('what is deleted can be forgotten', await until(async () => /Nothing here/.test(await page.locator('.newsheet').innerText())), await page.locator('.newsheet').innerText());
});

part('dates and times', async ({ page, check }) => {
  const enter = (label, ...values) =>
    page.getByLabel(label, { exact: true }).last().evaluate(async (e, values) => {
      e.focus();
      for (const v of values) {
        e.value = v;
        e.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((ok) => setTimeout(ok, 40));
      }
      const shown = e.value;
      e.blur();
      await new Promise((ok) => setTimeout(ok, 40));
      return shown;
    }, values);
  const edit = async () => {
    while (await page.locator('.layer').count()) await page.keyboard.press('Escape').then(() => sleep(400));
    await page.locator('.timeline [data-occ]', { hasText: 'Concert in the harbour' }).first().click();
    await page.locator('.layer.event').getByRole('button', { name: 'Edit' }).click();
    await page.locator('.editor .bigtitle').waitFor();
    await sleep(300);
  };
  const reads = async () => {
    const v = [];
    for (const l of ['Start date', 'Start time', 'End date', 'End time']) v.push((await page.getByLabel(l).inputValue()).replace('2026-12-', '').replace('2027-01-', 'Jan '));
    return `${v[0]} ${v[1]} to ${v[2]} ${v[3]}`;
  };
  await edit();
  for (const [what, label, values, want] of [
    ['an hour passed on the way does not move the end to the next day', 'End time', ['01:30', '22:30', '22:15'], '22 19:00 to 22 22:15'],
    ['one after midnight is on the next day', 'End time', ['13:30', '01:30'], '22 19:00 to 23 01:30'],
    ['and cut short, it ends before midnight again', 'End time', ['23:30'], '22 19:00 to 22 23:30'],
    ['a day passed on the way does not take the hour with it', 'End date', ['2026-12-02', '2026-12-24'], '22 19:00 to 24 23:30'],
    ['a later hour on another day stays there', 'End time', ['20:00'], '22 19:00 to 24 20:00'],
    ['a year passed on the way is no year', 'Start date', ['0002-12-26', '0020-12-26', '0202-12-26', '2026-12-26'], '26 19:00 to 28 20:00'],
    ['an emptied time is as it was', 'Start time', [''], '26 19:00 to 28 20:00'],
    ['an emptied end too', 'End time', [''], '26 19:00 to 28 20:00'],
    ['and an emptied date', 'End date', [''], '26 19:00 to 28 20:00'],
  ]) {
    await enter(label, ...values);
    check(what, (await reads()) === want, `${await reads()}, not ${want}`);
  }
  check('nobody writes over a half typed day', (await enter('End date', '2026-12-02')) === '2026-12-02' && (await reads()) === '26 19:00 to 28 20:00', await reads());

  await edit();
  const alerts = () => page.locator('.editor .chosen button').allInnerTexts();
  await page.locator('.editor .line > span', { hasText: /^Alert$/ }).click();
  check('a tap on the word leaves the alert alone', (await alerts()).join() === '1 h before', (await alerts()).join());

  const repeat = page.getByLabel('Repeat', { exact: true });
  await repeat.selectOption('nth');
  await enter('Start date', '2026-12-25');
  check('"the fourth Tuesday" goes along to another day', (await repeat.locator('option:checked').innerText()) === 'The fourth Friday of the month', await repeat.locator('option:checked').innerText());
  await repeat.selectOption('last');
  await enter('Start date', '2026-12-31');
  check('so does the last one', (await repeat.locator('option:checked').innerText()) === 'The last Thursday of the month', await repeat.locator('option:checked').innerText());
  check('and no month without a fifth is offered one', !(await repeat.locator('option').allInnerTexts()).some((x) => /fifth/.test(x)));
  await page.locator('.editor').getByRole('button', { name: 'Save' }).click();
  check('it is saved on the day that was chosen', await until(async () => /moved to Thursday 31 Dec/.test(await says(page))), await says(page));

  await page.keyboard.press('n');
  await page.locator('.quick textarea').fill('Swim tomorrow at 17');
  const chip = page.locator('.quick .chip.live').nth(1);
  await enter('Start time', '07:00', '07:30');
  check('the time in quick entry can be chosen', /^07:30/.test((await chip.innerText()).trim()), await chip.innerText());
  await enter('Start time', '');
  check('and taken away for all day', (await chip.innerText()).trim() === 'All day', await chip.innerText());
});

part('another rhythm', async ({ page, check }) => {
  // Only the days around the ones on show are there.
  const days = async () => (await page.locator('.timeline [data-occ]', { hasText: 'Design review' }).evaluateAll((l) => l.map((x) => x.closest('[data-day]').dataset.day - 20809))).filter((d) => d >= 0 && d < 15).join(' ');
  const edit = async () => {
    await page.locator('.timeline [data-day="20816"] [data-occ]', { hasText: 'Design review' }).click();
    await page.locator('.layer.event').getByRole('button', { name: 'Edit' }).click();
    await page.locator('.editor .bigtitle').waitFor();
  };
  const save = async () => {
    await page.locator('.editor').getByRole('button', { name: 'Save' }).click();
    await page.locator('.layer.scope .choice').first().waitFor();
    return (await page.locator('.layer.scope .choice').allInnerTexts()).join();
  };
  // Two weeks ahead have to be on the page for that.
  await page.locator('.timeline .scroller').evaluate((e) => (e.scrollTop += 800));
  await sleep(300);
  await edit();
  await page.getByLabel('Place', { exact: true }).fill('Room 2');
  check('another place can be for one of them', /^Only this one,/.test(await save()));
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer.scope').count()));
  await page.getByLabel('Repeat', { exact: true }).selectOption('fortnight');
  const asked = await save();
  check('how often it comes cannot', asked === 'This one and all after it,All of them, past ones too', asked);
  await page.locator('.layer.scope').getByRole('button', { name: 'All of them, past ones too' }).click();
  await until(async () => !(await page.locator('.layer').count()));
  check('every other week, counted from the one it was said of', await until(async () => (await days()) === '7'), await days());
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  check('and back', await until(async () => /0 7|7 14/.test(await days())), await days());
});

part('keys', async ({ page, check }) => {
  const at = async () => (await dock(page)).trim();
  await page.keyboard.press('m');
  check('m: month', await until(async () => (await at()) === 'Month'));
  await page.keyboard.press('ArrowRight');
  check('arrow: next month', await until(async () => /January/.test(await page.locator('.month .head-title').innerText())));
  await page.keyboard.press('t');
  check('t: today', await until(async () => /December/.test(await page.locator('.month .head-title').innerText())));
  await page.keyboard.press('ArrowRight');
  await sleep(90);
  await page.keyboard.press('t');
  await sleep(1300);
  check('changing your mind on the way ends where you asked', /December/.test(await page.locator('.month .head-title').innerText()), await page.locator('.month .head-title').innerText());
  // Each just as the one before arrives, when the app is still counting where it is.
  await page.keyboard.press('ArrowLeft');
  await still(page, '.month .pages');
  await page.keyboard.press('t');
  await page.keyboard.press('w');
  await sleep(1300);
  check('w: week, and still this one', (await at()) === 'Week' && /Week 52/.test(await page.locator('.week .head-title').innerText()), await page.locator('.week .head-title').innerText());
  await page.keyboard.press('m');
  await still(page, '.pager');
  await page.keyboard.press('w');
  await sleep(1300);
  check('views do not spring back', (await at()) === 'Week', await at());
  // Called back before it has even set off.
  await page.evaluate(() => {
    const press = (key) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    press('m');
    setTimeout(() => press('w'), 30);
  });
  await sleep(1300);
  check('not even on a trip that has hardly begun', (await at()) === 'Week' && (await page.locator('.pager').evaluate((e) => !e.children[3].inert && Math.abs(e.scrollLeft - 3 * e.clientWidth) < 2)), await at());
  await page.keyboard.press('d');
  check('d: day', await until(async () => (await page.locator('.dayroom').count()) === 1));
  await page.keyboard.press('Escape');
  check('Escape closes it', await until(async () => (await page.locator('.dayroom').count()) === 0));
  await page.keyboard.press('/');
  check('/: search', await until(async () => (await page.getByRole('searchbox').count()) === 1));
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer').count()));
  await page.keyboard.press('n');
  check('n: new', await until(async () => (await page.getByLabel('Describe it').count()) === 1));
  await page.keyboard.type('dyw');
  check('letters typed in a field are only text', (await page.getByLabel('Describe it').inputValue()) === 'dyw');
  await page.getByLabel('Describe it').fill('Violin in Work friday 17:00');
  const chips = () => page.locator('.quick .qchips').innerText().then((t) => t.replace(/\s+/g, ' '));
  check('a sentence sets the calendar, the day and the time', await until(async () => /Fri 25 Dec 17:00 – 18:00 Work/.test(await chips())), await chips());
  await page.keyboard.press('Enter');
  await until(async () => !(await page.locator('.layer').count()));
  const there = () => page.locator('.week .page:not([inert]) [data-occ]', { hasText: 'Violin' }).count();
  check('it is added', await until(async () => (await there()) === 1));
  await page.keyboard.press('Control+z');
  check('Ctrl+Z takes it back', (await until(async () => !(await there()))) && /Undone/.test(await says(page)), await says(page));
  await page.keyboard.press('Meta+z');
  check('and then there is nothing left to take back', await until(async () => /Nothing to undo/.test(await says(page))), await says(page));
  await page.keyboard.type('/dentist');
  check('a word typed right behind the key is not lost', (await page.getByRole('searchbox').inputValue()) === 'dentist', await page.getByRole('searchbox').inputValue());
  await page.keyboard.press('Escape');
  await page.keyboard.type('nTea tomorrow 10:00');
  const field = () => page.getByLabel('Describe it').inputValue({ timeout: 500 }).catch(() => 'nowhere');
  check('nor what is typed while a sheet is still leaving', (await field()) === 'Tea tomorrow 10:00', await field());
});

const COMPUTER = { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false };

part('a word still being composed', async ({ page, check }) => {
  await page.locator('.dock .add').click();
  const field = page.getByLabel('Describe it');
  await field.fill('夕食');
  const press = (key, how) => field.evaluate((e, init) => void e.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })), { key, ...how });
  // Safari says so only by the number.
  for (const how of [{ isComposing: true }, { keyCode: 229 }]) for (const key of ['Enter', 'Escape']) await press(key, how);
  await sleep(700);
  check('Enter and Escape are for the word', (await field.inputValue().catch(() => 'gone')) === '夕食', await says(page));
  await press('Enter', { keyCode: 13 });
  check('and Enter after that is for the app', await until(async () => /夕食/.test(await says(page))), await says(page));
});

part('the keyboard alone', async ({ page, check }) => {
  const at = () =>
    page.evaluate(() => {
      const e = document.activeElement;
      const r = e.getBoundingClientRect();
      return { is: e.className, says: (e.getAttribute('aria-label') ?? e.innerText).replace(/\s+/g, ' ').slice(0, 50), day: Number(e.closest('[data-day]')?.dataset.day) - 20809, seen: r.top > 50 && r.bottom < innerHeight, asleep: !!e.closest('[inert]') };
    });
  const key = async (k, n = 1, ms = 50) => {
    for (let i = 0; i < n; i++) {
      await page.keyboard.press(k);
      await sleep(ms);
    }
  };
  const on = async (what, want, ms = 1500) => {
    const f = async () => want(await at());
    check(what, await until(f, ms), JSON.stringify(await at()));
  };
  await key('Tab', 2);
  await on('Tab comes to today in the list', (a) => a.is === 'date' && a.day === 0);
  await key('ArrowDown', 12);
  await on('the arrow down goes from day to day, always in sight', (a) => a.is === 'date' && a.day === 12 && a.seen);
  let stops = 0;
  while (stops < 60 && (await at()).is) stops += (await key('Tab', 1, 15), 1);
  check('Tab gets out of the endless list, and once around', stops < 40, stops);
  await key('Tab', 2);
  await on('back in the list it begins at the day on top', (a) => a.is !== 'date' || a.day > 5);
  await page.locator('.timeline [data-day="20820"] .date').focus();
  await key('t');
  await on('T: today', (a) => a.is === 'date' && a.day === 0);
  await key('ArrowDown', 3);
  await on('three days on', (a) => a.day === 3);
  await key('Enter');
  await on('Enter opens the day, which has the focus', (a) => /^dscroll/.test(a.is) && a.day === 3);
  check('and nothing behind it does', await until(async () => (await page.locator('.right .pane:not([inert])').count()) === 0));
  const down = () => page.locator('.dayroom .page:not([inert]) .dscroll').evaluate((e) => e.scrollTop);
  await page.setViewportSize({ width: 1280, height: 580 });
  await sleep(300);
  await key('ArrowDown', 3);
  check('the arrow down scrolls it', await until(async () => (await down()) > 40), await down());
  await key('ArrowRight');
  await on('the next day has it too', (a) => /^dscroll/.test(a.is) && a.day === 4 && !a.asleep);
  await page.setViewportSize({ width: 1280, height: 800 });
  await key('Escape');
  await on('Escape: back where it was opened', (a) => a.is === 'date' && a.day === 3);
  await key('t');
  for (let i = 0; i < 30 && !/cell/.test((await at()).is); i++) await key('Tab', 1, 15);
  await on('Tab comes to one day of the month', (a) => /cell/.test(a.is) && a.day === 0);
  await key('ArrowRight', 3);
  await key('ArrowDown', 1);
  await on('from there the arrows go to others, also in the next month', (a) => /cell/.test(a.is) && a.day === 10 && !a.asleep && a.seen, 2500);
  check('which has come up', await until(async () => /January/.test(await page.locator('.month .head-title').innerText())), await page.locator('.month .head-title').innerText());
  await key('w');
  await on('W: the hours have it', (a) => a.is === 'vscroll');
  await key('t');
  await sleep(900);
  await page.locator('.week .page:not([inert]) .blk', { hasText: 'Dentist' }).focus();
  await key('Shift+F10');
  await on('the menu key opens the menu of an event', (a) => a.says === 'Edit');
  await key('ArrowUp');
  await on('where the arrows go round', (a) => a.says === 'Delete');
  await key('Escape');
  await on('and the event has the focus again', (a) => /Dentist/.test(a.says));
  await key('n');
  await page.keyboard.type('Dinner friday 19:30');
  await page.getByLabel('Date', { exact: true }).focus();
  await key('ArrowDown');
  await key('Escape');
  check('Escape first closes the small month', !(await page.locator('.typedrop').count()) && (await page.locator('.quick').count()) === 1);
  await key('Escape');
  await on('also when a field goes away with it', (a) => /Dentist/.test(a.says));
  const row = () => page.evaluate(() => [...document.querySelectorAll('.found li > button:first-child')].indexOf(document.activeElement));
  await key('/');
  await page.keyboard.type('stand-up');
  await until(async () => (await page.locator('.found li').count()) > 5);
  await key('ArrowDown', 3);
  check('in the search the arrow down goes through what was found', (await row()) === 2, await row());
  await key('ArrowUp', 3);
  await on('and the arrow up back to the field', (a) => a.says === 'Search');
  await key('Enter');
  await on('where Enter opens the first', (a) => a.is === 'sheet' && !a.asleep && a.says !== 'Search');
  check('which is the one of today', await until(async () => /Stand-up/.test(await page.locator('.layer').last().innerText())), await page.locator('.layer').last().innerText());
  await key('Escape');
  await on('and has the focus again afterwards', (a) => a.says === 'Search');
  await key('Tab');
  await page.locator('.found + .chip').first().focus();
  await key('Enter');
  check('“Show more” goes on where the list ended', await until(async () => (await row()) === 30), await row());
}, COMPUTER);

part('two trips at the same time', async ({ page, check }) => {
  const lanes = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll('.timeline [data-day="20815"] .ribbon')].map((x) => `${getComputedStyle(x).getPropertyValue('--c')} ${Math.round(x.getBoundingClientRect().left)}`);
      return { n: all.length, at: all.map((x) => Number(x.split(' ')[1])).sort((a, b) => a - b).join() };
    });
  const flip = async () => {
    await page.locator('.timeline button[aria-label^="Calendars and settings"]').click();
    await page.getByLabel('Show Home', { exact: true }).evaluate((e) => e.click());
    await page.keyboard.press('Escape');
    await page.locator('.sheet').waitFor({ state: 'detached' });
  };
  await page.locator('.dock .add').click();
  await page.getByLabel('Describe it').fill('Conference 27 dec – 29 dec');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.locator('.quick').waitFor({ state: 'detached' });
  await page.evaluate(() => (document.querySelector('.timeline .scroller').scrollTop += 560));
  await page.locator('.timeline [data-day="20815"] .ribbon').first().waitFor({ state: 'attached' });
  const both = await lanes();
  check('lie side by side', both.n === 2 && new Set(both.at.split(',')).size === 2, JSON.stringify(both));
  await flip();
  const one = await lanes();
  check('one of them alone takes the first lane', one.n === 1 && one.at === both.at.split(',')[0], JSON.stringify(one));
  await flip();
  check('and moves over again for the other', (await lanes()).at === both.at, JSON.stringify(await lanes()));
});

part('behind a day', async ({ page, check }) => {
  await page.keyboard.press('d');
  await sleep(1200);
  const seen = new Set();
  let around = 0;
  for (let i = 0; i < 90 && around < 2; i++) {
    await page.keyboard.press('Tab');
    const is = await page.evaluate(() => {
      const e = document.activeElement;
      return e === document.body ? '' : e.closest('.dayroom') ? 'day' : e.closest('.dock') ? 'dock' : e.className;
    });
    if (is) seen.add(is);
    else around++;
  }
  check('the keyboard comes to the day and to the dock, and to nothing out of sight', [...seen].sort().join() === 'day,dock', [...seen].join());
});

part('what others get to read', async ({ page, check }) => {
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => void (window.copied = t) }, configurable: true }));
  const copied = () => page.evaluate(() => window.copied ?? '');
  const top = page.locator('.layer').last();
  await page.keyboard.press('w');
  await page.locator('button:visible', { hasText: 'Free times' }).last().click();
  const row = (name) => page.locator('.slots li', { hasText: name });
  const chosen = (name) => row(name).locator('.slotset button').evaluateAll((x) => x.map((e) => e.getAttribute('aria-pressed')).join(' '));
  check('free times: a day at the cabin is not offered, and says why', (await chosen('Sunday')) === 'false false' && /Cabin/.test(await row('Sunday').innerText()), await chosen('Sunday'));
  check('the others are', (await chosen('Saturday')) === 'true true true', await chosen('Saturday'));
  await top.locator('button.primary').click();
  check('what is copied leaves it out', await until(async () => /^I’m free:\n[^]*Saturday 26 Dec: 10:00–11:00, 12:00–14:00/.test(await copied()) && !/Sunday/.test(await copied())), await copied());
  const clear = () => page.evaluate(() => document.querySelector('.toast > *').getBoundingClientRect().bottom <= document.querySelector('.sheet-foot').getBoundingClientRect().top);
  check('the message about it stands clear of the button', await until(clear));
  await row('Sunday').locator('.sday').click();
  check('a tap on the date takes the whole day in', (await chosen('Sunday')) === 'true true', await chosen('Sunday'));
  await row('Saturday').locator('.slotset button').first().click();
  await row('Saturday').locator('.sday').click();
  check('or what was missing of it', (await chosen('Saturday')) === 'true true true', await chosen('Saturday'));
  await row('Saturday').locator('.sday').click();
  await top.locator('button.primary').click();
  check('or leaves it out', await until(async () => /Sunday 27 Dec: 13:00–17:00/.test(await copied()) && !/Saturday/.test(await copied())), await copied());
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await page.getByLabel('Describe it').fill('Conference 28 march 2028 14:00');
  await page.keyboard.press('Enter');
  check('a date far away has its year', await until(async () => /28 Mar 2028/.test(await says(page))), await says(page));
  await page.keyboard.press('/');
  await page.keyboard.type('Conference');
  await page.keyboard.press('Enter');
  await top.locator('.acts button', { hasText: 'Share' }).click();
  check('also for the others', await until(async () => /28 March 2028, 14:00/.test(await copied())), await copied());
}, COMPUTER);

part('what has just been added', async ({ page, check }) => {
  const add = async (text) => {
    await page.locator('.dock .add').click();
    await page.getByLabel('Describe it').fill(text);
    await page.keyboard.press('Enter');
    await until(async () => !(await page.locator('.layer').count()));
  };
  const clear = (sel) =>
    page.evaluate((sel) => {
      const r = [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).find((x) => x.height);
      return !!r && r.bottom <= Math.min(...[...document.querySelectorAll('.dock, .toast > *')].map((e) => e.getBoundingClientRect().top));
    }, sel);
  check('Friday lies under the dock', !(await clear('.timeline [data-day="20812"]')));
  await add('Swim friday 7:00');
  check('it can be seen arriving there', await until(() => clear('.timeline [data-day="20812"]')));
  await page.locator('.timeline [data-day="20811"] .date').click();
  await page.locator('.dayroom').waitFor();
  await sleep(700);
  await add('Haircut 15:00');
  check('on the page of a day, an hour is meant for that day', await until(async () => (await page.locator('.dayroom .page:not([inert]) .dcard', { hasText: 'Haircut' }).count()) === 1), await says(page));
  await add('Lunch today 12:00');
  check('unless it says another', await until(async () => (await page.locator('.dayroom .page:not([inert]) .dcard', { hasText: 'Lunch today' }).count()) === 0 && /Tue|today/i.test(await says(page))), await says(page));
});

part('changing your mind', async ({ page, check }) => {
  const left = () => page.evaluate(() => [...document.querySelectorAll('.dayroom, .edge, .echo, .moving')].map((e) => e.className).join(', '));
  const tap = (d) => page.locator(`.timeline [data-day="${d}"] .date`).click();
  await tap(20811);
  await sleep(200);
  await page.keyboard.press('Escape');
  check('closed while it opens, a day leaves nothing behind', await until(async () => !(await left())), await left());
  check('and the list takes a tap', await until(async () => { await tap(20811); return page.locator('.dayroom').count(); }) === 1);
  await sleep(900);
  await page.keyboard.press('Escape');
  await sleep(150);
  await tap(20810);
  await sleep(1300);
  check('another one, opened while the first still sinks, stands alone', (await left()) === 'dayroom' && /23 December/.test(await page.locator('.dayroom').getAttribute('aria-label')), await left());
  await page.keyboard.press('Escape');
  check('and closes', await until(async () => !(await left())), await left());
});

part('another colour', async ({ page, check }) => {
  const lines = () => page.evaluate(() => [...document.querySelectorAll('.panel .water')].map((w) => `${w.inert ? 'old' : 'new'} ${w.querySelector('header b').textContent}`).join(', '));
  const tap = async (d) => {
    const r = await page.locator(`.month .page:not([inert]) [data-day="${d}"]`).boundingBox();
    await page.touchscreen.tap(r.x + r.width / 2, r.y + 22);
  };
  await page.locator('.dock button').nth(1).click();
  await sleep(900);
  await tap(20812);
  check('in the month another day washes over the one before', (await lines()) === 'old Today, new Friday', await lines());
  check('and is alone when the wave has passed', await until(async () => (await lines()) === 'new Friday'), await lines());
  for (const d of [20807, 20815, 20812, 20810, 20811]) {
    await tap(d);
    await sleep(30);
  }
  check('the last of many stays', await until(async () => (await lines()) === 'new Thursday'), await lines());
  await page.keyboard.press('n');
  await page.getByLabel('Describe it').waitFor();
  await sleep(700);
  const ink = () => page.evaluate(() => { const q = document.querySelector('.quick'); return `${getComputedStyle(q).color} on ${q.querySelectorAll('.water').length}${q.hasAttribute('data-wash') ? ', turning' : ''}`; });
  await page.getByLabel('Describe it').fill('Tea today');
  check('quick entry has the colour of its day', await until(async () => (await ink()) !== 'rgb(255, 255, 255) on 1'), await ink());
  await page.getByLabel('Describe it').fill('Tea sunday');
  check('and turns with the words', await until(async () => (await ink()) === 'rgb(255, 255, 255) on 1'), await ink());
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer').count()));
  // Decoration runs over the edges. Something the browser can scroll must not grow wider by it: once pushed aside it would stay there.
  const loose = () => page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).overflowX === 'hidden' && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollWidth > e.clientWidth + 1).map((e) => e.className).join(', '));
  check('no view can be pushed sideways', !(await loose()), await loose());
  await page.keyboard.press('d');
  await page.locator('.dayroom').waitFor();
  check('nor can a day', !(await loose()), await loose());
});

part('high contrast', async ({ page, check }) => {
  // Where the system takes the colours away, what is chosen must still be told from what is not. Styles do not show that, only the picture does.
  const tint = async (it) =>
    page.evaluate(async (png) => {
      const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const c = new OffscreenCanvas(i.width, i.height).getContext('2d');
      c.drawImage(i, 0, 0);
      return c.getImageData(7, i.height >> 1, 1, 1).data.join(' ');
    }, (await it.screenshot()).toString('base64'));
  const differ = async (a, b) => [await tint(a), await tint(b)];
  const apart = ([a, b]) => a !== b;
  const chips = (on) => page.locator(`.month .chip[aria-pressed="${on}"]`).first();
  const seen = await differ(chips(true), chips(false));
  check('the views keep their colours', apart(seen), seen.join(' and '));
  await page.keyboard.press('n');
  await page.getByLabel('Describe it').fill('Tea sunday 10:00');
  await page.locator('.quick button', { hasText: 'Details' }).click();
  await page.locator('.sheet .toggle').first().waitFor();
  await sleep(900);
  const own = (on) => page.locator(`.sheet .chip[role=radio][aria-checked="${on}"]`).first();
  const calendars = await differ(own(true), own(false));
  check('in the editor the chosen calendar stands out', apart(calendars), calendars.join(' and '));
  const all = page.getByRole('switch', { name: 'All day' });
  const off = await tint(all);
  await all.check();
  await sleep(500);
  check('and a switch that is on', (await tint(all)) !== off, off);
}, { ...COMPUTER, forcedColors: 'active' });

part('less motion', async ({ page, f, check }) => {
  // Fades are fine; things that slide, grow or unroll are not.
  const moving = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect.getKeyframes().some((k) => 'transform' in k || 'translate' in k || 'scale' in k || 'clipPath' in k)).map((a) => `${a.animationName ?? a.transitionProperty ?? ''} ${a.effect.target.className?.baseVal ?? a.effect.target.className}`).join(', '));
  await page.keyboard.press('m');
  await sleep(60);
  check('views change at once', await page.evaluate(() => { const p = document.querySelector('.pager'); return Math.abs(p.scrollLeft - p.clientWidth) < 2; }));
  await page.keyboard.press('n');
  await page.getByLabel('Describe it').waitFor();
  check('sheets appear without travelling', !(await moving()), await moving());
  await page.keyboard.press('Escape');
  check('and leave', await until(async () => !(await page.locator('.layer').count())));
  await page.keyboard.press('d');
  await page.locator('.dayroom').waitFor();
  check('a day opens without travelling', !(await moving()), await moving());
  await f.drag([340, 420], [40, 424]);
  check('swiping still turns the day', await until(async () => /23 December/.test(await page.locator('.dayroom').getAttribute('aria-label'))));
}, { reducedMotion: 'reduce' });

/** Far away with the arrow keys, then back with one key: the page asked for, not one beside it. */
const farAndBack = async ({ page, check }) => {
  const at = (sel) =>
    page.evaluate((sel) => {
      const a = document.querySelector(`${sel} .pages`).getBoundingClientRect();
      const p = [...document.querySelectorAll(`${sel} .page`)].find((e) => Math.abs(e.getBoundingClientRect().left - a.left) < 2 && Math.abs(e.getBoundingClientRect().top - a.top) < 2);
      return p ? `${p.inert ? 'asleep ' : ''}${p.querySelector('[data-day="20809"], .ridge') ? 'here' : 'elsewhere'}` : 'between two pages';
    }, sel);
  for (const [key, sel, n, title, there] of [
    ['m', '.month', 5, () => page.locator('.month .head-title').innerText(), /December/],
    ['w', '.week', 6, () => page.locator('.week .head-title').innerText(), /Week 52/],
    ['y', '.year', 3, () => page.locator('.year .head-title').innerText(), /2026/],
    ['d', '.dayroom', 7, () => page.locator('.dayroom').getAttribute('aria-label'), /22 December/],
  ]) {
    await page.keyboard.press(key);
    await sleep(900);
    for (let i = 0; i < n; i++) {
      await page.keyboard.press('ArrowRight');
      await sleep(60);
    }
    await sleep(700);
    check(`${sel}: far away it stands on a page`, /^(elsewhere|here)$/.test(await at(sel)) && !there.test(await title()), `${await at(sel)} ${await title()}`);
    await page.keyboard.press('t');
    await sleep(1100);
    check(`${sel}: today is today`, (await at(sel)) === 'here' && there.test(await title()), `${await at(sel)} ${await title()}`);
  }
};
part('left open overnight', async ({ page, check }) => {
  const hours = (n) => page.clock.fastForward(n * 3_600_000).then(() => sleep(1100));
  const panel = () => page.locator('.panel header').last().innerText().then((t) => t.replace(/\s+/g, ' '));
  const level = (sel) => page.evaluate((sel) => Math.abs(document.querySelector(`${sel} .page:not([inert])`).getBoundingClientRect().left - document.querySelector(`${sel} .pages`).getBoundingClientRect().left) < 2 && Math.abs(document.querySelector(`${sel} .page:not([inert])`).getBoundingClientRect().top - document.querySelector(`${sel} .pages`).getBoundingClientRect().top) < 2, sel);
  await page.keyboard.press('m');
  await sleep(900);
  await hours(14);
  check('the month moves on to the new day', /^Today 23 December/.test(await panel()), await panel());
  await hours(9 * 24);
  check('and into the next month', /^Today 1 January/.test(await panel()) && /January/.test(await page.locator('.month .head-title').innerText()) && (await level('.month')), await panel());
  await page.locator('.month .page:not([inert]) .cell').nth(13).click();
  await hours(24);
  check('a day chosen by hand stays', /14 Jan/.test(await panel()) && (await level('.month')), await panel());
  await hours(16 * 24);
  await hours(16 * 24);
  check('also when a month has gone by', /14 Jan/.test(await panel()) && /January/.test(await page.locator('.month .head-title').innerText()) && (await level('.month')), await panel());
  await page.keyboard.press('t');
  await page.keyboard.press('w');
  await sleep(1200);
  const week = () => page.locator('.week .head-title').innerText().then((t) => t.replace(/\s+/g, ' '));
  const was = await week();
  await hours(7 * 24);
  check('the week goes along', (await week()) !== was && (await level('.week')) && (await page.locator('.week .page:not([inert]) .wbg rect[style*="--today"]').count()) === 1, `${was} -> ${await week()}`);
  await page.keyboard.press('ArrowRight');
  await sleep(1000);
  const next = await week();
  await hours(7 * 24);
  check('another week stays', (await week()) === next && (await level('.week')), `${next} -> ${await week()}`);
  await page.keyboard.press('t');
  await page.keyboard.press('d');
  await sleep(1000);
  const day = () => page.locator('.dayroom').getAttribute('aria-label');
  const a = await day();
  await hours(24);
  const b = await day();
  check('the page of today is that of the new day', a !== b && (await level('.dayroom')) && /Today/.test(await page.locator('.dayroom .page:not([inert])').innerText()), `${a} -> ${b}`);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await sleep(1000);
  const c = await day();
  await hours(24);
  check('that of another day stays', (await day()) === c && (await level('.dayroom')) && /Tomorrow/.test(await page.locator('.dayroom .page:not([inert])').innerText()), `${c} -> ${await day()}`);
}, HOURS);

part('far away and back', farAndBack);
part('far away and back without movement', farAndBack, { reducedMotion: 'reduce' });

// ---------------------------------------------------------------- other shapes of phone

part('turning the phone', async ({ page, f, check }) => {
  await f.drag([200, 700], [200, 180], { ms: 90 });
  await still(page, '.timeline .strip, .timeline', 300);
  await sleep(600);
  const top = () => page.evaluate(() => [...document.querySelectorAll('.timeline [data-day]')].find((e) => e.getBoundingClientRect().bottom > 130)?.dataset.day);
  const was = await top();
  await page.setViewportSize({ width: 844, height: 390 });
  const week = page.locator('.side .week');
  await week.waitFor();
  await sleep(500);
  check('on its side there is the week, edge to edge', (await week.boundingBox()).width === 844 && (await page.locator('.dock').count()) === 0);
  await f.flick([600, 250], [250, 254], 120);
  await sleep(500); // a second swipe on top of the first would only be a longer one
  await f.flick([600, 250], [250, 254], 120);
  await sleep(900);
  await page.locator('.side .page:not([inert]) .wday').nth(2).click({ position: { x: 30, y: 14 } });
  await page.locator('.dayroom').waitFor();
  await sleep(700);
  check('a day opens from there', await page.locator('.dayroom').isVisible());
  await page.keyboard.press('Escape');
  await sleep(700);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.dock').waitFor();
  await sleep(500);
  check('upright the days are back, at the day last seen', Number(await top()) >= Number(was) + 6, `${was} then ${await top()}`);
  await page.setViewportSize({ width: 844, height: 390 });
  await sleep(500);
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(500);
  const again = await top();
  await page.setViewportSize({ width: 844, height: 390 });
  await sleep(300);
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(900);
  check('turning alone does not move it', (await top()) === again, `${again} then ${await top()}`);
});

part('short screens', async ({ page, check }) => {
  for (const [w, h] of [[375, 553], [320, 568], [375, 667], [393, 659]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.locator('.dock button', { hasText: 'Month' }).click();
    await still(page, '.pager', 200);
    await sleep(900);
    const r = await page.evaluate(() => {
      const box = (e) => e.getBoundingClientRect();
      const cells = [...document.querySelectorAll('.month .page:not([inert]) .cell[data-day]')];
      const by = new Map(cells.map((c) => [Number(c.dataset.day), box(c.querySelector('b'))]));
      let clash = 0;
      for (const [d, a] of by) if (by.has(d + 7) && a.bottom > by.get(d + 7).top + 3) clash++;
      const panel = box(document.querySelector('.panel'));
      const dock = box(document.querySelector('.dock .pill'));
      const add = box(document.querySelector('.dock .add'));
      const last = [...document.querySelectorAll('.panel li')].at(-1);
      return { clash, low: [...by.values()].filter((b) => b.bottom > panel.top + 2).length, row: box(last).bottom <= dock.top + 4, round: Math.abs(add.width - add.height) < 1, inside: add.right <= innerWidth - 8 };
    });
    check(`${w} by ${h}: no week runs into another`, !r.clash && !r.low, JSON.stringify(r));
    check(`${w} by ${h}: the day below is readable, the buttons keep their shape`, r.row && r.round && r.inside, JSON.stringify(r));
    await page.locator('.dock button', { hasText: 'Days' }).click();
    await still(page, '.pager', 200);
  }
});

// ---------------------------------------------------------------- much to say in little room

const entry = (title, from, to, more = '') => {
  const day = from.length === 8 ? ';VALUE=DATE' : '';
  return `BEGIN:VEVENT\r\nUID:${title}\r\nDTSTAMP:20261201T000000Z\r\nDTSTART${day}:${from}\r\nDTEND${day}:${to}\r\nSUMMARY:${title}\r\n${more}END:VEVENT\r\n`;
};
const FULL = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Full\r\n${[
  entry('Stand-up', '20261201T091500', '20261201T093000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR\r\n'),
  entry('Quick call', '20261222T103000', '20261222T104500'),
  entry('Lunch with everybody from the office', '20261222T124500', '20261222T131500'),
  entry('Parent-teacher conference', '20261222T150000', '20261222T160000'),
  entry('Night train', '20261222T224500', '20261223T124500'),
  entry('A long stay with friends in the mountains', '20261224', '20261230'),
  entry('Concert', '20261224T193000', '20261224T220000'),
].join('')}END:VCALENDAR\r\n`;
const own = async (page, file = FULL, said = /Full: 7/) => {
  await page.locator(':is(.left, .pane:not([inert])) button[aria-label^="Calendars and settings"]').first().click();
  await page.getByRole('button', { name: 'Use my calendar' }).click();
  await page.locator('input[type=file]').first().setInputFiles({ name: 'full.ics', mimeType: 'text/calendar', buffer: Buffer.from(file) });
  await until(async () => said.test(await says(page)));
  for (let i = 0; i < 3 && (await page.locator('.layer').count()); i++) await page.keyboard.press('Escape').then(() => sleep(450));
  await page.locator('.timeline .ln .dot').first().waitFor();
};
/** Times that come too close to the mark beside them. */
const crowded = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.timeline .ln, .panel .ln')].flatMap((line) => {
      const t = line.querySelector('time');
      const mark = line.querySelector('.dot, .tick, .cake');
      if (!t?.textContent || !mark) return [];
      const r = document.createRange();
      r.selectNodeContents(t);
      const gap = mark.getBoundingClientRect().left - r.getBoundingClientRect().right;
      return gap < 2 ? [`${t.textContent}: ${gap.toFixed(1)}`] : [];
    }),
  );
const noon = { locale: 'en-US', timezoneId: 'America/New_York', now: '2026-12-22T16:35:00Z' }; // 11:35 am

part('a low window', async ({ page, check }) => {
  check('all four views are there', (await page.locator('.pill button').count()) === 4, await page.locator('.pill button').count());
  for (const [key, sel] of [['y', '.year .page:not([inert]) .ridge'], ['m', '.month .page:not([inert]) .cell'], ['w', '.week .page:not([inert]) .wcard'], ['d', '.dayroom .page:not([inert]) .hnum']]) {
    await page.keyboard.press(key);
    await sleep(900);
    const seen = await page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 20 && r.top > 30 && r.top + 12 < innerHeight; }).length, sel);
    check(`${key}: ${sel.split(' ').at(-1)}`, seen >= { y: 12, m: 28, w: 7, d: 1 }[key], seen);
  }
}, { ...COMPUTER, viewport: { width: 900, height: 470 } });

part('a full calendar on a phone', async ({ page, check }) => {
  await own(page);
  check('there are wide times', /12:45\u202fpm/.test(await page.locator('.timeline').innerText()) && /– 12:45/.test(await page.locator('.timeline').innerText()));
  const near = [];
  for (const [w, h] of [[320, 568], [375, 667], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(350);
    near.push(...(await crowded(page)));
  }
  check('no time runs into its mark', !near.length, near.join(', '));
  // The third line and those below it have the room under the weather as well.
  const ends = await page.locator('.band.today .ln').evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().right)));
  check('from the third line on titles use the whole width', ends[2] > ends[1] + 30 && ends[2] <= 390 - 12, ends.join());
  await page.keyboard.press('w');
  await sleep(1000);
  const hours = () => page.locator('.page:not([inert]) .vscroll').evaluate((e) => Number(e.dataset.from) + e.scrollTop / parseFloat(getComputedStyle(e.querySelector('.hgrid')).getPropertyValue('--px')));
  const first = await page.locator('.page:not([inert]) .vscroll').getAttribute('data-from');
  const seen = await page.evaluate(() => {
    const now = document.querySelector('.page:not([inert]) .hnow').getBoundingClientRect().top;
    return now > document.querySelector('.page:not([inert]) .vscroll').getBoundingClientRect().top + 10 && now < innerHeight * 0.7;
  });
  check('a night on the train does not hide the day', first === '0' && seen, `from ${first}, ${seen}`);
  const h0 = await hours();
  await page.getByRole('button', { name: '24 h' }).click();
  await sleep(300);
  await page.keyboard.press('ArrowRight');
  await sleep(900);
  await page.getByRole('button', { name: '24 h' }).click();
  await sleep(300);
  check('another week, beginning later in the day, shows the same hours', (await page.locator('.page:not([inert]) .vscroll').getAttribute('data-from')) !== '0' && Math.abs((await hours()) - h0) < 0.1, `${h0} -> ${await hours()}`);
  await page.keyboard.press('t');
  await sleep(700);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByRole('radio', { name: 'Cards' }).click();
  await sleep(500);
  const cards = await page.evaluate(() =>
    [...document.querySelectorAll('.page:not([inert]) .wcard ul')].map((u) => ({
      text: [...u.children].map((l) => l.innerText.replace(/\s+/g, ' ')).join(' / '),
      whole: [...u.children].every((l) => l.getBoundingClientRect().bottom <= u.getBoundingClientRect().bottom + 0.5),
    })),
  );
  check('cards show whole lines, and how many more there are', cards.every((c) => c.whole) && /Lunch.*Parent.*Night train \+2$/.test(cards[2].text), JSON.stringify(cards.map((c) => c.text)));
  await page.keyboard.press('m');
  await sleep(900);
  await page.getByRole('radio', { name: 'Titles' }).click();
  await sleep(1200);
  const name = await page.evaluate(() => {
    const t = [...document.querySelectorAll('.month .page:not([inert]) .sea text')].map((e) => ({ text: e.textContent, w: e.getBBox().width }));
    return { t, col: innerWidth / 7 };
  });
  check('the name of a long stay runs along it', name.t[0]?.w > name.col * 1.6 && /^A long stay/.test(name.t[0].text), JSON.stringify(name));
}, { ...noon, ...HOURS });

part('a full calendar on a computer', async ({ page, check }) => {
  await own(page);
  const near = [];
  for (const [w, h] of [[800, 1100], [1024, 768], [1200, 609]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(400);
    near.push(...(await crowded(page)));
  }
  check('no time runs into its mark', !near.length, near.join(', '));
  const cell = (d) => page.locator(`.month .page:not([inert]) .cell[data-day="${d}"]`).innerText().then((t) => t.replace(/\s+/g, ' ').trim());
  check('with little room, the month tells what is special', /^22 3 more Quick call Lunch/.test(await cell(20809)), await cell(20809));
  check('an ordinary day shows its ordinary thing', /^21 Stand-up$/.test(await cell(20808)), await cell(20808));
  await page.setViewportSize({ width: 1440, height: 900 });
  await sleep(600);
  check('with more room, all of it, in order', /^22 Stand-up Quick call Lunch.*Parent.*Night train$/.test(await cell(20809)), await cell(20809));
  const long = page.locator('.timeline .ln', { hasText: 'Lunch with everybody' }).first();
  await long.hover();
  check('a title cut off in the list is told in full', /^Lunch with everybody from the office\n/.test(await long.evaluate((e) => e.title)), await long.evaluate((e) => e.title));
  await page.keyboard.press('w');
  await sleep(900);
  await page.getByRole('radio', { name: 'Cards' }).click();
  await page.setViewportSize({ width: 800, height: 1100 });
  await sleep(600);
  const wraps = await page.locator('.right .page:not([inert]) .wcard header button').evaluateAll((b) => b.filter((e) => e.getBoundingClientRect().height > 34).length);
  check('on a small tablet the names of the days stay on one line', wraps === 0, `${wraps}`);
}, { ...noon, viewport: { width: 1200, height: 609 }, hasTouch: false, isMobile: false });

// ---------------------------------------------------------------- how it opens, and how it is said

part('a week opens on the cards', async ({ page, check }) => {
  const shape = () => page.evaluate(() => (document.querySelector('.week .page:not([inert]) .hgrid') ? 'hours' : document.querySelector('.week .page:not([inert]) .wcard') ? 'cards' : 'nothing'));
  const stored = () => page.evaluate(() => JSON.parse(localStorage['eventide.settings']));
  await page.keyboard.press('w');
  await sleep(900);
  check('also where an older version had stored the hours', (await shape()) === 'cards', await shape());
  check('everything else is as it was left', (await page.locator('.timeline .band.today .date u').count()) === 0 && !(await page.locator('.wcard .moon, .band .moon').count()));
  await page.getByRole('radio', { name: 'Hours' }).click();
  await until(async () => (await shape()) === 'hours');
  const s = await stored();
  check('what is chosen now is stored', s.form === 1 && s.week === 'hours' && s.moon === false && s.copy.as === '' && s.copy.busy === true, JSON.stringify({ form: s.form, week: s.week, moon: s.moon, copy: s.copy }));
  await page.reload();
  await page.locator('.timeline [data-occ]').first().waitFor();
  await sleep(400);
  await page.keyboard.press('w');
  await sleep(900);
  check('and is still so the next time', (await shape()) === 'hours', await shape());
  // Opened from a file, this browser now and then forgets what was stored just before. From an address it does not.
}, { address: 'https://eventide.test/', stored: { week: 'hours', moon: false, weekNumbers: false, copy: { busy: true, as: 'Busy' } } });

part('a stay is named once', async ({ page, check }) => {
  // Cabin, from Sunday the 27th to Wednesday the 30th.
  await page.locator('.timeline .scroller').evaluate((e) => (e.scrollTop += 700));
  await sleep(300);
  const days = (sel) => page.locator(sel).evaluateAll((l) => l.map((e) => Number(e.closest('[data-day]').dataset.day) - 20809).join(' '));
  const named = await page.locator('.timeline .ln', { hasText: 'Cabin' }).evaluateAll((l) => l.map((e) => `${Number(e.closest('[data-day]').dataset.day) - 20809}: ${e.querySelector('em')?.innerText}`).join(', '));
  check('on its first day and on the first of a week, with how long it lasts', named === '5: until 30 Dec, 6: until 30 Dec', named);
  check('a line goes along all its days', (await days('.timeline .ribbon')).startsWith('5 6 7 8'), await days('.timeline .ribbon'));
  const clash = await page.evaluate(() => {
    const out = [];
    for (const r of document.querySelectorAll('.timeline .ribbon')) {
      const a = r.getBoundingClientRect();
      for (const t of r.closest('.band').querySelectorAll('.ln time, .date b')) {
        const words = document.createRange();
        words.selectNodeContents(t);
        const b = words.getBoundingClientRect();
        if (b.width && a.left < b.right - 0.5 && a.right > b.left + 0.5) out.push(`${t.innerText} at ${b.left.toFixed(0)}..${b.right.toFixed(0)}, line ${a.left.toFixed(0)}..${a.right.toFixed(0)}`);
      }
    }
    return out;
  });
  check('and crosses neither a date nor a time', !clash.length, clash.join(', '));
  await page.keyboard.press('t');
  await page.keyboard.press('w');
  await sleep(900);
  await page.keyboard.press('ArrowRight');
  await sleep(900);
  const cards = await page.locator('.week .page:not([inert]) .wcard').evaluateAll((l) => l.slice(0, 4).map((e) => `${(/Cabin/.exec(e.querySelector('ul').innerText) ?? ['-'])[0]}${e.querySelectorAll('.stay').length}`).join(' '));
  check('the same on the cards of a week', cards === 'Cabin1 -1 -1 -0', cards);
});

part('letters for the family', async ({ page, check }) => {
  const letters = () => page.locator('.timeline .ln', { hasText: 'Swimming, Ella' }).first().locator('.dot').innerText();
  await page.locator('.timeline .scroller').evaluate((e) => (e.scrollTop += 300));
  await sleep(300);
  check('a dot has none unless somebody wants it', (await letters()) === '', await letters());
  const people = async () => {
    await page.getByRole('button', { name: 'Calendars and settings' }).first().click();
    await page.locator('.menusheet button', { hasText: 'People' }).click();
    await page.locator('.people .home').waitFor();
    await sleep(400);
  };
  await people();
  const on = page.getByRole('switch', { name: 'Letters on the dots' });
  await on.click();
  check('somebody at home has theirs on the dot', (await letters()) === 'E', await letters());
  await page.locator('.home .chip', { hasText: 'Another name' }).click();
  await page.getByLabel('Name of somebody at home').fill('Emil');
  await page.keyboard.press('Enter');
  const chips = await page.locator('.home .chip.on').allInnerTexts();
  check('two that begin alike get two letters', chips.map((t) => t.replace(/\s+/g, ' ').trim()).join(', ') === 'El Ella, Em Emil', chips.join().replace(/\s+/g, ' '));
  await page.locator('.home .chip', { hasText: 'Emil' }).click();
  await on.click();
  await page.locator('.home .chip', { hasText: 'Ella' }).first().click();
  check('without a name there is nothing to choose, and a plain dot', !(await on.count()) && (await letters()) === '', await letters());
  await page.locator('.home .chip', { hasText: 'Ella' }).first().click();
  check('the first name brings its letter along', (await on.isChecked()) && (await letters()) === 'E', await letters());
});

// ---------------------------------------------------------------- how it is laid out

/** Opens Appearance at how everything is laid out, with the days behind it. */
const layout = async (page) => {
  await page.locator(':is(.left, .side, .pane:not([inert])) button[aria-label^="Calendars and settings"]').first().click();
  await page.locator('.menusheet').getByRole('button', { name: 'Appearance' }).click();
  await page.locator('.themes').getByRole('radio', { name: 'Layout' }).click();
  await until(async () => (await page.locator('.layer').count()) === 1);
  await sleep(900);
};
const scale = (page, name) => page.locator('.scale', { hasText: name }).locator('div');
/** Where a step of a scale is. */
const spot = async (page, name, i) => {
  await scale(page, name).scrollIntoViewIfNeeded();
  const b = await scale(page, name).boundingBox();
  const n = (await scale(page, name).locator('s').count()) - 1;
  return [b.x + 14 + ((b.width - 28) * i) / n, b.y + b.height / 2];
};
const kept = (page) => page.evaluate(() => JSON.parse(localStorage['eventide.settings']));
/** What the days look like behind it, once they have settled. */
const days = async (page) => {
  await sleep(60);
  await still(page, '.timeline .scroller', 100);
  await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running' && Number.isFinite(a.effect.getComputedTiming().endTime)));
  return page.evaluate(() => {
    const one = (s) => document.querySelector(`.timeline ${s}`);
    const sky = one('.skypanel').getBoundingClientRect();
    const today = one('.band.today').getBoundingClientRect();
    const crest = one('.band.today .crest');
    return {
      sky: Math.round(sky.height),
      gap: Math.round((today.top - sky.bottom) * 10) / 10,
      top: Math.round(sky.top),
      today: Math.round(today.top),
      words: parseFloat(getComputedStyle(one('.band.today .ln .name')).fontSize),
      line: Math.round(one('.band.today .ln .name').getBoundingClientRect().height),
      wave: crest && !/scaleY\(0\)/.test(crest.firstElementChild.style.transform) ? Math.round(crest.getBoundingClientRect().height * 10) / 10 - 2 : 0,
      far: Math.round(one('.band.today').nextElementSibling.getBoundingClientRect().top - today.top),
    };
  });
};
const rises = (list) => list.every((x, i) => !i || x > list[i - 1]);

part('the layout, tried on live', async ({ page, check }) => {
  await page.locator('.pill button', { hasText: 'Week' }).click();
  await until(async () => (await dock(page)) === 'Week');
  await sleep(700);
  await page.keyboard.press('ArrowRight');
  await sleep(900);
  await layout(page);
  check('the days come up behind it', (await dock(page)) === 'Days', await dock(page));
  const usual = await days(page);
  const at = async (name, n) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      await page.touchscreen.tap(...(await spot(page, name, i)));
      out.push(await days(page));
    }
    return out;
  };
  const sky = await at('Height', 5);
  check('every step of the sky is higher than the last', rises(sky.map((x) => x.sky)), sky.map((x) => x.sky).join(' '));
  check('it is seen from the top, and today follows right below it', sky.every((x) => x.top === 0 && x.gap === 0), JSON.stringify(sky.map((x) => [x.top, x.gap])));
  const words = await at('Text', 4);
  check('the words grow', rises(words.map((x) => x.words)) && words.every((x) => x.line >= x.words * 1.5), JSON.stringify(words.map((x) => [x.words, x.line])));
  check('today stands under the heading for that', words.every((x) => x.today > 54 && x.today < 110), words.map((x) => x.today).join(' '));
  await page.touchscreen.tap(...(await spot(page, 'Text', 0)));
  const room = await at('Space', 4);
  check('there is more room from line to line', rises(room.map((x) => x.line)) && rises(room.map((x) => x.far)), JSON.stringify(room.map((x) => [x.line, x.far])));
  const waves = await at('Waves', 4);
  check('from flat water to high waves', waves[0].wave === 0 && rises(waves.map((x) => x.wave)), waves.map((x) => x.wave).join(' '));
  const mine = await kept(page);
  check('all of it is stored', [mine.sky, mine.words, mine.room, mine.waves].join() === '4,0,3,3', [mine.sky, mine.words, mine.room, mine.waves].join());
  await page.locator('.themes').getByRole('button', { name: 'Back to the usual' }).click();
  const back = await days(page);
  check('one button brings the usual back', JSON.stringify({ ...back, top: 0, today: 0 }) === JSON.stringify({ ...usual, top: 0, today: 0 }), JSON.stringify([usual, back]));
  check('and has nothing more to do then', !(await page.getByRole('button', { name: 'Back to the usual' }).count()));
  await page.locator('.toast button').click();
  const again = await kept(page);
  check('which can be undone', [again.sky, again.words, again.room, again.waves].join() === '4,0,3,3', [again.sky, again.words, again.room, again.waves].join());
  await page.locator('.themes').getByRole('radio', { name: 'Colours' }).click();
  check('for the colours it goes back to where it was', await until(async () => (await dock(page)) === 'Week'), await dock(page));
  await page.locator('.themes').getByRole('radio', { name: 'Layout' }).click();
  await until(async () => (await dock(page)) === 'Days');
  await sleep(500);
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer').count()));
  check('and so it does in the end', await until(async () => (await dock(page)) === 'Week'), await dock(page));
  await sleep(900);
  check('at the same week as before', /28/.test(await page.locator('.week .head-title').first().innerText()), (await page.locator('.week .head-title').first().innerText()).replace(/\s+/g, ' '));
  await page.reload();
  await page.locator('.timeline [data-occ]').first().waitFor();
  const next = await days(page);
  check('it is the same the next time', next.sky === sky[4].sky && next.line === room[3].line && next.wave === waves[3].wave, JSON.stringify(next));
}, { address: 'https://eventide.test/' });

part('a finger on a scale', async ({ page, f, check }) => {
  await layout(page);
  const value = async () => (await kept(page)).room ?? 1;
  const from = await spot(page, 'Space', 1);
  const to = await spot(page, 'Space', 3);
  await f.drag(from, [to[0], to[1] + 9], { ms: 300 });
  check('drags it along', (await value()) === 3, await value());
  await f.drag([to[0], to[1]], [from[0] - 90, to[1] - 6], { ms: 300 });
  check('and back to the least, also beyond the end', (await value()) === 0, await value());
  const body = page.locator('.themes .sheet-body');
  const before = await body.evaluate((e) => e.scrollTop);
  const at = await spot(page, 'Space', 2);
  await f.drag([at[0], at[1]], [at[0] + 5, at[1] - 90], { ms: 220 });
  await sleep(400);
  check('on its way up the sheet it changes nothing', (await value()) === 0 && (await body.evaluate((e) => e.scrollTop)) > before + 40, `${await value()}, ${before} to ${await body.evaluate((e) => e.scrollTop)}`);
  await page.touchscreen.tap(...(await spot(page, 'Space', 2)));
  check('a touch goes to the step nearest to it', (await value()) === 2, await value());
  const slider = page.getByRole('slider', { name: 'Space' });
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  check('keys move it too, and it says in words where it is', (await value()) === 3 && (await slider.getAttribute('aria-valuetext')) === 'Airiest', `${await value()} ${await slider.getAttribute('aria-valuetext')}`);
  await page.keyboard.press('Home');
  check('to either end', (await value()) === 0, await value());
});

/** Chooses something on or off, and says how often `sel` is in the list of days before and after. */
const flips = async (page, name, sel) => {
  const n = () => page.locator(`.timeline ${sel}`).count();
  const before = await n();
  const chip = page.locator('.themes').getByRole('button', { name, exact: true });
  await chip.scrollIntoViewIfNeeded();
  await chip.click();
  await sleep(150);
  return [before, await n()];
};
part('what the days show', async ({ page, check }) => {
  await layout(page);
  for (const [name, sel] of [['Rain and snow as it falls', '.fall'], ['Sun and moon', '.disc'], ['The day in words', '.brief'], ['Weather', '.wx > svg'], ['Week numbers', '.date u'], ['New and full moons', '.moonmark']]) {
    const [on, off] = await flips(page, name, sel);
    check(`${name}: there, and gone`, on > 0 && off === 0, `${on} to ${off}`);
  }
  const ends = () => page.locator('.band.today .ln', { hasText: 'Design review' }).locator('time').innerText();
  const before = await ends();
  await flips(page, 'End time', 'time');
  check('when something ends', before === '13:30' && (await ends()) === '13:30–14:30', `${before} to ${await ends()}`);
  const [without, places] = await flips(page, 'Place', '.ln .at');
  check('where it is', !without && places > 0, `${without} to ${places}`);
  const [none, slim] = await flips(page, 'Narrow empty days', '.band.slim');
  const high = await page.locator('.timeline .band.slim').first().evaluate((e) => e.offsetHeight);
  check('a day with nothing on it takes one line', !none && slim > 0 && high < 70, `${none} to ${slim}, ${high}`);
}, { now: '2026-12-22T12:20:00Z', stored: { form: 1, hidden: ['personal', 'home'] } });

part('stars, or none', async ({ page, check }) => {
  await layout(page);
  const [on, off] = await flips(page, 'Stars at night', '.stars');
  check('at night', on === 1 && off === 0, `${on} to ${off}`);
  const [moon, none] = await flips(page, 'Sun and moon', '.disc.moon');
  check('and the moon', moon === 1 && none === 0, `${moon} to ${none}`);
}, { now: '2026-12-22T21:35:00Z' });

part('a dot, a bar or a letter', async ({ page, check }) => {
  const marks = (where) => page.evaluate((where) => {
    const all = [...document.querySelectorAll(where)].filter((e) => e.checkVisibility());
    return { bars: all.filter((e) => e.matches('.bar')).length, dots: all.filter((e) => !e.matches('.bar')).length, letters: all.map((e) => e.innerText).join('') };
  }, where);
  await layout(page);
  const seg = page.getByRole('radiogroup', { name: 'Mark before an event' });
  await seg.scrollIntoViewIfNeeded();
  const plain = await marks('.timeline .ln .dot');
  check('dots without letters are what is usual', plain.dots > 5 && !plain.bars && !plain.letters, JSON.stringify(plain));
  const ticks = await page.locator('.timeline .tick').count();
  await seg.getByRole('radio', { name: 'Bar' }).click();
  const bars = await marks('.timeline .ln .dot');
  check('bars instead', bars.bars === plain.dots && !bars.dots, JSON.stringify(bars));
  check('what is to be ticked off keeps its circle', ticks > 0 && (await page.locator('.timeline .tick').count()) === ticks, ticks);
  await seg.getByRole('radio', { name: 'Letter' }).click();
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer').count()));
  await page.keyboard.press('w');
  await sleep(900);
  const cards = await marks('.week .page:not([inert]) .wcard li .dot');
  check('letters, in the other views too', cards.letters === 'E' && !cards.bars, JSON.stringify(cards));
});

part('letters without a name', async ({ page, check }) => {
  await page.locator('.pane:not([inert]) button[aria-label^="Calendars and settings"]').click();
  await page.getByRole('button', { name: 'People' }).click();
  await page.locator('.home .chip', { hasText: 'Ella' }).first().click();
  for (let i = 0; i < 2; i++) await page.keyboard.press('Escape').then(() => sleep(500));
  await layout(page);
  const letter = page.getByRole('radio', { name: 'Letter', exact: true });
  await letter.scrollIntoViewIfNeeded(); // at the lower edge of the sheet
  await letter.click();
  await sleep(700);
  const hint = page.getByRole('button', { name: 'Give their names under People' });
  const b = await hint.boundingBox();
  check('it says what is missing, where it can be seen', b.y > 400 && b.y + b.height <= 844, JSON.stringify(b));
  await hint.click();
  await page.locator('.home .chip', { hasText: 'Ella' }).first().click();
  await page.keyboard.press('Escape');
  await sleep(600);
  check('and is content with a name', !(await hint.count()) && (await page.locator('.timeline .dot.who').first().innerText()) === 'E');
});

part('from the settings to the layout', async ({ page, check }) => {
  await page.locator('.pill button', { hasText: 'Month' }).click();
  await sleep(700);
  await page.locator('.pane:not([inert]) button[aria-label^="Calendars and settings"]').click();
  await page.locator('.menusheet').getByRole('button', { name: 'Settings' }).click();
  await page.locator('.settings .line', { hasText: 'Layout' }).click();
  await until(async () => (await page.locator('.layer').count()) === 1);
  check('straight there, with nothing in between', (await page.locator('.themes').getByRole('radio', { name: 'Layout' }).getAttribute('aria-checked')) === 'true' && (await dock(page)) === 'Days', await dock(page));
  await page.locator('.themes .sheet-head').getByRole('button', { name: 'Close' }).click();
  await until(async () => !(await page.locator('.layer').count()));
  check('and back to the month', (await dock(page)) === 'Month', await dock(page));
});

part('laid out beside a larger view', async ({ page, check }) => {
  await layout(page);
  const box = (s) => page.locator(s).first().boundingBox();
  const [sheet, sky, month] = [await box('.themes .sheet'), await box('.left .skypanel'), await box('.right .month')];
  check('the sheet leaves the days free', sheet.x >= sky.x + sky.width, JSON.stringify([sheet, sky]));
  await page.mouse.click(...(await spot(page, 'Height', 0)));
  await sleep(700);
  check('the sky follows a click', (await box('.left .skypanel')).height < sky.height - 40, `${sky.height} to ${(await box('.left .skypanel')).height}`);
  const [x, y] = await spot(page, 'Space', 1);
  const [to] = await spot(page, 'Space', 3);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(to + 60, y + 4, { steps: 8 });
  await page.mouse.up();
  check('and a scale the mouse', (await kept(page)).room === 3, (await kept(page)).room);
  check('the view beside it stays', !!month && (await page.locator('.right .month').count()) > 0);
  const views = await page.locator('.themes .line', { hasText: 'Opens with' }).locator('option').allInnerTexts();
  check('it opens with one of those beside the days', views.join() === 'The week,The month,The year,The view used last', views.join());
}, COMPUTER);

part('the way there, in the sample', async ({ page, check }) => {
  const layers = page.locator('.layer');
  const top = page.locator('.layer').last();
  const shut = async () => {
    for (let i = 0; i < 8 && (await layers.count()); i++) {
      await page.keyboard.press('Escape');
      await sleep(120);
    }
  };
  const openEvent = async (title) => {
    await shut();
    await page.keyboard.press('/');
    await page.getByRole('searchbox').fill(title);
    await page.locator('.found button', { hasText: title }).first().click();
    await page.getByRole('dialog', { name: title }).waitFor();
    await sleep(700);
  };
  const event = page.locator('.layer.event');
  await openEvent('Lunch with Maya');
  const said = await event.innerText();
  check('says how long it takes from home, and when to leave', /\b(10|15|20) min from home\s+Leave at 1[12]:\d\d, without traffic/.test(said), said);
  await event.getByRole('button', { name: /^Add \d+ min from home/ }).click();
  check('one tap makes it part of the event', await until(async () => /Leave at 1[12]:\d\d, (10|15|20) min on the way/.test(await event.innerText())), await event.innerText());
  await event.getByRole('button', { name: 'Edit' }).click();
  const editor = page.locator('.layer.editor');
  await editor.waitFor();
  await sleep(700);
  const trips = editor.locator('.trips');
  check('the editor knows where that time is from', /\bon\b/.test(await trips.locator('button').first().getAttribute('class')), await trips.innerText());
  check('and that it is an estimate here', /Estimated from the distance/.test(await editor.innerText()));
  await editor.locator('.wipe').click();
  const travel = editor.getByLabel('Travel time');
  check('without a place there is no way', (await until(async () => (await travel.inputValue()) === '0')) && !(await trips.count()) && (await editor.getByLabel('Place', { exact: true }).inputValue()) === '', await travel.inputValue());
  await shut();

  await page.locator('.pane:not([inert]) button[aria-label^="Calendars and settings"]').click();
  await page.locator('.menusheet').getByRole('button', { name: 'Settings' }).click();
  await sleep(600);
  const row = page.getByRole('button', { name: /^Home and work/ });
  check('the settings name it', /Park Road 1/.test(await row.innerText()), await row.innerText());
  await row.click();
  await sleep(600);
  const home = top.getByLabel('Home', { exact: true });
  await top.locator('.wipe').click();
  await home.click();
  await sleep(300);
  check('an empty field does not offer the places one goes to', !(await top.locator('.quicklen').count()));
  await page.keyboard.press('Escape');
  await sleep(500);
  check('it can be taken away', /Add/.test(await row.innerText()), await row.innerText());
  await openEvent('Ella’s recital');
  check('and then nothing is said', !/from home/.test(await event.innerText()) && (await event.getByRole('button', { name: 'Map' }).count() + await event.getByRole('link', { name: 'Map' }).count()) === 1, await event.innerText());
  await event.getByRole('button', { name: 'Edit' }).click();
  await editor.waitFor();
  await sleep(700);
  await trips.getByRole('button', { name: 'Suggest the driving time' }).click();
  await sleep(700);
  check('the editor offers to begin with it', await home.isVisible());
  await home.fill('Berl');
  await top.locator('.finds button', { hasText: 'Berlin' }).click();
  await page.keyboard.press('Escape');
  await sleep(600);
  check('and has the answer on coming back', /min from home/.test(await trips.innerText().catch(() => 'nothing')), await trips.innerText().catch(() => 'nothing'));
  const box = await trips.boundingBox();
  check('in full', box.x >= 0 && box.x + box.width <= page.viewportSize().width, JSON.stringify(box));
});

part('a notch the phone tells about late', async ({ page, check }) => {
  const at = (css) => page.locator(css).first().evaluate((e) => Math.round(e.getBoundingClientRect().top));
  const [name, words] = [await at('.thead .tline'), await at('.skywords > *')];
  await sleep(600); // the app has looked for it, twice
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
  check('the month goes down', await until(async () => (await at('.thead .tline')) === name + 59), await at('.thead .tline'));
  check('and what is told below it with it', await until(async () => (await at('.skywords > *')) === words + 59, 1500), `${words} to ${await at('.skywords > *')}`);
});

part('the view it opens with', async ({ page, check }) => {
  const opens = async () => {
    await page.reload();
    await page.locator('.timeline [data-occ]').first().waitFor({ state: 'attached' });
    await sleep(500);
    const x = await page.locator('.pane:not([inert])').evaluate((e) => e.getBoundingClientRect().x);
    return `${await dock(page)} ${Math.round(x)}`;
  };
  await layout(page);
  const pick = page.locator('.themes .line', { hasText: 'Opens with' }).locator('select');
  await pick.selectOption({ label: 'The year' });
  check('the one that was chosen', (await opens()) === 'Year 0', await opens());
  check('with all of it there', (await page.locator('.year .page:not([inert]) .ridge').count()) === 12);
  await page.locator('.pill button', { hasText: 'Days' }).click();
  await until(async () => (await dock(page)) === 'Days');
  await sleep(700);
  check('from there, today is at the top of the days', (await page.locator('.timeline .skypanel').evaluate((e) => Math.round(e.getBoundingClientRect().top))) === 0);
  await layout(page);
  await pick.selectOption({ label: 'The view used last' });
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer').count()));
  await page.locator('.pill button', { hasText: 'Month' }).click();
  await until(async () => (await dock(page)) === 'Month');
  check('or where one was last', (await opens()) === 'Month 0', await opens());
  await layout(page);
  await pick.selectOption({ label: 'The days' });
  check('and the days again', (await opens()) === 'Days 0' && (await kept(page)).start === null, await opens());
}, { address: 'https://eventide.test/' });

part('for the left hand', async ({ page, check }) => {
  const box = (s) => page.locator(s).first().boundingBox();
  await layout(page);
  await page.getByRole('radiogroup', { name: 'Plus button' }).getByRole('radio', { name: 'Left' }).click();
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.layer').count()));
  await page.locator('.timeline .scroller').evaluate((e) => (e.scrollTop += 1500));
  await page.locator('.tonow.on').waitFor();
  await sleep(600);
  for (const [w, h] of [[390, 844], [320, 568], [844, 390]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(700);
    const add = await box('.add');
    const pill = w < h && (await box('.pill'));
    check(`the button to add is on the left at ${w} px`, add.x < 40 && add.x > 0 && (!pill || (pill.x >= add.x + add.width && pill.x + pill.width <= w)), JSON.stringify([add, pill]));
    if (!pill) continue;
    const now = await box('.tonow.on');
    check('and the way back to today stands above it', now.x < 40 && now.y + now.height <= add.y, JSON.stringify([now, add]));
  }
});

part('the largest of everything', async ({ page, check }) => {
  await own(page);
  check('there are wide times', /12:45–1:15\u202fpm/.test(await page.locator('.timeline').innerText()), (await page.locator('.timeline time').allInnerTexts()).join(' '));
  const near = [];
  const cut = [];
  for (const [w, h] of [[320, 568], [390, 844], [800, 1100], [1024, 768]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(400);
    near.push(...(await crowded(page)).map((x) => `${w}: ${x}`));
    // The first letters of every title, even where a time like "10:30–10:45 am" stands before it.
    cut.push(...(await page.locator('.timeline .ln .name span').evaluateAll((l) => l.filter((e) => e.getBoundingClientRect().width < Math.min(50, e.scrollWidth)).map((e) => `${e.textContent} ${Math.round(e.getBoundingClientRect().width)}`))).map((x) => `${w}: ${x}`));
  }
  check('no time runs into its mark', !near.length, near.join(', '));
  check('and there is room for some of the title', !cut.length, cut.join(', '));
}, { ...noon, stored: { form: 1, words: 3, room: 3, waves: 3, sky: 4, ends: true, places: true } });

part('large words on close lines', async ({ page, check }) => {
  const met = [];
  for (const [w, h] of [[320, 568], [390, 844], [1024, 768]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(400);
    met.push(...(await page.evaluate(() => {
      const words = (e) => {
        const r = document.createRange();
        r.selectNodeContents(e);
        return r.getBoundingClientRect();
      };
      return [...document.querySelectorAll('.timeline .band')].flatMap((b) => {
        const wx = words(b.querySelector('.wx'));
        const wave = document.querySelector(`.timeline [data-day="${Number(b.dataset.day) + 1}"] .crest`)?.getBoundingClientRect();
        const lines = [...b.querySelectorAll('.ln .name')].filter((e) => {
          const r = e.getBoundingClientRect();
          return wx.height && r.right > wx.left + 1 && r.top + 4 < wx.bottom && r.bottom - 4 > wx.top;
        });
        return [...lines.map((e) => `${e.innerText} beside the weather`), ...(wave && wx.height && wx.bottom > wave.top + 4 ? [`the weather of ${b.getAttribute('data-day')} under a wave`] : [])];
      });
    })).map((x) => `${w}: ${x}`));
  }
  check('the weather and a moon are in the way of nothing', !met.length, met.join(', '));
}, { stored: { form: 1, words: 3, room: 0 } });

/**
 * Goes through all there is to see, and calls `see` with its name at each stop. `t` gives the words of a button in the language on the page.
 * In two halves, so that they can be walked side by side.
 */
async function tour(half, page, t, see) {
  const back = async () => {
    for (let i = 0; i < 8 && (await page.locator('.layer, .dayroom').count()); i++) {
      await page.keyboard.press('Escape');
      await sleep(90);
    }
    await until(async () => !(await page.locator('.layer, .dayroom').count()));
    await sleep(120);
  };
  const tab = async (i) => {
    await back();
    await page.locator('.pill button').nth(i).click();
    await sleep(600);
  };
  const seg = async (view, i) => {
    await page.locator(`.${view} .seg [role=radio]`).nth(i).click();
    await sleep(500);
  };
  const press = async (en) => {
    await page.locator('.layer').last().getByRole('button', { name: t(en) }).first().click();
    await sleep(500);
  };
  const menu = async (en) => {
    await back();
    await page.locator('.timeline .head-acts button').last().click();
    await page.locator('.menusheet').waitFor();
    await sleep(350);
    if (en) await press(en);
  };
  const event = async (en) => {
    await back();
    await page.locator('.timeline .name', { hasText: t(en) }).first().click();
    await page.locator('.layer.event').waitFor();
    await sleep(450);
  };
  if (half === 'views') {
    await see('the days');
    await tab(3);
    for (const [i, name] of [[0, 'hours'], [1, 'three days'], [2, 'cards']]) await seg('week', i).then(() => see(`a week, ${name}`));
    await tab(1);
    for (const [i, name] of [[1, 'titles'], [0, 'dots']]) await seg('month', i).then(() => see(`a month, ${name}`));
    await tab(0);
    // Where there is little room, a year comes in one kind only.
    if (await page.locator('.year .seg').count()) for (const [i, name] of [[1, 'dates'], [0, 'waves']]) await seg('year', i).then(() => see(`a year, ${name}`));
    else await see('a year');
    await tab(2);
    await page.locator('.band.today .date').click();
    await sleep(900);
    await see('a day');
    await page.locator('.dayroom .page:not([inert]) .dscroll').evaluate((e) => (e.scrollTop = e.scrollHeight));
    await sleep(300);
    await see('a day, further down');
    await event('Lunch with Maya');
    await see('an event');
    await press('Copy');
    await see('a copy of it');
    await event('Stand-up');
    await press('Delete');
    await see('which of them');
    await event('Stand-up');
    await press('Edit');
    await page.getByLabel(t('Repeat'), { exact: true }).selectOption('custom');
    await sleep(300);
    await see('the editor');
    await back();
    await page.keyboard.press('n');
    await sleep(600);
    await see('something new');
    await page.locator('.quick textarea').fill(t('Lunch with Maya') + ' 13:00');
    await sleep(300);
    await see('something new, with words');
    await back();
    await page.keyboard.press('/');
    await sleep(500);
    await see('the search');
    await page.locator('.layer input').first().fill('Maya');
    await sleep(300);
    await see('what it finds');
  } else {
    await menu();
    await see('the menu');
    await page.locator('.menusheet .round').nth(1).click();
    await sleep(400);
    await see('a calendar');
    for (const x of ['Connect or import', 'Use my calendar', 'What’s new', 'Recently deleted', 'People', 'Free times', 'Appearance']) {
      await menu();
      const b = page.locator('.menusheet').getByRole('button', { name: t(x) });
      if (!(await b.count())) continue;
      await press(x);
      await see(x);
    }
    await page.locator('.themes .sheet-head [role=radio]').nth(1).click();
    await sleep(700);
    await see('how it is laid out');
    await press('Sections of the day page');
    await see('the parts of a day');
    await menu('Settings');
    await page.locator('.settings .fold').click();
    await sleep(300);
    await see('the settings');
    await press('Place');
    await see('the place');
  }
  await back();
}

/** Words that are cut off by the edge of the screen, buttons too, and those that need two lines where one is meant. */
const beyond = (page) =>
  page.evaluate(() => {
    const root = [...document.querySelectorAll('.layer')].at(-1) ?? document.body;
    const out = [];
    for (const e of root.querySelectorAll('button, input, select, textarea, a, h1, h2, h3, p, label, li, .chip')) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || e.closest('[inert], [aria-hidden=true]') || r.right < 1 || r.left > innerWidth - 1) continue;
      let hidden = false;
      for (let x = e.parentElement; x && !hidden && !x.matches('.pane, .layer'); x = x.parentElement) hidden = /auto|scroll/.test(getComputedStyle(x).overflowX) && x.scrollWidth > x.clientWidth + 1;
      if (hidden) continue;
      if (r.right > innerWidth + 1 || r.left < -1) out.push(`${e.tagName.toLowerCase()} ${(e.innerText || e.ariaLabel || '').slice(0, 24).replace(/\n/g, ' ')} ${r.left.toFixed(0)}..${r.right.toFixed(0)}`);
      if (e.matches('.primary, .chip, .seg button, .pill button span') && e.innerText && r.height > parseFloat(getComputedStyle(e).fontSize) * 5) out.push(`tall: ${e.innerText.slice(0, 24)} ${r.height.toFixed(0)}`);
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`the page is ${document.documentElement.scrollWidth} wide`);
    return out;
  });

/** What is still said in English: whatever the book has another word for. */
const words = Object.entries(NB).filter(([en, nb]) => en.split('¦')[0] !== nb && /\p{L}{2}/u.test(en.split('¦')[0].replace(/\{\d\}/g, '')));
const as = (s) => new RegExp(`^${s.split('¦')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\d\\\}/g, '.+')}$`);
const said = words.map(([en]) => as(en));
const meant = Object.values(NB).map(as);
const english = async (page) => {
  const texts = await page.evaluate(() => {
    const out = new Set();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let x = walk.nextNode(); x; x = walk.nextNode()) {
      // Time zones have English names everywhere.
      if (x.nodeType === 3) !/^(?:SCRIPT|STYLE)$/.test(x.parentElement.tagName) && !(x.parentElement.tagName === 'OPTION' && /\w\/\w/.test(x.data)) && out.add(x.data.trim());
      else for (const a of ['aria-label', 'placeholder', 'title', 'alt']) x.hasAttribute(a) && x.getAttribute(a).split('\n').forEach((s) => out.add(s.trim()));
    }
    return [...out];
  });
  return texts.filter((s) => s && said.some((re) => re.test(s)) && !meant.some((re) => re.test(s)));
};

const inEnglish = (s) => s;
const inNorwegian = (s) => (NB[s] ?? s).split('¦')[0];

/** An iPhone whose owner has chosen larger text. The browser here does not know that typeface, so it is told. */
const larger = async (page, ctx, px) => {
  await ctx.addInitScript((px) => {
    const real = CSS.supports.bind(CSS);
    CSS.supports = (...x) => x[1] === '-apple-system-body' || real(...x);
    document.addEventListener('readystatechange', () => {
      if (document.readyState !== 'interactive') return;
      const s = document.createElement('style');
      s.textContent = `.textprobe { font-size: ${px}px !important; }`;
      document.head.append(s);
    });
  }, px);
  await page.reload();
  await page.locator('.timeline [data-occ]').first().waitFor();
  await sleep(500);
};

for (const [half, stops] of [['views', 17], ['sheets', 12]]) {
  part(`in Norwegian, with large text: ${half}`, async ({ page, ctx, check }) => {
    const size = () => page.evaluate(() => innerWidth);
    const plain = await size();
    await larger(page, ctx, 23);
    check('everything is drawn that much larger', Math.abs(plain / (await size()) - 1.35) < 0.02, `${plain} -> ${await size()}`);
    check('the page says what language it is in', (await page.evaluate(() => document.documentElement.lang)) === 'nb', await page.evaluate(() => document.documentElement.lang));
    const left = [];
    const cut = [];
    let n = 0;
    await tour(half, page, inNorwegian, async (where) => {
      n++;
      left.push(...(await english(page)).map((x) => `${where}: ${x}`));
      cut.push(...(await beyond(page)).map((x) => `${where}: ${x}`));
    });
    check('all of it was seen', n === stops, `${n} stops`);
    check('nothing is left in English', !left.length, [...new Set(left)].join(' // '));
    check('there is room for all of it', !cut.length, [...new Set(cut)].join(' // '));
  }, { locale: 'nb-NO' });

  part(`on the smallest phone: ${half}`, async ({ page, check }) => {
    const cut = [];
    await tour(half, page, inEnglish, async (where) => void cut.push(...(await beyond(page)).map((x) => `${where}: ${x}`)));
    check('nothing runs over the edge', !cut.length, [...new Set(cut)].join(' // '));
  }, { viewport: { width: 320, height: 568 } });
}

// ---------------------------------------------------------------- a computer

part('with a mouse', async ({ page, check }) => {
  const title = () => page.locator('.right .head-title').first().innerText().then((t) => t.replace(/\n/g, ' '));
  await page.mouse.move(900, 400);
  await page.mouse.wheel(0, 100);
  check('one push of the wheel: next month', await until(async () => /January/.test(await title())), await title());
  await sleep(700);
  // A stroke on a trackpad: rising, then a long tail. The app takes a pause for the end of a stroke,
  // so on a busy machine, where the steps arrive in bits, it is done again.
  await page.evaluate(() => {
    let last = 0;
    addEventListener('wheel', (e) => (last && (window.gap = Math.max(window.gap, e.timeStamp - last)), (last = e.timeStamp)), { capture: true, passive: true });
    window.newStroke = () => ((last = 0), (window.gap = 0));
  });
  const from = await title();
  for (let tries = 0; tries < 5; tries++) {
    await page.evaluate(() => window.newStroke());
    const steps = [];
    for (const v of [-4, -18, -42, -60, -52, -40, -30, -22, -16, -11, -8, -6, -4, -3, -2, -2, -1, -1]) {
      steps.push(page.mouse.wheel(0, v)); // a hand does not wait for the page either
      await sleep(16);
    }
    await Promise.all(steps);
    await sleep(900);
    const gap = await page.evaluate(() => window.gap);
    if (process.env.GAPS) console.log(`largest gap ${gap.toFixed(0)} ms: ${from} to ${await title()}`);
    if (gap < 130) break;
    while (!(await title()).startsWith(from.split(' ')[0])) {
      await page.getByRole('button', { name: 'Next month' }).click();
      await sleep(700);
    }
    await page.mouse.move(900, 400);
  }
  check('one stroke turns one month', /December/.test(await title()), await title());
  await page.getByRole('button', { name: 'Previous month' }).click();
  check('the arrows work too', await until(async () => /November/.test(await title())), await title());
  await page.keyboard.press('t');
  await until(async () => /December/.test(await title()));
  await page.keyboard.press('w');
  await sleep(1100);
  const grid = await page.locator('.right .page:not([inert]) .hgrid').boundingBox();
  const lunch = await page.locator('.right .page:not([inert]) .blk', { hasText: 'Lunch with' }).first().boundingBox();
  await page.mouse.move(lunch.x + 20, lunch.y + 12);
  await page.mouse.down();
  await page.mouse.move(lunch.x + 20 + (3 * (grid.width - 29)) / 7, lunch.y + 12 + 52, { steps: 14 });
  await page.mouse.up();
  check('dragging moves an event', await until(async () => /moved to Friday/.test(await says(page))), await says(page));
  const review = await page.locator('.right .page:not([inert]) .blk', { hasText: 'Design review' }).first().boundingBox();
  const p = { x: review.x + 20, y: review.y + 10 };
  await page.mouse.click(p.x, p.y, { button: 'right' });
  await page.locator('[role=menu]').waitFor();
  await sleep(600);
  const m = await page.locator('[role=menu]').boundingBox();
  check('the menu does not open under the pointer', p.y < m.y || p.y > m.y + m.height, `${p.y} in ${m.y}..${m.y + m.height}`);
  await page.keyboard.press('Escape');
  const s0 = await page.locator('.right .page:not([inert]) .vscroll').evaluate((e) => e.scrollTop);
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 120);
  await sleep(400);
  check('the wheel still scrolls the hours', (await page.locator('.right .page:not([inert]) .vscroll').evaluate((e) => e.scrollTop)) > s0 + 60);
  await page.mouse.wheel(120, 0);
  check('sideways turns the week', await until(async () => /Week 53/.test(await title())), await title());
}, COMPUTER);

part('what a mouse is told', async ({ page, check }) => {
  const told = async (loc) => {
    await loc.first().hover();
    return loc.first().evaluate((e) => e.title);
  };
  const says = async (what, loc, want) => {
    const t = await told(loc);
    check(what, t === want, JSON.stringify(t));
  };
  await says('a button without words: its name and its key', page.locator('.left [aria-label="Search"]'), 'Search (/)');
  await says('the way to the next month', page.locator('.helm [aria-label="Next month"]'), 'Next month (→)');
  await says('one with words: only the key', page.locator('.helm button', { hasText: 'Week' }), 'Key W');
  await says('a title that is cut short: all of it', page.locator('.month .page:not([inert]) .cell[data-day="20812"] .tt', { hasText: 'Swimming' }), 'Swimming, Ella\nFri 25 Dec, 16:30 – 17:30\nEastbank Pool');
  await says('nothing over what the list says already', page.locator('.timeline [data-occ]'), '');
  await page.keyboard.press('w');
  await sleep(700);
  await says('a stay, as a bar over the week', page.locator('.week .page:not([inert]) .abar', { hasText: 'Cabin' }), 'Cabin\nSun 27 Dec – Wed 30 Dec\nLake house');
  await says('an event among the hours', page.locator('.week .page:not([inert]) .blk', { hasText: 'Lunch' }), 'Lunch with Maya\nTue 22 Dec, 12:15 – 13:15\nCorner Café');
}, COMPUTER);

part('carrying with a mouse', async ({ page, check }) => {
  const drag = async (a, b, { drop = true } = {}) => {
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move(...b, { steps: 16 });
    await sleep(60);
    if (drop) await page.mouse.up();
  };
  const undo = async () => {
    await page.locator('.toast button').click();
    await sleep(500);
  };
  const inList = page.locator('.left [data-day="20809"] [data-occ]', { hasText: 'Lunch with' }).first();
  const inWeek = page.locator('.right .page:not([inert]) .blk', { hasText: 'Lunch with' }).first();
  const cell = (d) => page.locator(`.right .page:not([inert]) .cell[data-day="${d}"]`).first();
  await sleep(600);
  await drag(await middle(inList), await middle(cell(20815)));
  check('from the list to a day of the month', await until(async () => /moved to Monday,? 28/.test(await says(page))), await says(page));
  await undo();
  await drag(await middle(cell(20809).locator('[data-occ]', { hasText: 'Lunch with' }).first()), await middle(cell(20803)));
  check('from one day of the month to another', await until(async () => /moved to Wednesday,? 16/.test(await says(page))), await says(page));
  await undo();
  await drag(await middle(inList), await middle(cell(20815)), { drop: false });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await sleep(400);
  check('Escape puts it back', (await inList.count()) === 1 && !(await page.locator('.ghost, .drop, .lifted, .layer').count()));
  // The right button pressed on the way: letting go of the left one is then only told as a movement.
  await drag(await middle(inList), await middle(cell(20815)), { drop: false });
  await page.mouse.down({ button: 'right' });
  await page.mouse.up();
  check('it lands even with another button down', await until(async () => /moved to Monday,? 28/.test(await says(page))), await says(page));
  await page.mouse.up({ button: 'right' });
  await page.keyboard.press('Escape');
  await sleep(400);
  await undo();
  // Let go where the page does not hear it: the next movement comes without a button.
  await drag(await middle(inList), await middle(cell(20815)), { drop: false });
  const [x, y] = await middle(cell(20816));
  const raw = await page.context().newCDPSession(page);
  await raw.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await sleep(300);
  check('let go somewhere else, it stays where it was', (await inList.count()) === 1 && !(await page.locator('.ghost, .drop, .lifted, .layer').count()));
  await page.mouse.up();
  await sleep(200);
  await page.keyboard.press('w');
  await sleep(1100);
  const grid = await page.locator('.right .page:not([inert]) .hgrid').boundingBox();
  const hour = async (h) => page.locator('.right .page:not([inert]) .hgrid').evaluate((e, h) => e.getBoundingClientRect().top + (h - Number(e.closest('.vscroll').dataset.from)) * parseFloat(getComputedStyle(e).getPropertyValue('--px')), h);
  const col = (i) => grid.x + 36 + ((grid.width - 36) / 7) * (i + 0.5);
  await drag(await middle(inList), [col(4), (await hour(15)) + 14]);
  check('from the list to an hour of the week', await until(async () => /moved to Friday/.test(await says(page)) && /, 1[45]:\d\d/.test(await inWeek.getAttribute('aria-label'))), `${await says(page)} ${await inWeek.getAttribute('aria-label')}`);
  await undo();
  await drag(await middle(inWeek), await middle(page.locator('.left [data-day="20810"]')));
  check('from the week to a day of the list, at the same time', await until(async () => /moved to Wednesday/.test(await says(page)) && /12:15/.test(await inWeek.getAttribute('aria-label'))), `${await says(page)} ${await inWeek.getAttribute('aria-label')}`);
  await undo();
  const b = await inWeek.boundingBox();
  await drag([b.x + 40, b.y + b.height - 3], [b.x + 40, await hour(14.5)]);
  check('its lower edge makes it longer', await until(async () => /now ends at 14:30/.test(await says(page))), await says(page));
  await undo();
  await page.mouse.click(col(5), (await hour(16)) + 4, { button: 'right' });
  const menu = page.locator('[role=menu]');
  await menu.waitFor();
  check('a right click on an empty hour says which one', /Saturday 26 Dec/.test(await menu.innerText()) && /16:00/.test(await menu.innerText()), (await menu.innerText()).replace(/\n/g, ' / '));
  await menu.getByRole('menuitem', { name: 'New event' }).click();
  await page.getByLabel('Describe it').waitFor();
  check('and starts something there', /16:00/.test(await page.locator('.layer').last().innerText()), (await page.locator('.layer').last().innerText()).replace(/\n/g, ' / '));
  await page.keyboard.press('Escape');
  await sleep(600);
  check('and leaves nothing behind', !(await page.locator('.blk.hover').count()));
}, COMPUTER);

part('the bar and the list of days', async ({ page, check }) => {
  const bar = page.locator('.helm');
  const title = async () => (await page.locator('.right .page:not([inert]) .head-title, .right .head-title').first().innerText()).replace(/\n/g, ' ');
  check('nothing floats over the calendar', (await bar.count()) === 1 && !(await page.locator('.dock').count()));
  await bar.getByRole('button', { name: 'Year', exact: true }).click();
  check('the bar changes the view', await until(async () => /^2026/.test(await title())), await title());
  await bar.getByRole('button', { name: 'Next year' }).click();
  check('and goes on in it', await until(async () => /^2027/.test(await title())), await title());
  await bar.getByRole('button', { name: 'Today' }).click();
  check('and back to today', await until(async () => /^2026/.test(await title())), await title());
  await page.keyboard.press('m');
  await sleep(700);
  const wide = () => page.locator('.right').evaluate((e) => Math.round(e.getBoundingClientRect().width));
  const before = await wide();
  await page.keyboard.press('l');
  check('L gives the view the whole window', await until(async () => (await wide()) === 1280 && !(await page.locator('.left').count())), `${before} -> ${await wide()}`);
  await sleep(500);
  check('with the times of the day, now that there is room', await until(async () => (await page.locator('.month .page:not([inert]) .tt time').count()) > 20));
  await bar.getByRole('button', { name: 'Search' }).click();
  check('the search has moved to the bar', await until(() => page.locator('.layer.search').count()));
  await page.keyboard.press('Escape');
  await sleep(400);
  await bar.getByRole('button', { name: /^Calendars and settings/ }).click();
  check('and the menu', await until(() => page.locator('.layer.menusheet').count()));
  await page.keyboard.press('Escape');
  await sleep(400);
  await page.reload();
  await page.locator('.month [data-occ]').first().waitFor();
  check('it is remembered', (await wide()) === 1280);
  // Things carried and chosen do without the list.
  await page.locator('.month .page:not([inert]) .tt', { hasText: 'Lunch with' }).first().click();
  check('an event opens there too', await until(() => page.locator('.layer.event.beside').count()));
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: 'Show the list of days' }).click();
  check('the button brings it back, at the day that was chosen', await until(async () => (await wide()) === before && (await page.locator('.left [data-day="20809"]').count()) > 0));
}, COMPUTER);

part('a card beside its event', async ({ page, check }) => {
  const card = page.locator('.layer.event .sheet');
  const name = async () => (await card.last().locator('.etitle').innerText().catch(() => '')).trim();
  const tt = (d, text) => page.locator(`.month .page:not([inert]) .cell[data-day="${d}"] .tt`, { hasText: text }).first();
  await sleep(500);
  await tt(20810, 'Dentist').click();
  await card.waitFor();
  await sleep(500);
  const a = await tt(20810, 'Dentist').boundingBox();
  const c = await card.boundingBox();
  check('it stands beside it and not on it', c.x >= a.x + a.width - 2 || c.x + c.width <= a.x + 2, JSON.stringify([a, c]));
  check('inside the window', c.x >= 0 && c.y >= 0 && c.x + c.width <= 1280 && c.y + c.height <= 800, JSON.stringify(c));
  check('nothing is dimmed', !(await page.locator('.layer.event .veil').evaluateAll((l) => l.filter((e) => e.checkVisibility() && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)').length)));
  await tt(20809, 'Lunch with').click();
  check('one click goes on to the next event', await until(async () => (await name()) === 'Lunch with Maya' && (await card.count()) === 1), await name());
  await page.keyboard.press('ArrowDown');
  check('the arrows walk through the day', await until(async () => (await name()) === 'Design review'), await name());
  await page.keyboard.press('ArrowUp');
  await until(async () => (await name()) === 'Lunch with Maya');
  await page.keyboard.press('Shift+ArrowDown');
  check('with Shift they move the event', await until(async () => /moved to.* 12:30/.test(await says(page))), await says(page));
  await sleep(500);
  const [told, over] = [await page.locator('.toast > div').boundingBox(), await card.boundingBox()];
  check('the message about it does not lie on the card', told.x + told.width <= over.x || told.y >= over.y + over.height, JSON.stringify([told, over]));
  await page.keyboard.press('Control+z');
  await sleep(500);
  await page.keyboard.press('Control+c');
  check('it can be copied', await until(async () => /Copied/.test(await says(page))), await says(page));
  await page.mouse.click(420, 780);
  check('a click on nothing closes it, and does nothing else', await until(async () => !(await card.count())) && !(await page.locator('.layer').count()));
}, { ...COMPUTER, permissions: ['clipboard-read', 'clipboard-write'] });

part('something new with a mouse', async ({ page, check }) => {
  const cell = (d) => page.locator(`.month .page:not([inert]) .cell[data-day="${d}"]`);
  const quick = page.locator('.layer.quicklayer .quick, .layer .quick').last();
  const chips = async () => (await quick.locator('.qchips').innerText()).replace(/\n/g, ' ');
  const low = async (d) => {
    const b = await cell(d).boundingBox();
    return [b.x + b.width / 2, b.y + b.height - 36]; // below that lies the wave of the next week
  };
  await sleep(500);
  await page.mouse.dblclick(...(await low(20804)));
  await quick.waitFor();
  check('a double click on a day starts something there', /17 Dec/.test(await chips()), await chips());
  await page.keyboard.press('Escape');
  await sleep(500);
  const [a, b] = [await low(20804), await low(20806)];
  await page.mouse.move(...a);
  await page.mouse.down();
  await page.mouse.move(...b, { steps: 12 });
  await page.mouse.up();
  await quick.waitFor();
  check('drawn over three days it lasts three days', /17 Dec\s*–\s*19 Dec/.test(await chips()), await chips());
  await page.keyboard.type('Trip north');
  await page.keyboard.press('Enter');
  check('and is there', await until(async () => (await page.locator('.month .page:not([inert]) .ribbon, .month .page:not([inert]) .tt.bar').filter({ hasText: 'Trip north' }).count()) > 0 || (await page.locator('.left .name', { hasText: 'Trip north' }).count()) > 0), await says(page));
  await page.keyboard.press('Control+z');
  await sleep(600);
  await page.mouse.click(...(await low(20804)), { button: 'right' });
  const menu = page.locator('[role=menu]');
  await menu.waitFor();
  check('a right click has a menu for the day', /Thursday/.test(await menu.innerText()) && (await menu.getByRole('menuitem', { name: 'New event' }).count()) === 1, (await menu.innerText()).replace(/\n/g, ' / '));
  await menu.getByRole('menuitem', { name: 'New to-do' }).click();
  await quick.waitFor();
  await page.keyboard.type('Water the plants');
  await page.keyboard.press('Enter');
  check('a to-do from there is on that day', await until(async () => (await cell(20804).locator('.tt', { hasText: 'Water the plants' }).count()) === 1));
}, COMPUTER);

part('copied and pasted', async ({ page, check }) => {
  const cell = (d) => page.locator(`.month .page:not([inert]) .cell[data-day="${d}"]`);
  const paste = (text) => page.evaluate((text) => {
    const d = new DataTransfer();
    d.setData('text/plain', text);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  }, text);
  await sleep(500);
  await cell(20809).locator('.tt', { hasText: 'Lunch with' }).click();
  await page.locator('.layer.event').waitFor();
  await sleep(400);
  const text = await page.evaluate(() => {
    const d = new DataTransfer();
    window.dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true }));
    return d.getData('text/plain');
  });
  check('a copy is text for other programs as well', /Lunch with Maya/.test(text) && /12:15/.test(text), text);
  await page.keyboard.press('Escape');
  await sleep(500);
  await page.mouse.move(...(await middle(cell(20804))));
  await paste(text);
  check('pasted, it is on the day the mouse is on', await until(async () => (await cell(20804).locator('.tt', { hasText: 'Lunch with' }).count()) === 1), await says(page));
  await page.mouse.move(...(await middle(cell(20816))));
  await paste('Haircut at 15');
  await page.locator('.quick').waitFor();
  const chips = (await page.locator('.quick .qchips').innerText()).replace(/\n/g, ' ');
  check('any other text becomes something new there', (await page.locator('.quick textarea').inputValue()) === 'Haircut at 15' && /29 Dec/.test(chips) && /15:00/.test(chips), chips);
}, COMPUTER);

part('dates and times that are typed', async ({ page, check }) => {
  const field = (l) => page.getByLabel(l, { exact: true });
  const reads = async () => (await Promise.all(['Start date', 'Start time', 'End date', 'End time'].map((l) => field(l).inputValue()))).join(' ');
  const drop = page.locator('.typedrop');
  await page.locator('.left .name', { hasText: 'Concert in' }).first().dblclick();
  await field('Start date').waitFor();
  check('they are written as everywhere else', (await reads()) === 'Tue 22 Dec 19:00 Tue 22 Dec 21:30', await reads());
  await field('Start date').click();
  check('a small month opens', await until(async () => (await drop.locator('.days button').count()) === 42) && /December 2026/.test(await drop.innerText()));
  await page.keyboard.type('fri');
  check('what is typed shows in it at once', await until(async () => (await drop.locator('button.on').innerText()).trim() === '25'));
  check('and nothing has moved yet', /^fri 19:00 Tue 22 Dec/.test(await reads()), await reads());
  await page.keyboard.press('Tab');
  check('Tab takes it over and goes on to the time', (await until(async () => (await reads()) === 'Fri 25 Dec 19:00 Fri 25 Dec 21:30')) && (await page.evaluate(() => document.activeElement.ariaLabel)) === 'Start time', await reads());
  const on = await drop.locator('.times').evaluate((e) => { const a = e.getBoundingClientRect(); const b = e.querySelector('.on').getBoundingClientRect(); return b.top >= a.top && b.bottom <= a.bottom; });
  check('the list opens where the time is', on);
  await page.keyboard.type('930');
  await page.keyboard.press('Enter');
  check('"930" is half past nine, and the end comes along', (await reads()) === 'Fri 25 Dec 09:30 Fri 25 Dec 12:00', await reads());
  await page.keyboard.press('ArrowDown');
  check('the arrows go by quarters', (await reads()) === 'Fri 25 Dec 09:45 Fri 25 Dec 12:15', await reads());
  await page.keyboard.press('Tab');
  await field('End time').click();
  check('the end says how long it would last', /10:00\s*15 min/.test(await drop.innerText()), (await drop.innerText()).slice(0, 60));
  await drop.locator('.times button', { hasText: /^11:15/ }).click();
  check('one from the list', (await reads()) === 'Fri 25 Dec 09:45 Fri 25 Dec 11:15' && !(await drop.count()), await reads());
  await field('End time').fill('0:30');
  await page.keyboard.press('Tab');
  check('an end after midnight is on the next day', (await reads()) === 'Fri 25 Dec 09:45 Sat 26 Dec 00:30', await reads());
  await field('Start time').fill('nonsense');
  await field('End date').click();
  check('what cannot be read leaves things as they were', (await reads()) === 'Fri 25 Dec 09:45 Sat 26 Dec 00:30', await reads());
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  check('Escape closes the month and takes its steps back', (await reads()) === 'Fri 25 Dec 09:45 Sat 26 Dec 00:30' && !(await drop.count()) && (await page.locator('.layer.editor').count()) === 1, await reads());
  await field('End date').fill('24.12');
  await page.keyboard.press('Tab');
  check('it cannot end before it starts', (await reads()) === 'Fri 25 Dec 09:45 Sat 26 Dec 00:30', await reads());
  await field('End time').fill('10:30');
  await page.keyboard.press('Control+Enter');
  check('Ctrl+Enter saves, with what was still being typed', await until(async () => !(await page.locator('.layer.editor').count()) && (await page.locator('.left [data-day="20812"] [data-occ]', { hasText: 'Concert in' }).count()) === 1), await says(page));
  await page.keyboard.press('n');
  await page.locator('.quick').waitFor();
  await page.keyboard.type('Call the bank');
  await page.locator('.quick .chip.live').nth(1).click();
  await page.keyboard.type('1415');
  await page.keyboard.press('Enter');
  check('the same in quick entry, and then the words again', /14:15/.test(await page.locator('.quick .qchips').innerText()) && (await page.evaluate(() => document.activeElement.tagName)) === 'TEXTAREA');
}, COMPUTER);

part('from the heading to a date', async ({ page, check }) => {
  const head = async () => (await page.locator('.right .pane:not([inert]) .head-title').first().innerText()).replace(/\s+/g, ' ').trim();
  const drop = page.locator('.typedrop');
  const jump = page.locator('.right .pane:not([inert]) .jump');
  await jump.click();
  check('a click on the month opens a small one', await until(async () => (await drop.locator('.days button').count()) === 42));
  await page.keyboard.type('14 feb');
  await page.keyboard.press('Enter');
  check('a date can be typed', await until(async () => /^February/.test(await head())), await head());
  check('and then the keys are for the calendar again', !(await drop.count()) && (await page.evaluate(() => document.activeElement.tagName)) !== 'INPUT');
  await page.keyboard.press('w');
  await until(async () => /^Week 6/.test(await head()));
  check('the same day in the week', /^Week 6/.test(await head()), await head());
  await page.keyboard.press('g');
  await page.keyboard.press('PageDown');
  check('G does it with the keyboard, a month at a time', await until(async () => /Mar/.test(await head())), await head());
  await page.keyboard.press('Escape');
  check('Escape goes back', await until(async () => /^Week 6/.test(await head())), await head());
  await page.keyboard.press('g');
  await page.keyboard.type('fri');
  await drop.locator('.days button').nth(20).click();
  check('a day that is clicked wins over what was typed', await until(async () => /^Week 51/.test(await head())), await head());
  await page.keyboard.press('y');
  await until(async () => /^20\d\d$/.test(await head()));
  await page.keyboard.press('g');
  await page.keyboard.type('1.6.2028');
  await page.keyboard.press('Enter');
  check('also to another year', await until(async () => (await head()) === '2028'), await head());
  await page.keyboard.press('t');
  await until(async () => (await head()) === '2026');
  await page.locator('.right .pane:not([inert])').getByRole('radio', { name: 'Dates' }).click();
  await until(() => page.locator('.year .pages').evaluate((e) => getComputedStyle(e).scrollSnapType !== 'none'));
  const march = page.locator('.year .page:not([inert]) .mini').nth(2);
  await march.locator('.grid i', { hasText: /^17$/ }).click();
  check('a click on a date in the year opens that day', await until(async () => /17\s*Tuesday/.test(await page.locator('.dayroom .page:not([inert]) .hero').first().innerText())));
  await page.keyboard.press('Escape');
  await until(async () => !(await page.locator('.dayroom').count()));
  await march.locator('b').click();
  check('and one on the name of a month the month', await until(async () => /^March/.test(await head())), await head());
}, COMPUTER);

part('back with the browser', async ({ page, check }) => {
  const head = async () => (await page.locator('.right .pane:not([inert]) .head-title').first().innerText()).replace(/\s+/g, ' ').trim();
  const card = page.locator('.layer.event .sheet');
  const room = page.locator('.dayroom');
  const step = () => page.evaluate(() => history.state?.step ?? 0);
  const back = async () => {
    await page.goBack();
    await sleep(500);
  };
  const dentist = page.locator('.month .page:not([inert]) .tt', { hasText: 'Dentist' }).first();
  await sleep(500);
  await dentist.click();
  await card.waitFor();
  await sleep(300);
  await back();
  check('it closes the card', !(await card.count()) && /^December/.test(await head()), await head());
  await dentist.click();
  await card.waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await sleep(900);
  check('something opened right after another closed stays', (await page.locator('.quick').count()) === 1 && (await step()) === 1, `${await step()}`);
  await page.keyboard.press('Escape');
  check('what was closed otherwise leaves nothing behind', await until(async () => (await step()) === 0), `${await step()}`);
  await page.keyboard.press('d');
  await room.waitFor();
  await sleep(700);
  await room.locator('.page:not([inert]) [data-occ]').first().click();
  await card.waitFor();
  await sleep(300);
  await back();
  check('with a day open as well, the card first', !(await card.count()) && (await room.count()) === 1);
  await back();
  check('and then the day', await until(async () => !(await room.count())));
  await page.keyboard.press('y');
  await until(async () => /^20\d\d$/.test(await head()));
  await page.keyboard.press('w');
  await until(async () => /^Week/.test(await head()));
  await sleep(300);
  await back();
  check('then through the views', await until(async () => (await head()) === '2026'), await head());
  await back();
  check('to the first one', await until(async () => /^December/.test(await head())), await head());
  await page.keyboard.press('w');
  await page.keyboard.press('d');
  await room.waitFor();
  await sleep(300);
  await page.reload();
  await sleep(1200);
  check('loaded anew, it begins afresh', (await step()) === 0, `${await step()}`);
  await page.goBack();
  check('and with nothing left to close the page is left', page.url() === 'about:blank', page.url());
}, COMPUTER);

part('a day in a very wide window', async ({ page, check }) => {
  const hero = async () => (await page.locator('.dayroom .page:not([inert]) .hero').first().innerText()).replace(/\s+/g, ' ').trim();
  const stands = () => page.locator('.dayroom .pages').evaluate((e) => {
    const at = e.querySelector('.page:not([inert])').getBoundingClientRect().left - e.getBoundingClientRect().left;
    return { off: Math.abs(at), long: e.scrollWidth };
  });
  const jump = async (text) => {
    await page.keyboard.press('g');
    await until(() => page.evaluate(() => document.activeElement.matches('.dayroom .jump input')));
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  await page.keyboard.press('d');
  check('it opens on today', await until(async () => /Today/.test(await hero())), await hero());
  // Firefox cuts off what is longer than 17.9 million pixels, and the page would be one from years ago.
  const { long } = await stands();
  check('the row of days is not longer than browsers can have it', long < 17.8e6, `${long}`);
  await page.keyboard.press('ArrowRight');
  check('tomorrow is beside it', await until(async () => /Tomorrow/.test(await hero())), await hero());
  await jump('3.4.2046');
  check('a day twenty years on, from its heading', await until(async () => /^3 Tuesday April 2046/.test(await hero())), await hero());
  await page.keyboard.press('ArrowRight');
  await until(async () => /^4 Wednesday April 2046/.test(await hero()));
  check('and the one after it', await until(async () => (await stands()).off < 1), `${await hero()} ${JSON.stringify(await stands())}`);
  await page.setViewportSize({ width: 5120, height: 1440 });
  await sleep(600);
  check('also when the window grows', /^4 Wednesday April 2046/.test(await hero()) && (await stands()).off < 1, `${await hero()} ${JSON.stringify(await stands())}`);
  await page.keyboard.press('t');
  check('and back to today', await until(async () => /Today/.test(await hero())), await hero());
}, { ...COMPUTER, viewport: { width: 3440, height: 1440 } });

/** How many things for a whole day a week tells of on each of its days: those with a line of their own, and those it only counts. */
const told = (page) =>
  page.evaluate(() => {
    const week = document.querySelector('.week .page:not([inert])');
    const bars = [...week.querySelectorAll('.wall > :not(.over)')].map((e) => e.getBoundingClientRect());
    return [...week.querySelectorAll('.wday')].map((e) => {
      const r = e.getBoundingClientRect();
      const x = r.left + r.width / 2;
      return bars.filter((b) => b.left < x && b.right > x).length + Number(week.querySelector(`.over[data-day="${e.dataset.day}"]`)?.innerText.match(/\d+/)[0] ?? 0);
    });
  });
const crowd = async (page, check) => {
  const add = async (text) => {
    await page.keyboard.press('n');
    await page.getByLabel('Describe it').fill(text);
    await sleep(120);
    await page.keyboard.press('Enter');
    await page.getByLabel('Describe it').waitFor({ state: 'detached' });
  };
  const over = page.locator('.week .page:not([inert]) .over');
  const thursday = page.locator('.week .page:not([inert]) .over[data-day="20811"]');
  const before = await told(page);
  for (const t of ['Fair', 'Flag day', 'Aunt visits', 'Market', 'Parade']) await add(`${t} 24 December all day`);
  const one = before.map((n, i) => n + (i === 3 ? 5 : 0));
  check('five more on one day, and none is lost', await until(async () => `${await told(page)}` === `${one}`), `${before} -> ${await told(page)}`);
  check('there is a count of what has no line', (await over.count()) === 1, `${await over.count()}`);
  for (const t of ['Course A', 'Course B', 'Course C']) await add(`${t} 23 December to 26 December`);
  const all = one.map((n, i) => n + (i > 1 && i < 6 ? 3 : 0));
  check('the same with some of several days', await until(async () => `${await told(page)}` === `${all}`), `${one} -> ${await told(page)}`);
  const free = await page.evaluate(() => {
    const [bars, counts] = ['.wall > :not(.over)', '.over'].map((css) => [...document.querySelectorAll(`.week .page:not([inert]) ${css}`)].map((e) => e.getBoundingClientRect()));
    return counts.every((a) => bars.every((b) => b.right <= a.left + 1 || b.left >= a.right - 1 || b.bottom <= a.top + 1 || b.top >= a.bottom - 1));
  });
  check('and no count lies on something else', free);
  return thursday;
};

/** A working week: several meetings on top of a longer one, and some that take over from each other. */
const BUSY = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Busy\r\n${[
  ['Status meeting for the delivery project: risks, progress and what is left', '21T083000', '21T093000'],
  ['Workshop: requirements specification', '21T090000', '21T110000'],
  ['Kim and Robin', '21T090000', '21T100000'],
  ['Retrospective', '21T130000', '21T141500'],
  ['Onboarding', '21T140000', '21T163000'],
  ['Hand-over', '21T160000', '21T173000'],
  ['Budget', '23T120000', '23T133000'],
  ['Sprint planning', '23T120000', '23T130000'],
  ['Design critique', '23T143000', '23T160000'],
  ['Planning', '23T153000', '23T170000'],
  ['Focus', '24T083000', '24T120000'],
  ['First call', '24T090000', '24T100000'],
  ['Second call', '24T100000', '24T110000'],
  ['Third call', '24T103000', '24T113000'],
].map(([title, from, to]) => entry(title, `202612${from}`, `202612${to}`)).join('')}END:VCALENDAR\r\n`;
/** Titles that have no line of their own to be read on: under another event, or outside of theirs. */
const buried = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.week .page:not([inert]) .blk')].flatMap((e) => {
      const b = e.querySelector('b');
      const [r, a] = [b.getBoundingClientRect(), e.getBoundingClientRect()];
      const down = e.classList.contains('upright');
      const at = down ? [[r.left + r.width / 2, r.top + 4], [r.left + r.width / 2, r.top + 24]] : [[r.left + 2, r.top + 6], [r.left + Math.min(r.width, 26) - 2, r.top + 6]];
      const why = at.some(([x, y]) => document.elementFromPoint(x, y)?.closest('.blk') !== e) ? 'under another' : r.top < a.top - 1 || r.left < a.left || (!e.classList.contains('tiny') && r.bottom > a.bottom + 1) ? 'cut off' : '';
      return why ? [`${b.textContent}: ${why}`] : [];
    }),
  );
const busy = async (page, check) => {
  await own(page, BUSY, /Busy: 14/);
  await page.keyboard.press('w');
  await sleep(1000);
  if (await page.locator('.wcards').count()) await page.locator('.week').getByRole('radio', { name: 'Hours' }).click().then(() => sleep(900));
  const all = page.locator('.week .page:not([inert]) .blk');
  check('all of them are there', (await all.count()) === 14, `${await all.count()}`);
  await page.locator('.week .page:not([inert]) .vscroll').evaluate((e) => (e.scrollTop = 0));
  await sleep(300);
  check('no title lies under another event', !(await buried(page)).length, (await buried(page)).join(' | '));
};

part('a working week full of meetings', async ({ page, check }) => {
  await busy(page, check);
  const title = page.locator('.week .page:not([inert]) .blk', { hasText: 'Status meeting' }).locator('b');
  check('a title that is cut has one line, and an ellipsis', await title.evaluate((b) => b.getBoundingClientRect().height < 20 && b.scrollHeight > b.clientHeight + 4 && getComputedStyle(b).webkitLineClamp === '1'));
  const text = (await page.locator('.timeline .sky p, .timeline .brief, .left p').allInnerTexts()).join(' ');
  check('the summary has no word of the details', !/risks/.test(text), text);
}, { ...COMPUTER, viewport: { width: 1440, height: 1000 } });

part('a working week full of meetings, on a phone', async ({ page, check }) => {
  await busy(page, check);
});

part('more on a day than the week has lines for', async ({ page, check }) => {
  await page.keyboard.press('w');
  await sleep(900);
  const listed = await page.locator('.timeline .ln.hol').first().innerText();
  const names = await page.locator('.week .page:not([inert]) .wall .plain').allInnerTexts();
  check('a public holiday has its name there', names.includes(listed), `${listed} | ${names}`);
  const over = await crowd(page, check);
  check('it says so in words', /^\d+ more$/.test(await over.innerText()), await over.innerText());
  await over.click();
  check('a click on it opens the day', await until(async () => /^24 Thursday/.test((await page.locator('.dayroom .page:not([inert]) .hero').innerText().catch(() => '')).replace(/\s+/g, ' '))));
}, COMPUTER);

part('more on a day than the week has lines for, on a phone', async ({ page, check }) => {
  await page.keyboard.press('w');
  await sleep(700);
  await page.locator('.week').getByRole('radio', { name: 'Hours' }).tap();
  await sleep(900);
  const over = await crowd(page, check);
  check('in short', /^\+\d+$/.test(await over.innerText()), await over.innerText());
  await over.tap();
  check('a tap on it opens the day', await until(async () => /^24 Thursday/.test((await page.locator('.dayroom .page:not([inert]) .hero').innerText().catch(() => '')).replace(/\s+/g, ' '))));
});

part('a card has text, and the app can be installed', async ({ page, check }) => {
  const card = page.locator('.layer.event .sheet');
  await page.locator('.timeline .name', { hasText: 'Concert in' }).first().click();
  await card.waitFor();
  await sleep(500);
  const was = await card.boundingBox();
  const r = await card.locator('.etitle span').boundingBox();
  await page.mouse.move(r.x + 2, r.y + 12);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width - 3, r.y + r.height - 9, { steps: 6 });
  await page.mouse.up();
  const marked = () => page.evaluate(() => String(getSelection()));
  check('its title can be marked', (await marked()) === 'Concert in the harbour', await marked());
  const now = await card.boundingBox();
  check('without moving the card', now?.x === was.x && now?.y === was.y, JSON.stringify([was, now]));
  const place = await card.locator('.fact > div', { hasText: 'Harbour Hall' }).boundingBox();
  await page.mouse.dblclick(place.x + 20, place.y + 10);
  check('and the place', /Harbour/.test(await marked()), await marked());
  await page.keyboard.press('Escape');
  await page.keyboard.press('w');
  const low = page.locator('.right .page:not([inert]) .blk.slit b').first();
  await low.waitFor();
  const cut = await low.evaluate((e) => {
    const c = document.createElement('canvas').getContext('2d');
    c.font = getComputedStyle(e).font;
    const [m, b, p] = [c.measureText(e.textContent), e.getBoundingClientRect(), e.closest('.blk').getBoundingClientRect()];
    const line = b.top + (b.height + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
    return line + m.actualBoundingBoxDescent - p.bottom;
  });
  check('the title of a quarter of an hour is whole', cut <= 0.4, `${cut.toFixed(2)} px of it are cut off`);
  await page.keyboard.press(',');
  const row = page.getByText('Install on this device');
  await page.locator('.sheet', { hasText: 'Your data' }).waitFor();
  check('nothing to install where the browser does not offer it', !(await row.count()));
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = async () => void (window.asked = (window.asked ?? 0) + 1);
    dispatchEvent(e);
  });
  await row.click();
  check('a click asks the browser, once', (await page.evaluate(() => window.asked)) === 1 && !(await row.count()));
}, COMPUTER);

part('a week without its weekend', async ({ page, check }) => {
  const days = () => page.locator('.week .page:not([inert]) .wday').count();
  await page.keyboard.press('w');
  await sleep(900);
  check('seven days', (await days()) === 7, `${await days()}`);
  await page.locator('.week').getByRole('button', { name: 'Weekdays' }).click();
  check('or five', await until(async () => (await days()) === 5), `${await days()}`);
  await page.keyboard.press('ArrowRight');
  await sleep(900);
  check('the next week has five as well', (await days()) === 5, `${await days()}`);
  await page.locator('.week').getByRole('button', { name: 'Weekdays' }).click();
  check('and back', await until(async () => (await days()) === 7), `${await days()}`);
  await page.keyboard.press('t');
  await sleep(900);
  await page.locator('.week .page:not([inert])').getByRole('radio', { name: '3 days' }).click().catch(() => page.locator('.right').getByRole('radio', { name: '3 days' }).click());
  await until(async () => (await days()) === 3);
  const said = await page.locator('.week .page:not([inert]) .blk', { hasText: 'Dentist' }).first().innerText();
  check('three days say when and where', /08:30 – 09:15 · Dr Lindsay/.test(said.replace(/\s+/g, ' ')), said);
}, COMPUTER);

part('a month in a large window', async ({ page, check }) => {
  const cells = page.locator('.month .page:not([inert]) .cell');
  check('whole weeks, with the days beside the month', (await cells.count()) === 35 && (await cells.first().getAttribute('data-day')) === '20787', `${await cells.count()}`);
  const long = page.locator('.month .page:not([inert]) .tt.long');
  check('a long title takes a second line where there is one', (await long.count()) > 0);
  // Measured with the letters it is written in, which arrive a moment after the first drawing.
  const names = async () => (await long.allInnerTexts()).join('|');
  const atFirst = await names();
  await page.keyboard.press('w');
  await sleep(700);
  await page.keyboard.press('m');
  await sleep(700);
  check('from the first moment', atFirst === (await names()), `${atFirst} / ${await names()}`);
  const cut = await long.evaluateAll((l) => l.filter((e) => e.offsetHeight > 44 || e.nextElementSibling?.getBoundingClientRect().top < e.getBoundingClientRect().bottom - 1).map((e) => e.innerText));
  check('and nothing else gets under it', !cut.length, cut.join());
  await cells.nth(33).click();
  await sleep(700);
  check('a day of the next month leads there', /January/.test(await page.locator('.right .head-title').first().innerText()), await page.locator('.right .head-title').first().innerText());
}, { ...COMPUTER, viewport: { width: 1440, height: 900 } });

part('on paper', async ({ page, check }) => {
  /** Pages and size in points of what the printer gets, and what it says. */
  const print = async (options) => {
    const pdf = (await page.pdf(options)).toString('latin1');
    const pages = Math.max(...[...pdf.matchAll(/\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages/g)].map((m) => Number(m[1] ?? m[2])));
    const [, , , w, h] = pdf.match(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/) ? [0, 0, 0, ...pdf.match(/\/MediaBox\s*\[\s*[\d.]+\s+[\d.]+\s+([\d.]+)\s+([\d.]+)/).slice(1).map(Number)] : [];
    return { pages, wide: w > h };
  };
  /** What stands on it, laid out and left there. */
  const paper = async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    const text = await page.locator('#paper').evaluate((e) => [...e.children].filter((x) => x.localName !== 'style').map((x) => x.textContent).join(' ').trim());
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    return text;
  };
  const a4 = { format: 'A4', landscape: true };
  await sleep(400);
  const month = await paper();
  check('a month: its name, its days and what is on them', /December 2026/.test(month) && /Lunch with Maya/.test(month) && /Cabin/.test(month), month.slice(0, 80));
  check('and afterwards nothing is left of it', !(await page.locator('#paper').count()) || !(await page.locator('#paper').innerHTML()));
  const got = {};
  got.month = await print(a4);
  await page.keyboard.press('w');
  await sleep(900);
  check('a week', /Week 52/.test(await paper()));
  got.week = await print(a4);
  await page.keyboard.press('y');
  await sleep(900);
  check('a year', /^\s*2026/.test(await paper()));
  got.year = await print(a4);
  await page.keyboard.press('d');
  await sleep(900);
  const day = await paper();
  check('a day, with where it is', /^22\s*Tuesday\s*December 2026/.test(day) && /Corner Café/.test(day), day.slice(0, 80));
  got.day = await print({ format: 'A4' });
  check('each on one sheet', Object.values(got).every((x) => x.pages === 1), JSON.stringify(got));
  check('lying, but for the day', got.month.wide && got.week.wide && got.year.wide && !got.day.wide, JSON.stringify(got));
}, COMPUTER);

/** Three weeks with fourteen things on every working day, an invitation among them as Outlook writes them. */
const CALL = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_YTRiZWQ2ZjUtZDAyMy00NTYz%40thread.v2/0?context=%7b%22Tid%22%3a%2200%22%7d';
const WRAPPED = `https://eur03.safelinks.protection.outlook.com/ap/t-59584e83/?url=${encodeURIComponent(CALL)}&data=05%7C02&reserved=0`;
const INVITATION = `DESCRIPTION:Hi all\\,\\n\\nHere is the agenda.\\n\\n${'_'.repeat(80)}\\nMicrosoft Teams Need help?<https://aka.ms/JoinTeamsMeeting>\\nJoin the meeting now<${WRAPPED}>\\nMeeting ID: 345 678 901 234\\n${'_'.repeat(80)}\\nFor organizers: Meeting options<https://teams.microsoft.com/meetingOptions/?organizerId=1>\\n${'_'.repeat(80)}\r\n`;
const FULLER = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Work\r\n${[14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 28, 29, 30, 31]
  .flatMap((d) => Array.from({ length: 14 }, (_, i) => entry(`Meeting ${i + 1} about the delivery project and what is left of it`, `202612${d}T${String(7 + i).padStart(2, '0')}0000`, `202612${d}T${String(7 + i).padStart(2, '0')}4500`, i === 2 ? INVITATION : i === 4 ? `LOCATION:${WRAPPED}\r\n` : 'LOCATION:Microsoft Teams Meeting\r\n')))
  .join('')}END:VCALENDAR\r\n`;

part('a full calendar on paper', async ({ page, check }) => {
  await own(page, FULLER, /Work: 196/);
  /** What the printer gets, laid out as on the sheet. */
  const paper = async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await page.emulateMedia({ media: 'print' });
    const got = await page.locator('#paper').evaluate((e) => {
      const t = e.querySelector('.ptable');
      const first = e.querySelector('.ptable li, .pday li');
      return {
        whole: !t || Math.abs(t.getBoundingClientRect().width - e.getBoundingClientRect().width) < 2,
        count: e.querySelectorAll('.ptable li, .pday li').length,
        cut: [...e.querySelectorAll('.ptable li')].filter((x) => x.scrollWidth > x.clientWidth + 1).length,
        lost: [...e.querySelectorAll('.ptable li')].filter((x) => t && !e.classList.contains('long') && x.getBoundingClientRect().bottom > t.getBoundingClientRect().bottom + 1).length,
        letters: parseFloat(getComputedStyle(first).fontSize) * 0.75,
        text: e.innerText,
      };
    });
    await page.emulateMedia({ media: null });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    return { ...got, pages: Math.max(...[...pdf.matchAll(/\/Count\s+(\d+)/g)].map((m) => Number(m[1]))) };
  };
  await page.keyboard.press('m');
  await sleep(900);
  const month = await paper();
  check('a month takes two sheets rather than letters that nobody can read', month.pages === 2 && month.letters >= 6.4, JSON.stringify({ ...month, text: '' }));
  check('everything is on it', month.count === 196 && !month.lost, `${month.count} ${month.lost}`);
  check('and each day has its name on the second sheet as well', /21\s*Mon/.test(month.text), month.text.slice(0, 200));
  await page.keyboard.press('w');
  await sleep(900);
  const week = await paper();
  check('a week takes one, all of its width, with whole titles', week.pages === 1 && week.whole && week.count === 70 && !week.cut && !week.lost && week.letters >= 6.9, JSON.stringify({ ...week, text: '' }));
  await page.keyboard.press('d');
  await sleep(900);
  const day = await paper();
  check('a day takes one', day.pages === 1 && day.count === 14, `${day.pages} ${day.count}`);
  check('an invitation without its addresses', /Join the meeting now\s+Meeting ID: 345/.test(day.text) && !/https?:|____/.test(day.text), day.text.slice(0, 600).replace(/\n/g, ' / '));
}, COMPUTER);

part('an invitation from Outlook', async ({ page, check }) => {
  await own(page, FULLER, /Work: 196/);
  await page.context().route(/teams\.microsoft\.com|aka\.ms/, (r) => r.fulfill({ contentType: 'text/html', body: 'the call' }));
  /** The address of the window that opens. */
  const opens = async (act) => {
    const [popup] = await Promise.all([page.context().waitForEvent('page'), act()]);
    await popup.waitForURL(/teams/).catch(() => {});
    const to = popup.url();
    await popup.close();
    return to;
  };
  await page.keyboard.press('w');
  await sleep(1000);
  const block = page.locator('.week .page:not([inert]) .blk', { hasText: 'Meeting 3 about' }).nth(1);
  await block.click();
  const card = page.locator('.layer.event');
  await card.locator('.notes').waitFor();
  const text = await card.locator('.notes').innerText();
  check('it reads as a text, not as addresses', /Hi all,/.test(text) && /Join the meeting now/.test(text) && !/https?:|_{5}|[<>]/.test(text), text.replace(/\n/g, ' / '));
  check('its words are the links', (await card.locator('.notes a').allInnerTexts()).join('|') === 'Microsoft Teams Need help?|Join the meeting now|Meeting options', (await card.locator('.notes a').allInnerTexts()).join('|'));
  check('with lines across where it had some', (await card.locator('.notes .across').count()) === 2, `${await card.locator('.notes .across').count()}`);
  check('the call is found behind the address that a firm puts in front', (await card.locator('a.primary').getAttribute('href')) === CALL, await card.locator('a.primary').getAttribute('href'));
  await sleep(500);
  check('J joins it', (await opens(() => page.keyboard.press('j'))) === CALL);
  check('and the card is still there', (await card.count()) === 1);
  await page.keyboard.press('Escape');
  await sleep(500);
  await block.click({ button: 'right' });
  check('so does the right mouse button', (await opens(() => page.getByRole('menuitem', { name: 'Join the call' }).click())) === CALL);
  await page.locator('.week .page:not([inert]) .blk', { hasText: 'Meeting 5 about' }).nth(1).click();
  await sleep(700);
  check('where the address is all there is for a place, the button is enough', (await card.locator('a.primary').getAttribute('href')) === CALL && !/safelinks|teams\./.test(await card.innerText()), (await card.innerText()).replace(/\n/g, ' / '));
  await page.keyboard.press('Escape');
  await sleep(500);
  await page.locator('.week .page:not([inert]) .blk', { hasText: 'Meeting 4 about' }).nth(1).click({ button: 'right' });
  await sleep(300);
  check('not where there is none', (await page.getByRole('menuitem', { name: 'Edit' }).count()) === 1 && !(await page.getByRole('menuitem', { name: 'Join the call' }).count()));
}, { ...COMPUTER, viewport: { width: 1440, height: 1000 } });

part('a calendar file', async ({ page, check }) => {
  const file = (events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//x//EN\r\nMETHOD:REQUEST\r\n${events.map(([uid, title, day, more = '']) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:20261201T000000Z\r\nDTSTART;TZID=Europe/Oslo:${day}T090000\r\nDTEND;TZID=Europe/Oslo:${day}T100000\r\nSUMMARY:${title}\r\n${more}END:VEVENT\r\n`).join('')}END:VCALENDAR\r\n`;
  const drag = (types, name, text, at = [900, 400]) => page.evaluate(({ types, name, text, at }) => {
    const d = new DataTransfer();
    if (name) d.items.add(new File([text], name, { type: name.endsWith('.ics') ? 'text/calendar' : 'image/png' }));
    else d.setData('text/plain', text);
    const under = document.elementFromPoint(...at) ?? document.body;
    for (const t of types) under.dispatchEvent(new DragEvent(t, { dataTransfer: d, bubbles: true, cancelable: true, clientX: at[0], clientY: at[1] }));
  }, { types, name, text, at });
  const names = () => page.locator('.month .chips .chip').allInnerTexts();
  await sleep(400);
  await drag(['dragenter'], 'home.ics', '');
  check('over the window it says that it can be let go', await until(() => page.locator('.dropzone').count()));
  await drag(['dragenter', 'drop'], 'photo.png', 'x');
  check('something else is turned away', await until(async () => /Only calendar files/.test(await says(page))) && !(await page.locator('.dropzone').count()), await says(page));
  await drag(['dragenter', 'drop'], 'home.ics', file([['h1', 'Dentist for two', '20261223']]));
  check('instead of the sample it is simply opened', await until(async () => (await names()).includes('home')), (await names()).join());
  await sleep(600);
  await drag(['dragenter', 'drop'], 'team.ics', file([['t1', 'Planning day', '20261229', 'ORGANIZER:mailto:priya@example.com\r\nATTENDEE:mailto:me@example.com\r\n'], ['t2', 'Called off', '20261230', 'STATUS:CANCELLED\r\n'], ['t3', 'Weekly check', '20261230', 'RRULE:FREQ=WEEKLY\r\n']]));
  const sheet = page.locator('.layer.filesheet');
  await sheet.waitFor();
  const text = await sheet.innerText();
  check('with calendars of one\u2019s own it shows first what is in it', /Planning day/.test(text) && /Weekly check/.test(text) && !/Called off/.test(text), text.replace(/\n/g, ' / '));
  check('and says that guests do not come along', /guests stays behind/.test(text));
  await sheet.getByRole('button', { name: 'Add 2 events' }).click();
  const there = (t) => page.locator('.month .page:not([inert]) .tt', { hasText: t }).count();
  check('they are in the calendar that was chosen', await until(async () => (await there('Planning day')) === 1 && (await names()).length === 1 + 1), `${await says(page)} ${(await names()).join()}`);
  await page.locator('.toast button').click();
  check('one step back takes both out again', await until(async () => !(await there('Planning day')) && !(await there('Weekly check'))), await says(page));
  // As text, from a mail for instance, and into a calendar of its own.
  await page.evaluate((text) => {
    const d = new DataTransfer();
    d.setData('text/plain', text);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  }, file([['p1', 'Pasted one', '20261228']]));
  await sheet.waitFor();
  await sheet.getByRole('radio', { name: 'A calendar of its own' }).click();
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  check('or a calendar of its own', await until(async () => (await there('Pasted one')) === 1 && (await names()).includes('calendar')), (await names()).join());
  await sleep(600);
  // A line dragged over from another window.
  const to = await middle(page.locator('.month .page:not([inert]) .cell[data-day="20804"]'));
  await drag(['dragenter', 'dragover', 'drop'], null, 'Haircut at 15', to);
  await page.locator('.quick').waitFor();
  const chips = (await page.locator('.quick .qchips').innerText()).replace(/\n/g, ' ');
  check('text that is dropped becomes something new on that day', /17 Dec/.test(chips) && /15:00/.test(chips), chips);
}, COMPUTER);

part('a day on a large screen', async ({ page, check }) => {
  await page.keyboard.press('d');
  await page.locator('.dayroom').waitFor();
  await sleep(900);
  const box = async (s) => page.locator(`.dayroom .page:not([inert]) ${s}`).first().boundingBox();
  const [plan, side] = [await box('.dscroll.two .hero'), await box('.aside')];
  check('what is planned on the left, everything else beside it', plan && side && side.x > plan.x + plan.width - 4, JSON.stringify([plan, side]));
  await page.locator('.dayroom .page:not([inert])').getByRole('radio', { name: 'Hours' }).click();
  const short = page.locator('.dayroom .page:not([inert]) .blk', { hasText: 'Stand-up' }).first();
  await short.waitFor();
  const line = await short.evaluate((e) => ({ high: e.offsetHeight, parts: [...e.querySelectorAll('b, span')].map((x) => Math.round(x.getBoundingClientRect().top + x.offsetHeight / 2)) }));
  check('a quarter of an hour has its time beside the title', /09:15 – 09:30/.test(await short.innerText()) && line.high < 26 && Math.abs(line.parts[0] - line.parts[1]) <= 2, JSON.stringify(line));
  await page.keyboard.press('ArrowRight');
  check('the arrows turn the day', await until(async () => /23/.test(await page.locator('.dayroom .page:not([inert]) .hero').first().innerText())));
}, COMPUTER);

// ---------------------------------------------------------------- what a screen has room for

/** Thursday 24 December: three things all day, and eight meetings. */
const PACKED = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Packed\r\n${[
  ...['Fair', 'Flag day', 'Aunt visits'].map((t) => entry(t, '20261224', '20261225')),
  ...Array.from({ length: 8 }, (_, i) => entry(`Meeting ${i + 1}`, `20261224T${String(8 + i).padStart(2, '0')}0000`, `20261224T${String(8 + i).padStart(2, '0')}4500`)),
].join('')}END:VCALENDAR\r\n`;

part('a full day, below the month and on its card', async ({ page, check }) => {
  await own(page, PACKED, /Packed: 11/);
  await page.keyboard.press('m');
  await sleep(700);
  await page.locator('.month .page:not([inert]) .cell[data-day="20811"]').tap();
  const lines = page.locator('.month .panel .ln');
  await until(async () => /Fair/.test(await lines.first().innerText()));
  await sleep(500);
  const said = (await lines.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  check('what lasts all day shares the first line', said[0] === 'Aunt visits · Fair · Flag day', said.join(' | '));
  check('the meetings have all the others', said.slice(1).every((t, i) => t.includes(`Meeting ${i + 1}`)) && said.length > 3, said.join(' | '));
  check('and it says how many are left', said.at(-1).endsWith(` +${8 - (said.length - 1)}`), said.at(-1));
  const room = await page.evaluate(() => {
    const last = [...document.querySelectorAll('.month .panel .ln')].at(-1).getBoundingClientRect();
    return { left: document.querySelector('.dock .pill').getBoundingClientRect().top - last.bottom, high: last.height };
  });
  check('no line is under the bar, and none is missing above it', room.left >= 0 && room.left < room.high, JSON.stringify(room));
  await page.keyboard.press('w');
  await sleep(900);
  const card = (await page.locator('.week .page:not([inert]) .wcard[data-day="20811"] li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  check('on its card, half of the lines are for the meetings', card.filter((t) => /Meeting/.test(t)).length >= Math.ceil(card.length / 2) && /Aunt visits/.test(card[0]), card.join(' | '));
});

part('meetings at the same time, in three days', async ({ page, check }) => {
  await own(page, BUSY, /Busy: 14/);
  await page.keyboard.press('w');
  await sleep(700);
  await page.locator('.week').getByRole('radio', { name: '3 days' }).tap();
  await sleep(900);
  await page.locator('.week .page:not([inert]) .vscroll').evaluate((e) => (e.scrollTop = 0));
  await sleep(300);
  // Today is Tuesday: Wednesday and Thursday have two at a time.
  const narrow = await page.locator('.week .page:not([inert]) .blk').evaluateAll((l) =>
    l.filter((e) => e.offsetWidth < 60).map((e) => {
      const b = e.querySelector('b');
      const r = document.createRange();
      r.selectNodeContents(b);
      // Lines of a title that has been broken inside a word are more than it has words.
      const lines = new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
      const pen = document.createElement('canvas').getContext('2d');
      pen.font = '580 11px Familjen';
      const fits = b.textContent.split(/\s/).every((w) => pen.measureText(w).width <= b.offsetWidth);
      return { title: b.textContent, down: e.classList.contains('upright'), lines, words: b.textContent.split(/\s/).length, fits };
    }),
  );
  check('there are narrow ones', narrow.length > 1, JSON.stringify(narrow));
  check('a word is only broken where it does not fit in small letters either', narrow.every((x) => x.down || !x.fits || x.lines <= x.words) && narrow.some((x) => x.fits), JSON.stringify(narrow));
  check('no title lies under another event', !(await buried(page)).length, (await buried(page)).join(' | '));
});

part('a short one right before another', async ({ page, check }) => {
  await page.keyboard.press('w');
  await sleep(700);
  await page.locator('.week').getByRole('radio', { name: '3 days' }).tap();
  await sleep(900);
  const at = (title) => page.locator(`.week .page:not([inert]) .hcol[data-day="20810"] .blk`, { hasText: title }).first().evaluate((e) => {
    const [r, b] = [e.getBoundingClientRect(), e.querySelector('b').getBoundingClientRect()];
    return { top: r.top, bottom: r.bottom, wide: Math.round(r.width), high: r.height, title: b.height };
  });
  const [a, b] = [await at('Stand-up'), await at('Focus time')];
  check('a quarter of an hour ends where the next thing begins', a.bottom <= b.top + 0.5 && a.wide === b.wide, JSON.stringify([a, b]));
  check('and its title has room in it', a.title <= a.high + 1 && a.high >= 11.5, JSON.stringify(a));
  const alone = await page.locator('.week .page:not([inert]) .hcol[data-day="20811"] .blk', { hasText: 'Stand-up' }).first().evaluate((e) => e.offsetHeight);
  check('with nothing after it, it is drawn higher', alone >= 20, `${alone}`);
});

part('meetings at the same time, on the page of a day', async ({ page, check }) => {
  await own(page, BUSY, /Busy: 14/);
  await page.keyboard.press('d');
  await page.locator('.dayroom').waitFor();
  await sleep(700);
  await page.keyboard.press('ArrowLeft');
  await sleep(900);
  await page.locator('.dayroom .page:not([inert])').getByRole('radio', { name: 'Hours' }).tap();
  await sleep(700);
  const all = await page.locator('.dayroom .page:not([inert]) .blk').evaluateAll((l) =>
    l.map((e) => {
      const [b, t] = [e.querySelector('b'), e.querySelector('span')];
      const pen = document.createElement('canvas').getContext('2d');
      pen.font = `${getComputedStyle(b).fontWeight} ${getComputedStyle(b).fontSize} Familjen`;
      return { title: b.textContent, wide: e.offsetWidth, time: t?.textContent ?? '', cut: !!t && t.scrollWidth > t.clientWidth && !/ · /.test(t.textContent), broken: b.textContent.split(/\s/).some((w) => pen.measureText(w).width > b.clientWidth + 1) };
    }),
  );
  check('three beside each other', all.filter((x) => x.wide < 130).length >= 3, JSON.stringify(all));
  check('no hours are cut off, and no word is broken', all.every((x) => !x.cut && !x.broken), JSON.stringify(all.filter((x) => x.cut || x.broken)));
  check('the hours stand there where there is room', all.some((x) => /–/.test(x.time)), JSON.stringify(all.map((x) => x.time)));
});

part('rows that stay on one line', async ({ page, check }) => {
  const rows = (css) => page.locator(css).evaluateAll((l) => new Set(l.map((e) => Math.round(e.getBoundingClientRect().top))).size);
  await page.locator('.add').first().tap();
  await page.locator('.qchips .chip').first().waitFor();
  await sleep(600);
  check('the example', await page.locator('.qtext textarea').evaluate((t) => t.scrollHeight <= 1.6 * parseFloat(getComputedStyle(t).fontSize)), await page.locator('.qtext textarea').getAttribute('placeholder'));
  check('when, which calendar and where', (await rows('.qchips .chip')) === 1 && (await page.locator('.qchips .chip').count()) === 4, `${await rows('.qchips .chip')} lines`);
  await page.getByLabel('Describe it').fill('Trip tomorrow 9:00-11:30');
  await page.getByRole('button', { name: 'Details' }).tap();
  await page.locator('.lens .on').waitFor();
  await sleep(600);
  const on = () => page.locator('.lens').evaluate((e) => {
    const [r, x] = [e.getBoundingClientRect(), e.querySelector('.on').getBoundingClientRect()];
    return { text: e.querySelector('.on').textContent, seen: x.left >= r.left && x.right <= r.right, all: [...e.children].map((c) => c.textContent).join(', ') };
  });
  const now = await on();
  check('how long it lasts, with its own length among them, in sight', (await rows('.lens .chip')) === 1 && now.text === '2½ h' && now.seen && now.all === '15 min, 30 min, 45 min, 1 h, 1½ h, 2 h, 2½ h, 3 h', JSON.stringify(now));
  await page.locator('.lens .chip', { hasText: /^2 h$/ }).tap();
  await sleep(500);
  const then = await on();
  check('another one can be chosen', then.text === '2 h' && then.all === '15 min, 30 min, 45 min, 1 h, 1½ h, 2 h, 3 h' && (await page.getByLabel('End time').inputValue()) === '11:00', JSON.stringify(then));
}, { viewport: { width: 393, height: 852 } });

part('headings at one height', async ({ page, check }) => {
  const at = [];
  for (const k of ['y', 'm', 'd', 'w']) {
    await page.keyboard.press(k);
    await sleep(900);
    if (k === 'd') await page.keyboard.press('Escape').then(() => sleep(900));
    at.push(await page.evaluate(() => [...document.querySelectorAll('.head-title .roll')].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.left >= 0 && r.left < innerWidth).map((r) => Math.round(r.top + r.height / 2)).join()));
  }
  check('in all four views', new Set(at).size === 1 && /^\d+$/.test(at[0]), at.join(' '));
});

part('short lists in short sheets', async ({ page, check }) => {
  await page.locator(':is(.left, .pane:not([inert])) button[aria-label^="Calendars and settings"]').first().tap();
  await page.locator('.menusheet .rows button', { hasText: 'What’s new' }).tap();
  await sleep(900);
  const box = await page.locator('.newsheet .sheet').boundingBox();
  const spare = await page.locator('.newsheet .sheet-body').evaluate((e) => e.getBoundingClientRect().bottom - e.lastElementChild.getBoundingClientRect().bottom);
  check('What’s new is as high as what it holds', box.height < 600 && spare < 70, `${box.height} high, ${spare} to spare`);
  await page.locator('.newsheet .round').tap();
  await sleep(600);
  // Names of calendars and the words below them.
  const lefts = await page.locator('.menusheet').evaluate((e) => ['.cals .cname', '.rows button span'].map((css) => Math.round(e.querySelector(css).getBoundingClientRect().left)));
  check('in the calendars everything begins at one edge', Math.abs(lefts[0] - lefts[1]) <= 1, lefts.join());
});

part('windows with all of it in sight', async ({ page, check }) => {
  const rest = (css) => page.locator(`${css} .sheet-body`).evaluate((e) => e.scrollHeight - e.clientHeight);
  await page.locator('.left button[aria-label^="Calendars and settings"]').click();
  await sleep(600);
  check('the calendars', (await rest('.menusheet')) <= 0, `${await rest('.menusheet')} below`);
  await page.locator('.menusheet .rows button', { hasText: 'Settings' }).click();
  await sleep(600);
  check('the settings', (await rest('.settings')) <= 0 && (await page.locator('.settings').getByLabel('Time zone').isVisible()), `${await rest('.settings')} below`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await sleep(500);
  await page.keyboard.press('/');
  await page.locator('.search input').waitFor();
  await sleep(500);
  const field = async () => Math.round((await page.locator('.search input').boundingBox()).y);
  const high = async () => Math.round((await page.locator('.search .sheet').boundingBox()).height);
  const [y, h] = [await field(), await high()];
  await page.locator('.search input').fill('Quarterly');
  await sleep(500);
  const few = await high();
  await page.locator('.search input').fill('Stand-up');
  await sleep(500);
  check('the search is as high as what is found, and one types in the same place', (await field()) === y && few !== h && (await high()) > few, `${h}, ${few}, ${await high()} at ${y}, ${await field()}`);
  check('and it stays in the window', await page.locator('.search .sheet').evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight - 20));
}, { ...COMPUTER, viewport: { width: 1440, height: 900 } });

part('one calendar, from the month to the week', async ({ page, check }) => {
  const chips = page.locator('.right .chips').first();
  const marked = () => chips.locator('.on').innerText();
  const blocks = async () => (await page.locator('.week .page:not([inert]) .blk b').allInnerTexts()).sort().join(', ');
  await chips.getByRole('button', { name: 'Work' }).click();
  await sleep(500);
  const cells = await page.locator('.month .page:not([inert]) .cell[data-day="20809"] .tt').allInnerTexts();
  check('the month shows what is in it', cells.length === 2 && /Stand-up/.test(cells[0]) && /Design review/.test(cells[1]), cells.join(' | '));
  await page.keyboard.press('w');
  await sleep(1000);
  check('the week goes on with it, and says so', (await marked()) === 'Work' && !/Lunch|Choir|Dentist/.test(await blocks()) && /Design review/.test(await blocks()), `${await marked()}: ${await blocks()}`);
  check('at the top as well', !(await page.locator('.week .page:not([inert]) .abar').count()));
  // The arrow keys go from one that is seen to the next.
  await page.locator('.week .page:not([inert]) .blk', { hasText: 'Design review' }).click();
  await sleep(600);
  await page.keyboard.press('ArrowDown'); // the concert is in another calendar
  check('the arrows leave out what is not shown', await until(async () => /Stand-up/.test(await page.locator('.layer.event .etitle').innerText())), await page.locator('.layer.event .etitle').innerText());
  await page.keyboard.press('Escape');
  await sleep(400);
  const add = async (text, cal) => {
    await page.keyboard.press('n');
    await page.getByLabel('Describe it').fill(text);
    await sleep(300);
    const goes = (await page.locator('.qchips .chip').allInnerTexts()).join(' | ');
    if (cal) {
      await page.locator('.qchips .chip', { hasText: 'Work' }).click();
      await page.locator('.qcals, .qpick, .quick').getByRole('button', { name: cal }).last().click();
      await sleep(200);
    }
    await page.keyboard.press('Enter');
    await page.getByLabel('Describe it').waitFor({ state: 'detached' });
    await sleep(600);
    return goes;
  };
  // "Lunch with Maya" has always been in another one.
  const goes = await add('Lunch with Maya 25 December 10-11');
  check('something new goes where one is looking', / Work|\| Work/.test(goes) && /Lunch with Maya/.test(await blocks()) && (await marked()) === 'Work', `${goes}; ${await blocks()}`);
  await page.keyboard.press('d');
  await sleep(700);
  check('on the page of a day everything is shown', (await page.locator('.dayroom .page:not([inert]) .dcard, .dayroom .page:not([inert]) .blk').count()) === 4);
  await page.keyboard.press('w');
  await sleep(900);
  await page.getByRole('button', { name: /^Calendars and settings/ }).first().click();
  await page.locator('.menusheet').getByLabel('Show Work').click();
  await page.keyboard.press('Escape');
  await sleep(600);
  check('when it is hidden, the others are back', (await marked()) === 'All' && /Choir/.test(await blocks()), await marked());
}, { ...COMPUTER, viewport: { width: 1440, height: 900 } });

part('one calendar on a phone', async ({ page, check }) => {
  await page.keyboard.press('m');
  await sleep(700);
  await page.locator('.month .chips').getByRole('button', { name: 'Work' }).tap();
  await sleep(400);
  await page.keyboard.press('w');
  await sleep(900);
  check('the week, where there is no room to say so, shows all of them', /Lunch with/.test(await page.locator('.week .page:not([inert]) .wcards').innerText()));
  await page.keyboard.press('m');
  await sleep(700);
  await page.locator('.add').first().tap();
  await page.locator('.qchips .chip').first().waitFor();
  check('in the month, something new goes into it', /Work/.test((await page.locator('.qchips .chip').allInnerTexts()).join()), (await page.locator('.qchips .chip').allInnerTexts()).join());
});

part('the edges of a month and of a day', async ({ page, check }) => {
  const edges = await page.evaluate(() => {
    const left = (el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return r.getBoundingClientRect().left;
    };
    const names = [...document.querySelectorAll('.month .page:not([inert]) .wds span, .month .wds span')].slice(0, 7).map(left);
    return [...document.querySelectorAll('.month .page:not([inert]) .cell')].slice(0, 21).map((c, i) => {
      const t = c.querySelector('.tt:not(.bar, .holiday)');
      return [left(c.querySelector('b')) - names[i % 7], t ? t.getBoundingClientRect().left + parseFloat(getComputedStyle(t, '::before').left) - names[i % 7] : 0].map((x) => Math.round(x * 10) / 10);
    });
  });
  check('the name of a day, its number and what is on it', edges.length === 21 && edges.flat().every((x) => Math.abs(x) <= 1.5), JSON.stringify(edges));
  await page.keyboard.press('d');
  await page.locator('.dayroom').waitFor();
  await sleep(800);
  check('a day has one arrow, for the calendar', !(await page.locator('.dayroom .dbar .round').count()) && (await page.locator('.dayroom .page:not([inert]) .hero svg').count()) >= 1);
  await page.keyboard.press('Escape');
  check('Esc leaves it', await until(async () => !(await page.locator('.dayroom').count())));
}, { ...COMPUTER, viewport: { width: 1440, height: 900 } });

// ---------------------------------------------------------------- run

const only = process.argv.slice(2);
const chosen = parts.filter((p) => !only.length || only.some((o) => p.name.startsWith(o)));
// TIMES=10 repeats them, to catch what goes wrong only now and then.
const list = Array.from({ length: Number(process.env.TIMES ?? 1) }, () => chosen).flat();
const browser = await chromium.launch();
let at = 0;
const lane = async () => {
  while (at < list.length) {
    const p = list[at++];
    const lines = [];
    const errors = [];
    const check = (what, ok, extra = '') => {
      if (ok) good++;
      else bad++;
      lines.push(`${ok ? '  ok  ' : ' FAIL '} ${what}${ok ? '' : `   ${extra}`}`);
    };
    const { now = NOW, stored, address, ...options } = p.options;
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Europe/Berlin', locale: 'en-GB', ...options });
    // Once: a page that is loaded again keeps its name.
    if (stored) await ctx.addInitScript((s) => { if (window.name || location.href === 'about:blank') return; localStorage['eventide.settings'] = JSON.stringify(s); window.name = 'stored'; }, stored);
    const page = await ctx.newPage();
    page.setDefaultTimeout(4000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    const t = Date.now();
    try {
      await page.clock.install({ time: new Date(now) });
      if (address) await ctx.route(address, (r) => r.fulfill({ path: join(root, 'dist-preview/index.html'), contentType: 'text/html; charset=utf-8' }));
      await page.goto(process.env.URL ?? address ?? page0);
      await page.clock.resume();
      await page.locator('.timeline [data-occ]').first().waitFor();
      await sleep(400);
      await p.run({ page, ctx, f: await fingers(page), check });
      check('no errors in the browser', !errors.length, errors.slice(0, 4).join(' // '));
    } catch (e) {
      check('ran to the end', false, String(e?.stack ?? e).replace(/\x1b\[\d+m/g, '').split('\n').filter((l) => !/node_modules|node:/.test(l)).slice(0, 7).join('\n        '));
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fail-${p.name.replace(/\W+/g, '-')}.png` }).catch(() => undefined);
    }
    await ctx.close();
    console.log(`\n${p.name}  (${((Date.now() - t) / 1000).toFixed(1)} s)\n${lines.join('\n')}`);
  }
};
await Promise.all(Array.from({ length: Math.min(4, list.length) }, lane));
await browser.close();
console.log(`\n${good} passed, ${bad} failed`);
process.exitCode = bad ? 1 : 0;
