/** Two people, one shared calendar. Run with: npm run test:sync (needs Playwright). Give names of parts to run only those. */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { event } from './fake-icloud.mjs';
import { atRest, calmPage, clear, connect, edit, found, front, line, menu, open, quick, remove, runAll, says, sleep, stored, syncNow, toast, until, ymd } from './kit.mjs';

const ADA = ['ada@example.com', 'aaaa-bbbb-cccc-dddd'];
const BEN = ['ben@example.com', 'eeee-ffff-gggg-hhhh'];

function fill(cloud) {
  const home = cloud.add({ slug: { 1001: 'home' }, owner: '1001', name: 'Home & away', color: '#FF2968FF', order: 1 });
  const family = cloud.add({ slug: { 1001: 'F4A1-family', 1002: 'x-shared-77' }, owner: '1001', name: 'Family', color: '#34AADCFF', order: 2 });
  cloud.add({ slug: { 1001: 'tasks' }, owner: '1001', name: 'Reminders', color: '#1BADF8FF', comps: ['VTODO'], order: 3 });
  const club = cloud.add({ slug: { 1001: 'club' }, owner: '1001', name: 'Club', color: '#CC73E1FF', order: 4 });
  club.readOnly.add('1001');
  const bens = cloud.add({ slug: { 1002: 'home' }, owner: '1002', name: 'Ben', color: '#63DA38FF', order: 1 });
  cloud.save(home, 'DENT-1.ics', event({ uid: 'DENT-1', title: 'Dentist', start: `${ymd(2)}T090000`, end: `${ymd(2)}T094500`, more: 'LOCATION:Harbour Street 4\\, 2nd floor\r\n' }));
  cloud.save(home, 'odd name@example.com.ics', event({ uid: 'odd name@example.com', title: 'Odd address', start: `${ymd(3)}T120000`, end: `${ymd(3)}T130000` }));
  cloud.save(family, 'SWIM.ics', event({ uid: 'SWIM', title: 'Swimming lesson', start: `${ymd(-20)}T170000`, end: `${ymd(-20)}T174500`, more: 'RRULE:FREQ=WEEKLY\r\n' }));
  cloud.save(family, 'CABIN.ics', event({ uid: 'CABIN', title: 'Cabin weekend', start: ymd(10), end: ymd(13) }));
  cloud.save(family, 'PIZZA.ics', event({ uid: 'PIZZA', title: 'Pizza night', start: `${ymd(1)}T190000`, end: `${ymd(1)}T200000` }));
  cloud.save(family, 'OLD.ics', event({ uid: 'OLD', title: 'Old times', start: `${ymd(-900)}T170000`, end: `${ymd(-900)}T174500` }));
  cloud.save(club, 'AGM.ics', event({ uid: 'AGM', title: 'Annual meeting', start: `${ymd(5)}T180000`, end: `${ymd(5)}T200000` }));
  cloud.save(bens, 'B1.ics', event({ uid: 'B1', title: 'Only for Ben', start: `${ymd(1)}T080000`, end: `${ymd(1)}T083000` }));
  const file = (cal, text) => [...cal.files].find(([, f]) => f.ics.includes(text));
  return { home, family, club, bens, file, ics: (cal, text) => file(cal, text)?.[1].ics ?? '', has: (cal, text) => !!file(cal, text), count: (cal, text) => [...cal.files.values()].filter((f) => f.ics.includes(text)).length };
}
/** Takes in a file as a calendar of its own, from the sheet that is open. `ready` is called when only the last button is left. */
const keep = async (p, file, ready) => {
  await p.locator('input[type=file]').setInputFiles(file);
  const sheet = p.locator('.layer.filesheet');
  await sheet.waitFor({ timeout: 20_000 });
  await atRest(p);
  await sheet.getByRole('radio', { name: 'A calendar of its own' }).click();
  await ready?.();
  await sheet.getByRole('button', { name: /^Add/ }).click();
};
const signIn = async (w, name, [user, pass], n) => {
  const p = await w.phone(name);
  await connect(p.page, user, pass);
  await until(async () => (await stored(p.page, 'resources')).length === n);
  await calmPage(p.page);
  return p;
};
const sheet = (page, name) => page.getByRole('dialog', { name, exact: true });
const sent = (page) => until(async () => (await stored(page, 'queue')).length === 0, 30_000);

const parts = [];
/** Both people are signed in before the part begins. */
const part = (name, run, who = 'both', more = {}) =>
  parts.push({
    name,
    ...more,
    run: async (w, check) => {
      const c = fill(w.cloud);
      const [ada, ben] = who === 'none' ? [] : await Promise.all([signIn(w, 'ada', ADA, 7), who === 'both' ? signIn(w, 'ben', BEN, 5) : null]);
      await run({ w, cloud: w.cloud, ada, ben, a: ada?.page, b: ben?.page, check, ...c });
    },
  });

part('signing in', async ({ w, check }) => {
  const ada = await w.phone('ada');
  const a = ada.page;
  await connect(a, 'ada@example.com', 'wrong');
  check('a wrong password is explained', /not accepted/.test(await a.locator('.oops').innerText()));
  check('nothing is kept after a failed sign-in', (await stored(a, 'calendars')).length === 0);
  await connect(a, ...ADA, { welcome: false });
  check('says how many calendars there are', await says(a, /Connected\. 3 calendars found/));
  await calmPage(a);
  await until(async () => (await stored(a, 'resources')).length === 7);
  check('every event arrives, old ones too', (await stored(a, 'resources')).length === 7);
  await menu(a);
  const names = (p) => p.locator('.cals .cname').allInnerTexts().then((x) => x.map((t) => t.replace(/\n/g, ' | ')).join(' ; '));
  const n = await names(a);
  check('calendars with their names, sharing and rights', n === 'Home & away | New events go here ; Family | Shared with Ben ; Club | View only', n);
  check('colours come along', (await a.locator('.cals .box').first().getAttribute('style')).includes('#ff2968'));
  check('the password is not in the page\'s storage', !JSON.stringify(await a.evaluate(() => [document.cookie, { ...localStorage }])).includes('bbbb') && !JSON.stringify(await stored(a, 'meta')).includes('bbbb'));
  const ben = await signIn(w, 'ben', BEN, 5);
  await menu(ben.page);
  const m = await names(ben.page);
  check('the other person sees who shared it', m === 'Ben | New events go here ; Family | Shared with Ada', m);
  check('and only their own events', (await found(ben.page, 'dentist')).length === 0 && (await found(ben.page, 'swimming')).length > 0);
}, 'none');

part('new events', async ({ a, b, check, family, ics, file, has }) => {
  await quick(a, 'Board games tomorrow at 19 in Family');
  await until(() => has(family, 'Board games'));
  check('reach the server at once', has(family, 'Board games'));
  const t = ics(family, 'Board games');
  check('with an end and their time zone', /DTEND;TZID=Europe\/Oslo:\d{8}T200000/.test(t) && /BEGIN:VTIMEZONE/.test(t), t);
  await syncNow(b);
  check('and the other phone', (await found(b, 'board games')).length === 1);
  await sent(a);
  const mine = (await stored(a, 'resources')).find((r) => r.ics.includes('Board games'));
  check('the version number is known afterwards', mine?.etag === file(family, 'Board games')[1].etag, mine?.etag);
  check('nothing is left waiting', (await stored(a, 'queue')).length === 0);
});

part('changes', async ({ a, b, check, family, home, ics, has, count }) => {
  await edit(b, 'Pizza night', { Title: 'Taco night', Place: 'At home' });
  await until(() => has(family, 'Taco night'));
  check('an edit by the other person is saved', has(family, 'Taco night') && count(family, 'night') === 1);
  await syncNow(a);
  const hit = await found(a, 'taco');
  check('and arrives', hit.length === 1 && /At home/.test(hit[0]), hit.join());
  await edit(a, 'Odd address', { Notes: 'First line\nSecond, with a comma' });
  await until(() => /Second\\, with a comma/.test(ics(home, 'Odd address')));
  check('an address with odd characters works', home.files.size === 2 && /DESCRIPTION:First line\\nSecond\\, with a comma/.test(ics(home, 'Odd address')));
});

part('one of a series', async ({ a, b, check, family, ics, has }) => {
  await edit(a, 'Swimming lesson', { Title: 'Swimming gala' }, 'Only this one');
  await until(() => has(family, 'Swimming gala'));
  const t = ics(family, 'Swimming gala');
  check('is stored as an exception', /RECURRENCE-ID;TZID=Europe\/Oslo:\d{8}T170000/.test(t) && (t.match(/BEGIN:VEVENT/g) ?? []).length === 2, t);
  await syncNow(b);
  check('the other phone shows one gala among the lessons', (await found(b, 'gala')).length === 1 && (await found(b, 'swimming lesson')).length > 3);
  await remove(b, 'Swimming gala', 'Only this one');
  await until(() => /EXDATE/.test(ics(family, 'Swimming')));
  await syncNow(a);
  check('deleting just that one works too', (await found(a, 'gala')).length === 0 && (await found(a, 'swimming lesson')).length > 3);
});

part('offline', async ({ ada, a, b, check, family, ics, has, count }) => {
  await ada.ctx.setOffline(true);
  await edit(a, 'Pizza night', { Place: 'Harbour hall' });
  await quick(a, 'Pick up the cake tomorrow at 15 in Family');
  check('edits work without a connection', (await found(a, 'cake')).length === 1);
  const t = await line(a);
  check('and the menu says they are waiting', /Offline, 2 changes waiting/.test(t), t);
  await edit(b, 'Pizza night', { Title: 'Pizza evening' });
  await until(() => has(family, 'Pizza evening'));
  const told = says(a, /Both changes are in/, 9000);
  await ada.ctx.setOffline(false);
  await until(() => has(family, 'Harbour hall') && has(family, 'cake'), 9000);
  check('both people\'s changes to one event survive', /SUMMARY:Pizza evening/.test(ics(family, 'Pizza')) && /LOCATION:Harbour hall/.test(ics(family, 'Pizza')), ics(family, 'Pizza'));
  check('the person is told', await told);
  await sent(a);
  const f = await found(a, 'pizza');
  check('the phone shows the merged event', f.some((x) => /Pizza evening.*Harbour hall/.test(x)), f.join());
  check('the new one is there exactly once', count(family, 'cake') === 1);
});

part('the same field on both sides', async ({ ada, a, b, check, family, has }) => {
  await ada.ctx.setOffline(true);
  await edit(a, 'Cabin weekend', { Title: 'Cabin with the parents' });
  await edit(b, 'Cabin weekend', { Title: 'Cabin trip' });
  await until(() => has(family, 'Cabin trip'));
  const told = says(a, /Your title was kept/, 9000);
  await ada.ctx.setOffline(false);
  check('the later save wins and says so', await told);
  await until(() => has(family, 'parents'));
  await syncNow(b);
  const [x, y] = [await found(b, 'cabin'), await found(a, 'cabin')];
  check('both phones agree', x.join() === y.join() && /parents/.test(x.join()), `${x} / ${y}`);
});

part('an edit against a deletion', async ({ ada, a, b, check, family, has }) => {
  await ada.ctx.setOffline(true);
  await edit(a, 'Pizza night', { Notes: 'Bring gloves' });
  await remove(b, 'Pizza night');
  await until(() => !has(family, 'Pizza'));
  const told = says(a, /brought it back/, 9000);
  await ada.ctx.setOffline(false);
  check('is explained', await told);
  await until(() => has(family, 'gloves'));
  check('and wins', has(family, 'gloves'));
});

part('a deletion against an edit', async ({ ada, a, b, check, family, has }) => {
  await ada.ctx.setOffline(true);
  await remove(a, 'Pizza night');
  await edit(b, 'Pizza night', { Title: 'Pizza night with Ola' });
  await until(() => has(family, 'Ola'));
  const told = says(a, /so it was kept/, 9000);
  await ada.ctx.setOffline(false);
  check('is explained', await told);
  check('and the event is kept', has(family, 'Ola') && (await found(a, 'pizza')).length === 1);
  await a.getByRole('button', { name: 'Delete anyway' }).click();
  await until(() => !has(family, 'Ola'));
  check('unless the person insists', !has(family, 'Pizza') && (await found(a, 'pizza')).length === 0);
});

part('changed by the other while it is open here', async ({ a, b, check, family, ics, has, count }) => {
  /** The phone looks for news by itself, whatever is open. */
  const news = async (there) => {
    await a.evaluate(() => dispatchEvent(new Event('online')));
    return until(async () => there((await stored(a, 'resources')).map((r) => r.ics).join()));
  };
  const form = a.locator('.layer.editor');
  const editing = async (title) => {
    await open(a, title);
    await a.locator('.layer.event').getByRole('button', { name: 'Edit' }).click();
    await form.waitFor();
    await atRest(a);
  };
  await editing('Pizza night');
  await form.getByLabel('Place', { exact: true }).fill('Harbour hall');
  await edit(b, 'Pizza night', { Title: 'Pizza evening', 'Start time': '18:15' });
  await until(() => has(family, 'Pizza evening'));
  check('the new version arrives under the editor', await news((all) => all.includes('Pizza evening')));
  await form.getByRole('button', { name: 'Save' }).click();
  await until(() => has(family, 'Harbour hall'));
  const t = ics(family, 'Pizza');
  check('saving keeps both changes', /SUMMARY:Pizza evening/.test(t) && /LOCATION:Harbour hall/.test(t) && /DTSTART[^\n]*T181500/.test(t) && count(family, 'Pizza') === 1, t);

  await clear(a);
  await editing('Swimming lesson');
  await form.getByLabel('Notes', { exact: true }).fill('Bring goggles');
  await form.getByRole('button', { name: 'Save' }).click();
  await a.getByRole('button', { name: 'Only this one' }).waitFor();
  await edit(b, 'Swimming lesson', { Title: 'Swimming with Ola' }, 'All of them');
  await until(() => has(family, 'with Ola'));
  await news((all) => all.includes('with Ola'));
  await a.getByRole('button', { name: 'Only this one' }).click();
  await until(() => has(family, 'goggles'));
  const s = ics(family, 'goggles');
  check('also while it asks which ones are meant', (s.match(/SUMMARY:Swimming with Ola/g) ?? []).length === 2 && (s.match(/goggles/g) ?? []).length === 1, s);

  await clear(a);
  await open(a, 'Cabin weekend');
  await edit(b, 'Cabin weekend', { Title: 'Cabin trip' });
  await until(() => has(family, 'Cabin trip'));
  await news((all) => all.includes('Cabin trip'));
  check('a sheet that is open shows the new name', await until(async () => (await a.locator('.layer.event .etitle').innerText()) === 'Cabin trip'));
  await a.locator('.layer.event').getByRole('button', { name: 'Edit' }).click();
  await form.waitFor();
  await atRest(a);
  await form.getByLabel('Notes', { exact: true }).fill('Bring firewood');
  await remove(b, 'Cabin trip');
  await until(() => !has(family, 'Cabin'));
  await news((all) => !all.includes('Cabin'));
  check('the sheet below says that it is gone', /deleted just now/.test(await a.locator('.layer.event').innerText()));
  await form.getByRole('button', { name: 'Save' }).click();
  check('saving something deleted says so', await says(a, /Cabin trip had been deleted\. It is back/));
  await until(() => has(family, 'firewood'));
  check('and brings it back with what was written', count(family, 'Cabin') === 1 && /DTSTART;VALUE=DATE/.test(ics(family, 'firewood')), ics(family, 'firewood'));
});

part('undo', async ({ cloud, ada, a, check, family, has, count }) => {
  await remove(a, 'Pizza night');
  await until(() => !has(family, 'Pizza'));
  check('a deletion is sent', !has(family, 'Pizza'));
  await a.getByRole('button', { name: 'Undo' }).click();
  await until(() => has(family, 'Pizza'));
  check('undoing it afterwards restores the event', count(family, 'Pizza') === 1);
  await sent(a);
  const writes = () => cloud.seen.filter((x) => x.method === 'PUT' || x.method === 'DELETE').length;
  await ada.ctx.setOffline(true);
  const before = writes();
  await remove(a, 'Pizza night');
  await a.getByRole('button', { name: 'Undo' }).click();
  await ada.ctx.setOffline(false);
  await syncNow(a);
  check('undoing one that was not sent yet sends nothing', writes() === before && has(family, 'Pizza'), `${writes() - before} extra`);
});

part('answers that get lost', async ({ cloud, a, check, family, ics, has, count }) => {
  cloud.tricks.breakAnswer = 1;
  await quick(a, 'Bike service in 3 days at 8 in Family');
  await until(() => has(family, 'Bike'));
  await syncNow(a);
  await sent(a);
  check('a new event is not doubled', count(family, 'Bike') === 1 && (await stored(a, 'queue')).length === 0);
  cloud.tricks.breakAnswer = 1;
  await edit(a, 'Bike service', { Title: 'Bike repair' });
  await syncNow(a);
  await sent(a);
  check('an edit is neither lost nor doubled', count(family, 'Bike') === 1 && has(family, 'Bike repair'));
  cloud.tricks.fail.push({ method: 'PUT', status: 503, times: 2 });
  await edit(a, 'Bike repair', { Place: 'Shop' });
  for (let i = 0; i < 3; i++) await syncNow(a);
  await until(() => /LOCATION:Shop/.test(ics(family, 'Bike')), 20_000);
  check('a busy server is tried again', /LOCATION:Shop/.test(ics(family, 'Bike')));
  // Servers now and then store the same thing once more: another version number, nothing else.
  await sent(a);
  const [name] = [...family.files].find(([, f]) => f.ics.includes('Bike repair'));
  cloud.save(family, name, ics(family, 'Bike'));
  await edit(a, 'Bike repair', { Place: 'Garage' });
  const said = await says(a, /another device/, 2500);
  await until(() => /LOCATION:Garage/.test(ics(family, 'Bike')));
  check('a new version number alone is not called a change by somebody else', said !== true && /LOCATION:Garage/.test(ics(family, 'Bike')) && count(family, 'Bike') === 1, String(said));
  // It got there, only nobody said so. What is done to it next builds on that.
  await sent(a);
  cloud.tricks.breakAnswer = 1;
  await edit(a, 'Bike repair', { Notes: 'Ask for a bell' });
  await until(() => has(family, 'Ask for a bell'));
  await a.getByRole('button', { name: 'Undo' }).click();
  await until(() => !has(family, 'Ask for a bell'));
  check('taking it back takes it back there, too', !has(family, 'Ask for a bell') && count(family, 'Bike') === 1 && (await found(a, 'bike')).length === 1);
  await sent(a);
  cloud.tricks.breakAnswer = 1;
  await edit(a, 'Bike repair', { Title: 'Bike sale' });
  await until(() => has(family, 'Bike sale'));
  const kept = says(a, /another device|was kept/, 2500);
  await remove(a, 'Bike sale');
  await until(() => !has(family, 'Bike'));
  check('and deleting it deletes it', !has(family, 'Bike') && (await kept) !== true);
}, 'ada');

