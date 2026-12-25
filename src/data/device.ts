/** What kind of device this is, as far as it says. */
import type { Mate } from '../core/bag.ts';
import { tr } from '../core/words.ts';

export const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** An iPhone or an iPad. The latter says that it is a Mac, but no Mac can be touched. */
export const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** For the others that take part: "iphone", or "iphone web" where it is only a page in a browser. */
export function kind(): string {
  const ua = navigator.userAgent;
  // An iPad says that it is a Mac, but no Mac can be touched.
  const what = /iPhone|iPod/.test(ua) ? 'iphone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ipad' : /Android/.test(ua) ? 'android' : /Windows/.test(ua) ? 'windows' : /Macintosh/.test(ua) ? 'mac' : /Linux|CrOS/.test(ua) ? 'linux' : 'other';
  return standalone() ? what : `${what} web`;
}

/** "iPhone", or "iPhone, in the browser": there, the app and the browser do not know of each other. On a computer it makes no difference. */
export function called({ n }: Mate): string {
  const [what, web] = n.split(' ');
  const name = { iphone: 'iPhone', ipad: 'iPad', android: 'Android', windows: tr`Windows PC`, mac: 'Mac', linux: 'Linux' }[what] ?? tr`Another device`;
  return web && /iphone|ipad|android/.test(what) ? tr`${name}, in the browser` : name;
}
