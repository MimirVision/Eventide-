/** What somebody needs to know who has to find out why the connection fails. Written to be passed on: nothing in it is private. */
import { langOf } from '../core/words.ts';
import { locale, mode, settings, store } from '../state.ts';
import { account, behind, house, links, stuck, sync } from './account.ts';
import { known, possible } from './bag.ts';
import { able, mine, standing } from './bell.ts';
import { trodden } from './trail.ts';

const clock = (t: number) => new Date(t).toLocaleTimeString('en-GB');
const count = (n: number, what: string) => `${n} ${what}`;

export async function report(): Promise<string> {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const s = sync.value;
  const cals = store.calendars.value;
  const of = (source: string) => cals.filter((c) => c.source === source);
  const cloud = of('icloud');
  const space = await navigator.storage?.estimate?.().catch(() => undefined);
  const kept = await navigator.storage?.persisted?.().catch(() => undefined);
  const events = store.resources();
  const built = [...document.querySelectorAll<HTMLScriptElement>('script[src]')].map((x) => /index-([\w-]+)\.js/.exec(x.src)?.[1]).find(Boolean) ?? 'dev';
  return [
    `Eventide, build ${built}`,
    `${d.toLocaleDateString('sv')} ${clock(+d)} ${off < 0 ? '-' : '+'}${String(Math.floor(Math.abs(off) / 60)).padStart(2, '0')}:${String(Math.abs(off) % 60).padStart(2, '0')}`,
    navigator.userAgent,
    `${matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone ? 'from the home screen' : 'in a browser'}, ${innerWidth}×${innerHeight}, ${navigator.onLine ? 'online' : 'offline'}, device in ${locale.value.tag}, app in ${settings.value.lang ?? langOf(locale.value.tag)}`,
    `server: ${house.value ? `answered ${clock(house.value.at)}${house.value.open ? ', open to every account' : ''}` : 'has not answered yet'}`,
    `account: ${account.value ? `signed in ${new Date(account.value.since).toLocaleDateString('sv')}${account.value.server ? ', not at Apple' : ''}` : 'none'} (${mode.value})`,
    `sync: ${s.phase}, last ${s.last ? clock(s.last) : 'never'}, ${count(s.waiting, 'waiting')}, ${count(stuck.value.length, 'turned down')}`,
    `along: ${possible.value ? `${known.value.on ? 'on' : 'off'}${known.value.id && !known.value.met ? ', not all of it heard yet' : ''}, ${count(Object.values(known.value.has).filter((x) => x.v !== null).length, 'things')}, version ${known.value.since}, ${count(known.value.gone.length, 'to be removed')}, with ${known.value.with?.map((d) => `${d.n} ${d.me ? '(this one)' : `${Math.round((+d - d.at) / 60_000)} min ago`}`).join(' and ') || 'nobody known'}${behind.value ? `, trouble: ${behind.value}` : ''}` : 'not possible'}`,
    `notifications: ${mine.value.on ? 'on' : 'off'} (${able.value}, permission ${typeof Notification === 'undefined' ? 'unknown' : Notification.permission}${house.value?.bell ? ', the server can' : ''})${standing.value ? `, calendars read there ${standing.value.checked ? clock(standing.value.checked) : 'not yet'}${standing.value.trouble ? `, trouble: ${standing.value.trouble}` : ''}` : ''}`,
    `calendars: ${count(cloud.length, 'iCloud')} (${count(cloud.filter((c) => c.shared).length, 'shared')}, ${count(cloud.filter((c) => c.readOnly && !c.locked).length, 'view only')}, ${count(cloud.filter((c) => c.locked).length, 'only looked at')}), ${count(of('feed').length, 'links')} (${count(Object.values(links.value).filter((l) => l.mute).length, 'silent')}), ${count(of('local').length, 'from files')}; ${count(events.length, 'events')}`,
    `storage: ${space?.usage === undefined ? '?' : `${(space.usage / 1e6).toFixed(1)} MB`}${kept === undefined ? '' : kept ? ', kept' : ', may be cleared'}`,
    '',
    ...trodden().map((x) => `${clock(x.at)} ${x.what}`),
  ].join('\n');
}
