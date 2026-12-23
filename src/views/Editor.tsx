/** Every field, for when one line is not enough. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DAY_MS, dow, fromDay, isoDate, parseIsoDate, type Day } from '../core/cal.ts';
import { draftOf, lastDay as endOf, untilOn } from '../core/event.ts';
import { span } from '../core/locale.ts';
import { firstOn, formatRule, parseRule, WD, type RRule } from '../core/rrule.ts';
import { asTodo, plainTitle, todoState } from '../core/store.ts';
import { suggestPlaces } from '../core/suggest.ts';
import { zoneFor } from '../core/tz.ts';
import type { Draft, Occ } from '../core/types.ts';
import { Chip, Toggle } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { clamp } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { addDraft, blankDraft, layers, names, pop, push, saveDraft, say, store, weekStart, writable, zone } from '../state.ts';
import { alarmText, ruleText } from './actions.ts';
import { toneOf } from './EventSheet.tsx';
import { colorOf } from './rows.ts';

const day = (ms: number): Day => Math.floor(ms / DAY_MS);
const mins = (ms: number) => Math.round((ms - day(ms) * DAY_MS) / 60_000);
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** The box in front of a to-do is a switch here, not part of its title. */
const unticked = (d: Draft): Draft => (todoState(d.title) ? { ...d, title: plainTitle(d.title) } : d);