part('moving to another calendar', async ({ cloud, a, check, family, home, ics, has }) => {
  await edit(a, 'Dentist', { Calendar: 'Family' });
  await until(() => has(family, 'Dentist') && !has(home, 'Dentist'));
  check('leaves it in the new one only', has(family, 'Dentist') && !has(home, 'Dentist') && !family.files.has('DENT-1.ics'));
  const log = cloud.seen.filter((x) => x.method === 'PUT' || x.method === 'DELETE').map((x) => x.method).join();
  check('copy first, then remove', log === 'PUT,DELETE', log);
  check('everything in it is kept', /LOCATION:Harbour Street 4\\, 2nd floor/.test(ics(family, 'Dentist')));
  await sent(a);
  cloud.tricks.fail.push({ method: 'PUT', path: '/home/', status: 403, times: 1 });
  const told = says(a, /could not be saved/);
  await edit(a, 'Dentist', { Calendar: 'Home' });
  check('a refusal is explained', await told);
  await sleep(500);
  check('if the copy is refused, the original stays', has(family, 'Dentist') && !has(home, 'Dentist'));
  await menu(a);
  const t = await a.locator('.stuck').innerText();
  check('and the menu lists it', /Home & away does not allow it/.test(t), t);
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/stuck.png` });
  await a.getByRole('button', { name: 'Discard my change' }).click();
  await sleep(200);
  await a.keyboard.press('Escape');
  await calmPage(a);
  const f = await found(a, 'dentist');
  check('discarding puts it back where it was', f.length === 1 && (await stored(a, 'queue')).length === 0, f.join());
}, 'ada');

part('trying again', async ({ cloud, a, check, home, has }) => {
  cloud.tricks.fail.push({ method: 'PUT', status: 403, times: 1 });
  const told = says(a, /could not be saved/);
  await edit(a, 'Dentist', { Title: 'Dentist, checkup' });
  check('a refused edit is explained', await told);
  check('and still on the phone', (await found(a, 'checkup')).length === 1);
  await menu(a);
  await a.getByRole('button', { name: 'Try again' }).click();
  await until(() => has(home, 'checkup'));
  check('trying again sends it', has(home, 'checkup'));
}, 'ada');

part('an id that is already used', async ({ cloud, ada, a, check, family, home, has, count }) => {
  await ada.ctx.setOffline(true);
  await quick(a, 'Collision in 8 days at 9 in Family');
  const q = (await stored(a, 'queue'))[0];
  cloud.save(home, 'elsewhere.ics', event({ uid: /UID:(.+?)\r/.exec(q.ics)[1], title: 'Somewhere else', start: `${ymd(8)}T100000`, end: `${ymd(8)}T110000` }));
  await ada.ctx.setOffline(false);
  await until(() => has(family, 'Collision'), 9000);
  check('gets a new one and is saved', count(family, 'Collision') === 1);
  await sent(a);
  check('and is on the phone once', (await found(a, 'collision')).length === 1);
  await clear(a);
  await a.keyboard.press('Control+z');
  await until(() => !has(family, 'Collision'));
  check('undo finds it under its new id', !has(family, 'Collision') && !(await found(a, 'collision')).length);
}, 'ada');

part('quick edits on a slow line', async ({ cloud, a, check, family, ics, has, count }) => {
  cloud.tricks.wait = 400;
  for (const t of ['one', 'two', 'three', 'four']) await edit(a, 'Pizza', { Title: `Pizza ${t}` });
  await sent(a);
  cloud.tricks.wait = 0;
  check('the last version ends up on the server', has(family, 'Pizza four') && count(family, 'Pizza') === 1, ics(family, 'Pizza'));
  check('without talk of other devices', !/another device/.test(await toast(a)));
}, 'ada');

part('a server with a short memory', async ({ cloud, a, check, family }) => {
  cloud.drop(family, 'PIZZA.ics');
  cloud.save(family, 'NEW.ics', event({ uid: 'NEW', title: 'Written meanwhile', start: `${ymd(7)}T100000`, end: `${ymd(7)}T110000` }));
  family.oldest = family.rev;
  await syncNow(a);
  check('is compared in full', (await found(a, 'pizza')).length === 0 && (await found(a, 'written')).length === 1);
  const n = cloud.seen.length;
  await syncNow(a);
  const again = cloud.seen.slice(n).filter((x) => /calendar-data/.test(x.body)).length;
  check('and nothing is fetched twice', again === 0, `${again} downloads`);
}, 'ada');

part('a background check', async ({ cloud, a, check }) => {
  const n = cloud.seen.length;
  await a.evaluate(() => dispatchEvent(new Event('online')));
  await sleep(700);
  const log = cloud.seen.slice(n).map((x) => `${x.method} ${x.path}`);
  check('is one small request when nothing changed', log.length === 1, log.join(', '));
}, 'ada');

part('calendars that come and go', async ({ cloud, a, check }) => {
  const extra = cloud.add({ slug: { 1001: 'extra' }, owner: '1001', name: 'Football', color: '#FFCC00FF', order: 9 });
  cloud.save(extra, 'M.ics', event({ uid: 'M', title: 'Match', start: `${ymd(4)}T180000`, end: `${ymd(4)}T200000` }));
  await syncNow(a);
  check('a new calendar appears', (await found(a, 'match')).length === 1);
  extra.name = 'Handball';
  extra.rev++;
  await syncNow(a);
  await menu(a);
  check('a renamed one follows', /Handball/.test(await a.locator('.cals').innerText()));
  cloud.cals.splice(cloud.cals.indexOf(extra), 1);
  await syncNow(a);
  check('a removed one goes, with its events', (await found(a, 'match')).length === 0 && !(await stored(a, 'resources')).some((r) => r.ics.includes('Match')));
}, 'ada');

part('a server that stumbles', async ({ cloud, a, check, family, home, ics }) => {
  const names = async () => (await menu(a), a.locator('.cals').innerText());
  const again = async () => (await clear(a), syncNow(a));
  const cut = (item) => item.replace(/<propstat>.*?<\/propstat>/s, '<propstat><prop><resourcetype/></prop><status>HTTP/1.1 500 Internal Server Error</status></propstat>');
  const each = (body, run) => body.replace(/<response>.*?<\/response>/gs, run);

  cloud.tricks.twist = ({ path, method }, out) => method === 'PROPFIND' && path === '/1001/calendars/' && each(out, (r) => (r.includes('F4A1-family') ? cut(r) : r));
  await again();
  check('a calendar it cannot describe right now stays', /Family/.test(await names()) && (await found(a, 'cabin')).length === 1);

  cloud.tricks.twist = ({ path, method }, out) => method === 'PROPFIND' && path === '/1001/calendars/' && each(out, (r) => (/calendars\/(inbox|outbox)?\/?</.test(r) ? r : ''));
  await again();
  check('no calendars at all is taken for a slip', /Family/.test(await names()) && (await found(a, 'cabin')).length === 1);
  const state = await line(a);
  check('and the app says that something is wrong', /sent no calendars/.test(state), state);

  family.rev++; // something changed, and the server no longer knows from where on
  family.oldest = family.rev;
  cloud.tricks.twist = ({ path, method }, out) => method === 'PROPFIND' && path.includes('F4A1-family') && each(out, (r) => (r.includes('.ics') ? '' : r));
  await again();
  check('a full calendar that is suddenly empty is not emptied here', (await found(a, 'cabin')).length === 1);
  await again();
  check('but it is when the server stands by it', (await found(a, 'cabin')).length === 0);
  cloud.tricks.twist = null;
  family.rev++;
  family.oldest = family.rev;
  await again();
  check('and it comes back with the server', (await found(a, 'cabin')).length === 1);

  cloud.save(family, 'PIZZA.ics', event({ uid: 'PIZZA', title: 'Pizza and a film', start: `${ymd(1)}T190000`, end: `${ymd(1)}T220000` }));
  cloud.tricks.twist = ({ body }, out) => /multiget/.test(body) && each(out, (r) => (r.includes('PIZZA') ? r.replace(/<propstat>.*<\/propstat>/s, '<status>HTTP/1.1 500 Internal Server Error</status>') : r));
  cloud.tricks.fail.push({ method: 'GET', path: 'PIZZA', status: 500, times: 1e9 }); // not by itself, either
  await again();
  check('an event it cannot read right now is not taken for deleted', (await found(a, 'pizza night')).length === 1);
  cloud.tricks.twist = null;
  cloud.tricks.fail.length = 0;
  await again();
  check('and is read the next time', (await found(a, 'pizza and a film')).length === 1 && (await found(a, 'pizza night')).length === 0);

  cloud.save(home, 'DENT-1.ics', event({ uid: 'DENT-1', title: 'Dentist, moved', start: `${ymd(2)}T100000`, end: `${ymd(2)}T104500` }));
  cloud.tricks.twist = ({ body }, out) => /multiget/.test(body) && each(out, (r) => (r.includes('DENT-1') ? r.replace(/<propstat>.*<\/propstat>/s, '<status>HTTP/1.1 500 Internal Server Error</status>') : r));
  cloud.tricks.fail.push({ method: 'GET', path: 'DENT-1', status: 500, times: 1e9 });
  await edit(a, 'Dentist', { Notes: 'Bring the card' });
  await until(async () => (await stored(a, 'queue')).some((q) => q.error));
  check('an edit it cannot judge right now is kept', (await stored(a, 'queue')).length === 1 && !/Bring the card/.test(ics(home, 'DENT-1')));
  cloud.tricks.twist = null;
  cloud.tricks.fail.length = 0;
  await again();
  check('and goes out later, together with the other change', await until(() => /Bring the card/.test(ics(home, 'DENT-1')) && /Dentist\\?, moved/.test(ics(home, 'DENT-1'))), ics(home, 'DENT-1').slice(-400));

  cloud.tricks.fail.push({ method: 'PUT', status: 503, times: 99 });
  await edit(a, 'Cabin weekend', { Notes: 'Take the sledge' });
  await until(async () => (await stored(a, 'queue')).length === 1);
  cloud.cals.splice(cloud.cals.indexOf(family), 1);
  cloud.tricks.fail.length = 0;
  await menu(a);
  await a.getByRole('button', { name: 'Check iCloud now' }).click();
  check('a calendar that is really gone, with an edit still waiting, does not go in silence', await says(a, /Family is no longer there\. 1 change could not be sent/));
  await until(async () => !(await a.locator('.syncline .spin').count()));
  check('and nothing of it is left behind', !/Family/.test(await names()) && (await stored(a, 'queue')).length === 0 && (await found(a, 'cabin')).length === 0);
}, 'ada');

part('opening without a connection', async ({ ada, a, check, family, has, count }) => {
  await a.evaluate(() => navigator.serviceWorker.ready);
  await until(() => a.evaluate(async () => (await caches.keys()).length > 0 && !!(await caches.match('/'))));
  await ada.ctx.setOffline(true);
  await a.reload();
  await a.locator('.dock, .helm').waitFor();
  check('the app opens with everything in it', (await found(a, 'cabin')).length === 1);
  await quick(a, 'Written offline in 9 days at 9 in Family');
  await a.reload();
  await a.locator('.dock, .helm').waitFor();
  check('an unsent event survives closing the app', (await found(a, 'written offline')).length === 1);
  await ada.ctx.setOffline(false);
  await until(() => has(family, 'Written offline'), 20_000);
  check('and is sent later', count(family, 'Written offline') === 1);
}, 'ada');

const cached = (page) => until(() => page.evaluate(async () => !!(await caches.match('/')) && !!navigator.serviceWorker.controller).catch(() => false), 9000);

part('a line that never answers', async ({ w, check, family, has }) => {
  const f = await front(w.port + 200, w.port);
  try {
    const { page: a, ctx } = await w.phone('ada', { at: f.url });
    await connect(a, ...ADA);
    await until(async () => (await stored(a, 'resources')).length === 7);
    await calmPage(a);
    await cached(a);
    f.mode = 'hang';
    const t = Date.now();
    await a.goto(f.url, { waitUntil: 'commit' });
    await a.locator('.dock, .helm').waitFor();
    const ms = Date.now() - t;
    check('does not keep the app from opening', ms < 4000, `${ms} ms`);
    check('with everything in it', (await found(a, 'cabin')).length === 1);
    await quick(a, 'Written in a tunnel in 9 days at 9 in Family');
    f.mode = 'pass';
    // What was asked in the tunnel is given up in time; the phone says when it is out of it.
    await ctx.setOffline(true);
    await ctx.setOffline(false);
    check('and what was written is sent afterwards', await until(() => has(family, 'Written in a tunnel'), 25_000));
  } finally {
    await f.close();
  }
}, 'none');

/** What the phone does after a while in a pocket. */
const wake = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
/** Does something to the first n requests that fit. */
const first = (n, fits, what) => (req) => (fits(`${req.method} ${req.url}`) && n-- > 0 ? what : undefined);

part('a line that died in the phone\'s sleep', async ({ w, check, family, has, count }) => {
  const f = await front(w.port + 200, w.port);
  const me = (x) => x === 'GET /api/me';
  try {
    const { page: a } = await w.phone('ada', { at: f.url });
    await a.getByRole('button', { name: 'Connect my calendar' }).waitFor();
    await until(() => f.seen.includes('GET /api/me'));
    // Away to fetch the password. What is asked first on the way back is never answered.
    await wake(a);
    f.rule = first(1, me, 'hang');
    let t = Date.now();
    await connect(a, ...ADA);
    check('signing in gets through all the same', await says(a, /Connected\. 3 calendars/, 12_000));
    check('and within seconds', Date.now() - t < 9000, `${Date.now() - t} ms`);
    await until(async () => (await stored(a, 'resources')).length === 7);
    await calmPage(a);
    await wake(a);
    f.rule = first(1, me, 'hang');
    t = Date.now();
    await quick(a, 'After a nap in 9 days at 9 in Family');
    check('so does an edit', await until(() => has(family, 'After a nap'), 12_000), `${Date.now() - t} ms`);
    // The line drops with the edit on its way: nobody knows whether it got there.
    f.rule = first(1, (x) => x === 'POST /api/dav', 'drop');
    await quick(a, 'Cut in the middle in 9 days at 11 in Family');
    check('one that was cut off is sent again', await until(() => has(family, 'Cut in the middle'), 12_000));
    await sent(a);
    check('and is there once', count(family, 'Cut in the middle') === 1 && (await found(a, 'cut in the middle')).length === 1);

    const { page: b } = await w.phone('ben', { at: f.url });
    f.rule = first(1, (x) => x === 'POST /api/login', 'drop');
    await connect(b, ...BEN);
    check('a sign-in that is cut off is tried again', await says(b, /Connected\. 2 calendars/, 9000));
  } finally {
    await f.close();
  }
}, 'none');

part('why it does not connect', async ({ w, check }) => {
  const f = await front(w.port + 200, w.port);
  try {
    const { page: a, ctx } = await w.phone('ada', { at: f.url });
    await a.getByRole('button', { name: 'Connect my calendar' }).waitFor();
    await until(() => f.seen.includes('GET /api/me'));
    const api = (answer) => (req) => (req.url.startsWith('/api/') ? answer : undefined);
    const why = async (rule, welcome = false) => {
      f.rule = rule;
      f.seen.length = 0;
      await wake(a);
      await connect(a, ...ADA, { welcome });
      await until(async () => !(await a.locator('.signin .primary[disabled]').count()) && (await a.locator('.oops').count()) > 0, 9000);
      return a.locator('.oops').innerText().catch(() => 'nothing');
    };
    let t = await why(api({ status: 500, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'setup', message: 'The server has no SESSION_SECRET, or it is shorter than 24 characters.' }) }), true);
    check('a server without its secret says so', /SESSION_SECRET/.test(t), t);
    check('and is not given the password', !f.seen.includes('POST /api/login'), f.seen.join());
    t = await why(api({ status: 302, headers: { location: `http://localhost:${w.main}/sign-in` } }));
    check('a sign-in page in front of it is recognised', /in front of your server.*Cloudflare Access/.test(t), t);
    t = await why(api({ status: 503, headers: { 'content-type': 'text/html' }, body: '<h1>Sorry</h1>' }));
    check('so is an answer from something else', /Something other than your Eventide server.*503/.test(t), t);
    t = await why(api('drop'));
    check('a server that is not there', /could not be reached/.test(t), t);
    await ctx.setOffline(true);
    t = await why(null);
    check('and a phone without a network', /not connected to the internet/.test(t), t);
    await ctx.setOffline(false);
    f.rule = null;
    await connect(a, ...ADA, { welcome: false });
    check('after all that it connects', await says(a, /Connected\. 3 calendars/, 9000));
    await calmPage(a);
    // The first round has to be over: only then is there a time to tell.
    await until(async () => /^Up to date/.test(await line(a)));
    f.rule = api('drop');
    await syncNow(a);
    const s = await line(a);
    check('the menu tells a silent server from a phone without a network', /^Your server does not answer, last checked/.test(s), s);
  } finally {
    await f.close();
  }
}, 'none');

part('events that only come one by one', async ({ w, cloud, check, family, home, has, ics }) => {
  // Seen at iCloud: every question for many events at once is turned down, and only the events themselves can be read.
  cloud.tricks.fail.push({ method: 'REPORT', status: 500, times: 1e9 });
  const { page: a } = await w.phone('ada');
  await connect(a, ...ADA);
  check('all of them arrive', await until(async () => (await stored(a, 'resources')).length === 7, 15_000), String((await stored(a, 'resources')).length));
  await calmPage(a);
  const gets = () => cloud.seen.filter((x) => x.method === 'GET').length;
  const n = gets();
  await syncNow(a);
  check('and are not read again without a reason', gets() === n, `${n}, then ${gets()}`);
  check('letters, commas and lines are the same as ever', (await stored(a, 'resources')).every((r) => !r.ics.includes('\r') && r.ics.includes('BEGIN:VEVENT')));
  await edit(a, 'Dentist', { Title: 'Dentist & hygienist' });
  check('an edit goes out', await until(() => has(home, 'Dentist & hygienist'), 9000));
  await sent(a);
  cloud.save(family, 'PIZZA.ics', event({ uid: 'PIZZA', title: 'Taco night', start: `${ymd(1)}T190000`, end: `${ymd(1)}T200000` }));
  cloud.drop(family, 'CABIN.ics');
  await syncNow(a);
  check('a change by somebody else comes in', (await found(a, 'taco night')).length === 1);
  await clear(a);
  check('and so does a deletion', (await found(a, 'cabin')).length === 0);
  await clear(a);

  // The other thing seen there: an answer that calls every event missing.
  cloud.tricks.fail.length = 0;
  const { page: b } = await w.phone('ada again');
  cloud.tricks.twist = ({ body }, out) => /multiget|calendar-query/.test(body) && out.replace(/<response>(<href>.*?<\/href>).*?<\/response>/gs, '<response>$1<status>HTTP/1.1 404 Not Found</status></response>');
  await connect(b, ...ADA);
  check('being called missing is not enough to be missing', await until(async () => (await stored(b, 'resources')).length === 6, 15_000), String((await stored(b, 'resources')).length));
  await calmPage(b);
  cloud.save(family, 'PIZZA.ics', event({ uid: 'PIZZA', title: 'Pizza again', start: `${ymd(1)}T190000`, end: `${ymd(1)}T200000` }));
  await syncNow(b);
  check('nor does a change make it go', (await found(b, 'pizza again')).length === 1);
  await clear(b);

  // Enough is enough: a server that wants a pause gets one, and what came until then is kept.
  cloud.tricks.twist = null;
  cloud.tricks.fail.push({ method: 'REPORT', status: 500, times: 1e9 }, { method: 'GET', status: 429, times: 1 });
  cloud.save(family, 'NEW1.ics', event({ uid: 'NEW1', title: 'First new one', start: `${ymd(4)}T190000`, end: `${ymd(4)}T200000` }));
  cloud.save(family, 'NEW2.ics', event({ uid: 'NEW2', title: 'Second new one', start: `${ymd(4)}T210000`, end: `${ymd(4)}T220000` }));
  await syncNow(b);
  await syncNow(b);
  await syncNow(b);
  check('after a pause the rest comes, too', (await found(b, 'new one')).length === 2 && ics(family, 'Second new one') !== '');
}, 'none');

part('a new version', async ({ w, check }) => {
  const f = await front(w.port + 200, w.port);
  try {
    const { page: a } = await w.phone('ada', { at: f.url });
    await a.getByRole('button', { name: 'Connect my calendar' }).waitFor();
    await cached(a);
    check('the first visit says nothing about versions', !/new version/.test(await toast(a)));
    const isNext = (p) => p.evaluate(() => !!document.querySelector('.timeline') && 'next' in document.documentElement.dataset).catch(() => null);
    const next = (p, ms = 9000) => until(async () => (await isNext(p)) === true, ms);
    // Two more devices, which have the old one open, like the first.
    const [{ page: b }, { page: c }] = await Promise.all(['b', 'c'].map((n) => w.phone(`ada ${n}`, { at: f.url })));
    for (const p of [b, c]) {
      await connect(p, ...ADA);
      await until(async () => (await stored(p, 'resources')).length >= 5);
      await calmPage(p);
      await cached(p);
      await p.reload();
      await p.locator('.timeline [data-occ]').first().waitFor();
      await p.waitForLoadState('networkidle');
      await sleep(1500); // the browser has looked for a newer one by now
    }
    // What stands there before anything of the app has been read.
    await b.addInitScript(() => addEventListener('readystatechange', () => { const x = document.getElementById('first'); if (x) window.drawn ??= x.querySelector('.month .head-title')?.textContent ?? ''; }, { capture: true }));
    f.mode = 'next';
    await a.goto(f.url, { waitUntil: 'commit' });
    check('the app still opens at once, from its own copy', await until(() => a.evaluate(() => !!document.querySelector('.timeline [data-occ]') && !('next' in document.documentElement.dataset)).catch(() => false), 2000));
    check('then the new one takes over by itself', await next(a));
    check('and says so', await says(a, /Eventide is up to date/));
    await a.locator('.toast span').click();
    check('until somebody taps on it', await until(async () => !(await toast(a)), 1000), await toast(a));
    await a.reload();
    await sleep(1500);
    check('once', !/new version|up to date/.test(await toast(a)), await toast(a));

    // Left open since before there was a new one, and somebody comes back to it.
    const leave = (p, minutes) => p.evaluate(async (m) => {
      const real = Date.now;
      const go = (v) => (Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }), document.dispatchEvent(new Event('visibilitychange')));
      go('hidden');
      await new Promise((r) => setTimeout(r, 50));
      Date.now = () => real() + m * 60_000;
      go('visible');
    }, minutes);
    await b.getByRole('button', { name: 'Month', exact: true }).click();
    const place = () => b.evaluate(() => [document.querySelector('.dock [aria-current]')?.textContent, document.querySelector('.month .head-title')?.getAttribute('aria-label')].join());
    const first = await until(async () => { const t = await place(); return /^Month,\w/.test(t) && t; });
    await b.keyboard.press('ArrowRight');
    const was = await until(async () => { const t = await place(); return /^Month,\w/.test(t) && t !== first && t; });
    check('somebody looks at another month', !!was, `${first} / ${await place()}`);
    await leave(b, 3);
    check('an app that was left open looks for a new one when somebody comes back, and has it', await next(b));
    await b.locator('#app .dock').waitFor();
    check('in the same place', await until(async () => (await place()) === was), `${was} / ${await place()}`);
    const drawn = await b.evaluate(() => window.drawn);
    check('without an empty page in between', !!drawn && drawn === (await b.locator('#app .month .head-title').first().textContent()), drawn);

    // In the middle of something, nobody is interrupted.
    await c.keyboard.press('n');
    await c.locator('.quick textarea').first().fill('Tea with Kari on Fri');
    await leave(c, 3);
    check('somebody who is writing is only told', await says(c, /There is a new version of Eventide/, 9000));
    check('and what they write stays', (await isNext(c)) === false && (await c.locator('.quick textarea').first().inputValue()) === 'Tea with Kari on Fri');
    await c.locator('.toast button').first().click();
    check('also when they ask for it', (await next(c)) && (await until(async () => (await c.locator('.quick textarea').first().inputValue().catch(() => '')) === 'Tea with Kari on Fri')));
  } finally {
    await f.close();
  }
}, 'none');

