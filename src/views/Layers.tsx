import { useEffect } from 'preact/hooks';
import { canEdit, isCard, layers, pop, push, store, type Placed } from '../state.ts';
import { draftOf } from '../core/event.ts';
import type { Occ } from '../core/types.ts';
import { AskSheet, ScopeSheet } from './Ask.tsx';
import { Connect } from './Connect.tsx';
import { CopySheet } from './Copy.tsx';
import { FileSheet } from './Files.tsx';
import { BasesSheet } from './Drive.tsx';
import { Editor } from './Editor.tsx';
import { EventSheet } from './EventSheet.tsx';
import { FreeTimes } from './Free.tsx';
import { KeysSheet } from './Keys.tsx';
import { CalendarSheet, MenuSheet } from './MenuSheet.tsx';
import { BinSheet, NewsSheet } from './News.tsx';
import { NotifySheet } from './Notify.tsx';
import { People } from './People.tsx';
import { Quick } from './Quick.tsx';
import { Search } from './Search.tsx';
import { Arrange, PlaceSheet, SettingsSheet } from './Settings.tsx';
import { Themes } from './Themes.tsx';

/** From an event's card to its fields. */
export function editCard(l: Placed): void {
  const occ = l.kind === 'event' && store.current(l.occ);
  if (!occ || !canEdit(occ)) return;
  pop(l.n);
  push({ kind: 'edit', draft: draftOf(occ), occ });
}

/** Where a press beside a card does what it does anyway. Anywhere else it only puts the card away. */
const THROUGH = '[data-occ], .tick, .helm, .tools, .head, .thead, .dock';
function useAside(): void {
  useEffect(() => {
    let spent = -1e9;
    let last = { t: -1e9, x: 0, y: 0 };
    const down = (e: PointerEvent) => {
      const twice = !e.button && e.timeStamp - last.t < 450 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 6;
      last = { t: twice ? -1e9 : e.timeStamp, x: e.clientX, y: e.clientY };
      const card = layers.peek().filter((l) => !l.leaving).pop();
      const at = e.target as Element;
      if (!card || !isCard(card) || at.closest('.layerwrap, .toast, .menu, .menu-veil')) return;
      // The second half of a double click: the first has opened the card already. On an event it leads on to its fields.
      if (twice) {
        spent = performance.now();
        if (card.kind === 'event') editCard(card);
        return;
      }
      pop(card.n);
      if (!e.button && !at.closest(THROUGH)) spent = performance.now();
    };
    const click = (e: MouseEvent) => {
      if (performance.now() - spent > 800) return;
      spent = -1e9;
      e.stopPropagation();
      e.preventDefault();
    };
    addEventListener('pointerdown', down, true);
    addEventListener('click', click, true);
    return () => {
      removeEventListener('pointerdown', down, true);
      removeEventListener('click', click, true);
    };
  }, []);
}

const picked = (id: string): string => {
  const at = `[data-occ="${CSS.escape(id)}"]`;
  const tint = 'color-mix(in srgb, currentColor 14%, transparent)';
  return `.broad :is(.blk, .abar)${at} { outline: 2px solid; outline-offset: -1px; z-index: 3; opacity: 1; }
.broad ${at}:not(.blk, .abar, .bar, .chip) { background: ${tint}; }
.broad ${at}:is(.ln, .tt, li):not(.bar) { border-radius: 4px; box-shadow: 0 0 0 3px ${tint}; }
.broad .bar${at} { text-decoration: underline; text-underline-offset: 2px; }`;
};

export function Layers() {
  useAside();
  const list = layers.value;
  const top = [...list].reverse().find((l) => !l.leaving)?.n;
  const card = list.find((l) => !l.leaving && l.kind === 'event' && isCard(l)) as { occ: Occ } | undefined;
  return (
    <>
      {/* The event that the card is about, wherever it stands. */}
      {card && <style>{picked((store.version.value, store.current(card.occ) ?? card.occ).id)}</style>}
      {list.map((l) => (
        <div key={l.n} class="layerwrap" inert={!l.leaving && l.n !== top}>
          <One l={l} />
        </div>
      ))}
    </>
  );
}

function One({ l }: { l: Placed }) {
  const p = { n: l.n, leaving: l.leaving };
  switch (l.kind) {
    case 'event': return <EventSheet {...p} occ={l.occ} rung={l.rung} by={l.by} />;
    case 'edit': return <Editor {...p} draft={l.draft} todo={l.todo} occ={l.occ} />;
    case 'quick': return <Quick {...p} text={l.text} day={l.day} last={l.last} from={l.from} to={l.to} todo={l.todo} set={l.set} by={l.by} />;
    case 'search': return <Search {...p} text={l.text} />;
    case 'menu': return <MenuSheet {...p} />;
    case 'settings': return <SettingsSheet {...p} />;
    case 'keys': return <KeysSheet {...p} />;
    case 'themes': return <Themes {...p} part={l.part} />;
    case 'people': return <People {...p} />;
    case 'connect': return <Connect {...p} link={l.link} />;
    case 'calendar': return <CalendarSheet {...p} id={l.id} />;
    case 'place': return <PlaceSheet {...p} />;
    case 'bases': return <BasesSheet {...p} />;
    case 'news': return <NewsSheet {...p} />;
    case 'notify': return <NotifySheet {...p} />;
    case 'bin': return <BinSheet {...p} />;
    case 'copy': return <CopySheet {...p} occ={l.occ} />;
    case 'file': return <FileSheet {...p} found={l.found} />;
    case 'arrange': return <Arrange {...p} />;
    case 'free': return <FreeTimes {...p} from={l.from} />;
    case 'scope': return <ScopeSheet {...p} verb={l.verb} not={l.not} pick={l.pick} />;
    case 'ask': return <AskSheet {...p} title={l.title} text={l.text} yes={l.yes} no={l.no} danger={l.danger} pick={l.pick} />;
  }
}
