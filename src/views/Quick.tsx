/** Write it the way you would say it. The panel takes the colour of the day you mean. */
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DAY_MS, isoDate, parseIsoDate, type Day } from '../core/cal.ts';
import { relativeDay, span } from '../core/locale.ts';
import { describeRule, parseQuick, type Parse } from '../core/nlp.ts';
import { asTodo, plainTitle } from '../core/store.ts';
import { habitFor, suggest, usualHour, type Habit } from '../core/suggest.ts';
import type { Draft } from '../core/types.ts';
import { Crest } from '../ui/Crest.tsx';
import { Icon } from '../ui/Icon.tsx';
import { draft } from '../ui/hot.ts';
import { EASE, run, wide } from '../ui/motion.ts';
import { surface } from '../ui/tone.ts';
import { addDraft, blankDraft, defaultCalendar, gone, locale, names, now, nowMin, pop, push, store, today, writable } from '../state.ts';
import { alarmText, toneOf } from './EventSheet.tsx';

interface Manual {
  day?: Day;
  start?: number | null;
  calId?: string;
  alert?: number | null;
}

export function toDraft(p: Parse, base: { day?: Day; from?: number; to?: number }, m: Manual, todo: boolean, habit?: Habit): { d: Draft; guess: boolean } {
  const day = m.day ?? p.day ?? base.day ?? today.value;
  let guess = false;
  let start = m.start !== undefined ? m.start : (p.start ?? base.from ?? null);
  if (start === null && m.start === undefined && !todo && p.endDay === null) {
    start = habit?.start ?? usualHour(p.title);
    guess = start !== null;
  }
  const isTodo = todo || p.todo;
  const allDay = isTodo || start === null;
  const len = p.length ?? (p.end !== null && p.start !== null ? p.end - p.start : null) ?? (base.to && base.from !== undefined && p.start === null && m.start === undefined ? base.to - base.from : null) ?? habit?.length;
  const d = blankDraft(day, start ?? 540, (start ?? 540) + (len ?? (blankDraft(day, 0).end - day * DAY_MS) / 60_000));
  d.title = isTodo ? asTodo(p.title, false) : p.title;
  const named = p.calendar && writable.value.find((c) => c.name === p.calendar)?.id;
  d.calId = m.calId ?? named ?? (habit && writable.value.some((c) => c.id === habit.calId) ? habit.calId : (defaultCalendar.value?.id ?? ''));
  d.place = p.place || habit?.place || '';
  d.rule = p.rule;
  if (allDay) {
    d.allDay = true;
    d.start = day * DAY_MS;
    d.end = ((p.endDay ?? day) + 1) * DAY_MS;
    d.alarms = [];
  }
  const alert = m.alert !== undefined ? m.alert : p.alert !== null ? -p.alert : undefined;
  if (alert !== undefined) d.alarms = alert === null ? [] : [alert];
  return { d, guess };
}

