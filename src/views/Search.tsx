import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { find, yearOf } from '../core/find.ts';
import { goal } from '../core/goal.ts';
import { cap, many, relativeDay } from '../core/locale.ts';
import { parseQuick } from '../core/nlp.ts';
import { plainTitle } from '../core/store.ts';
import { suggestFriends } from '../core/people.ts';
import { often, suggestPlaces } from '../core/suggest.ts';
import type { Occ } from '../core/types.ts';
import { tr, trx } from '../core/words.ts';
import { Chip } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { byKeys, handTo, through } from '../ui/keyboard.ts';
import { mouse } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { answered, dayBg, dayInk, goTo, holidayCountry, locale, names, now, nowMin, openDay, pop, popAll, push, settings, show, store, today, view } from '../state.ts';
import { Dot } from './Dot.tsx';
import { whereOf } from './rows.ts';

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
      [tr`People`, [...friends.map((f) => f.name), ...suggestFriends(store, friends, t)].slice(0, 8)],
      [tr`Places`, suggestPlaces(store, '', 6)],
      [tr`Often`, often(store, now.peek(), 8).map((h) => h.title)],
    ],
    [v, t, friends],
  );
  const p = r.pattern;
  const name = p && <b>{p.title}</b>;
  const count = p && (p.year > 1 ? many(p.year, 'time') : p.year ? tr`once` : tr`not once`);
  const told = p && (!p.year || !p.gap ? trx`${name}: ${count} in the past year.` : p.gap === 1 ? trx`${name}: ${count} in the past year, about every day.` : trx`${name}: ${count} in the past year, about every ${p.gap} days.`);
  const aim = useMemo(() => {
    const { tag, region, dayFirst, h12 } = locale.value;
    const text = q.trim();
    if (text.length < 3) return null;
    return goal(text, parseQuick(text, { today: t, now: nowMin.peek(), locale: tag, region, dayFirst, h12, holidays: holidayCountry.value, calendars: [] }), t, [tag, 'en']);
  }, [q, t]);
  const go = () => {
    popAll();
    goTo(aim!.day);
    if (aim!.month) show('month');
    else openDay(aim!.day);
  };
  const open = (o: Occ) => push({ kind: 'event', occ: o });
  const search = () => {
    const first = r.ahead[0] ?? r.past[0];
    // On a phone the key puts the keyboard away, so that what was found can be seen. Elsewhere it opens the first.
    if (!mouse.peek() && !(aim && !first)) return input.current?.blur();
    if (aim) go();
    else if (first) open(first);
  };
  const day = (o: Occ) => cap(w.day(o.day, { weekday: 'short', day: 'numeric', month: 'short', ...(yearOf(o.day) !== yearOf(t) ? { year: 'numeric' } : {}) }));
  const list = (title: string, all: Occ[], k: 'ahead' | 'past') =>
    all.length > 0 && (
      <section>
        <h3>
          {title} <small>{all.length}</small>
        </h3>
        <ul class="found" onKeyDown={keys}>
          {all.slice(0, more[k]).map((o) => (
            <li key={o.id}>
              <button onClick={() => open(o)}>
                <span class="fday" style={`--bg:${dayBg(o.day)};--ink:${dayInk(o.day)}`}>
                  <b>{w.day(o.day, { day: 'numeric' }).replace(/\D/g, '')}</b>
                  <i>{w.month(o.day, 'short')}</i>
                </span>
                <span class="fbody">
                  <b class={answered(o.ev) === 'declined' ? 'struck' : undefined}>{plainTitle(o.ev.title)}</b>
                  <em>
                    <Dot o={o} />
                    <span class="ell">{[day(o), o.allDay ? '' : w.time(o.startMin), whereOf(o)].filter(Boolean).join(', ')}</span>
                  </em>
                </span>
              </button>
              <button class="round" aria-label={tr`Show ${plainTitle(o.ev.title)} among the days`} onClick={() => { pop(n); view.value = 'timeline'; goTo(o.day); }}>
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
            {tr`Show ${Math.min(60, all.length - more[k])} more`}
          </button>
        )}
      </section>
    );
  return (
    <Sheet n={n} leaving={leaving} label={tr`Search`} class="search" tall>
      <form class="sbar" role="search" onKeyDown={keys} onSubmit={(e) => { e.preventDefault(); search(); }}>
        <Icon name="magnifying-glass" size={20} />
        <input ref={input} type="search" value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder={tr`Events, people, places, a date`} aria-label={tr`Search`} enterkeyhint="search" autocomplete="off" autocorrect="off" />
        <button type="button" class="round" onClick={() => (q ? (setQ(''), input.current?.focus()) : pop(n))} aria-label={q ? tr`Clear¦the text` : tr`Close`}>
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
      {aim && (
        <ul class="found goal" onKeyDown={keys}>
          <li>
            <button onClick={go}>
              <span class="fday" style={`--bg:${dayBg(aim.day)};--ink:${dayInk(aim.day)}`}>
                <b>{aim.month ? <Icon name="calendar-blank" size={20} /> : w.day(aim.day, { day: 'numeric' }).replace(/\D/g, '')}</b>
                <i>{w.month(aim.day, 'short')}</i>
              </span>
              <span class="fbody">
                <b>{aim.month ? w.day(aim.day, { month: 'long', year: 'numeric' }) : w.full(aim.day, yearOf(aim.day) !== yearOf(t))}</b>
                <em>{aim.month ? tr`Go to the month` : tr`Go to the day, ${store.day(aim.day).length ? many(store.day(aim.day).length, 'event') : tr`nothing planned`}`}</em>
              </span>
              <Icon name="arrow-right" size={17} />
            </button>
          </li>
        </ul>
      )}
      {p && (
        <p class="insight">
          {told}
          {p.last && ` ${tr`Last ${relativeDay(p.last.day, t).toLowerCase()}.`}`}
          {p.next && ` ${tr`Next ${relativeDay(p.next.day, t).toLowerCase()}.`}`}
        </p>
      )}
      {list(tr`Coming up`, r.ahead, 'ahead')}
      {list(tr`Earlier`, r.past, 'past')}
      {q.trim() && !aim && !r.ahead.length && !r.past.length && <p class="nothing">{tr`Nothing with “${q.trim()}” in it.`}</p>}
    </Sheet>
  );
}
