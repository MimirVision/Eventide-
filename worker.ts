/** The same server as in server/node.ts, for Cloudflare Workers. */
import { Bell as Watch, type Box } from './server/bell.ts';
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

/** One for each account that has turned notifications on. It sleeps until something is due. */
export class Bell {
  private watch: Watch;
  constructor({ storage }: { storage: Storage }, env: Env) {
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
  }
  /** Only the gateway below can call this. */
  async fetch(req: Request): Promise<Response> {
    try {
      return Response.json(await this.watch.tell(await req.json()));
    } catch (e) {
      if (e instanceof Problem) return Response.json({ code: e.code, message: e.message }, { status: e.status });
      throw e;
    }
  }
  alarm = (): Promise<void> => this.watch.wake();
}

export default {
  fetch(req: Request, env: Env & { BELL?: Objects }): Promise<Response> {
    const { BELL } = env;
    const bell = BELL && (async (name: string, message: object) => {
      const res = await BELL.get(BELL.idFromName(name)).fetch('https://bell/', { method: 'POST', body: JSON.stringify(message) });
      const said = (await res.json()) as { code: string; message: string };
      if (!res.ok) throw new Problem(res.status, said.code, said.message);
      return said;
    });
    return gateway(req, { ...env, bell });
  },
};
