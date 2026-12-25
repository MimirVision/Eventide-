/** Everything about one event, on the colour of its day. */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { endWords, hoursOf } from '../core/briefing.ts';
import { isoDate } from '../core/cal.ts';
import { asLink, draftOf } from '../core/event.ts';
import { many, relativeDay, span } from '../core/locale.ts';
import { linkTo } from '../core/notify.ts';
import { plainTitle, todoState } from '../core/store.ts';
import { dueOf } from '../core/telling.ts';
import { utcToWall, wallDay, wallMinutes, zoneFor } from '../core/tz.ts';
import type { Occ } from '../core/types.ts';
import { showTemp, SKY_NAME } from '../core/weather.ts';
import { tr } from '../core/words.ts';
import { later, on } from '../data/bell.ts';
import { Chip } from '../ui/bits.tsx';
import type { Anchor } from '../ui/beside.ts';
import { Icon, WxIcon, type IconName } from '../ui/Icon.tsx';
import { wide } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { answered, canEdit, deleteOcc, depthOf, fahrenheit, forecast, names, now, openDay, openedDay, palette, pop, push, reply, saveDraft, say, store, tickTodo, today, zone } from '../state.ts';
import { alarmText, copy, eventText, ruleText, shareText, usualAlert, whenText } from './actions.ts';
import { Dot } from './Dot.tsx';
import { tripText, useTrips } from './Drive.tsx';
import { ageOf, colorOf, MEET, onMap } from './rows.ts';

export const toneOf = (day: number) => {
  const p = palette.value;
  return day === today.value ? { bg: p.today, ink: p.todayInk } : { bg: p.days[depthOf(day)], ink: p.dayInk[depthOf(day)] };
};

/** Addresses without the full stop that ends the sentence, mail addresses, and numbers to ring that begin with their country. */
const LINK = /((?:https?:\/\/|(?<![\w.@/-])www\.)[^\s<>")\]]*[^\s<>")\].,;:!?'’]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w+])\+\d[\d ()./-]{6,}\d)/gi;
const target = (s: string) => (/^https?:/i.test(s) ? s : /^www\./i.test(s) ? `https://${s}` : s[0] === '+' ? `tel:${s.replace(/[^\d+]/g, '')}` : `mailto:${s}`);

