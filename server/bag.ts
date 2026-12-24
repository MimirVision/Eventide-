/**
 * What goes along with an account from device to device: the choices made in the app, the links to other calendars, and the
 * calendars that are only in Eventide. Everything is sealed with SESSION_SECRET.
 *
 * It knows nothing of what the things mean. Each has a version, and only who knows the latest one may change it: two devices that
 * have changed the same thing work it out themselves (src/core/bag.ts, src/data/bag.ts). What was taken out leaves a note, so
 * that every device hears of it.
 */
import { said, type Heard, type Mate, type Say, type Thing } from '../src/core/bag.ts';
import { pack, unpack, type Box } from './box.ts';
import { b64, Problem, secretOf, type Env } from './common.ts';

type Page = Map<string, Omit<Thing, 'k'>>;
interface Cover {
  /** Another one after it was emptied, so that nobody goes by the versions from before. */
  id: string;
  seq: number;
  /** Turned off, it stays empty until somebody turns it on again. */
  on: boolean;
  /** The latest version on each page: one for the choices, and one for the events of each calendar. */
  pages: Record<string, number>;
  /** How much room each of them takes. */
  sizes: Record<string, number>;
  /** The passwords that the calendar server has accepted, by a mark that does not give them away, and when. */
  good: Record<string, number>;
  /** The day it was last in use. */
  used: number;
  /** The devices that take part, by the numbers they have made up. */
  with?: Record<string, Mate>;
}

const DAY = 86_400_000;
/** Nobody has used it for so long: it is thrown away. The cookie does not last longer, either. */
const KEEP = 400 * DAY;
/** How much fits under one name at Cloudflare, with a little to spare. */
const PAGE = 1_900_000;
const ALL = 12_000_000;
/** So much in one answer. The rest comes when it is asked for. */
const ANSWER = 900_000;
/** A device that has not been here for so long is not named any more. */
const AWAY = 60 * DAY;
/** The page for everything that is no event. */
const FRONT = 'things';

const newId = () => b64(crypto.getRandomValues(new Uint8Array(12)));
const there = (x: Omit<Thing, 'k'> | undefined) => !!x && x.v !== null;
/** The page a thing is on, or null for what nobody would call a thing. */
function pageOf(k: unknown): string | null {
  if (typeof k !== 'string' || k.length > 1200) return null;
  if (/^(?:set|link|cal):[\w-]{1,80}$/.test(k) || k === 'born') return FRONT;
  return /^\/((?:own|file)-[\w-]{1,60})\/[^/]+$/.exec(k)?.[1] ?? null;
}

export class Bag {
  private box: Box;
  private env: Env;
  private clock: () => number;
  private cover: Cover | null | undefined;
  private pages = new Map<string, Page>();
  private turn: Promise<unknown> = Promise.resolve();

  constructor(box: Box, env: Env, clock: () => number = Date.now) {
    this.box = box;
    this.env = env;
    this.clock = clock;
  }

  private about = (key: string) => `eventide-bag-1 ${key}`;
  private async open(): Promise<Cover | null> {
    if (this.cover !== undefined) return this.cover;
    secretOf(this.env); // without any secret nothing is thrown away
    const sealed = await this.box.get('cover');
    const c = sealed && (await unpack<Cover>(sealed, this.about('cover'), this.env));
    if (c === null) await this.box.empty();
    return (this.cover = c ?? null);
  }
  private async page(name: string): Promise<Page> {
    let p = this.pages.get(name);
    if (!p) {
      const sealed = await this.box.get(`page.${name}`);
      p = new Map(((sealed && (await unpack<Thing[]>(sealed, this.about(name), this.env))) || []).map(({ k, ...x }) => [k, x]));
      this.pages.set(name, p);
    }
    return p;
  }

  /** One after the other, even if two devices ask at the same moment. `pass` is the mark of the password, `proven` that the calendar server has just accepted it. */
  answer(pass: string, proven: boolean, body: string): Promise<Heard | null> {
    const mine = this.turn.then(() => this.hear(pass, proven, body)).catch((e) => {
      // Whatever was changed on the way was not written down.
      this.cover = undefined;
      this.pages.clear();
      throw e;
    });
    this.turn = mine.catch(() => undefined);
    return mine;
  }