export function Quick({ n: id, leaving, text: first = '', day, from, to, todo: asked = false }: { n: number; leaving?: boolean; text?: string; day?: Day; from?: number; to?: number; todo?: boolean }) {
  const [text, setText] = useState(first);
  draft.text = text;
  const [man, setMan] = useState<Manual>({});
  const [todo, setTodo] = useState(asked);
  const [taken, setTaken] = useState<Habit | undefined>();
  const panel = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const n = names.value;
  const p = useMemo(() => parseQuick(text, { today: today.value, now: nowMin.value, locale: locale.value.tag, dayFirst: locale.value.dayFirst, calendars: writable.value.map((c) => c.name) }), [text]);
  const habit = taken && p.title.toLowerCase().startsWith(taken.title.toLowerCase()) ? taken : habitFor(store, p.title);
  const { d, guess } = toDraft(p, { day, from, to }, man, todo, habit);
  const on = Math.floor(d.start / DAY_MS);
  const tone = toneOf(on);
  const start = Math.round((d.start - on * DAY_MS) / 60_000);
  const end = Math.round((d.end - on * DAY_MS) / 60_000);
  const cal = store.calendar(d.calId);
  const ideas = useMemo(() => (p.title === taken?.title ? [] : suggest(store, p.title, now.value, 3)), [p.title, taken]);
  const clash = d.allDay ? [] : store.day(on).filter((o) => !o.allDay && !o.ev.free && o.startMin < end && o.endMin > start && o.day === on);
  const last = Math.floor((d.end - 1) / DAY_MS);

  useLayoutEffect(() => {
    void run(panel.current, [{ transform: wide.value ? 'translateY(-30px)' : 'translateY(-104%)', opacity: wide.value ? 0 : 1 }, { transform: 'none', opacity: 1 }], 560, EASE.float);
    input.current?.focus({ preventScroll: true });
    input.current?.setSelectionRange(first.length, first.length);
  }, []);
  useLayoutEffect(() => {
    if (!leaving) return;
    input.current?.blur();
    void run(panel.current, [{ transform: 'none' }, { transform: 'translateY(-108%)' }], 260, 'cubic-bezier(.4,0,.9,.6)').then(() => gone(id));
  }, [leaving]);
  useLayoutEffect(() => {
    const t = input.current!;
    t.style.height = '0';
    t.style.height = `${Math.min(150, t.scrollHeight)}px`;
    if (mirror.current) mirror.current.scrollTop = t.scrollTop;
  }, [text]);

  const save = () => {
    if (!p.title.trim()) return input.current?.focus();
    pop(id);
    addDraft(d);
  };
  const marks = [];
  let at = 0;
  for (const k of p.tokens) {
    marks.push(text.slice(at, k.from), <mark key={k.from}>{text.slice(k.from, k.to)}</mark>);
    at = k.to;
  }
  marks.push(text.slice(at), '\u200b');

  return (
    <div class="layer quicklayer">
      <div class={`veil${leaving ? ' off' : ''}`} onClick={() => pop(id)} />
      <form class="quick" ref={panel} aria-label="Add something" style={surface(tone.bg, tone.ink)} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div class="qtext">
          <div class="mirror" ref={mirror} aria-hidden="true">{marks}</div>
          <textarea
            ref={input}
            rows={1}
            value={text}
            placeholder={todo ? 'What needs doing?' : 'Dinner with Maya Friday at 7'}
            aria-label="Describe it"
            enterkeyhint="done"
            autocomplete="off"
            autocapitalize="sentences"
            onInput={(e) => setText(e.currentTarget.value.replace(/\n/g, ' '))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                save();
              }
            }}
          />
        </div>
        <div class="qchips">
          <label class="chip live">
            <Icon name="calendar-blank" size={16} />
            {on - today.value >= 0 && on - today.value < 2 ? relativeDay(on, today.value) : n.day(on, { weekday: 'short', day: 'numeric', month: 'short' })}
            {d.allDay && last > on ? ` – ${n.day(last, { day: 'numeric', month: 'short' })}` : ''}
            <input type="date" value={isoDate(on)} onInput={(e) => { const v = parseIsoDate(e.currentTarget.value); if (v !== null) setMan({ ...man, day: v }); }} aria-label="Date" />
          </label>
          {!todo && !p.todo && (
            <label class={`chip live${guess ? ' guess' : ''}`}>
              <Icon name="clock" size={16} />
              {d.allDay ? 'All day' : `${n.time(start)} – ${n.time(end)}`}
              <input type="time" value={d.allDay ? '' : `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`} onInput={(e) => { const [h, m] = e.currentTarget.value.split(':').map(Number); setMan({ ...man, start: Number.isFinite(h) ? h * 60 + m : null }); }} aria-label="Start time" />
            </label>
          )}
          <label class="chip live">
            <s class="dot" style={`--c:${cal?.color}`} />
            <span class="ell">{cal?.name ?? 'No calendar'}</span>
            <select value={d.calId} onChange={(e) => setMan({ ...man, calId: e.currentTarget.value })} aria-label="Calendar">
              {writable.value.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          {d.rule && <span class="chip"><Icon name="repeat" size={16} /><span class="ell">{describeRule(d.rule, (i, w) => n.wd(i, w))}</span></span>}
          {d.place && <span class="chip"><Icon name="map-pin" size={16} /><span class="ell">{d.place}</span></span>}
          {d.alarms.map((a) => <span key={a} class="chip"><Icon name="bell" size={16} />{alarmText(a)}</span>)}
        </div>
        {clash.length > 0 && p.title && (
          <p class="qnote"><Icon name="warning-circle" size={16} />Overlaps {clash.map((o) => `${plainTitle(o.ev.title)} (${n.time(o.startMin)})`).slice(0, 2).join(' and ')}</p>
        )}
        {ideas.length > 0 && (
          <ul class="ideas" aria-label="Suggestions">
            {ideas.map((h) => (
              <li key={h.title}>
                <button type="button" onClick={() => { setTaken(h); setTodo(h.todo); const rest = p.title && text.startsWith(p.title) ? text.slice(p.title.length) : ''; setText(h.title + rest); input.current?.focus(); }}>
                  <s class="dot" style={`--c:${store.calendar(h.calId)?.color}`} />
                  <span>{h.title}</span>
                  <em>{h.start !== null ? `${n.time(h.start)}, ${span(h.length)}` : ''}</em>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div class="qfoot">
          <button type="button" class={`chip${todo ? ' on' : ''}`} aria-pressed={todo} onClick={() => { setTodo(!todo); input.current?.focus(); }}><Icon name="check-circle-fill" size={16} />To-do</button>
          <button type="button" class="chip" onClick={() => { pop(id); push({ kind: 'edit', draft: d }); }}>Details</button>
          <button class="primary small" disabled={!p.title.trim()}>Add</button>
        </div>
        <Crest h={13} seed={3} width={820} class="under" />
      </form>
    </div>
  );
}
