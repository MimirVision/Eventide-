/** What has changed in the calendars, and what was deleted. */
import { useEffect, useState } from 'preact/hooks';
import { cap, many } from '../core/locale.ts';
import { glimpse, type Entry, type Glimpse } from '../core/news.ts';
import { toldOf, whenOf } from '../core/telling.ts';
import type { Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { bin, forget, invitations, look, news, putBack, seen } from '../data/journal.ts';
import { through } from '../ui/keyboard.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { dayBg, dayInk, names, now, push, store, today } from '../state.ts';
import { Dot } from './Dot.tsx';
import { ago } from './MenuSheet.tsx';

const keys = through('.found li > button');

const on = (g: Glimpse, brief = false) => whenOf(g, names.value, today.value, brief);
export const told = (e: Entry): string => toldOf(e, names.value, today.value);

/** The event itself, if it is still to be seen. */
const find = (e: Entry): Occ | undefined => store.range(e.now.day - 1, e.now.day + 1).flatMap((o) => [o, ...store.twins(o)]).find((o) => o.ev.key === e.key && (o.day === e.now.day || !e.series));

const Tile = ({ g }: { g: Glimpse }) => (
  <span class="fday" style={`--bg:${dayBg(g.day)};--ink:${dayInk(g.day)}`}>
    <b>{names.value.day(g.day, { day: 'numeric' }).replace(/\D/g, '')}</b>
    <i>{names.value.month(g.day, 'short')}</i>
  </span>
);

/** Those that wait for an answer. */
function Asked({ list }: { list: Occ[] }) {
  return (
    <ul class="found news" onKeyDown={keys}>
      {list.map((o) => {
        const g = glimpse(o);
        const host = o.ev.people.find((p) => p.organizer)?.name;
        return (
          <li key={o.ev.key}>
            <button onClick={() => push({ kind: 'event', occ: o })}>
              <Tile g={g} />
              <span class="fbody">
                <b>{g.title}</b>
                <em><span>{cap(on(g, true))}{g.place && `, ${g.place}`}</span></em>
                <em><Dot o={o} /><span>{host ? tr`${host} has invited you` : tr`You are invited`}</span></em>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Rows({ list, back }: { list: Entry[]; back?: boolean }) {
  return (
    <ul class="found news" onKeyDown={keys}>
      {list.map((e) => {
        const g = e.now;
        const occ = e.kind === 'deleted' ? undefined : find(e);
        const color = store.calendar(e.key.slice(0, e.key.indexOf('\n')))?.color ?? 'currentColor';
        const body = (
          <>
            <Tile g={g} />
            <span class="fbody">
              <b class={e.kind === 'deleted' && !back ? 'struck' : undefined}>{g.title}</b>
              <em><span>{back ? cap(on(g, true)) : `${told(e)}. ${cap(on(g, true))}`}</span></em>
              <em><s class="dot" style={`--c:${color}`} /><span>{!back ? `${e.cal}, ${ago(e.at)}` : e.own ? tr`${e.cal}, deleted ${ago(e.at)}` : tr`${e.cal}, deleted elsewhere ${ago(e.at)}`}</span></em>
            </span>
          </>
        );
        const restore = (back || e.kind === 'deleted') && bin.value.includes(e);
        return (
          <li key={e.ids.join()} class={e.kind}>
            {occ ? <button onClick={() => push({ kind: 'event', occ })}>{body}</button> : <div>{body}</div>}
            {restore && <button class="chip" aria-label={tr`Put ${g.title} back`} onClick={() => void putBack(e)}>{tr`Put back`}</button>}
          </li>
        );
      })}
    </ul>
  );
}

export function NewsSheet({ n, leaving }: { n: number; leaving?: boolean }) {
  void now.value;
  // What was new when this was opened stays so while it is open.
  const [since] = useState(seen.peek());
  useEffect(() => look, []);
  const asked = invitations.value;
  const all = news.value.filter((e) => !asked.some((o) => o.ev.key === e.key));
  const [late, early] = [all.filter((e) => e.at > since), all.filter((e) => e.at <= since)];
  return (
    <Sheet n={n} leaving={leaving} title={tr`What’s new`} class="newsheet" tall>
      {asked.length > 0 && (
        <>
          <h3>{tr`Waiting for your answer`}</h3>
          <Asked list={asked} />
          {late.length > 0 && <h3>{tr`Changed by others`}</h3>}
        </>
      )}
      {late.length > 0 && <Rows list={late} />}
      {early.length > 0 && (
        <>
          <h3>{late.length ? tr`Seen before` : tr`Nothing since you last looked`}</h3>
          <Rows list={early} />
        </>
      )}
      {!all.length && !asked.length && <p class="nothing">{tr`Nothing so far.`}</p>}
      <p class="fine">{tr`Changes in shared calendars and in those behind a link, such as Outlook, made by others or by you on another device. Who it was, the calendar server does not say. They stay here for 30 days. Under the three dots beside a calendar you choose whether it is included.`}</p>
    </Sheet>
  );
}

export function BinSheet({ n, leaving }: { n: number; leaving?: boolean }) {
  void now.value;
  const list = bin.value;
  return (
    <Sheet n={n} leaving={leaving} title={tr`Recently deleted`} class="newsheet" tall>
      {list.length > 0 ? <Rows list={list} back /> : <p class="nothing">{tr`Nothing here.`}</p>}
      <p class="fine">{tr`What was deleted on this device, or elsewhere while this one was looking, stays here for 30 days. A date taken out of a series can be put back as well.`}</p>
      {list.length > 0 && <button class="linkish" onClick={forget}>{list.length > 1 ? tr`Forget all ${many(list.length, 'event')}` : tr`Forget it`}</button>}
    </Sheet>
  );
}
