import { render } from 'preact';
import './styles/app.css';
import { App } from './App.tsx';
import { offer, start as listen } from './data/bell.ts';
import { ready, start as connect } from './data/icloud.ts';
import { boot } from './data/library.ts';
import { readLink } from './core/notify.ts';
import { tr } from './core/words.ts';
import { layers, PREVIEW, push, say, settings } from './state.ts';
import { watchHits } from './ui/beside.ts';
import { watchBars, watchSafeArea } from './ui/hooks.ts';
import { keepPlace } from './ui/hot.ts';
import { watchInstall } from './ui/install.ts';
import { watchKeys, watchViewport } from './ui/keyboard.ts';
import { watchTextSize } from './ui/textsize.ts';
import { resumeSpot, stayFresh } from './ui/fresh.ts';
import { arrive } from './views/arrive.ts';
import { keepFirst, reveal } from './views/first.ts';
import { resume } from './views/Connect.tsx';
import { offerFiles } from './views/Files.tsx';
import { watchTab } from './views/tab.ts';

watchInstall();

async function start() {
  watchTextSize();
  await boot(__PREVIEW__ ? undefined : ready);
  watchSafeArea();
  watchBars();
  watchViewport();
  watchKeys();
  watchHits();
  if (!__PREVIEW__) resumeSpot();
  render(<App />, document.getElementById('app')!);
  const { href, search } = location;
  if (shortcut(search)) history.replaceState(null, '', '/');
  if (!PREVIEW) launches(href);
  resume();
  if (__PREVIEW__) keepPlace();
  if (!__PREVIEW__) {
    reveal();
    keepFirst();
    watchTab();
    void connect();
    listen();
    offer(() => {
      if (layers.peek().length) return false;
      say(tr`Eventide can notify you by itself now`, { label: tr`Have a look`, run: () => push({ kind: 'notify' }) }, 15_000);
      return true;
    });
  }
  if (!PREVIEW && import.meta.env.PROD && 'serviceWorker' in navigator) {
    const sw = navigator.serviceWorker;
    stayFresh(sw);
    // A tap on a notification, with the app already open.
    sw.addEventListener('message', (e: MessageEvent<{ open?: string }>) => void (e.data?.open !== undefined && arrive(e.data.open)));
  }
}
/**
 * The icon's own menu (hold it, or right-click it) opens "/?new" or "/?search". `?new=Lunch tomorrow at 1` starts with that text.
 * `?subscribe` has a link to a calendar that was clicked somewhere, and a notification says what it is about.
 */
function shortcut(search: string): boolean {
  const q = new URLSearchParams(search);
  if (PREVIEW || !settings.peek().welcomed) return false;
  if (q.has('new')) push({ kind: 'quick', text: q.get('new')!.slice(0, 300) || undefined });
  else if (q.has('search')) push({ kind: 'search', text: q.get('search')!.slice(0, 100) || undefined });
  else if (q.has('subscribe')) {
    layers.value = layers.value.filter((l) => l.kind !== 'connect');
    push({ kind: 'connect', link: q.get('subscribe')!.slice(0, 2000) });
  }
  else if (readLink(search)) void arrive(search);
  else return false;
  return true;
}
interface Launch {
  targetURL?: string;
  files?: { getFile: () => Promise<File> }[];
}
/** On a computer: a file opened with the app, or something from its icon's menu while it is open already. What is being written stays open. */
function launches(first: string): void {
  const queue = (window as unknown as { launchQueue?: { setConsumer: (f: (p: Launch) => void) => void } }).launchQueue;
  const until = Date.now() + 4000;
  queue?.setConsumer(({ targetURL, files }) => {
    if (files?.length) return void Promise.all(files.map((f) => f.getFile())).then(offerFiles);
    // The first time it tells what `shortcut` has seen to already.
    if (targetURL && (targetURL !== first || Date.now() > until)) shortcut(new URL(targetURL).search);
  });
}
void start();
