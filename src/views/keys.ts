/** What the keyboard does, and copying and pasting with it. */
import type { Day } from '../core/cal.ts';
import { callOf } from '../core/notes.ts';
import type { Occ } from '../core/types.ts';
import { lang, tr } from '../core/words.ts';
import { busy, dayOnShow, deleteOcc, focus, goTo, isCard, layers, menu, moveOcc, canEdit, openedDay, pop, push, say, settings, show, store, today, undoLast, useSet, view, type Placed } from '../state.ts';
import { besideEvent } from '../ui/beside.ts';
import { isCalendarFile } from '../data/library.ts';
import { composing, focused, handTo } from '../ui/keyboard.ts';
import { desk, mouse } from '../ui/motion.ts';
import type { Point } from '../ui/press.ts';
import { clip, copy, eventText, join, paste } from './actions.ts';
import { dayUnder, grids } from './drop.ts';
import { foldDays } from './Bar.tsx';
import { offerFiles, openText } from './Files.tsx';
import { editCard } from './Layers.tsx';
import { only } from './Month.tsx';
import { turn } from './turn.ts';

type EventLayer = Placed & { kind: 'event' };

const typing = (e: Event) => (e.target as Element | null)?.matches?.('input, textarea, select, [contenteditable]');
const open = () => layers.peek().filter((l) => !l.leaving);
/** The card of an event, when that is all there is. */
const card = (): EventLayer | null => {
  const [l, more] = open();
  return l && !more && l.kind === 'event' && isCard(l) ? (l as EventLayer) : null;
};
const inIt = (l: EventLayer): Occ => store.current(l.occ) ?? l.occ;

/** On a Mac it is another key. */
export const MOD = typeof navigator !== 'undefined' && /Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl+';

// ---------------------------------------------------------------- from one event to another

/** What begins on a day, and can be seen. */
const begins = (d: Day) => store.day(d, view.peek() === 'month' && !openedDay.peek() ? only.peek() : null).filter((o) => o.day === d);

function aim(l: EventLayer, occ: Occ): void {
  const by = l.by && besideEvent(occ, l.by.root, l.by.x);
  layers.value = layers.value.map((x) => (x.n === l.n ? { ...l, occ, rung: false, by } : x));
  const page = openedDay.peek();
  if (page && page.day !== occ.day) openedDay.value = { day: occ.day, from: null, num: null };
  if (occ.day !== focus.peek()) goTo(occ.day);
}

/** To the next one or the one before. `days`: the one nearest in time on another day. */
function walk(l: EventLayer, by: 1 | -1, days: boolean): void {
  const o = inIt(l);
  const same = begins(o.day);
  const i = same.findIndex((x) => x.id === o.id);
  const beside = !days && i >= 0 && same[i + by];
  if (beside) return aim(l, beside);
  for (let k = 1; k <= 400; k++) {
    const list = begins(o.day + by * k);
    if (!list.length) continue;
    const far = (x: Occ) => Math.abs((x.allDay ? 0 : x.startMin) - (o.allDay ? 0 : o.startMin));
    return aim(l, days ? list.reduce((a, x) => (far(x) < far(a) ? x : a)) : list[by > 0 ? 0 : list.length - 1]);
  }
}

/** Moved by the keys, a quarter of an hour or a day at a time. */
function shift(l: EventLayer, days: number, min: number): void {
  const o = inIt(l);
  if (!canEdit(o)) return;
  if (!min) moveOcc(o, o.day + days);
  else if (!o.allDay && o.day === o.endDay && o.startMin + min >= 0 && o.endMin + min <= 1440) moveOcc(o, o.day, [o.startMin + min, o.endMin + min]);
  if (days && focus.peek() !== o.day + days) goTo(o.day + days);
}

// ---------------------------------------------------------------- copying and pasting

let at: Point | null = null;
/** The day the mouse is on, and the half hour, where there are hours. Without a mouse the day that was chosen. */
function pointed(): { day: Day; from?: number } {
  const under = at && mouse.peek() ? document.elementsFromPoint(at.x, at.y) : [];
  const grid = under[0]?.closest('.hgrid');
  const spot = grid && grids.get(grid)?.(at!);
  if (spot) return { day: spot.day, from: Math.floor(spot.min / 30) * 30 };
  const cell = under[0]?.closest('.stage') && dayUnder(at!.x, at!.y, under);
  return { day: cell ? Number(cell.dataset.day) : (dayOnShow() ?? focus.peek()) };
}

const plain = (s: string) => s.replace(/\r/g, '').trim();

function onCopy(e: ClipboardEvent): void {
  const l = card();
  if (!l || typing(e) || String(getSelection() ?? '')) return;
  const o = inIt(l);
  const text = eventText(o);
  clip.value = { o, text };
  e.clipboardData?.setData('text/plain', text);
  e.preventDefault();
  say(tr`Copied. ${MOD}V puts it on the day the mouse is on`);
}

