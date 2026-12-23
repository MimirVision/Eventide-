import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { find, yearOf } from '../core/find.ts';
import { many, relativeDay } from '../core/locale.ts';
import { plainTitle } from '../core/store.ts';
import { suggestFriends } from '../core/people.ts';
import { often, suggestPlaces } from '../core/suggest.ts';
import type { Occ } from '../core/types.ts';
import { Chip } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { byKeys, handTo, through } from '../ui/keyboard.ts';
import { mouse } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { dayBg, dayInk, goTo, names, now, pop, push, settings, store, today, view } from '../state.ts';
import { colorOf, whereOf } from './rows.ts';

const PAGE = 30;
const keys = through('.found li > button:first-child');

export function Search({ n, leaving, text = '' }: { n: number; leaving?: boolean; text?: string }) {
  const [q, setQ] = useState(text);
  const [more, setMore] = useState({ ahead: PAGE, past: PAGE });
  const input = useRef<HTMLInputElement>(null);
  const v = store.version.value;
  const w = names.value;
  const t = today.value;
  // At once: the next letter may already be on its way.
  useLayoutEffect(() => {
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
  const show = (o: Occ) => push({ kind: 'event', occ: o });
  const search = () => {
    // On a phone the key puts the keyboard away. Elsewhere it opens what is found first.
    if (!mouse.peek()) return input.current?.blur();
    const first = r.ahead[0] ?? r.past[0];
    if (first) show(first);
  };
  const day = (o: Occ) => w.day(o.day, { weekday: 'short', day: 'numeric', month: 'short', ...(yearOf(o.day) !== yearOf(t) ? { year: 'numeric' } : {}) });
  const list = (title: string, all: Occ[], k: 'ahead' | 'past') =>
    all.length > 0 && (
      <section>
        <h3>
          {title} <small>{all.length}</small>
        </h3>
        <ul class="found" onKeyDown={keys}>
          {all.slice(0, more[k]).map((o) => (
            <li key={o.id}>
              <button onClick={() => show(o)}>
                <span class="fday" style={`--bg:${dayBg(o.day)};--ink:${dayInk(o.day)}`}>
                  <b>{w.day(o.day, { day: 'numeric' }).replace(/\D/g, '')}</b>
                  <i>{w.month(o.day, 'short')}</i>
                </span>
                <span class="fbody">
                  <b>{plainTitle(o.ev.title)}</b>
                  <em>
                    <s class="dot" style={`--c:${colorOf(o)}`} />
                    <span class="ell">{[day(o), o.allDay ? '' : w.time(o.startMin), whereOf(o)].filter(Boolean).join(', ')}</span>
                  </em>
                </span>
              </button>
              <button class="round" aria-label={`Show ${plainTitle(o.ev.title)} among the days`} onClick={() => { pop(n); view.value = 'timeline'; goTo(o.day); }}>
                <Icon name="arrow-right" size={17} />
              </button>
            </li>
          ))}
        </ul>
        {all.length > more[k] && (
          <button
            class="chip"
            onClick={(e) => {
              const rows = e.currentTarget.previousElementSibling!.children;
              const next = rows.length;
              setMore({ ...more, [k]: more[k] + 60 });
              if (byKeys.on) handTo(() => rows[next]?.querySelector('button'));
            }}
          >
            Show {Math.min(60, all.length - more[k])} more
          </button>
        )}
      </section>
    );
  return (
    <Sheet n={n} leaving={leaving} label="Search" class="search" tall>
      <form class="sbar" role="search" onKeyDown={keys} onSubmit={(e) => { e.preventDefault(); search(); }}>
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
          <b>{p.title}</b>: {p.year > 1 ? many(p.year, 'time') : p.year ? 'once' : 'not once'} in the past year{p.year && p.gap ? `, about every ${p.gap === 1 ? 'day' : `${p.gap} days`}` : ''}.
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
