/** Stands in for a phone that has said yes to notifications: it can open what is sent to it, and nobody else can. */
import { b64, enc } from '../server/common.ts';
import type { Mailbox } from '../server/push.ts';

export const EC = { name: 'ECDH', namedCurve: 'P-256' };

export async function device(endpoint = 'https://web.push.apple.com/abc'): Promise<{ box: Mailbox; open: (sent: Uint8Array<ArrayBuffer>) => Promise<string> }> {
  const pair = (await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const hkdf = async (salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  return {
    box: { endpoint, p256dh: b64(pub), auth: b64(auth) },
    async open(sent) {
      const [salt, size, theirs, rest] = [sent.slice(0, 16), new DataView(sent.buffer).getUint32(16), sent.slice(21, 21 + sent[20]), sent.slice(21 + sent[20])];
      if (size !== 4096 || theirs.length !== 65) throw new Error('not the way it is written');
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, EC, false, []) }, pair.privateKey, 256));
      const ikm = await hkdf(auth, shared, new Uint8Array([...enc.encode('WebPush: info\0'), ...pub, ...theirs]), 32);
      const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
      const out = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12) }, key, rest));
      if (out.at(-1) !== 2) throw new Error('no end');
      return new TextDecoder().decode(out.slice(0, -1));
    },
  };
}
