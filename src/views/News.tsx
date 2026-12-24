/** What has changed in the calendars, and what was deleted. */
import { useEffect, useState } from 'preact/hooks';
import { yearOf } from '../core/find.ts';
import { cap, many } from '../core/locale.ts';
import type { Entry, Glimpse } from '../core/news.ts';
import type { Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { bin, forget, look, news, putBack, seen } from '../data/journal.ts';
import { through } from '../ui/keyboard.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { dayBg, dayInk, names, now, push, store, today } from '../state.ts';
import { ago } from './MenuSheet.tsx';

const keys = through('.found li > button');

/** "Fri 8 Jan, 18:00 – 19:00". `brief`: the date is beside it already. */
function on(g: Glimpse, brief = false): string {
  const n = names.value;
  const d = (x: number) => n.date(x, today.value);
  if (g.allDay && g.endDay > g.day) return `${d(g.day)} – ${d(g.endDay)}`;
  if (brief && yearOf(g.day) === yearOf(today.value)) return `${n.weekday(g.day, 'short')}${g.allDay ? '' : ` ${g.endDay > g.day ? n.time(g.startMin) : n.range(g.startMin, g.endMin)}`}`;
  if (g.allDay) return d(g.day);
  return `${d(g.day)}, ${g.endDay > g.day ? n.time(g.startMin) : n.range(g.startMin, g.endMin)}`;
}

/** What happened, in as few words as it takes. The day is on the tile already. */
export function told(e: Entry): string {
  const { was, now: g, parts } = e;
  const n = names.value;
  if (e.kind === 'deleted') return e.series ? tr`Deleted, with all its dates` : tr`Deleted`;
  if (e.kind === 'added') return e.series ? tr`New, and it repeats` : tr`New`;
  if (parts.includes('cancelled')) return tr`Cancelled`;
  if (parts.includes('skipped')) return tr`Left out this once`;
  const out: string[] = [];
  if (parts.includes('time') && was) out.push(was.day !== g.day ? tr`moved from ${on(was)}` : was.allDay !== g.allDay ? (g.allDay ? tr`now all day` : tr`now has a time`) : was.startMin !== g.startMin ? tr`moved from ${n.time(was.startMin)}` : tr`now until ${g.endDay > g.day ? n.date(g.endDay, today.value) : n.time(g.endMin)}`);
  if (parts.includes('title') && was) out.push(tr`was called ${was.title}`);
  if (parts.includes('place')) out.push(g.place ? tr`now at ${g.place}` : tr`no place any more`);
  if (parts.includes('repeat')) out.push(tr`repeats differently`);
  if (parts.includes('notes')) out.push(tr`new notes`);
  if (parts.includes('people')) out.push(tr`an answer to the invitation`);
  const s = out.join(', ') || tr`changed`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The event itself, if it is still to be seen. */
const find = (e: Entry): Occ | undefined => store.range(e.now.day - 1, e.now.day + 1).flatMap((o) => [o, ...store.twins(o)]).find((o) => o.ev.key === e.key && (o.day === e.now.day || !e.series));

function Rows({ list, back }: { list: Entry[]; back?: boolean }) {
  const n = names.value;
  return (
    <ul class="found news" onKeyDown={keys}>
      {list.map((e) => {
        const g = e.now;
        const occ = e.kind === 'deleted' ? undefined : find(e);
        const color = store.calendar(e.key.slice(0, e.key.indexOf('\n')))?.color ?? 'currentColor';
        const body = (
          <>
            <span class="fday" style={`--bg:${dayBg(g.day)};--ink:${dayInk(g.day)}`}>
              <b>{n.day(g.day, { day: 'numeric' }).replace(/\D/g, '')}</b>
              <i>{n.month(g.day, 'short')}</i>
            </span>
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
  const all = news.value;
  const [late, early] = [all.filter((e) => e.at > since), all.filter((e) => e.at <= since)];
  return (
    <Sheet n={n} leaving={leaving} title={tr`What’s new`} class="newsheet" tall>
      {late.length > 0 && <Rows list={late} />}
      {early.length > 0 && (
        <>
          <h3>{late.length ? tr`Seen before` : tr`Nothing since you last looked`}</h3>
          <Rows list={early} />
        </>
      )}
      {!all.length && <p class="nothing">{tr`Nothing so far.`}</p>}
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
