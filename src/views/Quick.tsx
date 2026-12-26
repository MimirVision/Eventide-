/** Write it the way you would say it. The panel takes the colour of the day you mean. */
import type { ComponentChild } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DAY_MS, type Day } from '../core/cal.ts';
import { toHex } from '../core/color.ts';
import type { Start } from '../core/drive.ts';
import { untilOn } from '../core/event.ts';
import { andList, cap, distant, relativeDay, span } from '../core/locale.ts';
import { parseQuick, type Parse } from '../core/nlp.ts';
import { firstOn } from '../core/rrule.ts';
import { asTodo, inShort } from '../core/store.ts';
import { habitFor, offers, placeNames, suggest, usualHour, whole, type Habit, type Spot } from '../core/suggest.ts';
import type { Draft } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { on as ringing } from '../data/bell.ts';
import { Field } from '../ui/bits.tsx';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { useBeside, type Anchor } from '../ui/beside.ts';
import { draft } from '../ui/hot.ts';
import { composing, entered, primeKeyboard, useBack } from '../ui/keyboard.ts';
import { calm, EASE, leave, run, wide } from '../ui/motion.ts';
import { Tide } from '../ui/Tide.tsx';
import { surface } from '../ui/tone.ts';
import { addDraft, aimedAt, blankDraft, defaultCalendar, gone, holidayCountry, locale, names, now, nowMin, pop, PREVIEW, push, say, store, today, writable, zone } from '../state.ts';
import { alarmText, ruleText } from './actions.ts';
import { planned } from './drop.ts';
import { tripText, useTrips } from './Drive.tsx';
import { toneOf } from './EventSheet.tsx';
import { Finds, PlaceField, useAddresses } from './PlaceField.tsx';
import { onMap } from './rows.ts';

/** What has been set, or taken away, by hand. It wins over the text. */
interface Manual {
  day?: Day;
  start?: number | null;
  calId?: string;
  alert?: null;
  rule?: null;
  /** None after all, or one that was looked up, for what the text said at the time. */
  place?: '' | (Spot & { of: string });
  /** From where they drive there: then it has the time that takes. */
  from?: Start['from'];
}

/** Everything beside the text, to go on with after it was closed by a slip. */
export interface ByHand {
  man: Manual;
  /** Parts of the text that are only words after all. */
  words: string[];
  taken?: Habit;
}

export function toDraft(p: Parse, base: { day?: Day; last?: Day; from?: number; to?: number }, m: Manual, todo: boolean, habit?: Habit): { d: Draft; guess: boolean } {
  const rule = m.rule === undefined ? p.rule : null;
  let day = m.day ?? p.day ?? base.day ?? today.value;
  if (rule) day = firstOn(rule, day);
  // "3–5 January" moved to another start is still three days.
  // Drawn across several days it has those, unless the text says otherwise.
  const drawn = p.day === null && p.start === null && base.last !== undefined && base.day !== undefined ? base.last - base.day : 0;
  const lastDay = p.endDay !== null ? p.endDay + day - (p.day ?? day) : day + (p.more || drawn);
  let guess = false;
  let start = m.start !== undefined ? m.start : p.whole ? null : (p.start ?? base.from ?? null);
  if (start === null && m.start === undefined && !todo && !p.whole && lastDay === day) {
    start = habit?.start ?? usualHour(p.title, locale.value.tag);
    guess = start !== null;
  }
  const allDay = todo || start === null;
  const len = p.length ?? (p.end !== null && p.start !== null ? p.end - p.start : null) ?? (base.to && base.from !== undefined && p.start === null && m.start === undefined ? base.to - base.from : null) ?? habit?.length;
  const d = blankDraft(day, start ?? 540, (start ?? 540) + (len ?? (blankDraft(day, 0).end - day * DAY_MS) / 60_000));
  d.title = todo ? asTodo(p.title, false) : p.title;
  const named = p.calendar && writable.value.find((c) => c.name === p.calendar)?.id;
  d.calId = m.calId ?? named ?? aimedAt()?.id ?? (habit && writable.value.some((c) => c.id === habit.calId) ? habit.calId : (defaultCalendar.value?.id ?? ''));
  // The address of a place that has been used before comes along with its name.
  const looked = m.place && m.place.of === p.place ? m.place : null;
  const { place, geo } = looked ?? whole(store, p.place || (m.place === '' ? '' : (habit?.place ?? '')));
  Object.assign(d, { place, geo });
  d.url = p.url;
  if (allDay) {
    d.allDay = true;
    d.start = day * DAY_MS;
    d.end = (Math.max(day, lastDay) + 1) * DAY_MS;
    d.alarms = [];
  }
  d.rule = rule && p.until !== null ? { ...rule, until: untilOn(Math.max(day, p.until), allDay, zone.value) } : rule;
  if (m.alert === null) Object.assign(d, { alarms: [], mute: ringing.value }); // taken away by hand: then it should not ring as usual either
  else if (p.alert !== null) {
    // Something without an hour rings at nine in the morning, on the day itself or as many days before.
    const at = allDay ? 540 - Math.floor(p.alert / 1440) * 1440 : -p.alert;
    d.alarms = allDay && day * 1440 + at <= today.value * 1440 + nowMin.value ? [] : [at];
  }
  return { d, guess };
}