export function Editor({ n: id, leaving, draft, todo: ticked, occ }: { n: number; leaving?: boolean; draft: Draft; todo?: boolean; occ?: Occ }) {
  const [d, setD] = useState<Draft>(() => unticked(draft));
  const [todo, setTodo] = useState(ticked ?? !!todoState(draft.title));
  const base = useMemo(() => occ && draftOf(occ), [occ]);
  const [placing, setPlacing] = useState(false);
  const title = useRef<HTMLTextAreaElement>(null);
  const up = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const on = day(d.start);
  const len = d.end - d.start;
  const lastDay = d.allDay ? day(d.end - 1) : day(d.end);
  const away = !d.allDay && d.tz !== zone.value.id;

  /** As it was with a time, in case "all day" is switched on by mistake. */
  const timed = useRef<Draft | null>(null);

  const start = (ms: number) => up({ start: ms, end: ms + len });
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
    // "Mondays" starts on a Monday. One event of a series may be moved anywhere, as long as the rule is left alone.
    const wait = d.rule && (!base?.rule || formatRule(d.rule) !== formatRule(base.rule)) ? (firstOn(d.rule, on) - on) * DAY_MS : 0;
    const out = { ...d, start: d.start + wait, end: d.end + wait, title: todo ? asTodo(d.title.trim() || 'To-do', !!occ && todoState(occ.ev.title) === 'done') : d.title.trim() || 'New event' };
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
    if (written) say('Not saved', { label: 'Keep editing', run: () => push({ kind: 'edit', draft: d, todo, occ }) });
  }, [leaving]);
  const places = placing ? suggestPlaces(store, d.place) : [];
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
  return (
    <Sheet
      n={id}
      leaving={leaving}
      tall
      tone={toneOf(on)}
      label={occ ? 'Edit event' : 'New event'}
      class="editor"
      footer={
        <div class="savebar">
          <button class="chip" onClick={() => pop(id)}>Cancel</button>
          <button class="primary small" onClick={() => void save()}>{occ ? 'Save' : 'Add'}</button>
        </div>
      }
    >
      <textarea ref={title} class="bigtitle" rows={1} value={d.title} placeholder="Title" aria-label="Title" enterkeyhint="done" autocomplete="off"
        onInput={(e) => up({ title: e.currentTarget.value.replace(/\n/g, ' ') })}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())} />
      <div class="calrow" role="radiogroup" aria-label="Calendar">
        {writable.value.filter((c) => !theirs || c.id === d.calId).map((c) => (
          <button key={c.id} role="radio" aria-checked={c.id === d.calId} class={`chip${c.id === d.calId ? ' on' : ''}`} onClick={() => up({ calId: c.id })}>
            <s class="dot" style={`--c:${c.color}`} />
            <span class="ell">{c.name}</span>
          </button>
        ))}
      </div>

      <div class="group">
        <label class="line">
          <span>All day</span>
          <Toggle on={d.allDay} onChange={allDay} label="All day" />
        </label>
        {d.allDay && (
          <label class="line">
            <span>To-do <em>rolls over until it is done</em></span>
            <Toggle on={todo} onChange={setTodo} label="To-do" />
          </label>
        )}
        <div class="line">
          <span>Starts</span>
          <span class="pair">
            <input type="date" value={isoDate(on)} aria-label="Start date" onInput={(e) => { const v = parseIsoDate(e.currentTarget.value); if (v !== null) start(v * DAY_MS + (d.start - on * DAY_MS)); }} />
            {!d.allDay && <input type="time" value={hhmm(mins(d.start))} aria-label="Start time" onInput={(e) => { const [h, m] = e.currentTarget.value.split(':').map(Number); if (Number.isFinite(h)) start(on * DAY_MS + (h * 60 + m) * 60_000); }} />}
          </span>
        </div>
        <div class="line">
          <span>Ends</span>
          <span class="pair">
            <input type="date" value={isoDate(lastDay)} min={isoDate(on)} aria-label="End date" onInput={(e) => {
              const v = parseIsoDate(e.currentTarget.value);
              if (v === null) return;
              if (d.allDay) up({ end: (Math.max(on, v) + 1) * DAY_MS });
              else {
                const end = v * DAY_MS + mins(d.end) * 60_000;
                up({ end: end > d.start ? end : d.start + 15 * 60_000 });
              }
            }} />
            {!d.allDay && <input type="time" value={hhmm(mins(d.end))} aria-label="End time" onInput={(e) => {
              const [h, m] = e.currentTarget.value.split(':').map(Number);
              if (!Number.isFinite(h)) return;
              let end = lastDay * DAY_MS + (h * 60 + m) * 60_000;
              if (end <= d.start) end = on * DAY_MS + (h * 60 + m) * 60_000 + (h * 60 + m <= mins(d.start) ? DAY_MS : 0);
              up({ end });
            }} />}
          </span>
        </div>
        {!d.allDay && (
          <div class="quicklen" role="group" aria-label="Length">
            {[15, 30, 45, 60, 90, 120, 180].map((m) => (
              <Chip key={m} on={len === m * 60_000} onClick={() => up({ end: d.start + m * 60_000 })}>{span(m)}</Chip>
            ))}
          </div>
        )}
        {!d.allDay && !away && <Fit d={d} occ={occ} move={start} />}
        {away && <p class="fine">Times are in {d.tz.replace(/_/g, ' ')}.</p>}
      </div>

      <div class="group">
        <RepeatField d={d} up={up} />
        <label class="line">
          <span>Alert</span>
          <span class="chosen">
            {d.alarms.map((a) => (
              <button key={a} class="chip" onClick={() => up({ alarms: d.alarms.filter((x) => x !== a) })} aria-label={`Remove alert ${alarmText(a, d.allDay)}`}>
                {alarmText(a, d.allDay)}
                <Icon name="x" size={12} />
              </button>
            ))}
            <span class="chip live">
              <Icon name="plus" size={14} />
              {!d.alarms.length && 'Add'}
              <select value="" aria-label="Add an alert" onChange={(e) => { const v = Number(e.currentTarget.value); if (e.currentTarget.value && !d.alarms.includes(v)) up({ alarms: [...d.alarms, v].sort((a, b) => a - b) }); e.currentTarget.value = ''; }}>
                <option value="">Add an alert</option>
                {(d.allDay ? [540, -1440 + 540, -2880 + 540, -10080 + 540] : [0, -5, -10, -15, -30, -60, -120, -1440, -2880, -10080]).map((m) => (
                  <option key={m} value={m}>{alarmText(m, d.allDay)}</option>
                ))}
              </select>
            </span>
          </span>
        </label>
      </div>

      <div class="group">
        <label class="line text">
          <Icon name="map-pin" size={19} />
          <input value={d.place} placeholder="Place" aria-label="Place" autocomplete="off" onFocus={() => setPlacing(true)} onBlur={() => setTimeout(() => setPlacing(false), 200)} onInput={(e) => up({ place: e.currentTarget.value, geo: null })} />
        </label>
        {places.length > 0 && (
          <div class="quicklen">
            {places.map((p) => <Chip key={p} onClick={() => { up({ place: p, geo: null }); setPlacing(false); }}>{p}</Chip>)}
          </div>
        )}
        {!d.allDay && (
          <label class="line">
            <span>Time to get there</span>
            <select value={d.travel} aria-label="Travel time" onChange={(e) => up({ travel: Number(e.currentTarget.value) })}>
              {[...new Set([0, 5, 10, 15, 20, 25, 30, 45, 60, 90, 120, d.travel])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m ? span(m) : 'None'}</option>)}
            </select>
          </label>
        )}
        <label class="line text">
          <Icon name="link-simple" size={19} />
          <input type="url" inputMode="url" value={d.url} placeholder="Link" aria-label="Link" autocomplete="off" autocapitalize="off" onInput={(e) => up({ url: e.currentTarget.value })} />
        </label>
        <label class="line text notes">
          <Icon name="note-blank" size={19} />
          <textarea rows={3} value={d.notes} placeholder="Notes" aria-label="Notes" onInput={(e) => up({ notes: e.currentTarget.value })} />
        </label>
      </div>
      {theirs && <p class="fine">People already invited are kept. Inviting someone new, or moving this to another calendar, has to be done in Apple Calendar.</p>}
    </Sheet>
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
        onPointerMove={(e) => grab.current !== null && move(on * DAY_MS + clamp(Math.round((at(e) - grab.current) / 15) * 15, 0, 1425) * 60_000)}
        onPointerUp={() => (grab.current = null)} onPointerCancel={() => (grab.current = null)}>
        {others.map((o) => <s key={o.id} style={`left:${x(o.day < on ? 0 : o.startMin)}%;width:${Math.max(0.8, x(o.endDay > on ? 1440 : o.endMin) - x(o.day < on ? 0 : o.startMin))}%;--c:${colorOf(o)}`} />)}
        <b class={hit.length ? 'clash' : ''} style={`left:${x(from)}%;width:${Math.max(2, x(to) - x(from))}%`} />
      </div>
      <div class="fithours" aria-hidden="true">{[6, 9, 12, 15, 18, 21].map((h) => <span key={h} style={`left:${x(h * 60)}%`}>{n.hour(h)}</span>)}</div>
      <p>{hit.length ? <><Icon name="warning-circle" size={15} />Overlaps {hit.slice(0, 2).map((o) => plainTitle(o.ev.title)).join(' and ')}</> : others.length ? 'Fits. Slide the block to move it.' : 'Nothing else that day.'}</p>
    </div>
  );
}

