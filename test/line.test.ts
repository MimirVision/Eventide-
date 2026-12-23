import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The line to our own server, on a phone that sleeps and wakes. */
type Dav = typeof import('../src/data/dav.ts');
let dav: Dav;
let page: EventTarget & { visibilityState: string };
let net: { onLine: boolean };
let asked: string[];
/** What happens to each request in turn; the last one is for all that follow. */
let plan: ((signal: AbortSignal) => Promise<Response>)[];

const answer = (status = 200, body: unknown = { user: null }) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const lost = async () => Promise.reject(new TypeError('Load failed'));
const hang = (signal: AbortSignal) => new Promise<Response>((_, no) => signal.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))));
const wake = () => page.dispatchEvent(new Event('visibilitychange'));
const put = { method: 'POST', body: 'x', headers: { 'x-dav-method': 'PUT' } };
/** Lets time pass until it is settled, and says how long that took. */
async function result(p: Promise<unknown>): Promise<{ said: string; s: number }> {
  const t = Date.now();
  let said = '';
  p.then((r) => (said = String((r as Response).status ?? 'ok')), (e) => (said = e.message));
  while (!said && Date.now() - t < 200_000) await vi.advanceTimersByTimeAsync(100);
  return { said, s: Math.round((Date.now() - t) / 1000) };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  net = { onLine: true };
  asked = [];
  vi.stubGlobal('document', page);
  vi.stubGlobal('addEventListener', () => undefined);
  vi.stubGlobal('navigator', net);
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    asked.push(url.slice(5));
    return (plan.length > 1 ? plan.shift()! : plan[0])(init.signal!);
  });
  dav = await import('../src/data/dav.ts');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the line to the server', () => {
  it('is tried with a small question first, and only once while it holds', async () => {
    plan = [answer()];
    await dav.api('login');
    await dav.api('dav', put);
    expect(asked).toEqual(['me', 'login', 'dav']);
    wake();
    await Promise.all([dav.api('dav'), dav.api('dav'), dav.api('dav')]);
    expect(asked.slice(3)).toEqual(['me', 'dav', 'dav', 'dav']);
  });
  it('is found again within seconds when it died in the phone\'s sleep', async () => {
    plan = [hang, answer()];
    expect(await result(dav.api('login'))).toEqual({ said: '200', s: expect.closeTo(4, -0.5) });
    expect(asked).toEqual(['me', 'me', 'login']);
  });
  it('a request that is cut off is made again, an edit is not', async () => {
    plan = [answer(), lost, answer()];
    expect((await result(dav.api('login'))).said).toBe('200');
    expect(asked).toEqual(['me', 'login', 'me', 'login']);
    plan = [lost, answer()];
    expect((await result(dav.api('dav', put))).said).toMatch(/could not be reached/);
    expect(asked.slice(4)).toEqual(['dav']);
  });
  it('one that takes too long is not, unless the phone slept in the middle', async () => {
    plan = [answer(), hang];
    expect(await result(dav.api('login'))).toEqual({ said: expect.stringMatching(/took too long/), s: 40 });
    expect(asked).toEqual(['me', 'login']);
    plan = [answer(), hang, answer()];
    const p = dav.api('login');
    await vi.advanceTimersByTimeAsync(5000);
    wake();
    expect((await result(p)).said).toBe('200');
  });
  it('says what is wrong', async () => {
    plan = [lost];
    expect(await result(dav.api('login'))).toEqual({ said: expect.stringMatching(/could not be reached/), s: 2 });
    plan = [hang];
    const slow = await result(dav.api('login'));
    expect(slow.said).toMatch(/took too long/);
    expect(slow.s).toBeLessThan(35);
    net.onLine = false;
    plan = [lost];
    expect((await result(dav.api('login'))).said).toMatch(/not connected to the internet/);
    net.onLine = true;
    plan = [answer(500, { error: 'setup', message: 'The server has no SESSION_SECRET.' })];
    asked = [];
    expect((await result(dav.api('login'))).said).toBe('The server has no SESSION_SECRET.');
    expect(asked).toEqual(['me']);
    plan = [async () => new Response('<h1>Sorry</h1>', { status: 503, headers: { 'content-type': 'text/html' } })];
    expect((await result(dav.api('login'))).said).toMatch(/Something other than your Eventide server.*503/);
    plan = [async () => Object.defineProperty(new Response(''), 'type', { value: 'opaqueredirect' })];
    expect((await result(dav.api('login'))).said).toMatch(/Cloudflare Access/);
  });
  it('is let go of at once when someone signs out, and is there for the goodbye', async () => {
    plan = [hang];
    const p = result(dav.api('dav'));
    await vi.advanceTimersByTimeAsync(0);
    plan = [answer()];
    dav.stop();
    const bye = result(dav.api('logout'));
    expect((await p).said).toMatch(/could not be reached/);
    expect((await bye).said).toBe('200');
    expect(asked).toEqual(['me', 'me', 'logout']);
  });
  it('wastes no time on its way to the background', async () => {
    page.visibilityState = 'hidden';
    plan = [answer()];
    await dav.api('dav', put);
    expect(asked).toEqual(['dav']);
  });
});
