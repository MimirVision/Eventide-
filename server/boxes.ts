/** Where the notifying part keeps its things on a computer of one's own: a folder for each account, and a timer. */
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Bell, type Box } from './bell.ts';
import type { Env } from './common.ts';

export function bells(dir: string, env: Env): NonNullable<Env['bell']> {
  const all = new Map<string, Bell>();
  const open = (name: string): Bell => {
    let bell = all.get(name);
    if (!bell) {
      const folder = join(dir, name);
      let timer: NodeJS.Timeout | undefined;
      const box: Box = {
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
          timer = setTimeout(() => void bell!.wake(), Math.min(Math.max(0, at - Date.now()), 2 ** 31 - 1));
          timer.unref();
        },
      };
      all.set(name, (bell = new Bell(box, env)));
    }
    return bell;
  };
  // After a restart they go on where they were.
  if (existsSync(dir)) for (const f of readdirSync(dir, { withFileTypes: true })) if (f.isDirectory()) void open(f.name).wake();
  return (name, message) => open(name).tell(message as Record<string, unknown>);
}
