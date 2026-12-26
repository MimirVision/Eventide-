/** Chrome and Edge, on a computer as on Android, say when a page can have a window and an icon of its own. Others have it in a menu of theirs. */
import { signal } from '@preact/signals';

interface Offer extends Event {
  prompt(): Promise<unknown>;
}
export const offered = signal<Offer | null>(null);

export function watchInstall(): void {
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // or an Android asks by itself
    offered.value = e as Offer;
  });
  addEventListener('appinstalled', () => (offered.value = null));
}
/** The browser asks once more itself. Each offer is good for one time; after a "no" there is a new one the next time the app is opened. */
export function install(): void {
  const o = offered.peek();
  offered.value = null;
  void o?.prompt();
}
