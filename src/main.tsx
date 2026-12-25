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
import { watchSafeArea } from './ui/hooks.ts';
import { keepPlace } from './ui/hot.ts';
import { watchKeys, watchViewport } from './ui/keyboard.ts';
import { watchTextSize } from './ui/textsize.ts';
import { resumeSpot, stayFresh } from './ui/fresh.ts';
import { arrive } from './views/arrive.ts';
import { keepFirst, reveal } from './views/first.ts';
import { resume } from './views/Connect.tsx';

async function start() {
  watchTextSize();
  await boot(__PREVIEW__ ? undefined : ready);
  watchSafeArea();
  watchViewport();
  watchKeys();
  watchHits();
  if (!__PREVIEW__) resumeSpot();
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
  if (!PREVIEW && import.meta.env.PROD && 'serviceWorker' in navigator) {
    const sw = navigator.serviceWorker;
    stayFresh(sw);
    // A tap on a notification, with the app already open.
    sw.addEventListener('message', (e: MessageEvent<{ open?: string }>) => void (e.data?.open !== undefined && arrive(e.data.open)));
  }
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