part('a password that was revoked', async ({ cloud, a, check, family, has, count }) => {
  cloud.people['ada@example.com'].pass = 'new1-new2-new3-new4';
  await quick(a, 'After revoking in 5 days at 9 in Family');
  await sleep(900);
  const t = await line(a);
  check('is asked for again', /sign in again/.test(t), t);
  await menu(a);
  await a.locator('.syncline button').first().click();
  await connect(a, 'ada@example.com', 'new1-new2-new3-new4', { welcome: false });
  await until(() => has(family, 'After revoking'));
  check('and the edit made in between is sent', count(family, 'After revoking') === 1);
}, 'ada');

part('storage cleared by the phone', async ({ w, ada, a, check }) => {
  await a.goto('about:blank');
  const p = await ada.ctx.newPage();
  await p.goto(`${w.url}/icon.svg`);
  await p.evaluate(() => new Promise((ok) => { const r = indexedDB.deleteDatabase('eventide'); r.onsuccess = r.onerror = r.onblocked = ok; }));
  await p.close();
  await a.goto(w.url);
  await until(async () => (await stored(a, 'resources').catch(() => [])).length === 7, 9000);
  check('comes back by itself, without a password', (await found(a, 'cabin')).length === 1);
}, 'ada');

part('signing out', async ({ ada, a, check }) => {
  await menu(a);
  await a.locator('.syncline button').first().click();
  await a.getByRole('button', { name: 'Sign out' }).click();
  const told = says(a, /Signed out/);
  await a.getByRole('button', { name: 'Yes, sign out' }).click();
  check('is confirmed', await told);
  await sleep(300);
  check('leaves nothing behind', !(await stored(a, 'resources')).length && !(await stored(a, 'calendars')).length && !(await ada.ctx.cookies()).length);
  await a.reload();
  await sleep(500);
  check('and stays signed out', !(await stored(a, 'calendars')).length);
}, 'ada');

const signOut = async (a) => {
  await menu(a);
  await a.locator('.syncline button').first().click();
  await a.getByRole('button', { name: 'Sign out' }).click();
  await a.getByRole('button', { name: 'Yes, sign out' }).click();
};
const signedIn = async (ada) => (await ada.ctx.cookies()).length > 0;
const shows = (page, what) => page.locator('.timeline').innerText().then((t) => t.includes(what));

part('the first moment', async ({ ada, a, check }) => {
  // What stands on the page before the app itself does.
  await a.addInitScript(() => {
    window.first = null;
    new MutationObserver(() => {
      const f = document.getElementById('first');
      if (f?.firstChild && !window.first) window.first = { text: f.textContent, look: f.className, app: document.getElementById('app').childElementCount };
    }).observe(document, { childList: true, subtree: true });
  });
  const open = async () => {
    await a.reload();
    await a.locator('.timeline .name').first().waitFor();
    return a.evaluate(() => window.first);
  };
  const kept = () => a.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('eventide.first')).length);
  await until(kept);
  const f = await open();
  check('the app opens on what it looked like last', !!f && f.app === 0 && /Dentist/.test(f.text) && f.look === '', JSON.stringify(f));
  check('which goes as soon as the app stands there', await until(() => a.evaluate(() => !document.getElementById('first'))));
  check('and is not in its way', (await a.locator('.timeline .name', { hasText: 'Dentist' }).count()) === 1);
  await a.locator('.timeline .name', { hasText: 'Dentist' }).click();
  await a.getByRole('button', { name: 'Delete' }).click();
  await clear(a);
  await until(async () => (await a.locator('.toast').count()) === 0, 9000);
  await open();
  const g = await open();
  check('it is the last look, not the first', !!g && !/Dentist/.test(g.text) && /Swimming/.test(g.text), JSON.stringify(g));
  // The picture is taken as the page is left, so it is changed on the way back in.
  await a.addInitScript(() => {
    const { twist } = localStorage;
    delete localStorage.twist;
    if (twist) for (const k of Object.keys(localStorage)) if (k.startsWith('eventide.first')) localStorage[k] = JSON.stringify({ ...JSON.parse(localStorage[k]), ...JSON.parse(twist) });
  });
  const twisted = async (x) => {
    await a.evaluate((t) => (localStorage.twist = t), JSON.stringify(x));
    return open();
  };
  check('the day after, only its shapes', (await twisted({ day: 'Mon Jan 01 2001' }))?.look === 'old');
  check('on a screen of another size, not at all', (await twisted({ w: 300 })) === null);
  check('nor after the app itself has changed', (await twisted({ v: '/assets/index-older.js' })) === null);
  check('and what cannot be read is no harm', (await twisted({ html: null, root: null })) !== undefined && (await a.locator('.timeline .name').count()) > 0);
  await signOut(a);
  await until(async () => !(await ada.ctx.cookies()).length);
  check('and nothing of it is left when somebody signs out', (await kept()) === 0, await a.evaluate(() => Object.keys(localStorage).join()));
}, 'ada');

part('signing out without a connection', async ({ ada, a, check }) => {
  await a.evaluate(() => navigator.serviceWorker.ready);
  let cut = true; // the browser's own "offline" now and then lets something through while a page reloads
  await ada.ctx.route('**/api/logout', (r) => (cut ? r.abort() : r.continue()));
  await ada.ctx.setOffline(true);
  // The worst moment: something keeps the storage busy, and the app is closed before anything could be deleted.
  await a.evaluate(() => new Promise((ok) => {
    const r = indexedDB.open('eventide');
    r.onsuccess = () => {
      const s = r.result.transaction('meta', 'readwrite').objectStore('meta');
      const hold = () => (s.get('account').onsuccess = hold);
      hold();
      ok();
    };
  }));
  await signOut(a);
  await a.reload();
  await a.locator('.timeline [data-occ]').first().waitFor();
  check('closed in the middle of it: nothing comes back', !(await shows(a, 'Pizza night')) && !(await stored(a, 'resources')).length && !(await stored(a, 'calendars')).length && !(await stored(a, 'meta')).length);
  check('only the server does not know yet', await signedIn(ada));
  cut = false;
  await ada.ctx.setOffline(false);
  check('it is told as soon as there is a connection', await until(async () => !(await signedIn(ada))));
  await a.reload();
  await sleep(700);
  check('and stays signed out', !(await stored(a, 'calendars')).length);
}, 'ada');

part('signing out and straight in again', async ({ ada, a, check }) => {
  // The server hears of the sign-out late: that must not undo the new sign-in.
  let late = false;
  await a.route('**/api/logout', async (r) => (await sleep(4000), (late = true), r.continue()));
  const told = says(a, /Signed out/);
  await signOut(a);
  check('does not wait for the server', (await told) === true && !late);
  await menu(a);
  await a.getByRole('button', { name: 'Use my calendar' }).click();
  await connect(a, ...ADA, { welcome: false });
  check('the old sign-in ends before the new one begins', !late && (await until(() => late)));
  check('brings everything back', await until(async () => (await stored(a, 'resources')).length === 7));
  await sleep(1500);
  check('and lasts', await signedIn(ada));
  await a.reload();
  await until(() => shows(a, 'Pizza night'));
  await syncNow(a);
  check('also after closing the app', (await signedIn(ada)) && (await shows(a, 'Pizza night')) && !(await a.locator('.layer', { hasText: /sign in again/i }).count()));
}, 'ada');

part('signing out with a second window open', async ({ w, ada, a, check }) => {
  const second = await ada.ctx.newPage();
  await second.goto(w.url);
  check('both show the same', await until(() => shows(second, 'Pizza night')));
  await signOut(a);
  check('the other one lets go as well', await until(async () => !(await shows(second, 'Pizza night').catch(() => true))));
  await sleep(1500);
  check('and brings nothing back', !(await stored(a, 'resources')).length && !(await stored(a, 'calendars')).length && !(await signedIn(ada)));
}, 'ada');

part('files next to iCloud', async ({ a, check }) => {
  const own = { name: 'Bins.ics', mimeType: 'text/calendar', buffer: Buffer.from(event({ uid: 'BIN', title: 'Bins out', start: ymd(1), end: ymd(2) })) };
  await menu(a);
  await a.getByRole('button', { name: 'Connect or import' }).click();
  await keep(a, own);
  await until(async () => (await stored(a, 'calendars')).length === 4);
  await calmPage(a);
  await syncNow(a);
  check('a file calendar lives beside the synced ones', (await found(a, 'bins')).length === 1 && (await found(a, 'cabin')).length === 1);
  await (await toggle(a)).click();
  await says(a, /each device has its own/);
  await signOut(a);
  await until(async () => (await stored(a, 'calendars')).length === 1);
  await calmPage(a);
  check('and stays after signing out, when each device has its own', (await found(a, 'bins')).length === 1 && (await found(a, 'cabin')).length === 0);
}, 'ada');

part('a file into a shared calendar', async ({ a, b, check, family, home, ics, has, count }) => {
  const one = (uid, title, day, more = '') => event({ uid, title, start: `${ymd(day)}T100000`, end: `${ymd(day)}T110000`, more });
  const file = (...events) => ({ name: 'invite.ics', mimeType: 'text/calendar', buffer: Buffer.from(events.join('')) });
  const sheet = a.locator('.layer.filesheet');
  const offer = async (...events) => {
    await menu(a);
    await a.getByRole('button', { name: 'Connect or import' }).click();
    await a.locator('input[type=file]').setInputFiles(file(...events));
    await sheet.waitFor();
    await atRest(a);
  };
  const into = async (cal) => {
    await sheet.getByRole('radio', { name: cal }).click();
    await sheet.getByRole('button', { name: /^Add/ }).click();
  };
  const guests = 'ORGANIZER;CN=Kim:mailto:kim@example.com\r\nATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:ada@example.com\r\n';
  await offer(one('MAIL-1', 'Tour of the harbour', 4, guests).replace('VERSION:2.0', 'VERSION:2.0\r\nMETHOD:REQUEST'));
  check('a calendar that is only for looking at is not among those to choose', (await sheet.getByRole('radio').allInnerTexts()).join() === 'Home & away,Family,A calendar of its own', (await sheet.getByRole('radio').allInnerTexts()).join());
  await into('Family');
  check('it says where it went', await says(a, /Added Tour of the harbour/), await toast(a));
  check('and reaches the server', await until(() => has(family, 'Tour of the harbour')));
  check('without its guests, so that nobody gets a letter', !/ORGANIZER|ATTENDEE|METHOD/.test(ics(family, 'Tour of the harbour')), ics(family, 'Tour of the harbour'));
  await syncNow(b);
  check('the other one has it too', (await found(b, 'tour')).length === 1);

  await offer(one('MAIL-1', 'Tour of the harbour, later', 5, guests));
  await into('Family');
  check('the same one again takes the place of the first', await until(() => has(family, 'Tour of the harbour, later')) && count(family, 'Tour of the harbour') === 1);
  await offer(one('MAIL-1', 'Tour of the harbour, later', 5));
  await into('Home & away');
  check('in another calendar it is one of its own', await until(() => has(home, 'Tour of the harbour')) && !/UID:MAIL-1\b/.test(ics(home, 'Tour of the harbour')) && count(family, 'Tour of the harbour') === 1, ics(home, 'Tour of the harbour'));
  await calmPage(a);

  await offer(one('MAIL-2', 'First match', 6), one('MAIL-3', 'Second match', 13));
  await into('Family');
  await until(() => has(family, 'Second match'));
  await a.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  check('several at once are taken back at once', await until(() => !has(family, 'First match') && !has(family, 'Second match')));
}, 'both');

part('at home on a computer', async ({ w, check }) => {
  const d = await w.phone('ada on a computer', PC);
  // What Windows and macOS do when the app is asked for once more. The browser here has nobody to do so.
  await d.ctx.addInitScript(() => Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (f) => void (window.launched = f) } }));
  const p = d.page;
  await connect(p, ...ADA);
  await calmPage(p);
  await p.reload();
  await p.locator('.helm').waitFor();
  const title = (re) => until(async () => re.test(await p.title()));
  await p.keyboard.press('m');
  check('the tab says which month is on show', await title(/^[A-Z][a-z]+ 20\d\d · Eventide$/), await p.title());
  await p.keyboard.press('w');
  check('and which week', await title(/^Week \d+, .+ · Eventide$/), await p.title());
  check('its icon has the number of today', await until(() => p.evaluate(() => /^data:image\/png/.test(document.querySelector('link[rel=icon]').href))));

  const launch = (address) => p.evaluate((u) => window.launched({ targetURL: u, files: [] }), `${w.url}${address}`);
  await launch('/?new=Lunch%20with%20Kim');
  check('from the menu of its icon it goes on in the same window', await until(async () => (await p.getByLabel('Describe it').inputValue().catch(() => '')) === 'Lunch with Kim'));
  await launch('/');
  await sleep(500);
  check('called up once more it leaves what is being written alone', (await p.getByLabel('Describe it').inputValue().catch(() => '')) === 'Lunch with Kim');
  await clear(p);
  await p.evaluate((text) => window.launched({ files: [{ getFile: async () => new File([text], 'match.ics', { type: 'text/calendar' }) }] }), event({ uid: 'OPENED', title: 'Away match', start: `${ymd(2)}T120000`, end: `${ymd(2)}T130000` }));
  const sheet = p.locator('.layer.filesheet');
  check('a file that is opened with it shows what is in it', await sheet.waitFor().then(async () => /match\.ics/.test(await sheet.innerText()) && /Away match/.test(await sheet.innerText())));
  await clear(p);
  await p.goto(`${w.url}/?subscribe=${encodeURIComponent('webcal://club.example/matches.ics')}`);
  const link = p.getByLabel('Link to a public calendar');
  check('a webcal link is filled in, and nothing is asked for yet', await link.waitFor().then(async () => (await link.inputValue()) === 'webcal://club.example/matches.ics'), await link.inputValue().catch(() => 'nowhere'));
  check('and is in sight', await until(() => link.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; })));
  check('the address is clean again', new URL(p.url()).search === '');
});

part('links to subscribe to', async ({ ada, a, check }) => {
  const field = a.getByLabel('Link to a public calendar');
  const ask = async (link) => {
    await menu(a);
    await a.getByRole('button', { name: 'Connect or import' }).click();
    await field.fill(link);
    await a.getByRole('button', { name: 'Subscribe', exact: true }).click();
  };
  const oops = () => until(async () => a.locator('.oops').innerText().catch(() => ''));
  await ask('http://192.168.0.1/private.ics');
  check('the server does not open private addresses', /not a link this server can open/.test(await oops()), await oops());

  // Real sites are out of reach here, so the answer to the link itself is made up; everything around it is real.
  const match = (n, day, title) => event({ uid: `M${n}`, title, start: `${ymd(day)}T180000`, end: `${ymd(day)}T200000` }).replace(/^BEGIN:VCALENDAR\r?\n|END:VCALENDAR\r?\n?$/g, '').replace(/^(VERSION|PRODID).*\r?\n/gm, '');
  const feed = (...m) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//club//EN\r\nX-WR-CALNAME:Harbour FC\r\n${m.join('')}END:VCALENDAR\r\n`;
  let now = { tag: '"1"', ics: feed(match(1, 2, 'Home match'), match(2, 9, 'Away match')) };
  const asked = [];
  await ada.ctx.route('**/api/feed', (r) => {
    const q = r.request().postDataJSON();
    asked.push(q);
    if (q.url.includes('page')) return r.fulfill({ status: 415, contentType: 'application/json', body: JSON.stringify({ error: 'link', message: 'There is no calendar at that link.' }) });
    if (q.etag === now.tag) return r.fulfill({ status: 304 });
    return r.fulfill({ contentType: 'text/calendar; charset=utf-8', headers: { 'x-feed-etag': now.tag }, body: now.ics });
  });
  await ask('https://club.example/page');
  check('a link without a calendar is explained', await until(async () => /no calendar at that link/.test(await oops())), await oops());
  await ask('webcal://club.example/matches.ics');
  check('a link becomes a calendar with its own name', await says(a, /Subscribed to Harbour FC/));
  check('its events are there', (await found(a, 'match')).length === 2, JSON.stringify(await found(a, 'match')));
  await ask('webcal://club.example/matches.ics');
  check('the same link again is no second calendar', await until(async () => /already have that one\. It is called Harbour FC/.test(await oops())), await oops());
  await clear(a);
  await a.keyboard.press('/');
  await a.getByRole('searchbox').fill('Home match');
  await a.locator('.found button', { hasText: 'Home match' }).first().click();
  await a.getByRole('dialog', { name: 'Home match' }).waitFor();
  check('and cannot be edited', (await a.getByRole('dialog', { name: 'Home match' }).getByRole('button', { name: 'Edit' }).count()) === 0);
  await clear(a);
  const n = asked.length;
  await syncNow(a);
  check('checking again sends the mark of the last answer', asked.length === n + 1 && asked.at(-1).etag === '"1"', JSON.stringify(asked.at(-1)));
  check('nothing changed, nothing lost', (await found(a, 'match')).length === 2);
  now = { tag: '"2"', ics: feed(match(1, 3, 'Home match, moved'), match(3, 16, 'Cup match')) };
  await syncNow(a);
  const after = await found(a, 'match');
  await menu(a);
  await a.getByRole('button', { name: /^What’s new/ }).click();
  const told = await a.locator('.news').innerText();
  check('and are told, but not what the link reaches further than before', /Home match, moved/.test(told) && /Away match\nDeleted/.test(told) && !/Cup/.test(told) && !(await a.locator('.news').getByRole('button', { name: /Put/ }).count()), told);
  await clear(a);
  check('changes on the other side arrive', after.length === 2 && after.some((x) => /moved/.test(x)) && after.some((x) => /Cup/.test(x)) && !after.some((x) => /Away/.test(x)), JSON.stringify(after));
  await a.reload();
  await a.locator('.dock, .helm').waitFor();
  check('it survives a restart', (await found(a, 'match')).length === 2);
  await menu(a);
  await a.getByRole('button', { name: /Harbour FC/ }).last().click();
  await a.getByRole('button', { name: 'Unsubscribe' }).click();
  await a.getByRole('button', { name: /Yes, remove it/ }).click();
  await until(async () => (await stored(a, 'calendars')).length === 3);
  await clear(a);
  check('unsubscribing removes it and nothing else', (await found(a, 'match')).length === 0 && (await found(a, 'cabin')).length === 1);
}, 'ada');