// ---------------------------------------------------------------- repeating

type Preset = 'never' | 'daily' | 'weekdays' | 'weekly' | 'fortnight' | 'monthly' | 'nth' | 'yearly' | 'custom';
function presets(on: Day): Record<Exclude<Preset, 'custom' | 'never'>, string> {
  const { d } = fromDay(on);
  return { daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY', fortnight: 'FREQ=WEEKLY;INTERVAL=2', monthly: 'FREQ=MONTHLY', nth: `FREQ=MONTHLY;BYDAY=${Math.ceil(d / 7)}${WD[dow(on)]}`, yearly: 'FREQ=YEARLY' };
}
const bare = (r: RRule) => formatRule({ ...r, until: undefined, count: undefined, wkst: 0 });

function RepeatField({ d, up }: { d: Draft; up: (p: Partial<Draft>) => void }) {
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
  const nth = ['', 'first', 'second', 'third', 'fourth', 'fifth'][Math.ceil(fromDay(on).d / 7)];
  const label: Record<Preset, string> = {
    never: 'Never', daily: 'Every day', weekdays: 'Every weekday', weekly: `Every ${n.weekday(on)}`, fortnight: `Every other ${n.weekday(on)}`,
    monthly: 'Every month', nth: `The ${nth} ${n.weekday(on)} of the month`, yearly: 'Every year', custom: 'Something else',
  };
  const pick = (v: Preset) => {
    setCustom(v === 'custom');
    if (v === 'never') up({ rule: null });
    else if (v === 'custom') up({ rule: d.rule ?? parseRule('FREQ=WEEKLY')! });
    else up({ rule: { ...parseRule(list[v])!, until: d.rule?.until, count: d.rule?.count } });
  };
  const r = d.rule;
  const z = zoneFor(d.tz) ?? zone.value;
  const untilDay = (): Day => (r?.until && endOf(r.until, z)) || on + 90;
  const until = (v: Day) => untilOn(v, d.allDay, z);
  const end = r?.until ? 'date' : r?.count ? 'count' : 'never';
  return (
    <>
      <label class="line">
        <span>Repeat</span>
        <select value={now} aria-label="Repeat" onChange={(e) => pick(e.currentTarget.value as Preset)}>
          {(Object.keys(label) as Preset[]).map((k) => <option key={k} value={k}>{label[k]}</option>)}
        </select>
      </label>
      {now === 'custom' && r && (
        <>
          <div class="line">
            <span>Every</span>
            <span class="pair">
              <select value={r.interval} aria-label="Interval" onChange={(e) => up({ rule: { ...r, interval: Number(e.currentTarget.value) } })}>
                {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
              </select>
              <select value={r.freq} aria-label="Unit" onChange={(e) => up({ rule: { ...r, freq: e.currentTarget.value as RRule['freq'], byday: [], bymonthday: [], bymonth: [], bysetpos: [] } })}>
                {(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const).map((f, i) => <option key={f} value={f}>{['day', 'week', 'month', 'year'][i]}{r.interval > 1 ? 's' : ''}</option>)}
              </select>
            </span>
          </div>
          {r.freq === 'WEEKLY' && (
            <div class="wdpick" role="group" aria-label="On these days">
              {Array.from({ length: 7 }, (_, i) => (i + weekStart.value) % 7).map((w) => {
                const sel = r.byday.length ? r.byday.some((b) => b.wd === w) : w === dow(on);
                return (
                  <button key={w} class={sel ? 'on' : ''} aria-pressed={sel} aria-label={n.wd(w, 'long')} onClick={() => {
                    const cur = r.byday.length ? r.byday.map((b) => b.wd) : [dow(on)];
                    const next = sel ? cur.filter((x) => x !== w) : [...cur, w];
                    if (next.length) up({ rule: { ...r, byday: next.sort((a, b) => a - b).map((x) => ({ n: 0, wd: x })) } });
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
          <span>Until</span>
          <span class="pair">
            <select value={end} aria-label="Repeat until" onChange={(e) => {
              const v = e.currentTarget.value;
              up({ rule: { ...r, until: v === 'date' ? until(untilDay()) : undefined, count: v === 'count' ? 10 : undefined } });
            }}>
              <option value="never">Forever</option>
              <option value="date">A date</option>
              <option value="count">A number of times</option>
            </select>
            {end === 'date' && <input type="date" value={isoDate(untilDay())} min={isoDate(on)} aria-label="Last date" onInput={(e) => { const v = parseIsoDate(e.currentTarget.value); if (v !== null) up({ rule: { ...r, until: until(Math.max(on, v)) } }); }} />}
            {end === 'count' && <input type="number" inputMode="numeric" min={1} max={500} value={r.count} aria-label="Number of times" onInput={(e) => { const v = Number(e.currentTarget.value); if (v > 0) up({ rule: { ...r, count: Math.min(500, Math.round(v)) } }); }} />}
          </span>
        </div>
      )}
    </>
  );
}
