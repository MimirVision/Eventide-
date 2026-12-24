/** The same server as in server/node.ts, for Cloudflare Workers. */
import { Bag } from './server/bag.ts';
import { Bell as Watch } from './server/bell.ts';
import type { Box } from './server/box.ts';
import { Problem, type Env } from './server/common.ts';
import { gateway } from './server/gateway.ts';

/** As much of a Durable Object's storage as is used here. */
interface Storage {
  get(key: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
  put(key: string, value: Uint8Array): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteAll(): Promise<void>;
  deleteAlarm(): Promise<void>;
  setAlarm(at: number): Promise<void>;
}
interface Objects {
  idFromName(name: string): object;
  get(id: object): { fetch(url: string, init: RequestInit): Promise<Response> };
}

/**
 * A box for one account, asleep until something is due. There are two kinds, told apart by their names: those that send the
 * notifications, and those with what goes along from device to device. Each only ever does the one or the other.
 */
export class Bell {
  private storage: Storage;
  private watch: Watch;
  private bag: Bag;
  constructor({ storage }: { storage: Storage }, env: Env) {
    this.storage = storage;
    const box: Box = {
      get: (key) => storage.get(key),
      put: (key, value) => storage.put(key, value),
      drop: async (key) => void (await storage.delete(key)),
      empty: async () => {
        await storage.deleteAlarm();
        await storage.deleteAll();
      },
      wake: (at) => storage.setAlarm(at),
    };
    this.watch = new Watch(box, env);
    this.bag = new Bag(box, env);
  }
  /** Only the gateway below can call this. */
  async fetch(req: Request): Promise<Response> {
    try {
      if (new URL(req.url).hostname === 'bag') {
        const heard = await this.bag.answer(req.headers.get('x-pass')!, req.headers.has('x-proven'), await req.text());
        return heard ? Response.json(heard) : new Response(null, { status: 428 });
      }
      return Response.json(await this.watch.tell(await req.json()));
    } catch (e) {
      if (e instanceof Problem) return Response.json({ code: e.code, message: e.message }, { status: e.status });
      throw e;
    }
  }
  async alarm(): Promise<void> {
    await ((await this.storage.get('cover')) ? this.bag : this.watch).wake();
  }
}

export default {
  fetch(req: Request, env: Env & { BELL?: Objects }): Promise<Response> {
    const { BELL } = env;
    const ask = async (name: string, url: string, headers: Record<string, string>, body: string) => {
      const res = await BELL!.get(BELL!.idFromName(name)).fetch(url, { method: 'POST', headers, body });
      if (res.ok || res.status === 428) return res;
      const said = (await res.json()) as { code: string; message: string };
      throw new Problem(res.status, said.code, said.message);
    };
    const bell: Env['bell'] = BELL && (async (name, message) => (await ask(name, 'https://bell/', {}, JSON.stringify(message))).json());
    const bag: Env['bag'] = BELL && ((name, pass, proven, body) => ask(`bag ${name}`, 'https://bag/', { 'x-pass': pass, ...(proven && { 'x-proven': '1' }) }, body));
    return gateway(req, { ...env, bell, bag });
  },
};