part('a work calendar from Outlook', async ({ ada, a, check }) => {
  // Written the way Exchange writes them. The answer to the link is made up, since Microsoft is out of reach here.
  const zone = ';TZID=W. Europe Standard Time';
  const one = (uid, title, lines) => `BEGIN:VEVENT\r\n${lines}\r\nUID:0400000082${uid}\r\nSUMMARY;LANGUAGE=nb-NO:${title}\r\nCLASS:PUBLIC\r\nDTSTAMP:20261223T120000Z\r\nTRANSP:OPAQUE\r\nSTATUS:CONFIRMED\r\nX-MICROSOFT-CDO-BUSYSTATUS:BUSY\r\nEND:VEVENT\r\n`;
  const file = `BEGIN:VCALENDAR\r\nMETHOD:PUBLISH\r\nPRODID:Microsoft Exchange Server 2010\r\nVERSION:2.0\r\nX-WR-CALNAME:Kalender\r\n${one('01', 'Ukesmøte', `RRULE:FREQ=WEEKLY;INTERVAL=1;WKST=MO\r\nDTSTART${zone}:${ymd(1)}T090000\r\nDTEND${zone}:${ymd(1)}T100000\r\nLOCATION:Microsoft Teams-møte\r\nDESCRIPTION:Bli med: https://teams.microsoft.com/meet/123?p=abc`)}${one('01', 'Ukesmøte flyttet', `RECURRENCE-ID${zone}:${ymd(8)}T090000\r\nDTSTART${zone}:${ymd(9)}T130000\r\nDTEND${zone}:${ymd(9)}T140000`)}${one('02', 'Avklaring', `DTSTART;TZID=tzone://Microsoft/Utc:${ymd(2)}T110000\r\nDTEND;TZID=tzone://Microsoft/Utc:${ymd(2)}T113000`)}END:VCALENDAR\r\n`;
  const asked = [];
  let up = true;
  await ada.ctx.route('**/api/feed', (r) => {
    asked.push(r.request().postDataJSON().url);
    return up ? r.fulfill({ contentType: 'text/calendar; charset=utf-8', body: file }) : r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"link","message":"That link did not answer."}' });
  });
  await menu(a);
  await a.getByRole('button', { name: 'Connect or import' }).click();
  await a.getByRole('button', { name: /from Outlook/ }).click();
  check('it says where to find the link', await a.getByText('Publish a calendar').first().isVisible());
  await a.getByLabel('Link to a public calendar').fill('https://outlook.office365.com/owa/calendar/abc@work.example/def/calendar.html');
  await a.getByRole('button', { name: 'Subscribe', exact: true }).click();
  check('the link to the page will do, and it gets a name of its own', await says(a, /Subscribed to Outlook/), asked.join());
  check('the file is asked for', asked[0]?.endsWith('/calendar.ics'), asked.join());
  await clear(a);
  check('a moved meeting is moved', (await found(a, 'Ukesmøte flyttet')).length === 1);
  check('one in the zone without quotes is there', (await found(a, 'Avklaring')).length === 1);
  await open(a, 'Avklaring');
  const sheet = a.getByRole('dialog', { name: 'Avklaring' });
  check('at the right hour', /1[23]:00/.test(await sheet.innerText()), await sheet.innerText());
  check('and is only to look at', (await sheet.getByRole('button', { name: 'Edit' }).count()) === 0);
  await clear(a);
  const row = () => a.locator('.cals li', { hasText: 'Outlook' }).innerText();
  up = false;
  await syncNow(a);
  await menu(a);
  check('one missed answer alarms nobody', /subscribed/i.test(await row()), await row());
  await clear(a);
  await a.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) {
      const d = await new Promise((ok) => (indexedDB.open(name).onsuccess = (e) => ok(e.target.result)));
      if (!d.objectStoreNames.contains('calendars')) continue;
      const s = d.transaction('calendars', 'readwrite').objectStore('calendars');
      await new Promise((ok) => (s.getAll().onsuccess = (e) => { for (const c of e.target.result) if (c.mute) s.put({ ...c, read: Date.now() - 3 * 3_600_000 }); s.transaction.oncomplete = ok; }));
    }
  });
  await a.reload();
  await a.locator('.dock, .helm').waitFor();
  await menu(a);
  check('hours of silence are told', await until(async () => /does not answer, last read 3 h ago/.test(await row())), await row());
  await clear(a);
  check('and what was there stays', (await found(a, 'Avklaring')).length === 1);
  up = true;
  await syncNow(a);
  await menu(a);
  check('until it answers again', await until(async () => /subscribed/i.test(await row())), await row());
}, 'ada');

const vcard = (name, bday) => `BEGIN:VCARD\r\nVERSION:3.0\r\nPRODID:-//Apple Inc.//iPhone OS 27.1//EN\r\nN:;${name};;;\r\nFN:${name}\r\nTEL;type=CELL:555 01 99\r\n${bday ? `BDAY${bday}\r\n` : ''}END:VCARD\r\n`;
part('birthdays from the contacts', async ({ ada, a, check, cloud }) => {
  const md = (days) => ymd(days).slice(4);
  const book = cloud.cards[1001];
  const add = async () => {
    await menu(a);
    await a.getByRole('button', { name: 'Birthdays from your contacts' }).click();
  };
  await add();
  check('nobody has one', await says(a, /There are no birthdays in your contacts/));
  await clear(a);
  cloud.tricks.cards = 'no';
  await add();
  check('or they may not be read, which signs nobody out', (await says(a, /This sign-in may not read your contacts/)) && (await ada.ctx.cookies()).length > 0);
  await clear(a);
  cloud.tricks.cards = 'asks';
  book.set('kari.vcf', vcard('Kari Berg', `;value=date:1986-${md(0).slice(0, 2)}-${md(0).slice(2)}`));
  book.set('ola.vcf', vcard('Ola Lund', `;X-APPLE-OMIT-YEAR=1604;value=date:1604-${md(2).slice(0, 2)}-${md(2).slice(2)}`));
  book.set('per.vcf', vcard('Per Vik'));
  await add();
  check('those that are there come', await says(a, /2 birthdays from your contacts/));
  const names = () => a.locator('.cals .cname').allInnerTexts().then((x) => x.map((t) => t.replace(/\n/g, ' | ')).join(' ; '));
  check('as a calendar of their own', /Birthdays \| From your contacts/.test(await names()), await names());
  check('which is offered once', (await a.getByRole('button', { name: 'Birthdays from your contacts' }).count()) === 0);
  await clear(a);
  const age = Number(ymd(0).slice(0, 4)) - 1986;
  check('with the age', await until(() => shows(a, `Kari Berg, ${age}`)), await a.locator('.timeline').innerText());
  check('or without', await shows(a, 'Ola Lund'));
  check('and nothing else of a card is kept', !/555 01|Per Vik/.test(JSON.stringify(await stored(a, 'resources'))));
  check('only what is needed was asked for', cloud.seen.filter((r) => /addressbook-query/.test(r.body)).every((r) => !/TEL|PHOTO|ADR/.test(r.body)));
  await a.locator('.timeline .name', { hasText: 'Kari Berg' }).click();
  await sheet(a, 'Kari Berg’s birthday').waitFor();
  check('it cannot be changed or deleted here', (await a.getByRole('button', { name: 'Delete' }).count()) === 0 && (await a.getByRole('button', { name: 'Edit', exact: true }).count()) === 0);
  await clear(a);

  const asked = () => cloud.seen.filter((r) => r.method === 'REPORT' && /carddavhome/.test(r.path)).length;
  const before = asked();
  await syncNow(a);
  await until(() => cloud.seen.at(-1)?.path.endsWith('/carddavhome/'));
  check('cards that are the same as last time are not fetched again', asked() === before && (await shows(a, `Kari Berg, ${age}`)));

  // A server that does not know who has a birthday is asked for everybody.
  cloud.tricks.cards = 'list';
  book.set('eva.vcf', vcard('Eva Moe', `:19900${'101'}`));
  await syncNow(a);
  check('a server that cannot look for them is asked for all', await until(async () => (await found(a, 'Eva Moe')).length > 0));
  book.delete('eva.vcf');
  await syncNow(a);
  check('who is no longer there goes', await until(async () => (await found(a, 'Eva Moe')).length === 0));
  const all = new Map(book);
  book.clear();
  await syncNow(a);
  check('nobody at all is not believed the first time', (await found(a, 'Kari Berg')).length > 0);
  for (const [k, v] of all) book.set(k, v);
  await syncNow(a);
  await a.reload();
  await a.locator('.timeline .name').first().waitFor();
  check('they are there when the app is opened again', await until(() => shows(a, 'Kari Berg')));
  await menu(a);
  await a.getByRole('button', { name: 'Options for Birthdays' }).click();
  await a.getByRole('button', { name: 'Remove from all your devices' }).click();
  await a.getByRole('button', { name: /^Yes, remove it everywhere/ }).click();
  check('and go when they are not wanted', await until(async () => !(await stored(a, 'resources')).some((r) => /Kari Berg/.test(r.ics))));
  await clear(a);
  await syncNow(a);
  check('for good', !(await shows(a, 'Kari Berg')) && (await stored(a, 'calendars')).every((c) => c.source !== 'birthdays'));
  await add();
  await says(a, /2 birthdays/);
  await clear(a);
  await signOut(a);
  check('signing out takes them along', await until(async () => !(await stored(a, 'resources')).length));
}, 'ada');

/** A link from work, read by a server of our own making: real sites are out of reach here. */
const work = (at, title) => event({ uid: `W-${title}`, title, start: `${ymd(at)}T100000`, end: `${ymd(at)}T110000` }).replace(/^BEGIN:VCALENDAR\r?\n|END:VCALENDAR\r?\n?$/g, '').replace(/^(VERSION|PRODID).*\r?\n/gm, '');
const linked = async (d, asked = []) => {
  await d.ctx.route('**/api/feed', (r) => {
    const { url } = r.request().postDataJSON();
    asked.push(url);
    const name = /work/.test(url) ? 'Work' : 'Choir';
    return r.fulfill({ contentType: 'text/calendar; charset=utf-8', headers: { 'x-feed-etag': '"1"' }, body: `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//x//EN\r\nX-WR-CALNAME:${name}\r\n${work(2, name === 'Work' ? 'Budget meeting' : 'Singing')}${work(4, name === 'Work' ? 'Quarterly review' : 'Concert')}END:VCALENDAR\r\n` });
  });
  return asked;
};
const bins = () => ({ name: 'Bins.ics', mimeType: 'text/calendar', buffer: Buffer.from(event({ uid: 'BIN', title: 'Bins out', start: ymd(1), end: ymd(2) })) });
const PC = { viewport: { width: 1280, height: 860 }, hasTouch: false, isMobile: false, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' };
/** Who takes part, as the sheet about the account says. */
const mates = async (p) => { await toggle(p); const t = (await p.locator('.connect .mate').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')); const alone = await p.getByText('No other device has reported in yet').count(); await clear(p); return `${t.join(', ')}${alone ? ', alone' : ''}`; };
const subscribe = async (p, link) => {
  await menu(p);
  await p.getByRole('button', { name: 'Connect or import' }).click();
  await p.getByLabel('Link to a public calendar').fill(link);
  await p.getByRole('button', { name: 'Subscribe', exact: true }).click();
  await says(p, /Subscribed/);
  await clear(p);
};
const chosen = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('eventide.settings')));
const bag = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('eventide.bag') ?? 'null'));
/** Nothing on this device is still on its way to the others. */
const along = (p) => until(async () => { const b = await bag(p); return b?.met && !b.gone.length && !Object.keys(b.late).length && !(await stored(p, 'queue')).length; }, 9000);
const cals = async (p) => (await stored(p, 'calendars')).filter((c) => c.source !== 'icloud');
const names = async (p) => { await menu(p); const t = (await p.locator('.cals .cname b').allInnerTexts()).sort(); await clear(p); return t.join(); };
const theme = async (p, name) => {
  await menu(p);
  await p.locator('.menusheet').getByRole('button', { name: 'Appearance' }).click();
  await atRest(p);
  await p.locator('.themes').getByRole('radio', { name }).click();
  await clear(p);
  await sleep(500); // the page moves back to where it was
};
const calendar = async (p, name) => {
  await menu(p);
  await p.getByRole('button', { name: `Options for ${name}` }).click();
  await atRest(p);
  return p.getByRole('dialog', { name: 'Calendar', exact: true });
};
const make = async (p, name) => {
  await menu(p);
  await p.getByRole('button', { name: /^New calendar/ }).click();
  await p.getByLabel('Name of the calendar').fill(name);
  await p.keyboard.press('Enter');
  await until(async () => (await stored(p, 'calendars')).some((c) => c.name === name));
  await clear(p);
};

/** Ada has a computer as well. Both know of the same things when this is through. */
const signInAt = async (w, name, more = {}, who = ADA) => {
  const d = await w.phone(name, more);
  d.asked = await linked(d);
  await connect(d.page, ...who);
  await until(async () => (await stored(d.page, 'resources')).length >= (who === ADA ? 7 : 5));
  await calmPage(d.page);
  await along(d.page);
  return d;
};
const pair = async (w) => {
  const pc = await signInAt(w, 'ada at her desk', PC);
  const phone = await signInAt(w, 'ada on the phone');
  return { pc, phone, p: pc.page, m: phone.page };
};
/** What was done on the first is sent, and the second asks for it. */
const over = async (from, to) => (await along(from), await syncNow(to), await along(to));
const alike = async (p, m) => {
  const [a, b] = await Promise.all([p, m].map(async (d) => [await chosen(d), (await cals(d)).map((c) => c.id).sort(), (await stored(d, 'resources')).map((r) => `${r.href} ${r.ics}`).sort()]));
  const here = ['form', 'welcomed', 'hidden', 'set', 'locked', 'start', 'week', 'month', 'year', 'schedule', 'fullDay', 'hourPx', 'motion', 'notify', 'quiet'];
  for (const [s] of [a, b]) for (const k of here) delete s[k];
  const sorted = (x) => JSON.stringify(x, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([i], [j]) => (i < j ? -1 : 1))) : v));
  const [x, y] = [sorted(a), sorted(b)];
  let at = 0;
  while (at < x.length && x[at] === y[at]) at++;
  return x === y || `${x.slice(Math.max(0, at - 150), at + 250)}\n   ${y.slice(Math.max(0, at - 150), at + 250)}`;
};
const toggle = async (p) => {
  await menu(p);
  await p.locator('.syncline button').first().click();
  await atRest(p);
  return p.getByRole('switch', { name: 'The same on all your devices' });
};

part('the same on every device', async ({ w, check }) => {
  const pc = await signInAt(w, 'ada at her desk', PC);
  const p = pc.page;
  await subscribe(p, 'webcal://work.example/me.ics');
  const s = await calendar(p, 'Work');
  await s.getByLabel('Name', { exact: true }).fill('My job');
  await s.getByLabel('Name', { exact: true }).press('Enter');
  await s.getByRole('radio', { name: '#9b6df2' }).click();
  await clear(p);
  await theme(p, 'Boathouse');
  await make(p, 'Allotment');
  await quick(p, 'Dig the beds tomorrow at 10 in Allotment');
  check('what is chosen on one device is sent off by itself', await along(p), JSON.stringify(await bag(p)));
  check('it says that no other device has reported in', (await mates(p)) === 'Windows PC this device, alone', await mates(p));

  const phone = await w.phone('ada on the phone');
  const m = phone.page;
  const asked = await linked(phone);
  await connect(m, ...ADA);
  check('another device hears of it with the sign-in', await says(m, /My job and Allotment came along from your other devices|Allotment and My job came along from your other devices/, 9000));
  await calmPage(m);
  check('the work calendar is there, by the name it was given', await until(async () => (await names(m)) === 'Allotment,Club,Family,Home & away,My job'), await names(m));
  check('with what is in it', (await until(async () => (await found(m, 'budget')).length === 1)) && asked.join() === 'webcal://work.example/me.ics', asked.join());
  check('and a calendar that is only in Eventide', (await found(m, 'dig the beds')).length === 1);
  const dot = await m.locator('[aria-label^="Calendars and settings"]').first().getAttribute('aria-label');
  check('none of it counts as news', !/new/.test(dot), dot);
  check('it looks the same', (await chosen(m)).theme === 'boathouse' && (await m.locator('.timeline').count()) === 1, (await chosen(m)).theme);
  check('nothing is different any more', await alike(p, m));
  check('each says who takes part', (await mates(m)) === 'Linux this device, Windows PC just now', await mates(m));

  await theme(m, 'Kelp');
  await over(m, p);
  check('the first one, too', (await mates(p)) === 'Windows PC this device, Linux just now', await mates(p));
  check('and the other way', (await chosen(p)).theme === 'kelp');
  const job = await calendar(p, 'My job');
  await job.getByRole('button', { name: 'Unsubscribe' }).click();
  check('it says that a link is dropped everywhere', await job.getByRole('button', { name: /^Yes, remove it everywhere \(2 entries\)/ }).count());
  await job.getByRole('button', { name: /^Yes, remove it everywhere/ }).click();
  await over(p, m);
  check('and it is', (await names(m)) === 'Allotment,Club,Family,Home & away' && (await found(m, 'budget')).length === 0, await names(m));
  await m.reload();
  await m.locator('.dock, .helm').waitFor();
  await over(m, p);
  check('and stays away', (await names(m)) === (await names(p)) && (await names(p)) === 'Allotment,Club,Family,Home & away' && (await alike(p, m)), await names(p));

  await toggle(m);
  await m.getByRole('button', { name: 'Sign out' }).click();
  await m.getByRole('button', { name: 'Yes, sign out' }).click();
  await says(m, /Signed out/);
  await syncNow(p);
  check('a device that has signed out takes part no more', await until(async () => (await syncNow(p), (await mates(p)) === 'Windows PC this device, alone')), await mates(p));
}, 'none');

part('a calendar of one\'s own on two devices', async ({ w, check }) => {
  const { phone, p, m } = await pair(w);
  await make(m, 'Allotment');
  await quick(m, 'Dig the beds tomorrow at 10 in Allotment');
  await quick(m, 'Water the peas every day at 8 in Allotment');
  await over(m, p);
  check('it is there on the other one', (await names(p)) === 'Allotment,Club,Family,Home & away' && (await found(p, 'dig the beds')).length === 1, await names(p));

  // The same event on both, while one of them has no connection.
  await phone.ctx.setOffline(true);
  await edit(m, 'Dig the beds', { Place: 'Behind the shed' });
  await edit(p, 'Dig the beds', { Notes: 'Bring the fork' });
  await along(p);
  const told = says(m, /was also changed on another device\. Both changes are in/, 9000);
  await phone.ctx.setOffline(false);
  check('somebody who changed it on both is told', await told);
  await over(m, p);
  const dig = async (d) => (await stored(d, 'resources')).find((r) => r.ics.includes('Dig the beds'))?.ics ?? '';
  check('and both changes are in', (await Promise.all([dig(p), dig(m)])).every((t) => /Behind the shed/.test(t) && /Bring the fork/.test(t)), await dig(p));

  // One in a series, then all of it.
  await remove(p, 'Water the peas', 'Only this one');
  await over(p, m);
  const peas = async (d) => (await stored(d, 'resources')).find((r) => r.ics.includes('Water the peas'))?.ics ?? '';
  check('one left out of a series is left out on both', /EXDATE/.test(await peas(m)) && (await peas(m)) === (await peas(p)), await peas(m));
  await remove(m, 'Water the peas', 'All of them');
  await over(m, p);
  check('what is deleted on one is gone on the other', (await found(p, 'peas')).length === 0);
  await menu(p);
  await p.getByRole('button', { name: /^Recently deleted/ }).click();
  await atRest(p);
  await p.locator('.layer').last().getByRole('button', { name: 'Put Water the peas back' }).first().click();
  await clear(p);
  await over(p, m);
  check('and can be put back from there', (await found(m, 'peas')).length > 3 && (await alike(p, m)), String(await alike(p, m)));

  // Opened from a file on one of them.
  await menu(p);
  await p.getByRole('button', { name: 'Connect or import' }).click();
  await keep(p, bins());
  await until(async () => (await cals(p)).length === 2);
  await clear(p);
  await over(p, m);
  check('a file opened on one is there on the other', (await found(m, 'bins')).length === 1 && (await alike(p, m)), String(await alike(p, m)));
  const s = await calendar(m, 'Bins');
  await s.getByRole('button', { name: 'Remove from all your devices' }).click();
  await s.getByRole('button', { name: /^Yes, remove it everywhere \(1 entry\)/ }).click();
  await over(m, p);
  check('and removed on one, it is removed on both', (await names(p)) === 'Allotment,Club,Family,Home & away' && (await alike(p, m)), await names(p));
}, 'none');

