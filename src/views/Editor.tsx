/** Every field, for when one line is not enough. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DAY_MS, daysInMonth, dow, fromDay, type Day } from '../core/cal.ts';
import { asLink, draftOf, endAt, lastDay as endOf, meant, moveRule, newRhythm, untilOn } from '../core/event.ts';
import { andList, span, spanShort, within } from '../core/locale.ts';
import { firstOn, formatRule, parseRule, WD, type RRule } from '../core/rrule.ts';
import { asTodo, inShort, plainTitle, todoState } from '../core/store.ts';
import { zoneFor } from '../core/tz.ts';
import type { Draft, Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { Chip, Field, Toggle } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { entered } from '../ui/keyboard.ts';
import { calm, clamp } from '../ui/motion.ts';
import { PlaceField } from './PlaceField.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { addDraft, blankDraft, layers, names, pop, push, saveDraft, say, store, weekStart, writable, zone } from '../state.ts';
import { alarmText, ruleText, usualAlert } from './actions.ts';
import { Trips } from './Drive.tsx';
import { toneOf } from './EventSheet.tsx';
import { colorOf } from './rows.ts';

const day = (ms: number): Day => Math.floor(ms / DAY_MS);
const mins = (ms: number) => Math.round((ms - day(ms) * DAY_MS) / 60_000);

/** The box in front of a to-do is a switch here, not part of its title. */
const unticked = (d: Draft): Draft => (todoState(d.title) ? { ...d, title: plainTitle(d.title) } : d);

