import { render } from 'preact';
import './styles/app.css';
import { App } from './App.tsx';
import { offer, start as listen } from './data/bell.ts';
import { ready, start as connect } from './data/icloud.ts';
import { boot } from './data/library.ts';
import { readLink } from './core/notify.ts';
import { tr } from './core/words.ts';
import { layers, PREVIEW, push, say, settings } from './state.ts';
import { watchSafeArea } from './ui/hooks.ts';
import { keepPlace } from './ui/hot.ts';
import { watchKeys, watchViewport } from './ui/keyboard.ts';
import { watchTextSize } from './ui/textsize.ts';
import { arrive } from './views/arrive.ts';
import { keepFirst, reveal } from './views/first.ts';
import { resume } from './views/Connect.tsx';

async function start() {
  watchTextSize();
  await boot(__PREVIEW__ ? undefined : ready);
  watchSafeArea();
  watchViewport();
  watchKeys();
  render(<App />, document.getElementById('app')!);
  shortcut();
  resume();
  if (__PREVIEW__) keepPlace();
  if (!__PREVIEW__) {
    reveal();
    keepFirst();
    void connect();
    listen();
    offer(() => {
      if (layers.peek().length) return false;
      say(tr`Eventide can notify you by itself now`, { label: tr`Have a look`, run: () => push({ kind: 'notify' }) }, 15_000);
      return true;
    });
  }
  if (!PREVIEW && import.meta.env.PROD && 'serviceWorker' in navigator) stayFresh(navigator.serviceWorker);
}
/** The app opens from the copy on the device. A newer version arrives behind it and is there the next time, or at once if asked. */
function stayFresh(sw: ServiceWorkerContainer) {
  let had = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    if (had) say(tr`There is a new version of Eventide`, { label: tr`Use it`, run: () => location.reload() }, 12_000);
    had = true;
  });
  // A tap on a notification, with the app already open.
  sw.addEventListener('message', (e: MessageEvent<{ open?: string }>) => void (e.data?.open !== undefined && arrive(e.data.open)));
  let looked = Date.now();
  void sw.register('/sw.js').then((r) =>
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - looked < 3_600_000) return;
      looked = Date.now();
      void r.update().catch(() => undefined);
    }),
  ).catch(() => undefined);
}
/** The icon's own menu (hold it) opens "/?new" or "/?search". `?new=Lunch tomorrow at 1` starts with that text. A notification says what it is about. */
function shortcut() {
  const q = new URLSearchParams(location.search);
  if (PREVIEW || !settings.peek().welcomed) return;
  if (q.has('new')) push({ kind: 'quick', text: q.get('new')!.slice(0, 300) || undefined });
  else if (q.has('search')) push({ kind: 'search', text: q.get('search')!.slice(0, 100) || undefined });
  else if (readLink(location.search)) void arrive(location.search);
  else return;
  history.replaceState(null, '', '/');
}
void start();
