/**
 * The last things that happened between this device and the server, for when something is wrong and somebody has to find out what.
 * Only what kind of question it was, how it was answered and how long that took: no names, titles, addresses or passwords.
 */
interface Step {
  at: number;
  what: string;
}
const KEY = 'eventide.trail';
const MOST = 60;

const read = (): Step[] => {
  try {
    const x: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(x) ? (x as Step[]) : [];
  } catch {
    return [];
  }
};
let steps: Step[] | undefined;
/** Kept through a restart: what went wrong is often followed by one. */
const keep = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(steps));
  } catch {
    /* then only for as long as the app is open */
  }
};

export function trail(what: string, lasting = false): void {
  steps ??= read();
  const last = steps[steps.length - 1];
  // Said again and again, it would push out everything else.
  if (last && last.what === what && Date.now() - last.at < 60_000) last.at = Date.now();
  else steps.push({ at: Date.now(), what });
  if (steps.length > MOST) steps = steps.slice(-MOST);
  if (lasting) keep();
}
export const trodden = (): readonly Step[] => (steps ??= read());

const numbers = new Map<string, number>();
/** A question to the calendar server without saying where: "REPORT calendar 2, sync-collection". */
export function named(method: string, path = '', home?: string, body = ''): string {
  const ask = method === 'REPORT' ? /<\w+:(sync-collection|calendar-multiget|calendar-query)/.exec(body)?.[1] : '';
  const cal = path.slice(0, path.lastIndexOf('/') + 1);
  if (cal === home) return `${method} home`;
  if (!numbers.has(cal)) numbers.set(cal, numbers.size + 1);
  return `${method} calendar ${numbers.get(cal)}${path === cal ? '' : ', one event'}${ask ? `, ${ask}` : ''}`;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => trail(document.hidden ? 'app put away' : 'app looked at', true));
  addEventListener('online', () => trail('network back'));
  addEventListener('offline', () => trail('network gone', true));
}