  /** Null: first somebody has to ask the calendar server whether the password is still good. */
  private async hear(pass: string, proven: boolean, body: string): Promise<Heard | null> {
    const now = this.clock();
    let say: Say;
    try {
      say = JSON.parse(body) as Say;
      if (!say || typeof say !== 'object') throw 0;
    } catch {
      throw new Problem(400, 'form', 'That request could not be read.');
    }
    const was = await this.open();
    if (!proven && !(now - (was?.good[pass] ?? 0) < DAY)) return null;
    let c: Cover = was ?? { id: newId(), seq: 0, on: true, pages: {}, sizes: {}, good: {}, used: 0 };
    let write = !was || proven;
    if (proven) c.good = Object.fromEntries([...Object.entries(c.good).filter(([k]) => k !== pass), [pass, now] as const].slice(-20));
    if (typeof say.on === 'boolean' && say.on !== c.on) {
      await this.box.empty();
      this.pages.clear();
      c = { ...c, id: newId(), on: say.on, seq: 0, pages: {}, sizes: {}, used: 0, with: {} };
      write = true;
    }
    if (typeof say.bye === 'string' && c.with?.[say.bye]) {
      delete c.with[say.bye];
      write = true;
    }

    const heard: Heard = { id: c.id, on: c.on, seq: c.seq, things: [], done: {}, held: [], lost: [] };
    const { me } = say;
    if (c.on && me && typeof me.n === 'string' && /^[\w-]{8,60}$/.test(String(me.id))) {
      const n = me.n.slice(0, 40);
      const old = c.with?.[me.id];
      if (!old || old.n !== n || now - old.at > 60_000) {
        const all = Object.entries({ ...c.with, [me.id]: { n, at: now } }).filter(([, x]) => now - x.at < AWAY);
        c.with = Object.fromEntries(all.sort(([, a], [, b]) => b.at - a.at).slice(0, 20));
        write = true;
      }
      const { [me.id]: own, ...others } = c.with!;
      heard.with = [{ ...own, me: true }, ...Object.values(others).sort((a, b) => b.at - a.at)];
    }
    const changed = new Set<string>();
    const gone = new Set<string>();
    if (c.on && say.id === c.id) {
      for (const x of Array.isArray(say.put) ? say.put : []) {
        const name = pageOf(x?.k);
        const v = x?.v ?? null;
        if (name === null || (name !== FRONT && ((v !== null && typeof v !== 'string') || !there((await this.page(FRONT)).get(`cal:${name}`))))) {
          heard.lost.push(String(x?.k));
          continue;
        }
        const page = await this.page(name);
        const old = page.get(x.k);
        const t = Number(x.t) || now;
        // Put in before, and changed or taken out by somebody since: that nobody told this device so is no reason to start over.
        const past = !!old?.by?.includes(t);
        if (old ? said(old.v) === said(v) : v === null) heard.done[x.k] = old?.rev ?? 0; // it is like that already
        else if (past || ((there(old) || x.rev) && (old?.rev ?? 0) !== x.rev)) heard.held.push({ k: x.k, v: null, rev: 0, t: 0, ...old });
        else {
          page.set(x.k, { v, rev: ++c.seq, t: Math.min(t, now), by: [...(old?.by ?? []), t].slice(-4) });
          heard.done[x.k] = c.pages[name] = c.seq;
          changed.add(name);
          if (v !== null || !x.k.startsWith('cal:')) continue;
          const id = x.k.slice(4);
          delete c.pages[id];
          delete c.sizes[id];
          changed.delete(id);
          this.pages.delete(id);
          gone.add(id);
        }
      }
      for (const k of Array.isArray(say.get) ? say.get.slice(0, 500) : []) {
        const name = pageOf(k);
        const x = name && (await this.page(name)).get(k);
        if (x) heard.things.push({ k, ...x });
      }
    }
    if (c.on && typeof say.since === 'number') {
      const from = say.id === c.id ? say.since : 0;
      const news: Thing[] = [];
      for (const [name, top] of Object.entries(c.pages)) if (top > from) for (const [k, x] of await this.page(name)) if (x.rev > from) news.push({ k, ...x });
      news.sort((a, b) => a.rev - b.rev);
      heard.seq = c.seq;
      let size = 0;
      for (const x of news) {
        size += said(x.v).length + x.k.length;
        if (size > ANSWER && heard.things.length) {
          Object.assign(heard, { more: true, seq: heard.things.at(-1)!.rev });
          break;
        }
        heard.things.push(x);
      }
    }

    const out: [string, Uint8Array<ArrayBuffer>][] = [];
    for (const name of changed) {
      const sealed = await pack([...(await this.page(name))].map(([k, x]) => ({ k, ...x })), this.about(name), this.env);
      c.sizes[name] = sealed.length;
      if (sealed.length > PAGE || Object.values(c.sizes).reduce((a, b) => a + b, 0) > ALL) throw new Problem(413, 'large', 'That is too much to have on every device.');
      out.push([`page.${name}`, sealed]);
    }
    const rest = now - c.used > DAY;
    if (rest) c.used = now;
    // The cover first: it may promise more than there is, but never the other way round.
    if (write || rest || out.length) out.unshift(['cover', await pack(c, this.about('cover'), this.env)]);
    this.cover = c;
    for (const [key, sealed] of out) await this.box.put(key, sealed);
    for (const id of gone) if (!c.pages[id]) await this.box.drop(`page.${id}`);
    if (rest) await this.box.wake(now + KEEP);
    return heard;
  }

  /** Thrown away when nobody has asked for it any more. */
  async wake(): Promise<void> {
    const c = await this.open().catch(() => undefined);
    if (c === undefined) return this.box.wake(this.clock() + DAY); // no secret, or no answer from where it is kept
    if (c && this.clock() - c.used < KEEP) return this.box.wake(c.used + KEEP);
    this.cover = null;
    this.pages.clear();
    await this.box.empty();
  }
}