function onPaste(e: ClipboardEvent): void {
  if (typing(e) || busy() || menu.peek()) return;
  const text = plain(e.clipboardData?.getData('text/plain') ?? '');
  const files = [...(e.clipboardData?.files ?? [])].filter(isCalendarFile);
  if (files.length || /^BEGIN:VCALENDAR/i.test(text)) {
    e.preventDefault();
    return files.length ? offerFiles(files) : openText(text);
  }
  const had = clip.peek();
  const to = pointed();
  if (had && (!text || text === plain(had.text))) paste(had.o, to.day, to.from);
  else if (text) push({ kind: 'quick', text: text.replace(/\s+/g, ' ').slice(0, 400), day: to.day });
  else return;
  e.preventDefault();
  const l = card();
  if (l) pop(l.n);
}

// ---------------------------------------------------------------- keys

/** What the button at the bottom of a sheet does. A field that is being written in is finished first. */
function confirm(): void {
  const all = document.querySelectorAll<HTMLButtonElement>('.sheet-foot .savebar .primary');
  const button = all[all.length - 1];
  if (!button) return;
  (focused() as HTMLElement | null)?.blur();
  setTimeout(() => button.click(), 30);
}

export function keys(e: KeyboardEvent): void {
  if (composing(e) || e.defaultPrevented) return;
  const l = card();
  const free = (!open().length || !!l) && !typing(e);
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const does = (f: () => unknown) => {
    e.preventDefault();
    f();
  };
  if (e.metaKey || e.ctrlKey) {
    if (k === 'Enter') return does(confirm);
    if (!free || e.altKey || e.shiftKey) return;
    if (k === 'z') return does(() => ((menu.value = null), undoLast()));
    if (menu.value) return;
    // Pressed once more, with the search open, the browser looks for itself.
    if (k === 'k' || k === 'f') return does(() => (l && pop(l.n), push({ kind: 'search' })));
    if (k === 'd' && l) return does(() => (pop(l.n), copy(inIt(l))));
    return;
  }
  if (e.altKey) return;
  if (k === 'Escape') {
    if (menu.value) menu.value = null;
    else if (open().length) pop();
    else openedDay.value = null;
    return;
  }
  if (!free || menu.value) return;
  if (l) {
    const arrow = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[k];
    if (arrow) return does(() => (e.shiftKey ? shift(l, arrow[0], arrow[1] * 15) : walk(l, (arrow[0] || arrow[1]) as 1 | -1, !!arrow[0])));
    if (k === 'e') return does(() => editCard(l));
    if (k === 'j' && callOf(inIt(l).ev)) return does(() => join(inIt(l)));
    if ((k === 'Delete' || k === 'Backspace') && canEdit(inIt(l))) return does(() => void deleteOcc(inIt(l), () => pop(l.n)));
  }
  const act: Record<string, () => void> = {
    n: () => push({ kind: 'quick', day: dayOnShow() }),
    '/': () => push({ kind: 'search' }),
    g: () => {
      const to = document.querySelector<HTMLElement>(`${openedDay.peek() ? '.dayroom .page' : '.pane'}:not([inert]) .jump input`);
      if (to) to.focus();
      else push({ kind: 'search' }); // which takes dates as well
    },
    '?': () => push({ kind: 'keys' }),
    ',': () => push({ kind: 'settings' }),
    t: () => {
      if (openedDay.value) openedDay.value = { day: today.value, from: null, num: null };
      goTo(today.value);
    },
    l: () => desk.peek() && foldDays(),
    d: () => (openedDay.value = { day: focus.value, from: null, num: null }),
    w: () => ((openedDay.value = null), show('week')),
    m: () => ((openedDay.value = null), show('month')),
    y: () => ((openedDay.value = null), show('year')),
    ArrowLeft: () => turn(-1),
    ArrowRight: () => turn(1),
    0: () => useSet(null),
    ...Object.fromEntries(settings.value.sets.slice(0, 9).map((s, i) => [i + 1, () => useSet(s)])),
  };
  // By the names the views have here.
  const f = act[lang.value === 'nb' ? ({ u: 'w', å: 'y' }[k] ?? k) : k];
  if (!f) return;
  does(() => (l && pop(l.n), f()));
  requestAnimationFrame(follow);
}

/** A page or a view that has gone took the focus along. What came in its place has it now, so that Tab and the arrows go on from there. */
function follow(): void {
  if (focused()) return;
  const now = () => document.querySelector<HTMLElement>(openedDay.peek() ? '.dayroom' : '.pane:not([inert])');
  handTo(() => now()?.querySelector<HTMLElement>('.page:not([inert]) :is(.dscroll, .vscroll)') ?? now());
}

/** Listens to all of it, until told to stop. */
export function listenToKeys(): () => void {
  const move = (e: PointerEvent) => void (at = { x: e.clientX, y: e.clientY });
  // Safari only offers to copy when somebody says that there is something.
  const before = (e: Event) => card() && !typing(e) && e.preventDefault();
  addEventListener('keydown', keys);
  addEventListener('copy', onCopy);
  addEventListener('beforecopy', before);
  addEventListener('paste', onPaste);
  addEventListener('pointermove', move, { passive: true });
  return () => {
    removeEventListener('keydown', keys);
    removeEventListener('copy', onCopy);
    removeEventListener('beforecopy', before);
    removeEventListener('paste', onPaste);
    removeEventListener('pointermove', move);
  };
}
