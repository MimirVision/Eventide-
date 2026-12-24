import { layers, type Placed } from '../state.ts';
import { AskSheet, ScopeSheet } from './Ask.tsx';
import { Connect } from './Connect.tsx';
import { CopySheet } from './Copy.tsx';
import { BasesSheet } from './Drive.tsx';
import { Editor } from './Editor.tsx';
import { EventSheet } from './EventSheet.tsx';
import { FreeTimes } from './Free.tsx';
import { CalendarSheet, MenuSheet } from './MenuSheet.tsx';
import { BinSheet, NewsSheet } from './News.tsx';
import { NotifySheet } from './Notify.tsx';
import { People } from './People.tsx';
import { Quick } from './Quick.tsx';
import { Search } from './Search.tsx';
import { Arrange, PlaceSheet, SettingsSheet } from './Settings.tsx';
import { Themes } from './Themes.tsx';

export function Layers() {
  const list = layers.value;
  const top = [...list].reverse().find((l) => !l.leaving)?.n;
  return (
    <>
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
    case 'event': return <EventSheet {...p} occ={l.occ} rung={l.rung} />;
    case 'edit': return <Editor {...p} draft={l.draft} todo={l.todo} occ={l.occ} />;
    case 'quick': return <Quick {...p} text={l.text} day={l.day} from={l.from} to={l.to} todo={l.todo} set={l.set} />;
    case 'search': return <Search {...p} text={l.text} />;
    case 'menu': return <MenuSheet {...p} />;
    case 'settings': return <SettingsSheet {...p} />;
    case 'themes': return <Themes {...p} part={l.part} />;
    case 'people': return <People {...p} />;
    case 'connect': return <Connect {...p} />;
    case 'calendar': return <CalendarSheet {...p} id={l.id} />;
    case 'place': return <PlaceSheet {...p} />;
    case 'bases': return <BasesSheet {...p} />;
    case 'news': return <NewsSheet {...p} />;
    case 'notify': return <NotifySheet {...p} />;
    case 'bin': return <BinSheet {...p} />;
    case 'copy': return <CopySheet {...p} occ={l.occ} />;
    case 'arrange': return <Arrange {...p} />;
    case 'free': return <FreeTimes {...p} from={l.from} />;
    case 'scope': return <ScopeSheet {...p} verb={l.verb} not={l.not} pick={l.pick} />;
    case 'ask': return <AskSheet {...p} title={l.title} text={l.text} yes={l.yes} no={l.no} danger={l.danger} pick={l.pick} />;
  }
}