part('each device for itself', async ({ w, check }) => {
  const { p, m } = await pair(w);
  await make(p, 'Allotment');
  await quick(p, 'Dig the beds tomorrow at 10 in Allotment');
  await over(p, m);
  await menu(m);
  await m.getByRole('checkbox', { name: 'Show Club' }).uncheck();
  await clear(m);
  await sleep(1700);
  await over(m, p);
  check('what is shown is up to each device', (await chosen(m)).hidden.length === 1 && (await chosen(p)).hidden.length === 0);

  const sw = await toggle(p);
  check('there is a switch for it, and it is on', await sw.isChecked());
  await sw.click();
  check('it can be turned off', await says(p, /each device has its own/));
  await clear(p);
  await syncNow(m);
  check('for all of them', !(await (await toggle(m)).isChecked()));
  await clear(m);
  await theme(m, 'Buoy');
  await quick(m, 'Only on the phone in 2 days at 9 in Allotment');
  await sleep(1700);
  await syncNow(m);
  await syncNow(p);
  check('then each goes on with what it has', (await found(m, 'only on the phone')).length === 1 && (await found(p, 'only on the phone')).length === 0 && (await found(p, 'dig the beds')).length === 1 && (await chosen(p)).theme !== 'buoy' && (await names(m)) === (await names(p)), await names(p));
  await menu(p);
  check('and the words are those of one device', await p.getByRole('button', { name: 'New calendar, on this device only' }).count());
  await (await toggle(p)).click();
  check('it can be turned on again', await says(p, /the same on all your devices/));
  await clear(p);
  await over(p, m);
  await over(m, p);
  check('which brings together what they have', (await found(p, 'only on the phone')).length === 1 && (await found(m, 'dig the beds')).length === 1 && (await alike(p, m)), String(await alike(p, m)));
}, 'none');

part('two devices that were set up apart', async ({ w, check }) => {
  // As it was before the server could keep anything.
  const [pc, phone] = await Promise.all([w.phone('ada at her desk', PC), w.phone('ada on the phone')]);
  const [p, m] = [pc.page, phone.page];
  let old = true;
  for (const d of [pc, phone]) {
    d.asked = await linked(d);
    await d.ctx.route('**/api/me', async (r) => {
      if (!old) return r.continue();
      const a = await r.fetch();
      const { bag: _, ...me } = await a.json();
      return r.fulfill({ response: a, json: me });
    });
    await d.ctx.route('**/api/bag', (r) => (old ? r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"nothing","message":"There is nothing here."}' }) : r.continue()));
    await connect(d.page, ...ADA);
    await until(async () => (await stored(d.page, 'resources')).length === 7);
    await calmPage(d.page);
    await menu(d.page);
    await d.page.getByRole('button', { name: 'Connect or import' }).click();
    await keep(d.page, bins());
    await until(async () => (await cals(d.page)).length === 1);
    await clear(d.page);
  }
  const none = await toggle(p);
  check('a server that keeps nothing: there is no switch, and nothing is wrong', (await none.count()) === 0 && !(await bag(p))?.id && !(await p.locator('.connect .oops').count()) && /^Up to date, (?!but)/.test(await line(p)), await line(p));
  await subscribe(p, 'webcal://work.example/me.ics');
  await subscribe(p, 'webcal://choir.example/all.ics');
  await subscribe(m, 'webcal://choir.example/all.ics');
  for (const [d, name] of [[p, 'Our choir'], [m, 'Singing']]) {
    const s = await calendar(d, 'Choir');
    await s.getByLabel('Name', { exact: true }).fill(name);
    await s.getByLabel('Name', { exact: true }).press('Enter');
    await clear(d);
  }
  await theme(p, 'Boathouse');
  await theme(m, 'Kelp');
  await quick(m, 'Only on the phone in 2 days at 9 in Bins');
  await menu(m);
  await m.getByRole('checkbox', { name: 'Show Singing' }).uncheck();
  await clear(m);

  old = false;
  for (const d of [p, m]) await d.evaluate(() => localStorage.removeItem('eventide.bag')); // the version before this one had no such thing
  await p.reload();
  await p.locator('.dock, .helm').waitFor();
  check('the first one brings what it has, and says nothing', (await along(p)) && (await toast(p)) === '' && (await chosen(p)).theme === 'boathouse', await toast(p));
  await m.reload();
  const told = await says(m, /and the settings came along from your other devices/, 9000);
  check('the second one says what came along', told === true && /^Work and the settings/.test(await toast(m)), `${told} ${await toast(m)}`);
  check('it has the look of the first', (await chosen(m)).theme === 'boathouse');
  await along(m);
  check('a link that both had is there once, by its first name, and still not shown here', (await until(async () => (await names(m)) === 'Bins,Club,Family,Home & away,Our choir,Work')) && (await chosen(m)).hidden.join() === (await cals(p)).find((c) => /choir/.test(c.url))?.id, `${await names(m)} ${JSON.stringify((await chosen(m)).hidden)}`);
  check('the message can be read to its end', await m.locator('.toast span').evaluate((e) => e.scrollHeight <= e.clientHeight + 1));
  const back = async () => (await toggle(m), m.getByRole('button', { name: 'Use the settings this device had before' }));
  check('there is a way back, also later on', await (await back()).count());
  await clear(m);
  await m.getByRole('button', { name: 'Keep the settings from here' }).click({ timeout: 9000 }).then(() => undefined, () => check('there is a way back', false));
  check('and one is enough', !(await (await back()).count()));
  await clear(m);
  await over(m, p);
  check('what was chosen here can be kept, and is the same on the other', (await chosen(m)).theme === 'kelp' && (await chosen(p)).theme === 'kelp', `${(await chosen(m)).theme} ${(await chosen(p)).theme}`);
  check('nothing is there twice', (await cals(p)).length === (await cals(m)).length && (await found(p, 'bins out')).length === 1 && (await found(p, 'only on the phone')).length === 1 && (await found(m, 'bins out')).length === 1, `${await names(p)} / ${await names(m)}`);
  check('nothing is different any more', await alike(p, m));
}, 'none');

const look = async (p) => {
  await menu(p);
  await p.locator('.menusheet').getByRole('button', { name: 'Appearance' }).click();
  await atRest(p);
  const t = await p.locator('.themes .tcard.on').first().innerText();
  await clear(p);
  return t.trim();
};

part('somebody else on the same device', async ({ w, check }) => {
  const { p, m } = await pair(w);
  await make(p, 'Allotment');
  await quick(p, 'Dig the beds tomorrow at 10 in Allotment');
  await subscribe(p, 'webcal://work.example/me.ics');
  await theme(p, 'Boathouse');
  await over(p, m);
  await menu(m);
  await m.locator('.syncline button').first().click();
  await m.getByRole('button', { name: 'Sign out' }).click();
  check('it says that they come back', await m.getByText('come back when you sign in again').count());
  await m.getByRole('button', { name: 'Yes, sign out' }).click();
  check('signed out, nothing of it is left', (await until(async () => !(await stored(m, 'calendars')).length && !(await stored(m, 'resources')).length)) && (await bag(m)) === null && (await chosen(m)).theme === 'eventide', `${(await cals(m)).map((c) => c.name)} ${JSON.stringify(await bag(m))} ${(await chosen(m)).theme}`);

  await calmPage(m);
  await menu(m);
  await m.getByRole('button', { name: 'Use my calendar' }).click();
  await connect(m, ...BEN, { welcome: false });
  await until(async () => (await stored(m, 'resources')).length === 5);
  await clear(m);
  await along(m);
  check('somebody else has only their own', (await names(m)) === 'Ben,Family' && (await chosen(m)).theme === 'eventide' && (await found(m, 'dig the beds')).length === 0, `${await names(m)} ${(await chosen(m)).theme}`);
  await make(m, 'Boat');
  await along(m);
  await signOut(m);
  await until(async () => !(await stored(m, 'calendars')).length);
  await calmPage(m);

  await menu(m);
  await m.getByRole('button', { name: 'Use my calendar' }).click();
  await connect(m, ...ADA, { welcome: false });
  check('signed in again, everything is back', (await says(m, /came along from your other devices/, 9000)) === true && (await until(async () => (await stored(m, 'resources')).length === 10)));
  await clear(m);
  await along(m);
  check('as it was', (await names(m)) === 'Allotment,Club,Family,Home & away,Work' && (await chosen(m)).theme === 'boathouse' && (await alike(p, m)), `${await names(m)} ${await alike(p, m)}`);
  await syncNow(p);
  check('and the other device has noticed nothing', (await names(p)) === (await names(m)) && (await alike(p, m)), await names(p));
}, 'none');

part('two windows and another device', async ({ w, check }) => {
  const { pc, p, m } = await pair(w);
  const two = await pc.ctx.newPage();
  w.watch(two, 'second window');
  await two.goto(w.url);
  await two.locator('.dock, .helm').waitFor();
  await make(m, 'Allotment');
  await quick(m, 'Dig the beds tomorrow at 10 in Allotment');
  await theme(m, 'Boathouse');
  await over(m, p);
  check('what comes from another device shows in both windows', (await until(async () => (await names(two)) === (await names(p)))) && (await names(two)) === 'Allotment,Club,Family,Home & away' && (await until(async () => (await found(two, 'dig the beds')).length === 1)), `${await names(p)} / ${await names(two)}`);
  check('so does the look', (await look(p)) === 'Boathouse' && (await look(two)) === 'Boathouse', `${await look(p)} ${await look(two)}`);
  await Promise.all([edit(two, 'Dig the beds', { Place: 'Behind the shed' }), quick(p, 'Water the peas tomorrow at 8 in Allotment')]);
  await over(p, m);
  check('what is done in both goes to the other device, once', (await found(m, 'peas')).length === 1 && (await stored(m, 'resources')).filter((r) => /Behind the shed/.test(r.ics)).length === 1 && (await alike(p, m)), String(await alike(p, m)));
  const s = await calendar(m, 'Allotment');
  await s.getByRole('button', { name: 'Remove from all your devices' }).click();
  await s.getByRole('button', { name: /^Yes, remove it everywhere \(2 entries\)/ }).click();
  await over(m, two);
  check('and what is removed there goes from both', (await until(async () => (await names(p)) === 'Club,Family,Home & away' && (await names(two)) === 'Club,Family,Home & away')) && (await alike(p, m)), `${await names(p)} / ${await names(two)}`);
}, 'none');

part('trouble with what goes along', async ({ w, cloud, family, check }) => {
  const { phone, p, m } = await pair(w);
  // A phone that needs a while to store the events, as it does when there are many: something else is writing there.
  await m.evaluate(async () => {
    const [{ name }] = await indexedDB.databases();
    const db = await new Promise((ok) => (indexedDB.open(name).onsuccess = (e) => ok(e.target.result)));
    window.hold = (ms) => {
      const there = db.transaction('resources', 'readwrite').objectStore('resources');
      const end = performance.now() + ms;
      const go = () => (performance.now() < end ? (there.get('nothing').onsuccess = go) : db.close());
      go();
    };
  });
  await menu(m);
  await m.getByRole('button', { name: 'Connect or import' }).click();
  await keep(m, { name: 'Diary.ics', mimeType: 'text/calendar', buffer: Buffer.from(event({ uid: 'LONG', title: 'Long read', start: ymd(1), end: ymd(2), more: `DESCRIPTION:${'Blåbærsyltetøy '.repeat(3750)}\r\n` })) }, () => m.evaluate(() => window.hold(2500)));
  await until(async () => (await cals(m)).length === 1);
  await clear(m);
  await over(m, p);
  check('what takes a while to store goes along, and so does a text whose letters take more room than they seem to', (await found(p, 'long read')).length === 1 && (await alike(p, m)));

  await phone.ctx.route('**/api/bag', (r) => r.abort());
  await make(m, 'Allotment');
  cloud.save(family, 'NEW.ics', event({ uid: 'NEW', title: 'From the other phone', start: `${ymd(1)}T120000`, end: `${ymd(1)}T130000` }), '1002');
  await syncNow(m);
  check('without an answer about it, the calendars still come in, and it says so', (await found(m, 'from the other phone')).length === 1 && (await line(m)) === 'Up to date, but links and settings do not go along', await line(m));
  const wrong = async (d = m) => (await toggle(d), (await d.locator('.connect .oops').allInnerTexts()).join());
  check('and it says what is wrong, beside the switch', /could not be reached/.test(await wrong()), await wrong());
  await phone.ctx.unroute('**/api/bag');
  await phone.ctx.route('**/api/bag', (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }));
  await clear(m);
  await syncNow(m);
  check('also when somebody else answers', /Something other than your Eventide server answered at this address \(502\)/.test(await wrong()), await wrong());
  await phone.ctx.unroute('**/api/bag');
  await clear(m);
  await syncNow(m);
  await over(m, p);
  check('once that is over, everything goes along', /^Up to date, (?!but)/.test(await line(m)) && !(await wrong()) && (await names(p)) === 'Allotment,Club,Diary,Family,Home & away' && (await alike(p, m)), `${await names(p)} ${await alike(p, m)}`);

  // The other way round: the calendar server has trouble, and Eventide's own does not.
  await clear(m);
  cloud.tricks.fail.push({ method: 'PROPFIND', status: 500, times: 1e9 });
  await make(p, 'Choir');
  await until(async () => (await stored(p, 'calendars')).some((c) => c.name === 'Choir'));
  for (const d of [p, m]) await syncNow(d);
  check('what goes along does so while iCloud has trouble', (await until(async () => (await syncNow(m), (await names(m)) === 'Allotment,Choir,Club,Diary,Family,Home & away'))) && !/^Up to date/.test(await line(m)), `${await names(m)} / ${await line(m)}`);
  cloud.tricks.fail.length = 0;

  // A device where it has never worked says so, too, and why.
  const tablet = await w.phone('ada on the tablet');
  const t = tablet.page;
  await tablet.ctx.route('**/api/bag', (r) => r.abort());
  await connect(t, ...ADA);
  await until(async () => /^Up to date/.test(await line(t)));
  check('a device where it has never worked says so', (await line(t)) === 'Up to date, but links and settings do not go along' && /could not be reached/.test(await wrong(t)), `${await line(t)} / ${await wrong(t).catch(() => 'no switch')}`);
  await tablet.ctx.unroute('**/api/bag');
  await clear(t);
  await syncNow(t);
  check('and has everything as soon as it does', (await until(async () => (await names(t)) === 'Allotment,Choir,Club,Diary,Family,Home & away')) && !(await wrong(t)), await names(t));
}, 'none');