export function Linked({ text }: { text: string }) {
  return (
    <>
      {text.split(LINK).map((part, i) =>
        i % 2 ? (
          <a key={i} href={target(part)} target="_blank" rel="noopener noreferrer">
            {part.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}

const Fact = ({ icon, children, action }: { icon: IconName | ComponentChildren; children: ComponentChildren; action?: ComponentChildren }) => (
  <li class="fact">
    <span class="fi">{typeof icon === 'string' ? <Icon name={icon as IconName} size={19} /> : icon}</span>
    <div>{children}</div>
    {action}
  </li>
);

/** The clock where it happens, when that is somewhere else: "10:00 – 12:30 in New York". */
function there(o: Occ): string | null {
  const z = !o.allDay && o.ev.start.tz && o.ev.start.tz !== 'UTC' ? zoneFor(o.ev.start.tz) : null;
  if (!z || !z.id.includes('/') || z.id.startsWith('Etc/') || z.offset(o.start) === zone.value.offset(o.start)) return null;
  const [a, b] = [utcToWall(z, o.start), utcToWall(z, o.end)];
  const n = names.value;
  const on = wallDay(a) === o.day ? '' : `${n.weekday(wallDay(a), 'short')} `;
  return tr`${on}${b > a ? n.range(wallMinutes(a), wallMinutes(b)) : n.time(wallMinutes(a))} in ${z.id.split('/').pop()!.replace(/_/g, ' ')}`;
}

/** For whoever came from a notification: the same once more, a little later. */
function Again({ o }: { o: Occ }) {
  const [at, setAt] = useState(0);
  const n = names.value;
  const left = (o.allDay ? Infinity : o.start - now.value) / 60_000;
  const put = async (min: number) => {
    const t = min ? Date.now() + min * 60_000 : o.start;
    setAt(t);
    try {
      await later(t, plainTitle(o.ev.title), [dueOf(o, n, today.value), o.ev.place.split('\n')[0]].filter(Boolean).join('\n'), linkTo(o.ev.key, isoDate(o.day), o.rid));
      say(tr`You will hear of it again at ${n.time(wallMinutes(utcToWall(zone.value, t)))}`);
    } catch {
      setAt(0);
      say(tr`That did not work. Check the connection`);
    }
  };
  if (!on.value || at || (!o.allDay && o.end <= now.value)) return null;
  return (
    <div class="again" role="group" aria-label={tr`Remind me again`}>
      <span>{tr`Remind me again`}</span>
      {(left > 60 ? [10, 30, 60] : [5, 10, 30].filter((m) => left <= 0 || m < left)).map((m) => <Chip key={m} onClick={() => void put(m)}>{tr`In ${span(m)}`}</Chip>)}
      {left > 1 && left < 24 * 60 && <Chip onClick={() => void put(0)}>{tr`When it begins`}</Chip>}
    </div>
  );
}

/** Somebody asks whether one is coming. */
function Rsvp({ o }: { o: Occ }) {
  const mine = answered(o.ev);
  if (!mine || !canEdit(o) || (o.end <= now.value && !o.repeats)) return null;
  const host = o.ev.people.find((p) => p.organizer)?.name;
  return (
    <div class="rsvp">
      <p>{host ? tr`${host} has invited you` : tr`You are invited`}{mine === 'waiting' && <em>{tr`No answer yet`}</em>}</p>
      <div role="radiogroup" aria-label={tr`Are you coming?`}>
        {([['accepted', tr`Going`], ['tentative', tr`Maybe`], ['declined', tr`Not going`]] as const).map(([k, label]) => (
          <button key={k} role="radio" aria-checked={mine === k} onClick={() => void reply(o, k)}>{label}</button>
        ))}
      </div>
      {mine === 'declined' && <p class="fine">{tr`It is no longer shown among the days. The search still finds it.`}</p>}
    </div>
  );
}

export function EventSheet({ n: id, leaving, occ: given, rung, by }: { n: number; leaving?: boolean; occ: Occ; rung?: boolean; by?: Anchor }) {
  // As it is now, also when a newer version comes in while this is open; as it was, once it has been deleted.
  const cur = store.current(given);
  const o = cur ?? given;
  const n = names.value;
  const ev = o.ev;
  const cal = store.calendar(ev.calId);
  const twins = store.twins(o);
  const t = today.value;
  const edit = !!cur && canEdit(o);
  const todo = o.allDay ? todoState(ev.title) : null;
  const p = store.get(ev.key);
  const rule = p?.master?.rule;
  const url = asLink(ev.url);
  const link = (MEET.exec(url) ?? MEET.exec(ev.place) ?? MEET.exec(ev.notes))?.[0];
  // The button already leads to the call.
  const where = (link ? ev.place.replace(link, '').replace(/[\s:,;|(–-]+$/gm, '') : ev.place).trim();
  const wx = !o.allDay ? hoursOf(forecast.value, o.day, zone.value).reduce<ReturnType<typeof hoursOf>[number] | null>((a, h) => (h.min <= o.startMin ? h : a), null) : null;
  const age = ageOf(o);
  const live = !o.allDay && o.start <= now.value && o.end > now.value;
  const mins = Math.round((o.start - now.value) / 60_000);
  const days = o.endDay - o.day + 1;
  const midway = o.allDay && o.day < t && o.endDay >= t;
  const when = live ? tr`Now, until ${endWords(o, t, n)}` : midway ? tr`Day ${t - o.day + 1} of ${days}` : !o.allDay && mins > 0 && mins < 24 * 60 ? tr`In ${span(mins)}` : relativeDay(o.day, t);
  const local = there(o);
  const status = { accepted: tr`Going`, declined: tr`Not going`, tentative: tr`Maybe`, waiting: tr`No answer yet` };
  const again = !o.repeats ? echoes(o) : null;
  // Without an alert of its own it rings as was chosen for such events, unless somebody said that it should not.
  const usual = (o.allDay ? o.day > t : o.start > now.value) && todo !== 'done' ? usualAlert(ev.calId, o.allDay, ev.travel) : null;
  // Until it begins, and as long as nobody has said how long it takes.
  const { trips } = useTrips(cur && !o.allDay && !ev.travel && !todo && o.start > now.value ? ev.geo : null, o.day, o.startMin, ev.key);
  const card = !!by && wide.value;
  const gone = () => void deleteOcc(o, () => pop(id));
  const editing = () => {
    if (card) pop(id);
    push({ kind: 'edit', draft: draftOf(o), occ: o });
  };
  const copying = () => (pop(id), copy(o));
  const share = () => void shareText(eventText(o));
  const whose = (
    <p class="ecal">
      <Dot o={o} />
      {cal?.name}
      {cal?.shared && <em>{cal.owner ? tr`shared with ${cal.owner}` : tr`shared`}</em>}
      {cal?.readOnly && <em>{cal.locked ? tr`only looked at from here` : tr`view only`}</em>}
      {!cur && <em>{tr`deleted just now`}</em>}
      {twins.map((x) => <button key={x.id} onClick={() => { pop(id); push({ kind: 'event', occ: x, by }); }}><s class="dot" style={`--c:${colorOf(x)}`} />{tr`also in ${store.calendar(x.ev.calId)?.name}`}</button>)}
    </p>
  );
  return (
    <Sheet
      n={id}
      leaving={leaving}
      by={by}
      tone={toneOf(o.day)}
      label={plainTitle(ev.title)}
      class="event"
      head={card && (
        <>
          {whose}
          <div class="cacts">
            {edit && <button onClick={editing} aria-label={tr`Edit`} aria-keyshortcuts="E"><Icon name="pencil-simple" size={18} /></button>}
            <button onClick={copying} aria-label={tr`Copy`} aria-keyshortcuts="Control+D"><Icon name="copy" size={18} /></button>
            <button onClick={share} aria-label={tr`Share as text`}><Icon name="export" size={18} /></button>
            {edit && <button onClick={gone} aria-label={tr`Delete`} aria-keyshortcuts="Delete"><Icon name="trash" size={18} /></button>}
            <button onClick={() => pop(id)} aria-label={tr`Close`} aria-keyshortcuts="Escape"><Icon name="x" size={17} /></button>
          </div>
        </>
      )}
      footer={!card && (
        <div class="acts">
          {edit && <button onClick={editing}><Icon name="pencil-simple" />{tr`Edit`}</button>}
          <button onClick={copying}><Icon name="copy" />{tr`Copy`}</button>
          <button onClick={share}><Icon name="export" />{tr`Share`}</button>
        </div>
      )}
    >
      {!card && whose}
      <h2 class="etitle">
        {todo && (
          <button class="tick big" aria-pressed={todo === 'done'} aria-label={todo === 'done' ? tr`Mark as not done` : tr`Mark as done`} style={`--c:${cal?.color}`} onClick={() => { tickTodo(o); pop(id); }}>
            <Icon name="check" size={14} />
          </button>
        )}
        <span class={todo === 'done' ? 'struck' : undefined}>{plainTitle(ev.title)}</span>
      </h2>
      <button class="ewhen" onClick={() => { pop(id); if (openedDay.value?.day !== o.day) openDay(o.day); }}>
        {whenText(o)}
      </button>
      <p class="erel">
        {when}
        {!o.allDay && o.end > o.start && ` · ${span(Math.round((o.end - o.start) / 60_000))}`}
        {o.allDay && days > 1 && !midway && ` · ${many(days, 'day')}`}
        {age !== null && ` · ${tr`turns ${age}`}`}
        {ev.status === 'tentative' && ` · ${tr`not confirmed`}`}
      </p>
      {cur && <Rsvp o={o} />}
      {link && (
        <a class="primary" href={link} target="_blank" rel="noopener noreferrer">
          <Icon name="video-camera" size={20} />
          {tr`Join the call`}
        </a>
      )}
      {rung && cur && <Again o={o} />}
      <ul class="facts">
        {where && (
          <Fact icon="map-pin" action={onMap(where) && <a class="chip" target="_blank" rel="noopener noreferrer" href={`https://maps.apple.com/?${ev.geo ? `ll=${ev.geo.join(',')}&` : ''}q=${encodeURIComponent(where.replace(/\n/g, ', '))}`}>{tr`Map`}</a>}>
            {where.split('\n').map((l, i) => (i ? <em key={i}><Linked text={l} /></em> : <span key={i}><Linked text={l} /></span>))}
          </Fact>
        )}
        {trips.slice(0, 2).map((x) => (
          <Fact key={x.from} icon="car" action={edit && <button class="chip" aria-label={tr`Add ${tripText(x)}`} onClick={() => void saveDraft(o, { ...draftOf(o), travel: x.min })}>{tr`Add`}</button>}>
            {tripText(x)}
            <em>{tr`Leave at ${n.time(o.startMin - x.min)}, without traffic`}</em>
          </Fact>
        ))}
        {ev.travel > 0 && <Fact icon="car">{tr`Leave at ${n.time(o.startMin - ev.travel)}, ${span(ev.travel)} on the way`}</Fact>}
        {wx && <Fact icon={<WxIcon sky={wx.sky} size={21} night={o.startMin < 360 || o.startMin > 1260} />}>{tr(SKY_NAME[wx.sky])}, {showTemp(wx.temp, fahrenheit.value)}{wx.rain > 0 ? `, ${tr`${wx.rain}\u00a0mm that hour`}` : ''}</Fact>}
        {local && <Fact icon="clock">{local}</Fact>}
        {rule && <Fact icon="repeat">{ruleText(rule, p!.master!.start.tz, p!.master!.start.ms)}</Fact>}
        {!ev.alarms.length && usual && <Fact icon="bell">{ev.mute ? tr`No alert` : usual}</Fact>}
        {ev.alarms.length > 0 && <Fact icon="bell">{ev.alarms.filter((a) => a.at === undefined).map((a) => (a.related ? (a.min ? tr`${alarmText(a.min)} the end` : tr`At the end`) : alarmText(a.min, o.allDay))).join(', ') || tr`At a set time`}</Fact>}
        {ev.people.length > 0 && (
          <Fact icon="users">
            {ev.people.filter((x) => x.name || !x.organizer).map((x) => (
              <span key={x.at} class="person">
                {x.name || tr`Guest`}
                <em>{x.organizer ? tr`Organiser` : status[x.status]}</em>
              </span>
            ))}
          </Fact>
        )}
        {url && url !== link && <Fact icon="link-simple"><Linked text={url} /></Fact>}
        {ev.notes.trim() && <Fact icon="note-blank"><p class="notes"><Linked text={ev.notes.trim()} /></p></Fact>}
        {again && <Fact icon="clock-counter-clockwise">{again}</Fact>}
      </ul>
      {edit && !card && (
        <button class="drop" onClick={gone}>
          <Icon name="trash" size={18} />
          {tr`Delete`}
        </button>
      )}
    </Sheet>
  );
}

/** When something with the same name last happened, and is next due. */
function echoes(o: Occ): string | null {
  const key = plainTitle(o.ev.title).toLowerCase();
  let last: Occ | null = null;
  let next: Occ | null = null;
  for (const x of store.range(o.day - 500, o.day + 200)) {
    if (x.id === o.id || plainTitle(x.ev.title).toLowerCase() !== key) continue;
    if (x.start < o.start && (!last || x.start > last.start)) last = x;
    if (x.start > o.start && (!next || x.start < next.start)) next = x;
  }
  const n = names.value;
  const say = (x: Occ) => n.dayMonth(x.day, 'short', Math.abs(x.day - today.value) > 300);
  if (last && next) return tr`Before that ${say(last)}, after that ${say(next)}`;
  if (last) return tr`Last time was ${say(last)}`;
  if (next) return tr`Again on ${say(next)}`;
  return null;
}
