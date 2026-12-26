/** Stands in for Apple's push service and for the part of the phone that belongs to it: takes in what the server sends, checks how it is signed, and hands it to the app. */
import { createServer } from 'node:http';
import { device } from '../device.ts';

const bytes = (s) => new Uint8Array(Buffer.from(s, 'base64url'));

export async function postOffice(port) {
  const url = `http://localhost:${port}`;
  const boxes = new Map();
  const office = { url, got: [], status: 201, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }) };
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const c of req) parts.push(c);
    const box = boxes.get(req.url.slice(1));
    if (!box || box.closed) return void res.writeHead(410).end();
    if (office.status >= 300) return void res.writeHead(office.status).end();
    // Signed with the key that the app was shown when it signed up, and for this address.
    const [, t, k] = /^vapid t=([\w.-]+), ?k=([\w-]+)$/.exec(req.headers.authorization ?? '') ?? [];
    const [head, claims, mark] = (t ?? '..').split('.');
    const key = k === box.key && (await crypto.subtle.importKey('raw', bytes(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']));
    const fine = key && (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(mark), new TextEncoder().encode(`${head}.${claims}`))) && JSON.parse(Buffer.from(claims, 'base64url')).aud === url;
    if (!fine) return void res.writeHead(403).end();
    const text = await box.open(new Uint8Array(Buffer.concat(parts)));
    const m = JSON.parse(text);
    office.got.push({ to: box.name, title: m.notification.title, body: m.notification.body, navigate: m.notification.navigate, badge: m.app_badge });
    res.writeHead(201).end();
    await box.hand?.(text);
  });
  await new Promise((ok) => server.listen(port, ok));

  let n = 0;
  /** Gives a page a place to receive in. What the browser asks for is done here, and everything after that by the app. */
  office.phone = async (ctx, page, name, { allow = true } = {}) => {
    const origin = new URL(page.url()).origin;
    if (allow) await ctx.grantPermissions(['notifications'], { origin });
    await ctx.exposeBinding('__subscribe', async (_, key) => {
      const id = `${name}-${++n}`;
      const { box, open } = await device(`${url}/${id}`);
      boxes.set(id, { name, key, open, hand: null });
      return box;
    });
    await ctx.exposeBinding('__unsubscribe', (_, endpoint) => void (boxes.get(endpoint.split('/').pop()).closed = true));
    const own = () => {
      const KEY = 'test.subscription';
      const make = ({ endpoint, p256dh, auth, key }) => ({
        endpoint, options: { applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer },
        toJSON: () => ({ endpoint, keys: { p256dh, auth } }),
        unsubscribe: async () => { localStorage.removeItem(KEY); await window.__unsubscribe(endpoint); return true; },
      });
      const has = () => JSON.parse(localStorage.getItem(KEY) ?? 'null');
      PushManager.prototype.getSubscription = async () => has() && make(has());
      PushManager.prototype.subscribe = async ({ userVisibleOnly, applicationServerKey: k }) => {
        if (!userVisibleOnly || Notification.permission !== 'granted') throw new DOMException('no', 'NotAllowedError');
        const key = btoa(String.fromCharCode(...new Uint8Array(k))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        localStorage.setItem(KEY, JSON.stringify({ ...(await window.__subscribe(key)), key }));
        return make(has());
      };
      // The number on the icon, which a browser in a window does not have.
      Navigator.prototype.setAppBadge = async (x) => void (window.__badge = x);
      Navigator.prototype.clearAppBadge = async () => void (window.__badge = 0);
    };
    await ctx.addInitScript(own);
    await page.evaluate(own);
    // From here on, what arrives goes to the service worker, as in a browser.
    const cdp = await ctx.newCDPSession(page);
    let registration;
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => (registration = registrations.find((r) => !r.isDeleted && r.scopeURL.startsWith(origin))?.registrationId ?? registration));
    await cdp.send('ServiceWorker.enable');
    office.hand = async (data) => registration && cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: registration, data });
    for (const b of boxes.values()) if (b.name === name) b.hand = office.hand;
    const { set } = boxes;
    boxes.set = (id, b) => set.call(boxes, id, b.name === name ? { ...b, hand: office.hand } : b);
  };
  /** What the phone shows at the moment. */
  office.shown = (page) => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((x) => ({ title: x.title, body: x.body, to: x.data, buttons: x.actions?.map((a) => a.title) })));
  /** A tap on the notification with that title, or on its button. Says what window that opened. */
  office.tap = async (ctx, title, button = false) => {
    const [sw] = ctx.serviceWorkers();
    return sw.evaluate(async ([t, button]) => {
      const n = (await self.registration.getNotifications()).find((x) => x.title === t);
      if (!n) return false;
      // Only a real tap may bring a window to the front.
      Client.prototype.focus = async function () { return this; };
      let to = true;
      Clients.prototype.openWindow = async (url) => void (to = url);
      self.dispatchEvent(new NotificationEvent('notificationclick', { notification: n, action: button ? n.actions[0].action : '' }));
      return to;
    }, [title, button]);
  };
  return office;
}