part('a calendar that is too large to have everywhere', async ({ w, check }) => {
  const { p, m } = await pair(w);
  // Nothing that could be written shorter.
  const noise = () => Buffer.from(Array.from({ length: 2250 }, () => Math.floor(Math.random() * 256))).toString('base64');
  const all = Array.from({ length: 900 }, (_, i) => `BEGIN:VEVENT\r\nUID:big-${i}\r\nDTSTART:${ymd(1 + (i % 300))}T100000\r\nDTEND:${ymd(1 + (i % 300))}T110000\r\nSUMMARY:Entry ${i}\r\nDESCRIPTION:${noise()}\r\nEND:VEVENT\r\n`).join('');
  await menu(p);
  await p.getByRole('button', { name: 'Connect or import' }).click();
  await keep(p, { name: 'Archive.ics', mimeType: 'text/calendar', buffer: Buffer.from(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//x//EN\r\n${all}END:VCALENDAR\r\n`) });
  await until(async () => (await cals(p)).length === 1, 20_000);
  await clear(p);
  check('it stays on this device, and is marked so', await until(async () => (await cals(p))[0]?.alone, 30_000), JSON.stringify((await cals(p)).map(({ name, alone, token }) => [name, alone, token])));
  await menu(p);
  check('which the list says', /Archive\s+only on this device, too large for the others/i.test(await p.locator('.cals').innerText()), await p.locator('.cals').innerText());
  const s = await calendar(p, 'Archive');
  check('and it is removed from here alone', await s.getByRole('button', { name: 'Remove from this device' }).count());
  await clear(p);
  await make(p, 'Allotment');
  await quick(p, 'Dig the beds tomorrow at 10 in Allotment');
  await over(p, m);
  check('the rest still goes along', (await names(m)) === 'Allotment,Club,Family,Home & away' && (await found(m, 'dig the beds')).length === 1, await names(m));
  check('and nothing waits, or says that something is wrong', !(await (await toggle(p)).locator('xpath=../../..').locator('.oops').count()) && (await line(p)).startsWith('Up to date'), await line(p));
  check('with all of it still here', (await stored(p, 'resources')).filter((r) => /big-/.test(r.ics)).length === 900);
}, 'none');

part('a link in an older alphabet', async ({ ada, a, check }) => {
  const asked = [];
  await ada.ctx.route('**/api/feed', (r) => {
    asked.push(r.request().postDataJSON().url);
    const text = event({ uid: 'L1', title: 'Første øvelse på Ås', start: `${ymd(2)}T180000`, end: `${ymd(2)}T200000` }).replace('BEGIN:VCALENDAR', 'BEGIN:VCALENDAR\r\nX-WR-CALNAME:Blåbærkoret');
    return r.fulfill({ contentType: 'text/calendar; charset=utf-8', body: Buffer.from(text, 'latin1') });
  });
  await menu(a);
  await a.getByRole('button', { name: 'Connect or import' }).click();
  await a.getByLabel('Link to a public calendar').fill('koret.example/plan.ics');
  await a.keyboard.press('Enter');
  check('a link works without its beginning', (await says(a, /Subscribed to Blåbærkoret/)) && asked.join() === 'https://koret.example/plan.ics', asked.join());
  await clear(a);
  check('and every letter is right', (await found(a, 'Første øvelse på Ås')).length === 1);
}, 'ada');

part('what is new', async ({ a, b, check, family, home, ics, has }) => {
  const dot = () => a.locator('[aria-label^="Calendars and settings"]').first().getAttribute('aria-label');
  const list = async (name) => {
    await menu(a);
    await a.locator('.menusheet').getByRole('button', { name }).click();
    await a.locator('.newsheet').waitFor();
    await atRest(a);
    return (await a.locator('.newsheet .fbody').allInnerTexts()).map((t) => t.replace(/\n/g, ' | '));
  };
  check('nothing is new to someone who has just connected', !/new/.test(await dot()), await dot());
  await edit(b, 'Pizza night', { Title: 'Taco night', Place: 'The Anchor' });
  await quick(b, 'Board games in 2 days at 19 in Family');
  await quick(b, 'A slip in 2 days at 20 in Family');
  await remove(b, 'Cabin weekend');
  await remove(b, 'Swimming lesson', 'Only this one');
  await until(() => has(family, 'Board games') && !has(family, 'Cabin') && has(family, 'EXDATE'));
  await quick(a, 'Choir in 3 days at 18 in Family');
  await until(() => has(family, 'Choir'));
  await syncNow(a);
  await remove(b, 'A slip');
  await until(() => !has(family, 'A slip'));
  await syncNow(a);
  check('a dot says so', /, 4 new$/.test(await dot()), await dot());
  const news = await list(/^What’s new/);
  const about = (t) => news.find((x) => x.startsWith(t)) ?? '';
  check('what the other person changed is told', /Was called Pizza night, now at The Anchor/.test(about('Taco night')), news.join('\n'));
  check('and added', /^Board games \| New\. /.test(about('Board games')), about('Board games'));
  check('and deleted', /^Cabin weekend \| Deleted\. /.test(about('Cabin')), about('Cabin'));
  check('and a single date of a series', /Left out this once/.test(about('Swimming')), about('Swimming'));
  check('but not what one did oneself, or what came and went', news.length === 4, news.join('\n'));
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/news.png` });
  await a.locator('.news button', { hasText: 'Taco night' }).click();
  check('a tap opens it', await a.getByRole('dialog', { name: 'Taco night' }).waitFor().then(() => true));
  await clear(a);
  check('seen, the dot goes', await until(async () => !/new/.test(await dot())), await dot());
  await a.reload();
  await a.locator('.dock, .helm').waitFor();
  check('and stays away', !/new/.test(await dot()));
  check('the list is still there', (await list(/^What’s new/)).length === 4);
  await a.getByRole('button', { name: 'Put Cabin weekend back' }).click();
  await until(() => has(family, 'Cabin'));
  check('what the other person deleted can be put back', has(family, 'Cabin') && (await says(a, /Cabin weekend is back/)) === true);
  await syncNow(b);
  check('for both', (await found(b, 'cabin')).length === 1);
  await clear(a);

  // ---- what one deleted oneself
  await remove(a, 'Dentist');
  await until(() => !has(home, 'Dentist'));
  const lessons = (await found(a, 'swimming lesson')).length;
  await remove(a, 'Swimming lesson', 'This one and all after it');
  await until(() => /UNTIL/.test(ics(family, 'Swimming')));
  const bin = await list(/^Recently deleted/);
  check('one’s own deletions wait there', bin.some((x) => /^Dentist .*Home & away, deleted just now/.test(x)) && bin.some((x) => x.startsWith('Swimming lesson')) && !bin.some((x) => /Cabin/.test(x)), bin.join('\n'));
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/bin.png` });
  await a.getByRole('button', { name: 'Put Dentist back' }).click();
  await until(() => has(home, 'Dentist'));
  check('and come back with everything', /Harbour Street 4/.test(ics(home, 'Dentist')) && home.files.size === 2);
  check('and leave the list', await until(async () => !(await a.locator('.newsheet').innerText()).includes('Dentist')));
  await clear(a);
  await edit(b, 'Taco night', { Title: 'Pizza after all' });
  await list(/^Recently deleted/);
  await a.getByRole('button', { name: 'Put Swimming lesson back' }).first().click();
  await until(() => !/UNTIL/.test(ics(family, 'Swimming')));
  await clear(a);
  check('the rest of a series too', !/UNTIL/.test(ics(family, 'Swimming')) && (await found(a, 'swimming lesson')).length === lessons, ics(family, 'Swimming'));

  // ---- not from this calendar
  await menu(a);
  await a.getByRole('button', { name: /Family/ }).last().click();
  await a.getByRole('switch', { name: 'Tell changes in this calendar' }).click();
  await clear(a);
  await syncNow(a);
  check('a calendar can be left out', !/new/.test(await dot()), await dot());
});

part('a copy in another calendar', async ({ a, b, check, family, home, ics, has, count }) => {
  const copy = async (title) => {
    await open(a, title);
    await a.locator('.layer').last().getByRole('button', { name: 'Copy' }).click();
    await a.locator('.copysheet').waitFor();
    await atRest(a);
  };
  await copy('Dentist');
  check('goes where one may write', (await a.locator('.copysheet .rows').innerText()).replace(/\n/g, ' ') === 'Family shared with Ben', await a.locator('.copysheet .rows').innerText());
  await a.getByRole('radio', { name: 'Only that I’m busy' }).click();
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/copy.png` });
  await a.locator('.copysheet .rows button').click();
  await until(() => has(family, 'SUMMARY:Busy'));
  const t = ics(family, 'SUMMARY:Busy');
  check('it says no more than was meant', !/Dentist|Harbour|LOCATION/.test(t) && /X-EVENTIDE-COPY:DENT-1/.test(t), t);
  check('here it is one thing', (await found(a, 'dentist')).length === 1 && (await found(a, 'busy')).length === 0, JSON.stringify(await found(a, 'busy')));
  await syncNow(b);
  check('the other person sees that the time is taken', (await found(b, 'busy')).length === 1 && (await found(b, 'dentist')).length === 0);
  await open(a, 'Dentist');
  await a.getByRole('button', { name: 'also in Family' }).click();
  check('from one to the other', await a.getByRole('dialog', { name: 'Busy' }).waitFor().then(() => true));
  await clear(a);
  await copy('Dentist');
  check('not twice', await a.locator('.copysheet .rows button').isDisabled());
  await clear(a);
  await edit(a, 'Dentist', { 'Start time': '11:00' });
  check('moved, it says that the other has not', (await says(a, /Saved, but not in Family/)) === true, await toast(a));
  await a.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await until(() => /T090000/.test(ics(home, 'Dentist')));
  await remove(a, 'Dentist');
  check('deleting one says that the other is still there', (await says(a, /Deleted Dentist\. Still in Family/)) === true, await toast(a));
  await until(() => !has(home, 'Dentist'));
  check('and it is', count(family, 'SUMMARY:Busy') === 1 && (await found(a, 'busy')).length === 1);
  await copy('Swimming lesson').catch(() => undefined);
  await a.getByRole('radio', { name: 'What it is' }).click();
  await a.getByRole('radio', { name: 'Every date' }).click();
  await a.locator('.copysheet .rows button', { hasText: 'Home & away' }).click();
  await until(() => has(home, 'Swimming'));
  check('a series can go as a whole', /RRULE:FREQ=WEEKLY/.test(ics(home, 'Swimming')) && count(family, 'Swimming') === 1);
});

part('an address for the car', async ({ ada, a, home, ics, has, check }) => {
  // The real service is out of reach here; the answers are written as its documentation has them.
  const asked = [];
  const hit = (properties, coordinates) => ({ type: 'Feature', properties: { country: 'Norge', countrycode: 'NO', ...properties }, geometry: { type: 'Point', coordinates } });
  const opera = hit({ type: 'house', name: 'Operahuset', street: 'Kirsten Flagstads plass', housenumber: '1', postcode: '0150', city: 'Oslo' }, [10.7531, 59.9075]);
  const road = hit({ type: 'street', osm_key: 'highway', name: 'Storgata', postcode: '0184', city: 'Oslo' }, [10.7522, 59.9148]);
  let down = false;
  await ada.ctx.route(/photon\.komoot\.io/, async (r) => {
    const q = new URL(r.request().url()).searchParams;
    asked.push(q);
    if (down) return r.abort();
    await r.fulfill({ json: { type: 'FeatureCollection', features: /oper/i.test(q.get('q')) ? [opera] : /storg/i.test(q.get('q')) ? [road] : [] } });
  });
  const field = a.getByLabel('Place', { exact: true });
  const finds = a.locator('.finds button');
  const fresh = async (text) => {
    await a.locator('.dock .add').click();
    await a.getByLabel('Describe it').fill(text);
    await a.getByRole('button', { name: 'Details', exact: true }).click();
    await field.waitFor();
  };
  const add = async () => {
    await a.locator('.savebar .primary').click();
    await a.locator('.editor').waitFor({ state: 'detached' });
  };
  await fresh('Ballet in 3 days at 19');
  await field.click();
  await field.pressSequentially('operaen', { delay: 30 });
  await finds.first().waitFor();
  check('a name finds its address', /Operahuset\s+Kirsten Flagstads plass 1, 0150 Oslo, Norge/.test(await finds.first().innerText()), await finds.first().innerText());
  check('not every letter is asked for', asked.length < 4, String(asked.length));
  check('and only roughly from where', /^-?\d+\.\d$/.test(asked[0].get('lat')) && /^-?\d+\.\d$/.test(asked[0].get('lon')), String(asked[0]));
  const view = await finds.first().boundingBox();
  check('it can be seen above the buttons', view.y > 0 && view.y + view.height < (await a.locator('.savebar').boundingBox()).y, JSON.stringify(view));
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/address.png` });
  await finds.first().click();
  check('chosen, it stands on one line', (await field.inputValue()) === 'Operahuset, Kirsten Flagstads plass 1, 0150 Oslo, Norge' && (await finds.count()) === 0, await field.inputValue());
  await add();
  await until(() => has(home, 'Ballet'));
  const sent = ics(home, 'Ballet').replace(/\r\n /g, '');
  check('the calendar gets name, address and the spot on the map', sent.includes('LOCATION:Operahuset\\nKirsten Flagstads plass 1\\, 0150 Oslo\\, Norge') && /X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-APPLE-RADIUS=100;X-ADDRESS="Kirsten Flagstads plass 1, 0150 Oslo, Norge";X-TITLE=Operahuset:geo:59\.907500,10\.753100/.test(sent), sent.match(/LOCATION.*/g)?.join(' // '));
  await fresh('Dinner in 4 days at 18 at Operahuset');
  check('a place used before brings its address along', /Kirsten Flagstads plass 1/.test(await field.inputValue()), await field.inputValue());
  await add();
  await until(() => has(home, 'Dinner'));
  check('and its spot on the map', /geo:59\.907500,10\.753100/.test(ics(home, 'Dinner').replace(/\r\n /g, '')));
  await fresh('Plumber in 5 days at 10');
  await field.click();
  await field.pressSequentially('storgata 212', { delay: 20 });
  await until(async () => /212/.test(await finds.first().innerText().catch(() => '')));
  await field.press('ArrowDown');
  await a.keyboard.press('Enter');
  check('by keyboard, with a number the map does not know', (await field.inputValue()) === 'Storgata 212, 0184 Oslo, Norge', await field.inputValue());
  await add();
  await until(() => has(home, 'Plumber'));
  check('which is not sent to the middle of the street', !/geo:/.test(ics(home, 'Plumber')) && /Storgata 212/.test(ics(home, 'Plumber')));
  down = true;
  await fresh('Coffee in 6 days at 10');
  await field.click();
  await field.fill('Behind the old mill');
  check('without an answer it says so', await until(async () => /Could not look up/.test(await a.locator('.editor .source').innerText().catch(() => ''))));
  await add();
  await until(() => has(home, 'Coffee'));
  check('and keeps what was typed', ics(home, 'Coffee').includes('LOCATION:Behind the old mill'));
  down = false;
  const say = async (text) => {
    await a.locator('.dock .add').click();
    await a.getByLabel('Describe it').fill(text);
  };
  await say('Opera night in 7 days at 19 at Operaen');
  await finds.first().waitFor();
  check('in quick entry, a place that was only named is offered its address', /Kirsten Flagstads plass 1/.test(await finds.first().innerText()), await finds.first().innerText());
  await finds.first().click();
  check('one tap, and the text is written on', await until(async () => (await a.locator('.quick .twin').innerText()).trim() === 'Operahuset' && (await a.evaluate(() => document.activeElement.matches('.quick textarea')))));
  await a.keyboard.press('Enter');
  await until(() => has(home, 'Opera night'));
  check('it goes along to the calendar', /geo:59\.907500,10\.753100/.test(ics(home, 'Opera night').replace(/\r\n /g, '')) && ics(home, 'Opera night').includes('LOCATION:Operahuset\\nKirsten'));
  await say('Rehearsal in 8 days at 18');
  await a.locator('.qchips .chip', { hasText: 'Place' }).click();
  check('the place button opens the field, ready to type in', await a.evaluate(() => document.activeElement.matches('.qplace input')));
  await a.keyboard.type('storgata 5', { delay: 20 });
  await until(async () => /Storgata 5/.test(await finds.first().innerText().catch(() => '')));
  await finds.first().click();
  check('what is chosen stands on the button', (await a.locator('.quick .twin').innerText()).trim() === 'Storgata 5, 0184 Oslo, Norge', await a.locator('.quick .twin').innerText());
  await a.locator('.quick .twin button').first().click();
  await a.keyboard.press('Escape');
  check('Escape leaves only the field', (await a.locator('.qplace').count()) === 0 && (await a.getByLabel('Describe it').inputValue()) === 'Rehearsal in 8 days at 18');
  await a.locator('.quick .twin button').last().click();
  check('and the cross takes the place away', (await a.locator('.quick .twin').count()) === 0);
  await a.locator('.qchips .chip', { hasText: 'Place' }).click();
  await a.keyboard.type('The old barn');
  await a.keyboard.press('Enter');
  await a.keyboard.press('Enter');
  await until(() => has(home, 'Rehearsal'));
  check('by keyboard, in the words it was given', ics(home, 'Rehearsal').includes('LOCATION:The old barn'));
}, 'ada');

part('how long the drive is', async ({ w, ada, a, home, family, club, cloud, ics, has, check }) => {
  const { road } = w;
  const hit = (properties, coordinates) => ({ type: 'Feature', properties: { country: 'Norge', countrycode: 'NO', ...properties }, geometry: { type: 'Point', coordinates } });
  const opera = hit({ type: 'house', name: 'Operahuset', street: 'Kirsten Flagstads plass', housenumber: '1', postcode: '0150', city: 'Oslo' }, [10.7531, 59.9075]);
  const barn = hit({ type: 'house', name: 'The barn', postcode: '1970', city: 'Hemnes' }, [11.45, 59.68]);
  const fjord = hit({ type: 'street', osm_key: 'highway', name: 'Fjordgata', postcode: '0268', city: 'Oslo' }, [10.7, 59.92]);
  const office = hit({ type: 'house', street: 'Kontorveien', housenumber: '2', postcode: '1366', city: 'Lysaker' }, [10.64, 59.911]);
  const photon = (ctx) => ctx.route(/photon\.komoot\.io/, (r) => {
    const q = new URL(r.request().url()).searchParams.get('q');
    return r.fulfill({ json: { type: 'FeatureCollection', features: /oper/i.test(q) ? [opera] : /barn/i.test(q) ? [barn] : /fjord/i.test(q) ? [fjord] : /kontor/i.test(q) ? [office] : [] } });
  });
  await photon(ada.ctx);
  Object.assign(road.secs, { 59.92: 1100, 59.911: 2050 });
  const flat = (cal, title) => ics(cal, title).replace(/\r\n /g, '');
  const field = a.locator('.editor').getByLabel('Place', { exact: true });
  const editor = a.locator('.editor');
  const trips = editor.locator('.trips');
  const travel = editor.getByLabel('Travel time');
  const choose = async (box, text) => {
    await box.click();
    await box.fill('');
    await box.pressSequentially(text, { delay: 15 });
    await a.locator('.layer:last-of-type .finds button, .finds button').last().waitFor();
    await a.locator('.finds button').last().click();
  };
  const fresh = async (text) => {
    await a.locator('.dock .add').click();
    await a.getByLabel('Describe it').fill(text);
    await a.getByRole('button', { name: 'Details', exact: true }).click();
    await field.waitFor();
    await atRest(a);
  };
  const add = async () => {
    await a.locator('.savebar .primary').click();
    await editor.waitFor({ state: 'detached' });
  };
  // A Saturday: nobody sets out from work then.
  const saturday = 3 + ((6 - new Date(Date.now() + 3 * 86400_000).getDay() + 7) % 7);
  await fresh(`Ballet in ${saturday} days at 19`);
  check('without an address there is nothing about driving', (await trips.count()) === 0);
  await choose(field, 'operaen');
  await trips.waitFor();
  check('with one, it is offered', (await trips.innerText()).trim() === 'Suggest the driving time', await trips.innerText());
  check('and nobody has been asked anything', road.asked.length === 0);
  await trips.locator('button').click();
  const bases = sheet(a, 'Home and work');
  await bases.waitFor();
  await atRest(a);
  check('it says who gets to know what', /gets the two spots on the map and the address of your server, but nothing else/.test(await bases.innerText()), await bases.innerText());
  await bases.getByLabel('Home', { exact: true }).fill('Fjordgata 5');
  await a.locator('.bases .finds button').first().waitFor();
  check('what is only typed is not enough', /Choose the address from the list/.test(await bases.innerText()));
  await a.locator('.bases .finds button').first().click();
  check('a number the map does not know will do for this', (await bases.getByLabel('Home', { exact: true }).inputValue()) === 'Fjordgata 5, 0268 Oslo, Norge' && !/Choose the address/.test(await bases.innerText()), await bases.getByLabel('Home', { exact: true }).inputValue());
  await atRest(a);
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/bases.png` });
  await a.keyboard.press('Escape');
  await bases.waitFor({ state: 'detached' });
  check('back in the editor it knows how long it takes', await until(async () => (await trips.innerText()).trim() === '20 min from home'), await trips.innerText().catch(() => 'nothing'));
  check('and says what that is worth', /Without traffic\. Roads © OpenStreetMap contributors/.test(await editor.innerText()));
  check('it has not set it by itself', (await travel.inputValue()) === '0');
  check('the service was asked once, and for two places only', road.asked.length === 1 && road.asked[0].url === '/route/v1/driving/10.70000,59.92000;10.75310,59.90750?overview=false&continue_straight=false', JSON.stringify(road.asked));
  // Cloudflare itself adds from which address the request comes.
  const told = JSON.stringify({ ...road.asked[0].headers, 'cf-worker': undefined });
  check('and learnt nothing else about who asks', road.asked[0].headers['user-agent'] === 'Eventide/1.0' && !/cookie|ada|example|forwarded|referer|origin/i.test(told), told);
  if (process.env.SHOTS) {
    await trips.scrollIntoViewIfNeeded();
    await a.screenshot({ path: `${process.env.SHOTS}/trips.png` });
  }
  await trips.locator('button').click();
  check('one tap takes it over', (await travel.inputValue()) === '20' && /\bon\b/.test(await trips.locator('button').getAttribute('class')), await travel.inputValue());
  await trips.locator('button').click();
  check('and another gives it back', (await travel.inputValue()) === '0');
  await trips.locator('button').click();
  road.secs[59.68] = 1; // what counts is where one sets out from
  road.secs[59.92] = 3900;
  await choose(field, 'the barn');
  check('it follows to another place', await until(async () => (await travel.inputValue()) === '65'), await travel.inputValue());
  road.secs[59.92] = 1100;
  await choose(field, 'operaen');
  check('and back again, without asking anew', await until(async () => (await travel.inputValue()) === '20') && road.asked.length === 2, `${await travel.inputValue()} ${road.asked.length}`);
  await travel.selectOption('45');
  await choose(field, 'the barn');
  await sleep(600);
  check('a time chosen by hand stays', (await travel.inputValue()) === '45', await travel.inputValue());
  await choose(field, 'operaen');
  await trips.locator('button').click();
  await add();
  await until(() => has(home, 'Ballet'));
  check('it goes to the calendar as Apple writes it', /X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT20M/.test(flat(home, 'Ballet')), flat(home, 'Ballet'));
  check('where one lives does not', !/fjordgata/i.test(flat(home, 'Ballet')));
  await open(a, 'Ballet');
  check('and the event says when to leave', /Leave at 18:40, 20 min on the way/.test(await sheet(a, 'Ballet').innerText()) && !/from home/.test(await sheet(a, 'Ballet').innerText()), await sheet(a, 'Ballet').innerText());
  await clear(a);

  // An event that somebody else made, with its spot on the map.
  const geo = 'LOCATION:Operahuset\\nOslo\r\nX-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE=Operahuset:geo:59.907500,10.753100\r\n';
  cloud.save(family, 'GALA.ics', event({ uid: 'GALA', title: 'Gala', start: `${ymd(saturday)}T210000`, end: `${ymd(saturday)}T230000`, more: geo }), '1002');
  cloud.save(family, 'CHOIR.ics', event({ uid: 'CHOIR', title: 'Choir', start: `${ymd(saturday)}T120000`, end: `${ymd(saturday)}T130000`, more: `${geo}RRULE:FREQ=WEEKLY;COUNT=5\r\n` }), '1002');
  cloud.save(club, 'TEA.ics', event({ uid: 'TEA', title: 'Tea dance', start: `${ymd(saturday)}T160000`, end: `${ymd(saturday)}T170000`, more: geo }), '1002');
  await syncNow(a);
  const page = (t) => sheet(a, t).innerText();
  const asked = road.asked.length;
  await open(a, 'Gala');
  check('an event made elsewhere says how long it takes', await until(async () => /20 min from home\s+Leave at 20:40, without traffic/.test(await page('Gala'))), await page('Gala'));
  check('which was known already', road.asked.length === asked, String(road.asked.length - asked));
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/gala.png` });
  await a.getByRole('button', { name: 'Add 20 min from home' }).click();
  check('one tap puts it into the event', await until(() => /X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT20M/.test(flat(family, 'Gala'))) && /Leave at 20:40, 20 min on the way/.test(await page('Gala')), await page('Gala'));
  await a.locator('.toast button').click();
  check('and undo takes it out', await until(() => !/TRAVEL-DURATION;VALUE=DURATION:PT20M/.test(flat(family, 'Gala'))) && /without traffic/.test(await page('Gala')), await page('Gala'));
  await clear(a);
  await open(a, 'Tea dance');
  check('where nothing can be changed there is only the time', /20 min from home/.test(await page('Tea dance')) && (await a.getByRole('button', { name: /^Add 20 min/ }).count()) === 0, await page('Tea dance'));
  await clear(a);
  await open(a, 'Choir');
  await a.getByRole('button', { name: 'Add 20 min from home' }).click();
  await a.getByRole('button', { name: 'All of them, past ones too' }).click();
  check('in a series it is asked for which', await until(() => /PT20M/.test(flat(family, 'Choir')) && !/RECURRENCE-ID/.test(flat(family, 'Choir'))), flat(family, 'Choir'));
  await clear(a);

  // Work as well, and a day on which one is there.
  await menu(a);
  await a.getByRole('button', { name: 'Settings', exact: true }).click();
  await atRest(a);
  const row = a.getByRole('button', { name: /^Home and work/ });
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/settings.png` });
  check('the settings know the address', /Fjordgata 5/.test(await row.innerText()), await row.innerText());
  await row.click();
  await atRest(a);
  await bases.getByLabel('Work', { exact: true }).fill('kontor');
  await a.locator('.bases .finds button').first().click();
  await clear(a);
  const weekday = 3 + ((9 - new Date(Date.now() + 3 * 86400_000).getDay()) % 7); // a Tuesday
  cloud.save(family, 'PLAY.ics', event({ uid: 'PLAY', title: 'School play', start: `${ymd(weekday)}T140000`, end: `${ymd(weekday)}T150000`, more: geo }), '1002');
  await syncNow(a);
  await open(a, 'School play');
  check('on a working day it begins with work', await until(async () => /35 min from work[\s\S]*20 min from home/.test(await page('School play'))), await page('School play'));
  await clear(a);
  await a.locator('.dock .add').click();
  await a.getByLabel('Describe it').fill(`Matinee in ${weekday} days at 15:30 at Operahuset`);
  const chips = a.locator('.qchips');
  check('quick entry offers them', await until(async () => /35 min from work\s+20 min from home/.test(await chips.innerText())), await chips.innerText());
  check('and where one is just before', !/School play|from Operahuset/.test(await chips.innerText()));
  await atRest(a);
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/quick.png` });
  await a.getByRole('button', { name: 'Add 35 min from work' }).click();
  check('one tap, and the text is written on', /35 min from work/.test(await chips.innerText()) && !/20 min from home/.test(await chips.innerText()) && (await a.evaluate(() => document.activeElement.matches('.quick textarea'))), await chips.innerText());
  await a.keyboard.press('Enter');
  await until(() => has(home, 'Matinee'));
  check('it is saved with the event', /TRAVEL-DURATION;VALUE=DURATION:PT35M/.test(flat(home, 'Matinee')), flat(home, 'Matinee'));

  // The other phone of the same person.
  const two = await w.phone('ada2');
  await photon(two.ctx);
  await connect(two.page, ...ADA);
  await calmPage(two.page);
  await open(two.page, 'Gala');
  check('another device knows where home is', await until(async () => /20 min from home/.test(await sheet(two.page, 'Gala').innerText())), await sheet(two.page, 'Gala').innerText());
  await clear(two.page);
  // One that still had an older Eventide when the address was given has passed it by.
  await until(async () => (await two.page.evaluate(() => JSON.parse(localStorage['eventide.bag']).has['set:work']?.v)) != null);
  await two.page.evaluate(() => {
    const [bag, settings] = ['eventide.bag', 'eventide.settings'].map((k) => JSON.parse(localStorage[k]));
    for (const k of ['home', 'work']) (delete bag.has[`set:${k}`], delete settings[k]);
    delete bag.of;
    Object.assign(localStorage, { 'eventide.bag': JSON.stringify(bag), 'eventide.settings': JSON.stringify(settings) });
  });
  await two.page.reload();
  check('one that has only now been updated hears of it, too', await until(async () => /Fjordgata 5/.test((await two.page.evaluate(() => localStorage['eventide.settings'])) ?? ''), 9000), await two.page.evaluate(() => localStorage['eventide.bag']));
  await calmPage(two.page);

  // No road, and nobody to ask.
  Object.assign(road.secs, { 59.92: null, 59.911: null });
  await fresh(`Island day in ${saturday} days at 10`);
  const isle = hit({ type: 'house', name: 'The lighthouse', city: 'Hvaler' }, [10.99, 58.99]);
  await ada.ctx.route(/photon\.komoot\.io/, (r) => r.fulfill({ json: { type: 'FeatureCollection', features: [isle] } }));
  await choose(field, 'lighthouse');
  await sleep(1200);
  check('where no road leads, nothing is said', (await trips.count()) === 0 && !/driving time/i.test(await editor.innerText()), await editor.innerText());
  road.down = true;
  isle.geometry.coordinates = [10.9, 58.9];
  await choose(field, 'lighthouse two');
  check('without an answer it says so', await until(async () => /The driving time could not be looked up\./.test(await editor.innerText())), await editor.innerText());
  await add();
  await until(() => has(home, 'Island day'));
  road.down = false;
  await open(a, 'Gala');
  check('what is known is known without the service', await until(async () => /20 min from home/.test(await page('Gala'))));
  await clear(a);

  const kept = () => a.evaluate(() => JSON.stringify({ ...localStorage }));
  check('what is kept of it says nothing of places', /eventide\.ways/.test(await kept()) && !/59\.9075/.test(JSON.parse(await kept())['eventide.ways']), JSON.parse(await kept())['eventide.ways']);
  await menu(a);
  await a.locator('.syncline button').first().click();
  await a.getByRole('button', { name: 'Sign out' }).click();
  await a.getByRole('button', { name: 'Yes, sign out' }).click();
  await until(async () => (await stored(a, 'resources')).length === 0);
  check('after signing out nobody finds the address here', !/fjordgata|eventide\.ways|kontorveien/i.test(await kept()), await kept());
}, 'ada');