export function Quick({ n: id, leaving, text: first = '', day, last: until, from, to, todo: asked, set, by }: { n: number; leaving?: boolean; text?: string; day?: Day; last?: Day; from?: number; to?: number; todo?: boolean; set?: ByHand; by?: Anchor }) {
  const [text, setText] = useState(first);
  draft.text = text;
  const [man, setMan] = useState<Manual>(set?.man ?? {});
  /** Pressed or not; until then the text decides. */
  const [ticked, setTicked] = useState(asked);
  const [words, setWords] = useState(set?.words ?? []);
  const [taken, setTaken] = useState(set?.taken);
  /** The place is being looked up, and has the panel to itself. */
  const [placing, setPlacing] = useState(false);
  const panel = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const n = names.value;
  const { tag, region, dayFirst, h12 } = locale.value;
  const read = (s: string) => parseQuick(s, { today: today.value, now: nowMin.value, on: day === today.value ? undefined : day, locale: tag, region, dayFirst, h12, holidays: holidayCountry.value, calendars: writable.value.map((c) => c.name), places: placeNames(store), words });
  const p = useMemo(() => read(text), [text, words]);
  // The first readings have every word list to build. Better once the panel has come to rest than at the first key.
  useEffect(() => {
    const t = ['D', 'Di', 'Dinner friday 19:30'].map((s, i) => setTimeout(() => read(s), 600 + 150 * i));
    return () => t.forEach(clearTimeout);
  }, []);
  const todo = ticked ?? p.todo;
  const habit = taken && p.title.toLowerCase().startsWith(taken.title.toLowerCase()) ? taken : habitFor(store, p.title);
  const { d, guess } = toDraft(p, { day, last: until, from, to }, man, todo, habit);
  const on = Math.floor(d.start / DAY_MS);
  const tone = toneOf(on);
  const start = Math.round((d.start - on * DAY_MS) / 60_000);
  const end = Math.round((d.end - on * DAY_MS) / 60_000);
  const cal = store.calendar(d.calId);
  const ideas = useMemo(() => (p.title && p.title === taken?.title ? [] : p.title ? suggest(store, p.title, now.value, 3) : offers(store, on, now.value, 3)), [p.title, taken, on, store.version.value]);
  const clash = d.allDay ? [] : store.day(on).filter((o) => !o.allDay && !o.ev.free && o.startMin < end && o.endMin > start && o.day === on);
  const last = Math.floor((d.end - 1) / DAY_MS);
  // A place that was only named: where it is, for the map and the car.
  const named = !PREVIEW && !placing && !todo && !!p.place && d.place === p.place && !d.geo && p.place.length > 2 && onMap(p.place) && !placeNames(store).some((x) => x.toLowerCase() === p.place.toLowerCase());
  const { found } = useAddresses(named ? p.place : '', 500);
  const setPlace = ({ place, geo }: Spot) => setMan({ ...man, place: { place, geo, of: p.place } });
  const { trips } = useTrips(d.allDay ? null : d.geo, on, start);
  const trip = trips.find((t) => t.from === man.from);
  if (trip) d.travel = trip.min;

  const card = by && wide.value ? by : null;
  useBeside(panel, card, () => pop(id), true);
  useLayoutEffect(() => {
    if (card && !leaving) planned.value = { day: on, last: Math.max(on, last), from: d.allDay ? null : start, to: end, text: p.title, color: cal?.color };
  });
  useEffect(() => () => void (card && (planned.value = null)), []);

  useLayoutEffect(() => {
    const fades = wide.value || calm.value;
    if (card) void run(panel.current, [{ transform: 'scale(.9)', opacity: 0 }, { transform: 'none', opacity: 1 }], 300);
    else void run(panel.current, [{ transform: fades ? 'translateY(-30px)' : 'translateY(-104%)', opacity: fades ? 0 : 1 }, { transform: 'none', opacity: 1 }], 560, EASE.float);
    input.current?.focus({ preventScroll: true });
    input.current?.setSelectionRange(first.length, first.length);
  }, []);
  useLayoutEffect(() => {
    if (!leaving) return;
    input.current?.blur();
    const el = panel.current!;
    const up = `translateY(${-Math.ceil(el.offsetHeight * 1.08)}px)`;
    if (card) planned.value = null;
    void (card ? leave(el, { transform: 'scale(.96)', opacity: 0 }, 130) : wide.value || calm.value ? leave(el, { transform: 'translateY(-30px)', opacity: 0 }, 200, 'ease-in') : leave(el, { transform: up }, 260, 'cubic-bezier(.4,0,.9,.6)')).then(() => gone(id));
  }, [leaving]);
  useBack(panel, leaving);
  useLayoutEffect(() => {
    const t = input.current!;
    t.style.height = '0';
    t.style.height = `${Math.min(150, t.scrollHeight)}px`;
    if (mirror.current) mirror.current.scrollTop = t.scrollTop;
  }, [text]);

  const done = useRef(false);
  const save = () => {
    if (!p.title.trim() || !writable.value.length) return input.current?.focus();
    done.current = true;
    pop(id);
    addDraft(d);
  };
  useEffect(() => {
    if (leaving && !done.current && text.trim()) say(tr`Not added`, { label: tr`Keep writing`, run: () => push({ kind: 'quick', text, day, last: until, from, to, todo: ticked, set: { man, words, taken }, by }) });
  }, [leaving]);
  const drop = (x: Partial<Manual>) => {
    setMan({ ...man, ...x });
    input.current?.focus();
  };
  const place = () => {
    primeKeyboard();
    setPlacing(true);
  };
  const placed = (through: boolean) => {
    setPlacing(false);
    // Emptied there, the words in the text are no place either.
    if (!d.place && p.place) back('place');
    else if (through) input.current?.focus();
  };
  /** Read as a place or a link, meant as part of the name: it goes back there. */
  const back = (kind: 'place' | 'link') => {
    const k = p.tokens.find((x) => x.kind === kind);
    if (k) setWords([...words, text.slice(k.from, k.to)]);
    if (kind === 'place') setMan({ ...man, place: k ? undefined : '' });
    input.current?.focus();
  };
  const use = (h: Habit) => {
    const i = p.title ? text.toLowerCase().indexOf(p.title.toLowerCase()) : -1;
    setTaken(h);
    setTicked(h.todo || undefined);
    // What was already said about when and where stays.
    setText(i >= 0 ? text.slice(0, i) + h.title + text.slice(i + p.title.length) : [h.title, ...p.tokens.map((k) => text.slice(k.from, k.to))].join(' '));
    input.current?.focus();
  };
  const marks = [];
  let at = 0;
  for (const k of p.tokens) {
    marks.push(text.slice(at, k.from), <mark key={k.from}>{text.slice(k.from, k.to)}</mark>);
    at = k.to;
  }
  marks.push(text.slice(at), '\u200b');

  // On its way out it stays as it was. What has just been added would otherwise be said to overlap with itself.
  const shown = useRef<ComponentChild>(null);
  if (!leaving || !shown.current) shown.current = (
    <form class="quick" ref={panel} aria-label={tr`Add something`} style={surface(tone.bg, tone.ink)} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Tide bg={toHex(tone.bg)} seed={3} width={820} down foam />
      <div class="qtext">
        <div class="mirror" ref={mirror} aria-hidden="true">{marks}</div>
        <textarea
          ref={input}
          rows={1}
          value={text}
          placeholder={todo ? tr`What needs doing?` : tr`Dinner Friday at\u00a07`}
          aria-label={tr`Describe it`}
          enterkeyhint="done"
          autocomplete="off"
          autocapitalize="sentences"
          onInput={(e) => setText(e.currentTarget.value.replace(/\n/g, ' '))}
          onKeyDown={(e) => {
            if (entered(e)) {
              e.preventDefault();
              save();
            }
          }}
        />
      </div>
      {placing ? (
        <div class="qplace" onKeyDown={(e) => e.key === 'Escape' && !composing(e) && (e.stopPropagation(), placed(true))}>
          <PlaceField place={d.place} set={setPlace} done={placed} />
        </div>
      ) : (
        <>
          <div class="qroom">
            <div class="qchips">
              <label class="chip live">
                <Icon name="calendar-blank" size={16} />
                {on - today.value >= 0 && on - today.value < 2 ? relativeDay(on, today.value) : cap(n.date(on, today.value))}
                {d.allDay && last > on ? ` – ${n.dayMonth(last, 'short', distant(last, today.value))}` : ''}
                <Field type="date" value={on} label={tr`Date`} set={(v) => setMan({ ...man, day: v })} />
              </label>
              {!todo && (
                <label class={`chip live${guess ? ' guess' : ''}`}>
                  <Icon name="clock" size={16} />
                  {d.allDay ? tr`All day` : `${n.time(start)} – ${n.time(end)}`}
                  <Field type="time" value={d.allDay ? null : start} label={tr`Start time`} set={(m) => setMan({ ...man, start: m })} clear={() => setMan({ ...man, start: null })} />
                </label>
              )}
              <label class="chip live">
                <s class="dot" style={`--c:${cal?.color}`} />
                <span class="ell">{cal?.name ?? tr`No calendar`}</span>
                <select value={d.calId} onChange={(e) => setMan({ ...man, calId: e.currentTarget.value })} aria-label={tr`Calendar`}>
                  {writable.value.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              {d.place ? (
                <span class="chip twin">
                  <button type="button" onClick={place}><Icon name="map-pin" size={16} /><span class="ell">{d.place.split('\n')[0]}</span></button>
                  <button type="button" aria-label={tr`${d.place.split('\n')[0]}. Remove`} onClick={() => back('place')}><Icon name="x" size={12} /></button>
                </span>
              ) : (
                !todo && <button type="button" class="chip" onClick={place}><Icon name="map-pin" size={16} />{tr`Place`}</button>
              )}
              {trip ? <Extra icon="car" text={tripText(trip)} off={() => drop({ from: undefined })} /> : trips.slice(0, 2).map((t) => (
                <button key={t.from} type="button" class="chip guess" aria-label={tr`Add ${tripText(t)}`} onClick={() => drop({ from: t.from })}><Icon name="car" size={16} /><span class="ell">{tripText(t)}</span></button>
              ))}
              {d.rule && <Extra icon="repeat" text={ruleText(d.rule, d.tz)} off={() => drop({ rule: null })} />}
              {d.url && <Extra icon="link-simple" text={d.url.replace(/^https?:\/\/(?:www\.)?/i, '')} off={() => back('link')} />}
              {d.alarms.map((a) => <Extra key={a} icon="bell" text={alarmText(a, d.allDay)} off={() => drop({ alert: null })} />)}
            </div>
            {clash.length > 0 && p.title && (
              <p class="qnote"><Icon name="warning-circle" size={16} />{tr`Overlaps ${andList(clash.slice(0, 2).map((o) => `${inShort(o.ev.title)} (${n.time(o.startMin)})`))}`}</p>
            )}
            {found.length > 0 ? (
              <Finds pins list={found.slice(0, 2)} pick={(f) => { setPlace({ place: f.place, geo: f.geo }); input.current?.focus(); }} />
            ) : ideas.length > 0 && (
              <ul class="ideas" aria-label={tr`Suggestions`}>
                {ideas.map((h) => (
                  <li key={h.title}>
                    <button type="button" onClick={() => use(h)}>
                      <s class="dot" style={`--c:${store.calendar(h.calId)?.color}`} />
                      <span>{h.title}</span>
                      <em>{h.start !== null && from === undefined ? `${n.time(h.start)}, ${span(h.length)}` : ''}</em>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!writable.value.length && (
              <p class="qnote">
                <Icon name="warning-circle" size={16} />
                <span>{tr`None of your calendars can be changed from here.`} <button type="button" class="inline" onClick={() => { done.current = true; pop(id); push({ kind: 'menu' }); }}>{tr`See them`}</button></span>
              </p>
            )}
          </div>
          <div class="qfoot">
            <button type="button" class={`chip${todo ? ' on' : ''}`} aria-pressed={todo} onClick={() => { setTicked(!todo); input.current?.focus(); }}><Icon name="check-circle-fill" size={16} />{tr`To-do`}</button>
            <button type="button" class="chip" onClick={() => { done.current = true; pop(id); push({ kind: 'edit', draft: text.trim() || todo || !d.allDay ? d : { ...blankDraft(on), calId: d.calId } }); }}>{tr`Details`}</button>
            <button class="primary small" disabled={!p.title.trim() || !writable.value.length}>{tr`Add`}</button>
          </div>
        </>
      )}
    </form>
  );
  return (
    <div class={`layer quicklayer${card ? ' beside' : ''}`}>
      {!card && <div class={`veil${leaving ? ' off' : ''}`} onClick={() => pop(id)} />}
      {shown.current}
    </div>
  );
}

/** Something understood from the text that can be dropped with a tap. */
const Extra = ({ icon, text, off }: { icon: IconName; text: string; off: () => void }) => (
  <button type="button" class="chip" aria-label={tr`${text}. Remove`} onClick={off}>
    <Icon name={icon} size={16} />
    <span class="ell">{text}</span>
    <Icon name="x" size={12} />
  </button>
);
