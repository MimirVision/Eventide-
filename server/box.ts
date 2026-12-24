/** A box of its own for each account. All that goes into one is packed small and sealed with SESSION_SECRET. Cloudflare and Node each have their own kind: worker.ts, boxes.ts. */
import { lock, unlock, type Env } from './common.ts';

/** Where things are kept, and what rings the alarm clock. */
export interface Box {
  get(key: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
  put(key: string, value: Uint8Array<ArrayBuffer>): Promise<void>;
  drop(key: string): Promise<void>;
  empty(): Promise<void>;
  wake(at: number): Promise<void>;
}

/** `about` says what it is: what was sealed as one thing cannot be passed off as another. */
export async function pack(value: unknown, about: string, env: Env): Promise<Uint8Array<ArrayBuffer>> {
  const small = new Response(new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip')));
  return lock(new Uint8Array(await small.arrayBuffer()), about, env);
}
/** Null: it cannot be read, which means that the secret is another one. */
export async function unpack<T>(sealed: Uint8Array<ArrayBuffer>, about: string, env: Env): Promise<T | null> {
  const small = await unlock(sealed, about, env);
  return small && ((await new Response(new Blob([small]).stream().pipeThrough(new DecompressionStream('gzip'))).json()) as T);
}