part('a place for the weather', async ({ ada, a, check }) => {
  const towns = { ber: [['Bern', 46.95, 7.45]], bergen: [['Bergen', 60.39, 5.32], ['Bergen op Zoom', 51.5, 4.29]], nowhereton: [] };
  await ada.ctx.route(/geocoding-api\.open-meteo\.com/, async (r) => {
    const q = new URL(r.request().url()).searchParams.get('name').toLowerCase();
    await sleep(q === 'nowhereton' ? 1200 : 500); // an answer that is slower than the one after it
    await r.fulfill({ json: { results: (towns[q] ?? []).map(([name, latitude, longitude]) => ({ name, latitude, longitude, country: 'Somewhere' })) } });
  });
  const place = () => a.locator('.settings .line', { hasText: 'Place' }).locator(':scope > em').innerText();
  const open = async () => {
    await menu(a);
    await a.locator('.menusheet').getByRole('button', { name: 'Settings' }).click();
    await a.locator('.settings .line', { hasText: 'Place' }).click();
    await a.getByLabel('Town or city').waitFor();
  };
  await open();
  await a.getByLabel('Town or city').pressSequentially('Bergen', { delay: 20 });
  await a.keyboard.press('Enter');
  check('Enter waits for what was typed', await until(async () => !(await a.locator('.placesheet').count())));
  check('and takes that, not the first of an older list', (await place()) === 'Bergen', await place());
  await clear(a);
  await open();
  const field = a.getByLabel('Town or city');
  await field.fill('Nowhereton');
  await sleep(400);
  await field.fill('Bergen');
  await a.locator('.placesheet .rows', { hasText: 'Bergen op Zoom' }).waitFor();
  await sleep(1000);
  check('an answer that comes late says nothing about what is asked now', !(await a.locator('.placesheet .nothing').count()));
  await field.fill('Nowhereton');
  await a.keyboard.press('Enter');
  check('no such place: it says so and stays open', await until(async () => /No place by that name/.test(await a.locator('.placesheet .nothing').innerText().catch(() => ''))));
}, 'ada');

part('the icon\'s own menu', async ({ w, a, check }) => {
  await a.goto(`${w.url}/?new=${encodeURIComponent('Lunch with Kim tomorrow at 12:30')}`);
  await a.getByLabel('Describe it').waitFor();
  check('"new event" opens with the text it was given', (await a.getByLabel('Describe it').inputValue()) === 'Lunch with Kim tomorrow at 12:30');
  check('and the address is clean again', new URL(a.url()).search === '');
  await a.keyboard.press('Enter');
  await calmPage(a);
  check('it saves like any other', (await found(a, 'Lunch with Kim')).length === 1);
  await a.goto(`${w.url}/?new`);
  check('without a text the field is empty', (await a.getByLabel('Describe it').inputValue()) === '');
  await a.goto(`${w.url}/?search=swim`);
  await a.getByRole('searchbox').waitFor();
  check('"search" looks right away', await until(async () => (await a.locator('.found .fbody').count()) > 0));
  const fresh = await w.phone('nobody');
  await fresh.page.goto(`${w.url}/?new`);
  check('before the first use it shows the welcome instead', await fresh.page.getByRole('button', { name: 'Connect my calendar' }).isVisible());
  check('which has the keyboard to itself', await fresh.page.evaluate(() => document.querySelector('.stage').inert && document.activeElement.matches('.welcome')));
  await sleep(1800);
  // Its water parts into the days of the list.
  const top = (sel) => fresh.page.evaluate((sel) => document.querySelector(sel)?.getBoundingClientRect().top, sel);
  const from = await top('.wl');
  await fresh.page.getByRole('button', { name: 'Look around first' }).click();
  await sleep(420);
  const [water, today] = [await top('.wl'), await top('.band.today')];
  check('it leaves as the water parts into the days', water !== undefined && Math.abs(water - today) < Math.abs(from - today) / 2, `${from} -> ${water}, today ${today}`);
  check('and then the list is awake', await until(async () => !(await fresh.page.locator('.welcome').count()) && !(await fresh.page.evaluate(() => document.querySelector('.stage').inert))));
}, 'ada');

part('two windows at once', async ({ w, cloud, ada, a, check, family, has, count }) => {
  const two = await ada.ctx.newPage();
  w.watch(two, 'second window');
  await two.goto(w.url);
  await two.locator('.dock, .helm').waitFor();
  await Promise.all([quick(a, 'From the first window in 3 days at 9 in Family'), quick(two, 'From the second window in 3 days at 11 in Family')]);
  await until(() => has(family, 'first window') && has(family, 'second window'));
  await syncNow(a);
  await syncNow(two);
  check('both send, once each', count(family, 'window') === 2);
  check('and see each other\'s events', (await found(a, 'window')).length === 2 && (await found(two, 'window')).length === 2);
  const n = cloud.seen.length;
  await quick(a, 'Seen at once in 4 days at 9 in Family');
  const told = await until(async () => (await found(two, 'seen at once')).length === 1, 3000);
  check('an edit in one shows in the other without asking the server', told && !cloud.seen.slice(n).some((x) => x.method === 'PROPFIND' && x.path.includes('family')));
  await clear(two);
  const flip = async (page, name) => {
    await menu(page);
    await page.locator('.menusheet').getByRole('button', { name: 'Appearance' }).click();
    await page.locator('.themes').getByRole('radio', { name: 'Layout' }).click();
    await atRest(page);
    await page.locator('.themes').getByRole('button', { name }).click();
    await clear(page);
  };
  await flip(a, 'Week numbers');
  await flip(two, 'New and full moons');
  const now = await a.evaluate(() => JSON.parse(localStorage.getItem('eventide.settings')));
  check('a setting made in one is not undone by the other', now.weekNumbers === false && now.moon === false, JSON.stringify([now.weekNumbers, now.moon]));
  await menu(a);
  await a.getByRole('button', { name: /^New calendar/ }).click();
  await a.getByLabel('Name of the calendar').fill('Allotment');
  await a.keyboard.press('Enter');
  await until(async () => (await stored(a, 'calendars')).some((c) => c.name === 'Allotment'));
  await sleep(1500);
  await two.locator('.dock, .helm').waitFor();
  await menu(two);
  check('a new calendar turns up in the other', /Allotment/.test(await two.locator('.cals').innerText()));
  await clear(two);
  await ada.ctx.setOffline(true);
  await quick(two, 'Left behind in 5 days at 9 in Family');
  await two.close();
  await ada.ctx.setOffline(false);
  await syncNow(a);
  await until(() => has(family, 'Left behind'));
  check('what a closed window could not send is sent by the one that is left', count(family, 'Left behind') === 1 && !(await stored(a, 'queue')).length);
}, 'ada');

part('two windows and somebody else', async ({ w, ada, a, b, check, family, ics, count }) => {
  const two = await ada.ctx.newPage();
  w.watch(two, 'second window');
  await two.goto(w.url);
  await two.locator('.dock, .helm').waitFor();
  await ada.ctx.setOffline(true);
  await edit(a, 'Pizza night', { Place: 'Harbour hall' });
  await edit(two, 'Pizza night', { Notes: 'Bring a cake' });
  await edit(a, 'Pizza night', { Link: 'pizza.example' });
  check('both know of one edit that waits', (await stored(a, 'queue')).length === 1);
  await edit(b, 'Pizza night', { Title: 'Pizza evening' });
  await until(() => /Pizza evening/.test(ics(family, 'Pizza')));
  await ada.ctx.setOffline(false);
  await until(() => /Bring a cake/.test(ics(family, 'Pizza')));
  await syncNow(a);
  await syncNow(two);
  const dots = () => Promise.all([a, two].map((p) => p.locator('[aria-label^="Calendars and settings"]').first().getAttribute('aria-label')));
  check('what the other person did is news in both windows, once', await until(async () => (await dots()).every((x) => /, 1 new$/.test(x))), String(await dots()));
  const t = ics(family, 'Pizza');
  check('everything all three did is in', /Pizza evening/.test(t) && /Harbour hall/.test(t) && /Bring a cake/.test(t) && /pizza\.example/.test(t) && count(family, 'Pizza') === 1, t);
  check('and both show it', (await found(a, 'pizza evening')).length === 1 && (await found(two, 'pizza evening')).length === 1);
  check('nothing waits any more', !(await stored(a, 'queue')).length);
});

part('the phone lets go of the storage', async ({ a, check }) => {
  const spoil = (name, times) =>
    a.evaluate(([name, times]) => {
      window.__real ??= IDBDatabase.prototype.transaction;
      let n = times;
      IDBDatabase.prototype.transaction = function (...x) {
        if (n-- > 0) {
          this.close();
          throw new DOMException('Connection to Indexed Database server lost.', name);
        }
        return window.__real.apply(this, x);
      };
    }, [name, times]);
  await spoil('UnknownError', 1);
  await quick(a, 'Kept all the same in 4 days at 9 in Family');
  check('it is opened again and the edit is kept', await until(async () => (await stored(a, 'resources')).some((r) => r.ics.includes('Kept all the same'))));
  await spoil('QuotaExceededError', 99);
  await quick(a, 'No room for this in 4 days at 11 in Family');
  check('a full one is said aloud', await says(a, /could not keep that change/));
}, 'ada');

const GUESTS = 'ORGANIZER;CN=Ada;EMAIL=ada@example.com:/1001/principal/\r\nATTENDEE;CN=Ada;CUTYPE=INDIVIDUAL;EMAIL=ada@example.com;PARTSTAT=ACCEPTED;ROLE=CHAIR:/1001/principal/\r\nATTENDEE;CN=Per;PARTSTAT=ACCEPTED:mailto:per@example.com\r\nATTENDEE;CN=Kim;PARTSTAT=NEEDS-ACTION:mailto:kim@example.com\r\n';
const INVITED = 'ORGANIZER;CN=Kari:mailto:kari@example.com\r\nATTENDEE;CN=Kari;PARTSTAT=ACCEPTED:mailto:kari@example.com\r\nATTENDEE;CN=Ada;PARTSTAT=ACCEPTED:mailto:ada@example.com\r\n';

part('events with guests', async ({ a, cloud, home, check, has, ics }) => {
  const put = (uid, title, day, more) => cloud.save(home, `${uid}.ics`, event({ uid, title, start: `${ymd(day)}T180000`, end: `${ymd(day)}T190000`, more }));
  put('SKI', 'Ski trip', 4, GUESTS);
  put('WINE', 'Wine tasting', 5, INVITED);
  await syncNow(a);
  cloud.mails.length = 0;
  const press = (name) => a.getByRole('button', { name, exact: true }).click();
  const start = async (title, what = 'Delete') => {
    await open(a, title);
    await a.locator('.layer').last().getByRole('button', { name: what }).click();
  };
  await open(a, 'Ski trip');
  const people = await a.locator('.person').allInnerTexts();
  check('whoever invites is named once', people.length === 3 && /Ada\s+Organiser/.test(people[0]), people.join(' | '));
  await clear(a);

  await start('Ski trip');
  check('deleting asks first, and says who hears of it', await a.getByRole('dialog', { name: 'Cancel it for 2 guests?' }).waitFor().then(() => true));
  await atRest(a);
  await press('Keep it');
  await sleep(700);
  check('no means no', has(home, 'Ski trip') && !cloud.mails.length && (await found(a, 'ski trip')).length === 1);

  await start('Ski trip');
  await atRest(a);
  await press('Delete and tell them');
  check('yes deletes it here at once', await says(a, /Deleted Ski trip/));
  await sleep(1500);
  check('and nobody has been told yet', has(home, 'Ski trip') && !cloud.mails.length, JSON.stringify(cloud.mails));
  await press('Undo');
  await sent(a);
  await sleep(500);
  check('taken back in time, nobody ever hears of it', has(home, 'Ski trip') && !cloud.mails.length && (await found(a, 'ski trip')).length === 1, JSON.stringify(cloud.mails));

  await start('Ski trip');
  await atRest(a);
  await press('Delete and tell them');
  await sleep(300);
  await a.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  check('put away before that, the phone sends it at once', await until(() => !has(home, 'Ski trip'), 3000) && cloud.mails.length === 1, JSON.stringify(cloud.mails));
  await a.evaluate(() => { delete document.visibilityState; delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });

  put('SKI2', 'Sledging', 6, GUESTS);
  await syncNow(a);
  cloud.mails.length = 0;
  await open(a, 'Sledging');
  await a.locator('.layer').last().getByRole('button', { name: 'Edit' }).click();
  const form = a.locator('.layer.editor');
  await form.waitFor();
  await atRest(a);
  await form.getByLabel('Start time', { exact: true }).fill('17:00');
  await form.getByRole('button', { name: 'Save' }).click();
  check('so does another time', await a.getByRole('dialog', { name: 'Tell 2 guests?' }).waitFor().then(() => true));
  await atRest(a);
  await press('Not yet');
  await sleep(300);
  check('"not yet" goes back to what was written', (await form.isVisible()) && (await form.getByLabel('Start time', { exact: true }).inputValue()) === '17:00');
  await form.getByRole('button', { name: 'Save' }).click();
  await a.getByRole('dialog', { name: 'Tell 2 guests?' }).waitFor();
  await atRest(a);
  await press('Save and tell them');
  await clear(a);
  await sent(a);
  check('and then they are told once', /T170000/.test(ics(home, 'Sledging')) && cloud.mails.length === 1, JSON.stringify(cloud.mails));

  cloud.mails.length = 0;
  await edit(a, 'Sledging', { 'Travel time': '15' }).catch(() => undefined);
  await clear(a);
  await open(a, 'Sledging');
  await a.locator('.layer').last().getByRole('button', { name: 'Edit' }).click();
  await form.waitFor();
  await atRest(a);
  await form.getByLabel('Add an alert').selectOption('-15');
  await form.getByRole('button', { name: 'Save' }).click();
  check('an alert is only for oneself: no question', await says(a, /Saved/));
  await clear(a);

  await start('Wine tasting');
  check('invited by someone else, it is another question', await a.getByRole('dialog', { name: 'Delete the invitation?' }).waitFor().then(() => true));
  check('that names who is told', /Kari is told that you are not coming/.test(await a.locator('.layer.ask').innerText()));
  await clear(a);
  await start('Dentist');
  check('without guests there is no question', await says(a, /Deleted Dentist/));
}, 'ada');

