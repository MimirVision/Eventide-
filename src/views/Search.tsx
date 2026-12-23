import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { dow } from '../core/cal.ts';
import { find, yearOf } from '../core/find.ts';
import { relativeDay } from '../core/locale.ts';
import { plainTitle } from '../core/store.ts';
import { suggestFriends } from '../core/people.ts';
import { often, suggestPlaces } from '../core/suggest.ts';
import type { Occ } from '../core/types.ts';
import { Chip } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { goTo, names, now, pop, push, settings, store, today, view } from '../state.ts';
import { colorOf } from './rows.ts';

const PAGE = 30;

export function Search({ n, leaving, text = '' }: { n: number; leaving?: boolean; text?: string }) {
  const [q, setQ] = useState(text);
  const [more, setMore] = useState({ ahead: PAGE, past: PAGE });
  const input = useRef<HTMLInputElement>(null);
  const v = store.version.value;
  const w = names.value;
  const t = today.value;
  useEffect(() => {
    if (!text) input.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => setMore({ ahead: PAGE, past: PAGE }), [q]);
  const r = useMemo(() => find(store, q, t, now.peek()), [q, v, t]);
  const { friends } = settings.value;
  const ideas = useMemo<[string, string[]][]>(
    () => [
      ['People', [...friends.map((f) => f.name), ...suggestFriends(store, friends, t)].slice(0, 8)],
      ['Places', suggestPlaces(store, '', 6)],
      ['Often', often(store, now.peek(), 8).map((h) => h.title)],
    ],
    [v, t, friends],
  );
  const p = r.pattern;
  const day = (o: Occ) => w.day(o.day, { weekday: 'short', day: 'numeric', month: 'short', ...(yearOf(o.day) !== yearOf(t) ? { year: 'numeric' } : {}) });
  const list = (title: string, all: Occ[], k: 'ahead' | 'past') =>
    all.length > 0 && (
      <section>
        <h3>
          {title} <small>{all.length}</small>
        </h3>
        <ul class="found">
          {all.slice(0, more[k]).map((o) => (
            <li key={o.id}>
              <button onClick={() => push({ kind: 'event', occ: o })}>
                <span class="fday" style={`--bg:${o.day === t ? 'var(--today)' : `var(--d${dow(o.day)})`};--ink:${o.day === t ? 'var(--today-ink)' : `var(--i${dow(o.day)})`}`}>
                  <b>{w.day(o.day, { day: 'numeric' }).replace(/\D/g, '')}</b>
                  <i>{w.month(o.day, 'short')}</i>
                </span>
                <span class="fbody">
                  <b>{plainTitle(o.ev.title)}</b>
                  <em>
                    <s class="dot" style={`--c:${colorOf(o)}`} />
                    <span class="ell">{[day(o), o.allDay ? '' : w.time(o.startMin), o.ev.place.split('\n')[0]].filter(Boolean).join(', ')}</span>
                  </em>
                </span>
              </button>
              <button class="round" aria-label={`Show ${plainTitle(o.ev.title)} among the days`} onClick={() => { pop(n); view.value = 'timeline'; goTo(o.day); }}>
                <Icon name="arrow-right" size={17} />
              </button>
            </li>
          ))}
        </ul>
        {all.length > more[k] && <button class="chip" onClick={() => setMore({ ...more, [k]: more[k] + 60 })}>Show {Math.min(60, all.length - more[k])} more</button>}
      </section>
    );
  return (
    <Sheet n={n} leaving={leaving} label="Search" class="search" tall>
      <form class="sbar" role="search" onSubmit={(e) => { e.preventDefault(); input.current?.blur(); }}>
        <Icon name="magnifying-glass" size={20} />
        <input ref={input} type="search" value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder="Events, people, places, notes" aria-label="Search" enterkeyhint="search" autocomplete="off" autocorrect="off" />
        <button type="button" class="round" onClick={() => (q ? (setQ(''), input.current?.focus()) : pop(n))} aria-label={q ? 'Clear' : 'Close'}>
          <Icon name="x" size={18} />
        </button>
      </form>
      {!q.trim() &&
        ideas.map(([title, list]) => list.length > 0 && (
          <section key={title}>
            <h3>{title}</h3>
            <div class="wrapchips">{list.map((x) => <Chip key={x} onClick={() => setQ(x)}>{x}</Chip>)}</div>
          </section>
        ))}
      {p && (
        <p class="insight">
          <b>{p.title}</b>: {p.year} {p.year === 1 ? 'time' : 'times'} in the past year{p.gap ? `, about every ${p.gap === 1 ? 'day' : `${p.gap} days`}` : ''}.
          {p.last && ` Last ${relativeDay(p.last.day, t).toLowerCase()}.`}
          {p.next && ` Next ${relativeDay(p.next.day, t).toLowerCase()}.`}
        </p>
      )}
      {list('Coming up', r.ahead, 'ahead')}
      {list('Earlier', r.past, 'past')}
      {q.trim() && !r.ahead.length && !r.past.length && <p class="nothing">Nothing with “{q.trim()}” in it.</p>}
    </Sheet>
  );
}
