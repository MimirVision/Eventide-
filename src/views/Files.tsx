/** Calendar files: what is in one, and where it should go. They come by the button, dropped on the window, pasted, or opened with the app. */
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { isSeries, parseResource, place } from '../core/event.ts';
import { many } from '../core/locale.ts';
import { plainTitle } from '../core/store.ts';
import type { Occ, Resource } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { importFiles, isCalendarFile, keepFiles, readFiles, type Found, type Imported } from '../data/library.ts';
import { Icon } from '../ui/Icon.tsx';
import { calm, run } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { dayBg, dayInk, defaultCalendar, goTo, layers, mode, names, pop, popAll, push, say, set, takeIn, today, writable, zone } from '../state.ts';
import { whenText } from './actions.ts';
import { dayUnder, dropDay } from './drop.ts';

/** What was taken in as a calendar of its own. */
export function took(got: Imported[]): void {
  popAll();
  goTo(today.value, false);
  say(tr`${got.map((g) => g.name).join(', ')}: ${many(got.reduce((a, g) => a + g.count, 0), 'entry', 'entries')} added`);
}

/** Shows what is in the files. Instead of the made-up household they are simply opened. */
export async function openFiles(files: File[]): Promise<void> {
  if (mode.peek() === 'sample') {
    took(await importFiles(files));
    set({ welcomed: true });
  } else {
    const found = await readFiles(files);
    layers.value = layers.value.filter((l) => l.kind !== 'file');
    push({ kind: 'file', found });
  }
}
/** The same for files nobody has looked at yet. */
export function offerFiles(files: File[]): void {
  const list = files.filter(isCalendarFile);
  if (!list.length) say(tr`Only calendar files can be opened here. They end in .ics`);
  else openFiles(list).catch((e: Error) => say(e.message, undefined, 6500));
}
export const openText = (ics: string): void => offerFiles([new File([ics], 'calendar.ics', { type: 'text/calendar' })]);

/** The first time each takes place. What has been called off is nothing to add. */
function first(r: Resource): Occ | null {
  const p = parseResource(r.calId, r.href, r.ics);
  const ev = p.master ?? p.overrides[0];
  return ev && ev.status !== 'cancelled' ? place(ev, ev.startUtc, ev.endUtc, ev.startUtc, isSeries(p), zone.value) : null;
}

const SHOWN = 8;
/** More than this take a server a long while, one by one. */
const MOST = 200;

