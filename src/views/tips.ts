/** What a mouse is told when it rests: the name of a button without words, the key that does the same, and all of an event of which only a little shows. */
import { plainTitle } from '../core/store.ts';
import { tr } from '../core/words.ts';
import { store } from '../state.ts';
import { whenText } from './actions.ts';
import { dayUnder } from './drop.ts';
import { MOD } from './keys.ts';
import { whereOf } from './rows.ts';

const SIGNS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Delete: 'Del', 'Control+D': `${MOD}D` };

export function tips(e: PointerEvent): void {
  if (e.pointerType !== 'mouse') return;
  const at = e.target as Element;
  // The list says it all already, unless a title is cut off there.
  const line = at.closest<HTMLElement>('.ln[data-occ]');
  const cut = line && [...line.querySelectorAll('.name span')].some((x) => x.scrollWidth > x.clientWidth);
  const el = cut ? line : at.closest<HTMLElement>('[data-occ], button');
  if (!el) return;
  if (el.dataset.occ) {
    const home = (cut || el.matches('.tt, .blk, .abar, .wcard li')) && (el.closest<HTMLElement>('[data-day]') ?? dayUnder(e.clientX, e.clientY));
    const o = home && store.occurrence(el.dataset.occ, Number(home.dataset.day));
    if (o) el.title = [plainTitle(o.ev.title), whenText(o, true), whereOf(o, true)].filter(Boolean).join('\n');
    return;
  }
  const name = el.textContent!.trim() ? '' : el.getAttribute('aria-label');
  const key = el.getAttribute('aria-keyshortcuts');
  const sign = key && (SIGNS[key] ?? key);
  const text = name && sign ? `${name} (${sign})` : name || (sign && tr`Key ${sign}`);
  if (text) el.title = text;
}
