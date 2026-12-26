import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { SECURITY } from './server/headers.ts';
import { NB } from './src/core/nb.ts';

/** What an iPhone shows until the app is there: a picture for each size of screen, light and dark. scripts/launch.mjs draws them. */
const launch = () =>
  readdirSync('public/launch').sort().map((f) => {
    const [, w, h, dpr, dark] = /^(\d+)x(\d+)-(\d)x(-dark)?\.png$/.exec(f)!;
    return { media: `(prefers-color-scheme: ${dark ? 'dark' : 'light'}) and (device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait)`, href: `/launch/${f}` };
  });

/** The manifest for whoever has the app in Norwegian: its words are in the menu of the icon on a computer. */
const inNorwegian = (manifest: string) => {
  const m = JSON.parse(manifest) as { shortcuts: { name: string }[] };
  return JSON.stringify({ ...m, lang: 'nb', description: 'En kalender som beveger seg som vann.', shortcuts: m.shortcuts.map((x) => ({ ...x, name: NB[x.name] })) }, null, 2);
};

/**
 * Emits sw.js with the exact list of files in this build, and the headers Cloudflare should send.
 * The app always opens from its own copy: at once, also on a line that never answers. The browser fetches a changed sw.js,
 * and with it the whole new version, behind the scenes.
 */
function shell(): Plugin {
  return {
    name: 'eventide-shell',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (_, { bundle }) => [
        // The letters are there with the first picture, not a moment after it.
        ...Object.keys(bundle ?? {}).filter((f) => /familjen-grotesk-latin-wght/.test(f)).map((f) => ({ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: true, href: `/${f}` }, injectTo: 'head' as const })),
        ...launch().map((attrs) => ({ tag: 'link', attrs: { rel: 'apple-touch-startup-image', ...attrs }, injectTo: 'head' as const })),
      ],
    },
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map')).sort();
      // The names of the built files carry their contents; the page itself and the icons do not.
      const hash = createHash('sha256').update(files.join()).update(readFileSync('index.html'));
      for (const f of readdirSync('public').sort()) if (f !== 'launch') hash.update(f).update(readFileSync(`public/${f}`));
      const norwegian = inNorwegian(readFileSync('public/manifest.webmanifest', 'utf8'));
      hash.update(norwegian);
      this.emitFile({ type: 'asset', fileName: 'manifest.nb.webmanifest', source: norwegian });
      const version = hash.digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `const V='eventide-${version}';const FILES=${JSON.stringify(['/', ...files.filter((f) => f !== 'index.html').map((f) => '/' + f), '/manifest.webmanifest', '/manifest.nb.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/first.js'])};
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('eventide-')&&n!==V).map(n=>caches.delete(n)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
const page=e.request.mode==='navigate';
if(page&&u.pathname!=='/'){e.respondWith(fetch(e.request).catch(()=>caches.match('/')));return}
e.respondWith(caches.match(page?'/':e.request).then(h=>h||fetch(e.request)))});
self.addEventListener('push',e=>{let m={};try{m=e.data.json()}catch{}const n=m.notification||{};
e.waitUntil(Promise.all([self.registration.showNotification(n.title||'Eventide',{body:n.body||'',lang:n.lang,tag:n.tag,icon:'/icon-192.png',data:n.navigate||'/',...(m.call&&{actions:[{action:m.call.to,title:m.call.say}]})}),
m.app_badge===undefined||!navigator.setAppBadge?0:navigator.setAppBadge(Number(m.app_badge)).catch(()=>0)]))});
self.addEventListener('notificationclick',e=>{e.notification.close();if(e.action){e.waitUntil(self.clients.openWindow(e.action));return}const to=new URL(e.notification.data||'/',location.origin);
e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(w=>{const c=w.find(x=>x.visibilityState==='visible')||w[0];
if(!c)return self.clients.openWindow(to.href);c.postMessage({open:to.search});return c.focus()}))});
`,
      });
      const all = Object.entries(SECURITY).map(([k, v]) => `  ${k}: ${v}`).join('\n');
      this.emitFile({ type: 'asset', fileName: '_headers', source: `/*\n${all}\n\n/assets/*\n  cache-control: public, max-age=31536000, immutable\n` });
    },
  };
}

/** The preview is one page inside another site: no icons, no manifest, and a few words that say what it is. */
function onePage(): Plugin {
  return {
    name: 'eventide-one-page',
    transformIndexHtml: (html) =>
      html
        .replace(/<link rel="(manifest|apple-touch-icon|icon)"[^>]*>\n/g, '')
        .replace(/<meta name="(apple-mobile-web-app|mobile-web-app)[^>]*>\n/g, '')
        .replace(/<first-moment[^]*?<\/first-moment>\n|<script src="\/first.js"><\/script>\n/g, '')
        .replace('<title>Eventide</title>', '<title>Eventide calendar</title>\n<meta name="claude:search" content="Eventide, a calendar app where each day is a wave: days, week, month and year views, weather, natural-language entry, search and themes. This page is the preview with a sample household; it can also open an exported .ics calendar file. The installable version syncs both ways with iCloud calendars, shared ones included.">'),
    // A browser changes the first of these inside a page, though not in a script of its own. The second looks like a broken file.
    writeBundle(_, bundle) {
      for (const f of Object.values(bundle)) if (f.type === 'asset' && /[\u0000\ufffd]/.test(String(f.source))) this.error(`${f.fileName} has a raw U+0000 or U+FFFD in it: write it as an escape in a pattern, not in a string`);
    },
  };
}

export default defineConfig(({ mode }) => {
  if (mode === 'server') return { publicDir: false, ssr: { noExternal: true }, build: { ssr: 'server/node.ts', outDir: 'dist-server', target: 'node20', emptyOutDir: true } };
  const preview = mode === 'preview';
  return {
    plugins: preview ? [onePage(), viteSingleFile()] : [shell()],
    define: { __PREVIEW__: JSON.stringify(preview) },
    publicDir: preview ? false : 'public',
    build: {
      target: ['safari17.5', 'chrome123', 'firefox128'],
      outDir: preview ? 'dist-preview' : 'dist',
      emptyOutDir: true,
      assetsInlineLimit: preview ? 100_000_000 : 0,
      sourcemap: false,
    },
    server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
    test: { include: ['test/**/*.test.ts'] },
  };
});