export function FileSheet({ n, leaving, found }: { n: number; leaving?: boolean; found: Found[] }) {
  const w = names.value;
  const [list] = useState(() => found.flatMap((f) => f.resources).map((r) => ({ r, o: first(r) })).filter((x): x is { r: Resource; o: Occ } => !!x.o).sort((a, b) => a.o.start - b.o.start));
  const cals = list.length > MOST ? [] : writable.value;
  const [to, setTo] = useState<string | null>(() => (list.length > 40 ? null : (cals.find((c) => c.id === defaultCalendar.value?.id)?.id ?? null)));
  const ahead = list.find((x) => x.o.endDay >= today.value) ?? list[0];
  const from = Math.max(0, Math.min(list.indexOf(ahead), list.length - SHOWN));
  const guests = list.some((x) => x.o.ev.people.length > 0);
  const add = () => {
    if (!to) return void keepFiles(found).then(took);
    // What was being written underneath stays.
    for (const l of layers.value) if (l.n === n || l.kind === 'connect' || l.kind === 'menu') pop(l.n);
    const cal = cals.find((c) => c.id === to)!;
    goTo(ahead.o.day);
    takeIn(list.map((x) => x.r), to, list.length > 1 ? tr`${many(list.length, 'event')} added to ${cal.name}` : tr`Added ${plainTitle(ahead.o.ev.title)}, ${w.date(ahead.o.day, today.value)}`, ahead.o.day);
  };
  return (
    <Sheet n={n} leaving={leaving} title={tr`From a calendar file`} class="filesheet" footer={
      <div class="savebar">
        <button class="chip" onClick={() => pop(n)}>{tr`Cancel`}</button>
        <button class="primary small" disabled={!list.length} onClick={add}>{list.length > 1 ? tr`Add ${many(list.length, 'event')}` : tr`Add`}</button>
      </div>
    }>
      <p class="sub">{found.map((f) => f.file).join(', ')}</p>
      {!list.length && <p>{tr`Everything in it has been called off.`}</p>}
      <ul class="found">
        {list.slice(from, from + SHOWN).map(({ o }) => (
          <li key={o.id}>
            <span class="fday" style={`--bg:${dayBg(o.day)};--ink:${dayInk(o.day)}`}>
              <b>{w.day(o.day, { day: 'numeric' }).replace(/\D/g, '')}</b>
              <i>{w.month(o.day, 'short')}</i>
            </span>
            <span class="fbody">
              <b>{plainTitle(o.ev.title)}</b>
              <em>{o.repeats && <Icon name="repeat" size={14} />}<span class="ell">{[whenText(o, true), o.ev.place.split('\n')[0]].filter(Boolean).join(', ')}</span></em>
            </span>
          </li>
        ))}
      </ul>
      {list.length > SHOWN && <p class="fine">{tr`and ${list.length - SHOWN} more`}</p>}
      {list.length > 0 && (
        <>
          <h3>{tr`Where to`}</h3>
          <div class="wrapchips" role="radiogroup" aria-label={tr`Calendar`}>
            {cals.map((c) => (
              <button key={c.id} role="radio" aria-checked={c.id === to} class={`chip${c.id === to ? ' on' : ''}`} onClick={() => setTo(c.id)}>
                <s class="dot" style={`--c:${c.color}`} />
                <span class="ell">{c.name}</span>
              </button>
            ))}
            <button role="radio" aria-checked={!to} class={`chip${to ? '' : ' on'}`} onClick={() => setTo(null)}>
              <Icon name="plus" size={15} />
              {tr`A calendar of its own`}
            </button>
          </div>
          {guests && to && <p class="fine">{tr`The list of guests stays behind. Answer an invitation where it came from.`}</p>}
        </>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- dropped on the window

const over = signal(false);
/** Something being dragged that began in here is no news. */
let inside = false;
const has = (e: DragEvent, type: string) => !!e.dataTransfer?.types.includes(type);
const field = (e: DragEvent) => (e.target as Element | null)?.closest?.('input, textarea, [contenteditable]');

function watchDrops(): () => void {
  const hover = (e: DragEvent) => {
    const files = has(e, 'Files');
    if (inside || (!files && (!has(e, 'text/plain') || field(e) || layers.peek().some((l) => !l.leaving)))) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    if (files) over.value = true;
    else dropDay.value = Number(dayUnder(e.clientX, e.clientY)?.dataset.day ?? NaN) || null;
  };
  const off = () => {
    over.value = false;
    dropDay.value = null;
  };
  const leave = (e: DragEvent) => void (!e.relatedTarget && off());
  const drop = (e: DragEvent) => {
    if (inside) return;
    const files = [...(e.dataTransfer?.files ?? [])];
    const text = e.dataTransfer?.getData('text/plain').trim() ?? '';
    const day = dropDay.peek() ?? undefined;
    const mine = over.peek() || (!files.length && !field(e) && !!text && !layers.peek().some((l) => !l.leaving));
    off();
    if (!mine) return;
    e.preventDefault();
    if (files.length) offerFiles(files);
    else push({ kind: 'quick', text: text.replace(/\s+/g, ' ').slice(0, 400), day });
  };
  const began = () => (inside = true);
  const ended = () => (inside = false);
  const all = [['dragenter', hover], ['dragover', hover], ['dragleave', leave], ['drop', drop], ['dragstart', began], ['dragend', ended]] as [string, EventListener][];
  for (const [k, f] of all) addEventListener(k, f);
  return () => {
    for (const [k, f] of all) removeEventListener(k, f);
  };
}

/** Says that a file may be let go here. */
export function DropZone() {
  useEffect(watchDrops, []);
  if (!over.value) return null;
  return (
    <div class="dropzone" ref={(el) => void (el && !calm.peek() && run(el, [{ opacity: 0 }, { opacity: 1 }], 160))}>
      <p>
        <Icon name="upload-simple" size={34} />
        {tr`Let go to see what is in it`}
      </p>
    </div>
  );
}