export function Editor({ n: id, leaving, draft, todo: ticked, occ }: { n: number; leaving?: boolean; draft: Draft; todo?: boolean; occ?: Occ }) {
  const [d, setD] = useState<Draft>(() => unticked(draft));
  const [todo, setTodo] = useState(ticked ?? !!todoState(draft.title));
  const base = useMemo(() => occ && draftOf(occ), [occ]);
  const title = useRef<HTMLTextAreaElement>(null);
  const up = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const on = day(d.start);
  const len = d.end - d.start;
  const lastDay = d.allDay ? day(d.end - 1) : day(d.end);
  const away = !d.allDay && d.tz !== zone.value.id;

  /** As it was with a time, in case "all day" is switched on by mistake. */
  const timed = useRef<Draft | null>(null);

  /** The day its rhythm was said of, unless that is the one the series has had all along. */
  const [said, setSaid] = useState<Day | null>(() => (occ && !newRhythm(occ, draft) ? null : on));
  /** The rule as it is on the day chosen above. A series moves as a whole, and so does "the second Tuesday". Somebody who has just said Monday and Friday means those. */
  const rule = useMemo((): RRule | null => {
    const r = d.rule;
    if (!r) return null;
    const due = occ && meant(occ);
    const from = said ?? day(due!);
    const moved = said === null ? on !== day(base!.start) : r.freq === 'MONTHLY' && r.byday.length === 1 && r.byday[0].n;
    const along = moved ? moveRule(r, from, on) : r;
    if (!r.until) return along;
    // Its last day moves along with it, unless that was chosen here.
    const own = said === null && r.until === base!.rule?.until;
    const z = zoneFor(d.tz) ?? zone.value;
    const last = endOf(r.until, z, own ? due! - from * DAY_MS : 0)! + (own && moved ? on - from : 0);
    return { ...along, until: untilOn(Math.max(on, last), d.allDay, z) };
  }, [d.rule, d.allDay, d.tz, on, said]);
  const repeat = (r: RRule | null) => {
    // Its own rhythm, perhaps by a detour, and at most another end: the series is what it was.
    const own = base?.rule && r && !newRhythm(occ!, { ...d, rule: r });
    setSaid(own ? null : on);
    up({ rule: own ? { ...base.rule!, until: r.until === rule?.until ? d.rule!.until : r.until, count: r.count } : r });
  };
  const start = (ms: number) => up({ start: ms, end: ms + len });
  /** The end as it was when one of its fields was entered: on the way to 22:30, keys and wheels pass through 02:30, which is not meant. */
  const kept = useRef(d.end);
  const enter = () => (kept.current = d.end);
  const allDay = (v: boolean) => {
    if (v) {
      timed.current = d;
      up({ allDay: true, start: on * DAY_MS, end: (Math.max(on, day(d.end - 1)) + 1) * DAY_MS, alarms: [], travel: 0 });
    } else {
      const was = timed.current;
      const first = was ?? blankDraft(on);
      const from = on * DAY_MS + first.start - day(first.start) * DAY_MS;
      up({ allDay: false, start: from, end: from + first.end - first.start, alarms: first.alarms, travel: first.travel });
      setTodo(false);
    }
  };
  const save = async () => {
    // "Mondays" starts on a Monday. A series that is one already finds its own first day.
    const wait = rule && !occ?.repeats ? (firstOn(rule, on) - on) * DAY_MS : 0;
    // Its own rhythm is handed on as it was, and moved there, together with all that belongs to the series.
    const own = said === null && d.rule && { ...d.rule, until: d.rule.until === base!.rule?.until ? d.rule.until : rule!.until };
    const out = { ...d, rule: own || rule, start: d.start + wait, end: d.end + wait, url: d.url === base?.url ? d.url : asLink(d.url), title: todo ? asTodo(d.title.trim() || tr`To-do`, !!occ && todoState(occ.ev.title) === 'done') : d.title.trim() || tr`New event` };
    if (occ) {
      if (!(await saveDraft(occ, out))) return;
      const under = layers.value.find((l) => l.kind === 'event' && !l.leaving);
      if (under) pop(under.n);
    } else addDraft(out);
    done.current = true;
    pop(id);
  };
  // Closed by a slip of the finger: what was written here is still one tap away.
  const done = useRef(false);
  useEffect(() => {
    if (!leaving || done.current) return;
    const written = base ? JSON.stringify([d, todo]) !== JSON.stringify([unticked(base), !!todoState(base.title)]) : (d.title + d.place + d.notes + d.url).trim();
    if (written) say(tr`Not saved`, { label: tr`Keep editing`, run: () => push({ kind: 'edit', draft: d, todo, occ }) });
  }, [leaving]);
  // The title is as tall as its text, from the start and after the phone is turned.
  useLayoutEffect(() => {
    const el = title.current!;
    let w = 0;
    const fit = () => {
      if (el.clientWidth === w) return;
      w = el.clientWidth;
      el.style.height = '0';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [d.title]);
  const theirs = occ && occ.ev.people.length > 0;
  const usual = usualAlert(d.calId, d.allDay, d.travel);
  return (
    <Sheet
      n={id}
      leaving={leaving}
      tall
      tone={toneOf(on)}
      label={occ ? tr`Edit event` : tr`New event`}
      class="editor"
      footer={
        <div class="savebar">
          <button class="chip" onClick={() => pop(id)}>{tr`Cancel`}</button>
          <button class="primary small" onClick={() => void save()}>{occ ? tr`Save` : tr`Add`}</button>
        </div>
      }
    >
      <textarea ref={title} class="bigtitle" rows={1} value={d.title} placeholder={tr`Title`} aria-label={tr`Title`} enterkeyhint="done" autocomplete="off"
        onInput={(e) => up({ title: e.currentTarget.value.replace(/\n/g, ' ') })}
        onKeyDown={(e) => {
          if (!entered(e) || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          const next = e.currentTarget.parentElement!.querySelector<HTMLElement>('.when .typed');
          if (next) next.focus();
          else e.currentTarget.blur();
        }} />
      <div class="calrow" role="radiogroup" aria-label={tr`Calendar`}>
        {writable.value.filter((c) => !theirs || c.id === d.calId).map((c) => (
          <button key={c.id} role="radio" aria-checked={c.id === d.calId} class={`chip${c.id === d.calId ? ' on' : ''}`} onClick={() => up({ calId: c.id })}>
            <s class="dot" style={`--c:${c.color}`} />
            <span class="ell">{c.name}</span>
          </button>
        ))}
      </div>

      <div class="group when">
        <label class="line">
          <span>{tr`All day`}</span>
          <Toggle on={d.allDay} onChange={allDay} label={tr`All day`} />
        </label>
        {d.allDay && (
          <label class="line">
            <span>{tr`To-do`}{' '}<em>{tr`rolls over until it is done`}</em></span>
            <Toggle on={todo} onChange={setTodo} label={tr`To-do`} />
          </label>
        )}
        <div class="line">
          <span>{tr`Starts`}</span>
          <span class="pair">
            <Field type="date" value={on} label={tr`Start date`} set={(v) => start(v * DAY_MS + (d.start - on * DAY_MS))} />
            {!d.allDay && <Field type="time" value={mins(d.start)} label={tr`Start time`} set={(m) => start(on * DAY_MS + m * 60_000)} />}
          </span>
        </div>
        <div class="line">
          <span>{tr`Ends`}</span>
          <span class="pair">
            <Field type="date" value={lastDay} min={on} label={tr`End date`} enter={enter} set={(v) => {
              const end = v * DAY_MS + mins(kept.current) * 60_000;
              up({ end: d.allDay ? (v + 1) * DAY_MS : end > d.start ? end : d.start + 15 * 60_000 });
            }} />
            {!d.allDay && <Field type="time" value={mins(d.end)} label={tr`End time`} enter={enter} from={d.end - d.start <= DAY_MS ? mins(d.start) : undefined} set={(m) => up({ end: endAt(m, d.start, kept.current) })} />}
          </span>
        </div>
        {!d.allDay && <Lengths len={Math.round(len / 60_000)} set={(m) => up({ end: d.start + m * 60_000 })} />}
        {!d.allDay && !away && <Fit d={d} occ={occ} move={start} />}
        {away && <p class="fine">{tr`Times are in ${d.tz.replace(/_/g, ' ')}.`}</p>}
      </div>

      <div class="group">
        <PlaceField place={d.place} set={({ place, geo }) => up({ place, geo })} />
        {!d.allDay && (
          <label class="line">
            <span>{tr`Time to get there`}</span>
            <select value={d.travel} aria-label={tr`Travel time`} onChange={(e) => up({ travel: Number(e.currentTarget.value) })}>
              {[...new Set([0, 5, 10, 15, 20, 25, 30, 45, 60, 90, 120, d.travel])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m ? span(m) : tr`None`}</option>)}
            </select>
          </label>
        )}
        {!d.allDay && !away && <Trips to={d.geo} day={on} min={mins(d.start)} not={occ?.ev.key} travel={d.travel} set={(travel) => up({ travel })} />}
      </div>

      <div class="group">
        <RepeatField d={{ ...d, rule }} set={repeat} />
        <div class="line">
          <span>{tr`Alert`}</span>
          <span class="chosen">
            {usual !== null && !d.alarms.length && !d.mute && (
              <button class="chip" onClick={() => up({ mute: true })} aria-label={tr`Remove alert ${usual}`}>
                {usual}
                <Icon name="x" size={12} />
              </button>
            )}
            {d.alarms.map((a) => (
              <button key={a} class="chip" onClick={() => up({ alarms: d.alarms.filter((x) => x !== a), ...(usual !== null && { mute: true }) })} aria-label={tr`Remove alert ${alarmText(a, d.allDay)}`}>
                {alarmText(a, d.allDay)}
                <Icon name="x" size={12} />
              </button>
            ))}
            <span class="chip live">
              <Icon name="plus" size={14} />
              {!d.alarms.length && (usual === null || d.mute) && tr`Add`}
              <select value="" aria-label={tr`Add an alert`} onChange={(e) => {
                const { value } = e.currentTarget;
                const v = Number(value);
                if (value === 'usual') up({ alarms: [], mute: false });
                else if (value && !d.alarms.includes(v)) up({ alarms: [...d.alarms, v].sort((a, b) => a - b) });
                e.currentTarget.value = '';
              }}>
                <option value="">{tr`Add an alert`}</option>
                {usual !== null && (d.mute || d.alarms.length > 0) && <option value="usual">{usual}</option>}
                {(d.allDay ? [540, -1440 + 540, -2880 + 540, -10080 + 540] : [0, -5, -10, -15, -30, -60, -120, -1440, -2880, -10080]).map((m) => (
                  <option key={m} value={m}>{alarmText(m, d.allDay)}</option>
                ))}
              </select>
            </span>
          </span>
        </div>
      </div>

      <div class="group">
        <label class="line text">
          <Icon name="link-simple" size={19} />
          <input type="url" inputMode="url" value={d.url} placeholder={tr`Link`} aria-label={tr`Link`} autocomplete="off" autocapitalize="off" onInput={(e) => up({ url: e.currentTarget.value })} />
        </label>
        <label class="line text notes">
          <Icon name="note-blank" size={19} />
          <textarea rows={3} value={d.notes} placeholder={tr`Notes`} aria-label={tr`Notes`} onInput={(e) => up({ notes: e.currentTarget.value })} />
        </label>
      </div>
      {theirs && <p class="fine">{tr`People already invited are kept. Inviting someone new, or moving this to another calendar, has to be done in Apple Calendar.`}</p>}
    </Sheet>
  );
}

const USUAL = [15, 30, 45, 60, 90, 120, 180];

/** How long it lasts, on one line. A length that is not a usual one has its place among them. */
function Lengths({ len, set }: { len: number; set: (min: number) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const all = len > 0 ? [...new Set([...USUAL, len])].sort((a, b) => a - b) : USUAL;
  // The one that is marked is in sight.
  useLayoutEffect(() => {
    const el = row.current!;
    const on = el.querySelector<HTMLElement>('.on');
    if (on) {
      const [least, most] = [on.offsetLeft + on.offsetWidth + 40 - el.clientWidth, on.offsetLeft - 40];
      el.scrollTo({ left: clamp(el.scrollLeft, least, Math.max(least, most)), behavior: moved.current && !calm.peek() ? 'smooth' : 'auto' });
    }
    moved.current = true;
  }, [len]);
  return (
    <div class="quicklen lens" ref={row} role="group" aria-label={tr`Length`}>
      {all.map((m) => <Chip key={m} on={len === m} onClick={() => set(m)}>{spanShort(m)}</Chip>)}
    </div>
  );
}

/** The day at a glance; slide the block to a gap. */
function Fit({ d, occ, move }: { d: Draft; occ?: Occ; move: (ms: number) => void }) {
  const on = day(d.start);
  const others = store.day(on).filter((o) => !o.allDay && o.id !== occ?.id);
  const a = 6 * 60;
  const b = 24 * 60;
  const x = (m: number) => ((clamp(m, a, b) - a) / (b - a)) * 100;
  const from = mins(d.start);
  const to = from + (d.end - d.start) / 60_000;
  const hit = others.filter((o) => !o.ev.free && (o.day < on ? 0 : o.startMin) < to && (o.endDay > on ? 1440 : o.endMin) > from);
  const n = names.value;
  const grab = useRef<number | null>(null);
  const at = (e: PointerEvent & { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    return a + ((e.clientX - r.left) / r.width) * (b - a);
  };
  return (
    <div class="fit nopull">
      <div class="fitbar"
        onPointerDown={(e) => { const m = at(e); grab.current = m >= from - 20 && m <= to + 20 ? m - from : (to - from) / 2; e.currentTarget.setPointerCapture(e.pointerId); if (m < from - 20 || m > to + 20) move(on * DAY_MS + clamp(Math.round((m - grab.current) / 15) * 15, 0, 1439) * 60_000); }}
        onPointerMove={(e) => !e.buttons ? (grab.current = null) : grab.current !== null && move(on * DAY_MS + clamp(Math.round((at(e) - grab.current) / 15) * 15, 0, 1425) * 60_000)}
        onPointerUp={() => (grab.current = null)} onPointerCancel={() => (grab.current = null)}>
        {others.map((o) => <s key={o.id} style={`left:${x(o.day < on ? 0 : o.startMin)}%;width:${Math.max(0.8, x(o.endDay > on ? 1440 : o.endMin) - x(o.day < on ? 0 : o.startMin))}%;--c:${colorOf(o)}`} />)}
        <b class={hit.length ? 'clash' : ''} style={`left:${x(from)}%;width:${Math.max(2, x(to) - x(from))}%`} />
      </div>
      <div class="fithours" aria-hidden="true">{[6, 9, 12, 15, 18, 21].map((h) => <span key={h} style={`left:${x(h * 60)}%`}>{n.hour(h)}</span>)}</div>
      <p>{hit.length ? <><Icon name="warning-circle" size={15} />{tr`Overlaps ${andList(hit.slice(0, 2).map((o) => inShort(o.ev.title)))}`}</> : others.length ? tr`Fits. Slide the block to move it.` : tr`Nothing else that day.`}</p>
    </div>
  );
}

// ---------------------------------------------------------------- repeating

type Preset = 'never' | 'daily' | 'weekdays' | 'weekly' | 'fortnight' | 'monthly' | 'nth' | 'last' | 'yearly' | 'custom';
function presets(on: Day): Partial<Record<Preset, string>> {
  const { y, m, d } = fromDay(on);
  const wd = WD[dow(on)];
  return {
    daily: 'FREQ=DAILY',
    weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    weekly: 'FREQ=WEEKLY',
    fortnight: 'FREQ=WEEKLY;INTERVAL=2',
    monthly: 'FREQ=MONTHLY',
    // Not every month has a fifth Friday, but each has a last one.
    ...(d < 29 && { nth: `FREQ=MONTHLY;BYDAY=${Math.ceil(d / 7)}${wd}` }),
    ...(d + 7 > daysInMonth(y, m) && { last: `FREQ=MONTHLY;BYDAY=-1${wd}` }),
    yearly: 'FREQ=YEARLY',
  };
}
const bare = (r: RRule) => formatRule({ ...r, until: undefined, count: undefined, wkst: 0 });

function RepeatField({ d, set }: { d: Draft; set: (r: RRule | null) => void }) {
  const on = day(d.start);
  const n = names.value;
  const list = useMemo(() => presets(on), [on]);
  const [custom, setCustom] = useState(false);
  const found = d.rule && (Object.entries(list).find(([, v]) => {
    const own = { ...d.rule! };
    // A weekly rule that names only its own weekday is still just "every week".
    if (own.freq === 'WEEKLY' && own.byday.length === 1 && own.byday[0].wd === dow(on)) own.byday = [];
    if (own.freq === 'MONTHLY' && own.bymonthday.length === 1 && own.bymonthday[0] === fromDay(on).d) own.bymonthday = [];
    return bare(own) === bare(parseRule(v)!);
  })?.[0] as Preset | undefined);
  const now: Preset = custom ? 'custom' : !d.rule ? 'never' : (found ?? 'custom');
  const wd = within(n.weekday(on));
  const nth = [tr`The first ${wd} of the month`, tr`The second ${wd} of the month`, tr`The third ${wd} of the month`, tr`The fourth ${wd} of the month`];
  const label: Record<Preset, string> = {
    never: tr`Never`, daily: tr`Every day`, weekdays: tr`Every weekday`, weekly: tr`Every ${wd}`, fortnight: tr`Every other ${wd}`,
    monthly: tr`Every month`, nth: nth[Math.ceil(fromDay(on).d / 7) - 1], last: tr`The last ${wd} of the month`, yearly: tr`Every year`, custom: tr`Something else`,
  };
  /** The fields of "something else" stay open while somebody is in them, also when the rhythm has a name of its own by now. */
  const own = (rule: RRule) => {
    setCustom(true);
    set(rule);
  };
  const pick = (v: Preset) => {
    setCustom(v === 'custom');
    if (v === 'never') set(null);
    else if (v === 'custom') set(d.rule ?? parseRule('FREQ=WEEKLY')!);
    else set({ ...parseRule(list[v]!)!, until: d.rule?.until, count: d.rule?.count });
  };
  const r = d.rule;
  const z = zoneFor(d.tz) ?? zone.value;
  const untilDay = (): Day => (r?.until && endOf(r.until, z)) || on + 90;
  const until = (v: Day) => untilOn(v, d.allDay, z);
  const end = r?.until ? 'date' : r?.count ? 'count' : 'never';
  return (
    <>
      <label class="line">
        <span>{tr`Repeat`}</span>
        <select value={now} aria-label={tr`Repeat`} onChange={(e) => pick(e.currentTarget.value as Preset)}>
          {(Object.keys(label) as Preset[]).filter((k) => k in list || k === 'never' || k === 'custom').map((k) => <option key={k} value={k}>{label[k]}</option>)}
        </select>
      </label>
      {now === 'custom' && r && (
        <>
          <div class="line">
            <span>{tr`Every¦so many weeks`}</span>
            <span class="pair">
              <select value={r.interval} aria-label={tr`Interval`} onChange={(e) => own({ ...r, interval: Number(e.currentTarget.value) })}>
                {[...new Set([...Array.from({ length: 12 }, (_, i) => i + 1), r.interval])].map((i) => <option key={i} value={i}>{i}</option>)}
              </select>
              <select value={r.freq} aria-label={tr`Unit`} onChange={(e) => own({ ...r, freq: e.currentTarget.value as RRule['freq'], byday: [], bymonthday: [], bymonth: [], bysetpos: [] })}>
                {(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const).map((f, i) => <option key={f} value={f}>{r.interval > 1 ? [tr`days`, tr`weeks`, tr`months`, tr`years`][i] : [tr`day`, tr`week`, tr`month`, tr`year`][i]}</option>)}
              </select>
            </span>
          </div>
          {r.freq === 'WEEKLY' && (
            <div class="wdpick" role="group" aria-label={tr`On these days`}>
              {Array.from({ length: 7 }, (_, i) => (i + weekStart.value) % 7).map((w) => {
                const sel = r.byday.length ? r.byday.some((b) => b.wd === w) : w === dow(on);
                return (
                  <button key={w} class={sel ? 'on' : ''} aria-pressed={sel} aria-label={n.wd(w, 'long')} onClick={() => {
                    const cur = r.byday.length ? r.byday.map((b) => b.wd) : [dow(on)];
                    const next = sel ? cur.filter((x) => x !== w) : [...cur, w];
                    if (next.length) own({ ...r, byday: next.sort((a, b) => a - b).map((x) => ({ n: 0, wd: x })) });
                  }}>{n.wd(w, 'narrow')}</button>
                );
              })}
            </div>
          )}
        </>
      )}
      {now === 'custom' && r && (r.freq === 'MONTHLY' || r.freq === 'YEARLY') && (r.byday.length > 0 || r.bymonthday.length > 0) && <p class="fine">{ruleText({ ...r, until: undefined, count: undefined })}</p>}
      {r && (
        <div class="line">
          <span>{tr`Until`}</span>
          <span class="pair">
            <select value={end} aria-label={tr`Repeat until`} onChange={(e) => {
              const v = e.currentTarget.value;
              set({ ...r, until: v === 'date' ? until(untilDay()) : undefined, count: v === 'count' ? 10 : undefined });
            }}>
              <option value="never">{tr`Forever`}</option>
              <option value="date">{tr`A date`}</option>
              <option value="count">{tr`A number of times`}</option>
            </select>
            {end === 'date' && <Field type="date" value={untilDay()} min={on} label={tr`Last date`} set={(v) => set({ ...r, until: until(v) })} />}
            {end === 'count' && <Field type="number" value={r.count!} label={tr`Number of times`} set={(v) => set({ ...r, count: v })} />}
          </span>
        </div>
      )}
    </>
  );
}
