/** Where the server keeps things on a computer of one's own: a folder for each account, and a timer. */
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Bag } from './bag.ts';
import { Bell } from './bell.ts';
import type { Box } from './box.ts';
import type { Env } from './common.ts';

function boxes<T extends { wake(): Promise<void> }>(dir: string, make: (box: Box) => T): (name: string) => T {
  const all = new Map<string, T>();
  const open = (name: string): T => {
    let one = all.get(name);
    if (!one) {
      const folder = join(dir, name);
      let timer: NodeJS.Timeout | undefined;
      one = make({
        async get(key) {
          const file = await readFile(join(folder, key)).catch(() => null);
          return file ? new Uint8Array(file) : undefined;
        },
        async put(key, value) {
          await mkdir(folder, { recursive: true, mode: 0o700 });
          // Written beside it first: a power cut leaves the old one whole.
          await writeFile(join(folder, `${key}.new`), value, { mode: 0o600 });
          await rename(join(folder, `${key}.new`), join(folder, key));
        },
        drop: (key) => rm(join(folder, key), { force: true }),
        async empty() {
          clearTimeout(timer);
          await rm(folder, { recursive: true, force: true });
        },
        async wake(at) {
          clearTimeout(timer);
          timer = setTimeout(() => void one!.wake(), Math.min(Math.max(0, at - Date.now()), 2 ** 31 - 1));
          timer.unref();
        },
      });
      all.set(name, one);
    }
    return one;
  };
  // After a restart they go on where they were.
  if (existsSync(dir)) for (const f of readdirSync(dir, { withFileTypes: true })) if (f.isDirectory()) void open(f.name).wake();
  return open;
}

export function bells(dir: string, env: Env): NonNullable<Env['bell']> {
  const open = boxes(dir, (box) => new Bell(box, env));
  return (name, message) => open(name).tell(message as Record<string, unknown>);
}
export function bags(dir: string, env: Env): NonNullable<Env['bag']> {
  const open = boxes(dir, (box) => new Bag(box, env));
  return async (name, pass, proven, body) => {
    const heard = await open(name).answer(pass, proven, body);
    return heard ? Response.json(heard) : new Response(null, { status: 428 });
  };
}