part('invitations', async ({ a, cloud, home, check, ics }) => {
  const asked = INVITED.replace('CN=Ada;PARTSTAT=ACCEPTED', 'CN=Ada;PARTSTAT=NEEDS-ACTION;RSVP=TRUE');
  const put = (uid, title, day, more) => cloud.save(home, `${uid}.ics`, event({ uid, title, start: `${ymd(day)}T180000`, end: `${ymd(day)}T190000`, more }));
  put('WINE', 'Wine tasting', 3, asked);
  put('CHOIR', 'Choir', 4, asked);
  await syncNow(a);
  cloud.mails.length = 0;
  const top = () => a.locator('.layer').last();
  const pick = (name) => top().getByRole('radio', { name, exact: true }).click();
  const chosen = () => top().locator('[role=radio][aria-checked=true]').allInnerTexts().then((x) => x.join());
  const news = async () => {
    await menu(a);
    await a.getByRole('button', { name: /^What’s new/ }).click();
    await sheet(a, 'What’s new').waitFor();
    await atRest(a);
  };
  check('the menu says that something waits', (await a.locator('.head-acts button[aria-label*="2 new"]').count()) > 0, await a.locator('.head-acts button').last().getAttribute('aria-label'));
  await news();
  const text = await sheet(a, 'What’s new').innerText();
  check('they wait for an answer, and say from whom', /Waiting for your answer\s[^]*Wine tasting[^]*Kari has invited you[^]*Choir/.test(text), text);
  await sheet(a, 'What’s new').getByRole('button', { name: /Wine tasting/ }).click();
  await sheet(a, 'Wine tasting').waitFor();
  await atRest(a);
  check('nothing is answered by itself', (await chosen()) === '' && /No answer yet/.test(await top().innerText()));
  await pick('Going');
  check('one tap answers', await says(a, /Kari is told/) && (await chosen()) === 'Going');
  await sleep(800);
  await a.getByRole('button', { name: 'Undo' }).click();
  await sleep(500);
  check('which can be taken back before Kari hears of it', (await chosen()) === '' && !cloud.mails.length, JSON.stringify(cloud.mails));
  const was = ics(home, 'Wine tasting');
  await pick('Maybe');
  await clear(a);
  await sent(a);
  check('then Kari is told, once', cloud.mails.length === 1 && cloud.mails[0].to.join() === 'kari@example.com' && cloud.mails[0].says.join() === 'TENTATIVE', JSON.stringify(cloud.mails));
  const lines = (x) => x.replace(/\r\n /g, '').split('\r\n').filter((l) => !/^(DTSTAMP|LAST-MODIFIED|TRANSP|X-APPLE-CREATOR|ATTENDEE;CN=Ada)/.test(l)).sort().join('\n');
  check('and nothing else has changed', lines(was) === lines(ics(home, 'Wine tasting')) && /SEQUENCE:0/.test(ics(home, 'Wine tasting')), ics(home, 'Wine tasting'));

  await open(a, 'Wine tasting');
  check('the answer is remembered', (await chosen()) === 'Maybe');
  await pick('Not going');
  check('after a no it says where the event has gone', await until(async () => /no longer shown among the days/.test(await top().innerText())));
  await clear(a);
  await sent(a);
  check('it is not among the days', (await a.locator('.timeline .name', { hasText: 'Wine tasting' }).count()) === 0 && /PARTSTAT=DECLINED/.test(ics(home, 'Wine tasting')));
  check('though the search finds it', (await found(a, 'wine')).length === 1);
  await open(a, 'Wine tasting');
  await pick('Going');
  await clear(a);
  await sent(a);
  check('and a yes brings it back', (await until(async () => (await a.locator('.timeline .name', { hasText: 'Wine tasting' }).count()) > 0)) && cloud.mails.at(-1).says.join() === 'ACCEPTED', JSON.stringify(cloud.mails));

}, 'ada');

part('invitations to a series', async ({ a, cloud, home, check, ics }) => {
  cloud.save(home, 'CHOIR.ics', event({ uid: 'CHOIR', title: 'Choir', start: `${ymd(4)}T180000`, end: `${ymd(4)}T190000`, more: `${INVITED.replace('CN=Ada;PARTSTAT=ACCEPTED', 'CN=Ada;PARTSTAT=NEEDS-ACTION;RSVP=TRUE')}RRULE:FREQ=WEEKLY\r\n` }));
  await syncNow(a);
  cloud.mails.length = 0;
  const pick = (name) => a.locator('.layer').last().getByRole('radio', { name, exact: true }).click();
  await open(a, 'Choir');
  await pick('Going');
  const which = a.getByRole('dialog', { name: 'Answer for which ones?' });
  await which.waitFor();
  await atRest(a);
  check('of a series, it asks for this one or all of them', (await which.locator('.choice').allInnerTexts()).join(' | ') === 'Only this one | All of them, past ones too', (await which.locator('.choice').allInnerTexts()).join(' | '));
  await which.getByRole('button', { name: 'All of them' }).click();
  await clear(a);
  await sent(a);
  check('all of them', cloud.mails.at(-1).title === 'Choir' && cloud.mails.at(-1).says.join() === 'ACCEPTED' && /RRULE:FREQ=WEEKLY/.test(ics(home, 'Choir')), JSON.stringify(cloud.mails.at(-1)));
  await open(a, 'Choir');
  await pick('Not going');
  await which.waitFor();
  await atRest(a);
  await which.getByRole('button', { name: 'Only this one' }).click();
  await clear(a);
  await sent(a);
  check('or one', cloud.mails.at(-1).says.join() === 'ACCEPTED,DECLINED' && /RECURRENCE-ID;TZID=Europe\/Oslo:\d{8}T180000/.test(ics(home, 'Choir')), ics(home, 'Choir'));
  await menu(a);
  await a.getByRole('button', { name: /^What’s new/ }).click();
  await sheet(a, 'What’s new').waitFor();
  check('nothing waits any more', !/Waiting for your answer/.test(await sheet(a, 'What’s new').innerText()), await sheet(a, 'What’s new').innerText());
}, 'ada');

part('only looking', async ({ a, cloud, family, check, has, count }) => {
  await menu(a);
  await a.getByRole('button', { name: 'Options for Family' }).click();
  await atRest(a);
  await a.getByRole('switch', { name: 'Only look at this calendar' }).click();
  await clear(a);
  await menu(a);
  check('the list says so', /Family\s+Shared with Ben, only looked at from here/.test((await a.locator('.cals').innerText()).replace(/\n+/g, ' ')), await a.locator('.cals').innerText());
  await open(a, 'Pizza night');
  const sheet = a.locator('.layer').last();
  check('its events can be read and not changed', (await sheet.getByRole('button', { name: 'Edit' }).count()) === 0 && (await sheet.getByRole('button', { name: 'Delete' }).count()) === 0 && /only looked at from here/.test(await sheet.innerText()));
  await quick(a, 'Bring snacks tomorrow at 17 in Family');
  await sent(a);
  check('what is added goes elsewhere', !has(family, 'Bring snacks'));
  cloud.save(family, 'NEW.ics', event({ uid: 'NEW', title: 'Taco night', start: `${ymd(3)}T170000`, end: `${ymd(3)}T180000` }));
  await syncNow(a);
  check('changes of the other one still come in', (await found(a, 'taco')).length === 1);
  await a.reload();
  await sleep(400);
  await open(a, 'Pizza night');
  check('it is remembered', (await a.locator('.layer').last().getByRole('button', { name: 'Edit' }).count()) === 0);
  await menu(a);
  await a.getByRole('button', { name: 'Options for Family' }).click();
  await atRest(a);
  await a.getByRole('switch', { name: 'Only look at this calendar' }).click();
  await clear(a);
  await quick(a, 'Bring candles tomorrow at 17 in Family');
  await sent(a);
  check('and can be taken back', count(family, 'Bring candles') === 1);
}, 'ada');

part('connecting, with a detour for the password', async ({ w, check, cloud }) => {
  const { page: a } = await w.phone('ada');
  await a.getByRole('button', { name: 'Connect my calendar' }).click();
  await a.getByLabel('Where your calendars are').selectOption({ index: 1 });
  await a.getByLabel('Name', { exact: true }).fill(ADA[0]);
  await a.reload(); // as a phone does with what was not looked at for a while
  const sheet = a.getByRole('dialog', { name: 'Connect a calendar' });
  check('the sheet is there again', await sheet.waitFor().then(() => true));
  check('with the address already typed', (await a.locator('.signin input').first().inputValue()) === ADA[0]);
  check('and no welcome over it', (await a.locator('.welcome').count()) === 0);
  await atRest(a);
  await a.getByLabel('Where your calendars are').selectOption({ index: 1 });
  await a.getByLabel('Password', { exact: true }).fill(ADA[1]);
  await a.getByRole('switch', { name: 'Only look, to begin with' }).click();
  await a.getByRole('button', { name: 'Connect', exact: true }).click();
  check('it connects', await says(a, /Connected\. 3 calendars found/));
  await calmPage(a);
  await until(async () => (await stored(a, 'resources')).length === 7);
  await a.reload();
  await sleep(500);
  check('once connected it is not opened again', (await a.locator('.layer').count()) === 0);
  await clear(a);
  await a.keyboard.press('n');
  check('only looking: quick entry says why it cannot add', /None of your calendars can be changed from here/.test(await a.locator('.quick').innerText()));
  await a.getByLabel('Describe it').fill('Lunch tomorrow at 12');
  await a.keyboard.press('Enter');
  await sleep(600);
  const wrote = cloud.seen.filter((r) => r.method === 'PUT' || r.method === 'DELETE').length;
  check('and nothing is sent', wrote === 0, String(wrote));
}, 'none');

part('versions marked on the way', async ({ a, cloud, home, check, has, ics }) => {
  cloud.tricks.weak = true;
  cloud.tricks.alone = true; // so that every event is asked for by itself, where the mark shows
  cloud.tricks.etagOnPut = true;
  cloud.save(home, 'NEW.ics', event({ uid: 'NEW', title: 'Fresh from the server', start: `${ymd(3)}T170000`, end: `${ymd(3)}T180000` }));
  await syncNow(a);
  await edit(a, 'Fresh from the server', { Place: 'Quay 3' });
  await sent(a);
  check('an edit still gets through', /LOCATION:Quay 3/.test(ics(home, 'Fresh from the server')), await line(a));
  await edit(a, 'Fresh from the server', { Place: 'Quay 4' });
  await sent(a);
  check('and the next one, made from what was saved', /LOCATION:Quay 4/.test(ics(home, 'Fresh from the server')), await line(a));
  await remove(a, 'Fresh from the server');
  await sent(a);
  check('and a deletion', !has(home, 'Fresh from the server'), await line(a));
}, 'ada');

part('an error report', async ({ a, cloud, check }) => {
  cloud.tricks.fail.push({ method: 'PROPFIND', times: 1, status: 503 });
  await syncNow(a);
  cloud.people['ada@example.com'].pass = 'changed';
  await syncNow(a);
  await menu(a);
  await a.locator('.syncline button').first().click();
  await atRest(a);
  await a.evaluate(() => { window.__copied = ''; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (x) => void (window.__copied = x) }, configurable: true }); });
  await a.getByRole('button', { name: 'Copy an error report' }).click();
  check('it is copied', await says(a, /Copied/));
  const text = await a.evaluate(() => window.__copied);
  if (process.env.SHOW) console.log(text);
  check('it says how the line did', /sync: signin/.test(text) && /PROPFIND home: 503/.test(text) && /PROPFIND home: 401/.test(text) && /3 iCloud \(1 shared, 1 view only/.test(text), text);
  // The name of a build is made of random letters, which can spell anything.
  check('and nothing about whom or what', !/ada|ben|example|Family|Club|Home|Dentist|Pizza|dddd|1001|localhost/i.test(text.replace(/^Eventide, build [\w-]+$|PROPFIND home|from the home screen/gm, '')), text);
}, 'ada');

/** Something that is over a few seconds from now. */
const inSeconds = (n) => new Date(Date.now() + n * 1000).toISOString().replace(/[-:]|\.\d+/g, '');
const kept = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).length : 0);

/** Signed in, on a phone that says yes to notifications. */
async function ringing(w, cloud, family) {
  // In the morning: the server plans a day and a half ahead, and just after midnight the evening of tomorrow is farther away than that.
  cloud.save(family, 'SWIM.ics', event({ uid: 'SWIM', title: 'Swimming lesson', start: `${ymd(-20)}T090000`, end: `${ymd(-20)}T094500`, more: 'RRULE:FREQ=WEEKLY\r\n' }));
  const ada = await w.phone('ada');
  const a = ada.page;
  await w.post.phone(ada.ctx, a, 'ada');
  await connect(a, ...ADA);
  await calmPage(a);
  await until(async () => (await stored(a, 'resources')).length === 7);
  const text = () => sheet(a, 'Notifications').innerText();
  const settings = async () => {
    await menu(a);
    await a.getByRole('button', { name: /^Notifications/ }).click();
    await sheet(a, 'Notifications').waitFor();
    await atRest(a);
  };
  const on = async () => {
    await a.getByRole('button', { name: 'Turn on notifications' }).click();
    return until(async () => /calendars last read just now/.test(await text()) && /Next: /.test(await text()), 10_000);
  };
  const { post } = w;
  return { ada, a, post, text, settings, on, got: (title, ms) => until(() => post.got.find((m) => m.title === title), ms), shown: (title) => until(async () => (await post.shown(a)).find((x) => x.title === title)), kept: () => kept(join(w.tmp, 'bell')) };
}

part('notifications', async ({ w, check, cloud, family }) => {
  const { ada, a, post, text, got, shown } = await ringing(w, cloud, family);
  check('they are offered once there is something to tell of', await says(a, /Eventide can notify you by itself now/, 12_000));
  await a.locator('.toast button').click();
  await sheet(a, 'Notifications').waitFor();
  await atRest(a);
  check('says what the server keeps for it', /your sign-in to iCloud, the events to come/.test(await text()), await text());
  await a.getByRole('button', { name: 'Turn on notifications' }).click();
  check('one tap turns them on', await says(a, /Notifications are on/));
  check('then the calendars are read', await until(async () => /calendars last read just now/.test(await text())), await text());
  check('and it says what comes next', await until(async () => /Next: Swimming lesson, .*08:45\./.test(await text())), await text());
  await a.getByLabel('Events', { exact: true }).selectOption('30');
  check('a change here reaches the server', await until(async () => /Next: Swimming lesson, .*08:30\./.test(await text())), await text());
  await a.getByRole('button', { name: 'Send a test' }).click();
  check('one to try out arrives', await got('Notifications work'), JSON.stringify(post.got));
  const tried = await shown('Notifications work');
  check('and is shown', /Next up: Swimming lesson, .*08:30\./.test(tried?.body), JSON.stringify(await post.shown(a)));
  await clear(a);

  cloud.save(family, 'NEW.ics', event({ uid: 'NEW', title: 'Dinner at Ola’s', start: `${ymd(6)}T180000`, end: `${ymd(6)}T200000`, more: 'LOCATION:Mill Street 12\r\n' }), '1002');
  const dinner = await got('Dinner at Ola’s', 10_000);
  check('what somebody else adds is told, with what, when and where', /^New\. .*18:00 – 20:00\nMill Street 12\nFamily$/.test(dinner?.body) && dinner.badge === 1, JSON.stringify(post.got));
  check('and is shown', await shown('Dinner at Ola’s'));
  check('it can be tapped', await post.tap(ada.ctx, 'Dinner at Ola’s'));
  await sheet(a, 'Dinner at Ola’s').waitFor({ timeout: 20_000 });
  check('which opens the event, though this phone had not heard of it yet', true);
  check('and it counts as seen', await until(async () => (await a.evaluate(() => window.__badge)) === 0));
  await clear(a);
  await quick(a, 'Lunch in Family tomorrow at 12');
  await sent(a);
  await sleep(3000);
  check('nobody is told of what they did themselves', !post.got.some((m) => m.title === 'Lunch'), JSON.stringify(post.got));

  // The app was closed: it starts with what the notification leads to.
  const to = new URL(dinner.navigate);
  await a.goto(w.url + to.pathname + to.search);
  await sheet(a, 'Dinner at Ola’s').waitFor();
  check('a closed app opens on the event', true);
  check('and the address is a plain one again', (await a.evaluate(() => location.search)) === '');
  await clear(a);
  const heard = [];
  a.on('request', (r) => /api\/bell/.test(r.url()) && heard.push(r.postData()));
  cloud.cards[1001].set('kari.vcf', vcard('Kari Berg', ';value=date:1986-05-17'));
  await menu(a);
  await a.getByRole('button', { name: 'Birthdays from your contacts' }).click();
  check('the server hears of birthdays, which it does not read by itself', await until(() => heard.some((h) => h?.includes('"born":[["Kari Berg’s birthday","1986-05-17"]]')), 12_000), heard.join('\n'));
  await clear(a);
  cloud.remove?.(family, 'NEW.ics');
  await a.goto(`${w.url}/?news`);
  await sheet(a, 'What’s new').waitFor();
  check('or on what is new', true);
  await clear(a);

  await linked(ada);
  const pc = await signInAt(w, 'ada at her desk', PC);
  await subscribe(pc.page, 'webcal://work.example/me.ics');
  await over(pc.page, a);
  check('a link that was added on the computer rings on the phone, too', await until(() => heard.some((h) => h?.includes('work.example/me.ics')), 12_000), heard.at(-1));
}, 'none', { whole: true });

part('alerts that Eventide rings', async ({ w, check, cloud, home, family }) => {
  const { ada, a, post, settings, on, got, shown } = await ringing(w, cloud, family);
  await settings();
  await on();
  await clear(a);
  cloud.save(home, 'SOON.ics', event({ uid: 'SOON', title: 'Bread in the oven', start: `${ymd(0)}T000000`, end: `${ymd(1)}T235900`, more: `BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER;VALUE=DATE-TIME:${inSeconds(7)}\r\nEND:VALARM\r\n` }));
  cloud.save(home, 'CALL.ics', event({ uid: 'CALL', title: 'Status', start: `${ymd(0)}T000000`, end: `${ymd(1)}T235900`, more: `LOCATION:Microsoft Teams Meeting\r\nDESCRIPTION:Join the meeting now<https://teams.microsoft.com/meet/123?p=x>\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER;VALUE=DATE-TIME:${inSeconds(7)}\r\nEND:VALARM\r\n` }));
  check('an alert arrives when it is due', await got('Bread in the oven', 15_000), JSON.stringify(post.got));
  check('and is shown', await shown('Bread in the oven'));
  const call = await shown('Status');
  check('one of a call has a button that leads to it', call?.buttons?.join() === 'Join the call' && (await post.tap(ada.ctx, 'Status', true)) === 'https://teams.microsoft.com/meet/123?p=x', JSON.stringify(call));
  await post.tap(ada.ctx, 'Bread in the oven');
  await sheet(a, 'Bread in the oven').waitFor({ timeout: 20_000 });
  await atRest(a);
  await a.getByRole('button', { name: 'In 5 min' }).click();
  check('a tap opens its event, where it can be put off', await says(a, /You will hear of it again at \d\d:\d\d/));
  await clear(a);

  await open(a, 'Dentist');
  check('an event says when it will ring', /15 min before, as usual/.test(await sheet(a, 'Dentist').innerText()), await sheet(a, 'Dentist').innerText());
  await sheet(a, 'Dentist').getByRole('button', { name: 'Edit' }).click();
  const form = a.locator('.layer.editor');
  await form.waitFor();
  await atRest(a);
  await form.getByRole('button', { name: /^Remove.*as usual/ }).click();
  await form.getByRole('button', { name: 'Save' }).click();
  const dentist = () => [...home.files.values()].find((f) => /SUMMARY:Dentist/.test(f.ics)).ics;
  check('and can be told to be quiet, the way Apple writes it', await until(() => /ACTION:NONE\r\nTRIGGER;VALUE=DATE-TIME:19760401T005545Z/.test(dentist())), dentist());
  await clear(a);
  await open(a, 'Dentist');
  check('which it then says', /No alert/.test(await sheet(a, 'Dentist').innerText()), await sheet(a, 'Dentist').innerText());
}, 'none', { whole: true });

part('no more notifications', async ({ w, check, cloud, family }) => {
  const { a, post, text, settings, on, kept } = await ringing(w, cloud, family);
  // What Cloudflare keeps cannot be counted from outside.
  const empty = () => !!process.env.WORKER || until(() => kept() === 0);
  await settings();
  await on();
  if (!process.env.WORKER) check('the server has its copy', kept() > 0, String(kept()));
  await a.getByLabel('Notifications on this device').click();
  await a.getByRole('button', { name: 'Turn on notifications' }).waitFor();
  check('turned off, the server keeps nothing', await empty(), String(kept()));
  cloud.save(family, 'LATE.ics', event({ uid: 'LATE', title: 'Too late', start: `${ymd(6)}T180000`, end: `${ymd(6)}T200000` }), '1002');
  await sleep(3000);
  check('and nothing arrives any more', !post.got.length, JSON.stringify(post.got));
  check('they can be turned on again', await on(), await text());
  await menu(a);
  await a.locator('.syncline button').first().click();
  await a.getByRole('button', { name: 'Sign out' }).click();
  await a.getByRole('button', { name: 'Yes, sign out' }).click();
  await until(async () => (await stored(a, 'resources')).length === 0);
  check('signing out empties it as well', await empty(), String(kept()));
}, 'none', { whole: true });

part('a phone that does not allow notifications', async ({ w, check }) => {
  const ada = await w.phone('ada');
  const a = ada.page;
  await a.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => window.__said ?? 'default' }));
  await w.post.phone(ada.ctx, a, 'ada', { allow: false });
  await a.addInitScript(() => (Notification.requestPermission = async () => (window.__said = 'denied')));
  await a.reload();
  await connect(a, ...ADA);
  await calmPage(a);
  await menu(a);
  await a.getByRole('button', { name: /^Notifications/ }).click();
  await atRest(a);
  await a.getByRole('button', { name: 'Turn on notifications' }).click();
  check('it says where they can be allowed', await until(async () => /switched off for this page/.test(await sheet(a, 'Notifications').innerText())), await sheet(a, 'Notifications').innerText());
  check('and there is nothing to press in vain', (await a.getByRole('button', { name: 'Turn on notifications' }).count()) === 0);
}, 'none', { whole: true });

await runAll(parts, { only: process.argv.slice(2) });
