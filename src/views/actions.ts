/** Menus and sharing for events, used from every view. */
import { signal } from '@preact/signals';
import { DAY_MS, type Day } from '../core/cal.ts';
import { yearOf } from '../core/find.ts';
import { cap, distant, many, span } from '../core/locale.ts';
import { describeRule } from '../core/nlp.ts';
import { callOf } from '../core/notes.ts';
import type { RRule } from '../core/rrule.ts';
import { asTodo, plainTitle, todoState } from '../core/store.ts';
import { zoneFor } from '../core/tz.ts';
import type { Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { on } from '../data/bell.ts';
import { addDraft, canEdit, defaultCalendar, deleteOcc, duplicateOcc, menu, names, openDay, openedDay, push, say, settings, store, tickTodo, today, writable, zone } from '../state.ts';
import { draftOf, lastDay } from '../core/event.ts';
import type { Point } from '../ui/press.ts';

export function whenText(o: Occ, brief = false): string {
  const n = names.value;
  const short = (d: number) => n.date(d, today.value);
  if (o.endDay > o.day) return cap(o.allDay ? `${short(o.day)} – ${short(o.endDay)}` : `${short(o.day)} ${n.time(o.startMin)} – ${short(o.endDay)} ${n.time(o.endMin)}`);
  const on = brief ? cap(short(o.day)) : n.full(o.day, distant(o.day, today.value));
  return o.allDay ? on : `${on}, ${n.range(o.startMin, o.endMin)}`;
}

/** "15 min before". For something that lasts all day that would count from midnight, so there it is the morning that is named. */
export function alarmText(min: number, allDay = false): string {
  if (!allDay) return min === 0 ? tr`At the start` : min < 0 ? tr`${span(-min)} before` : tr`${span(min)} after`;
  const d = Math.ceil(-min / 1440);
  const at = names.value.time(((min % 1440) + 1440) % 1440);
  return d < 1 ? tr`That day, ${at}` : d === 1 ? tr`The day before, ${at}` : tr`${d % 7 ? many(d, 'day') : many(d / 7, 'week')} before, ${at}`;
}

/** How something without an alert of its own is told of, when there are notifications. Null: not at all. */
export function usualAlert(calId: string, allDay: boolean, travel = 0): string | null {
  const { notify, quiet } = settings.value;
  const m = allDay ? notify.whole : notify.usual;
  if (!on.value || m === null || quiet.includes(calId)) return null;
  if (!allDay && m && travel && notify.leave) return tr`${span(m)} before you have to leave, as usual`;
  return tr`${alarmText(allDay ? m : -m || 0, allDay)}, as usual`;
}

/** "Every Tuesday, until 17 June", of an event that starts at this time on the clock. */
export function ruleText(r: RRule, tz?: string, start = 0): string {
  const n = names.value;
  const last = r.until ? lastDay(r.until, zoneFor(tz) ?? zone.value, start - Math.floor(start / DAY_MS) * DAY_MS) : null;
  return describeRule(r, (i, w) => n.wd(i, w), last === null ? '' : n.dayMonth(last, 'long', yearOf(last) !== yearOf(today.value)));
}

export async function shareText(text: string, done = tr`Copied`): Promise<void> {
  if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ text });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  return copyText(text, done);
}

export async function copyText(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    say(done);
  } catch {
    // Sandboxed frames refuse the clipboard; the old way still works in most.
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;opacity:0';
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    say(ok ? done : tr`Copying is blocked here`);
  }
}

export const eventText = (o: Occ): string => [plainTitle(o.ev.title), whenText(o), o.ev.place, o.ev.url].filter(Boolean).join('\n');

/** Its call, in a window of its own. */
export function join(o: Occ): void {
  const link = callOf(o.ev);
  if (link) window.open(link, '_blank', 'noopener,noreferrer');
}

/** Into another calendar when there is one, otherwise beside it as a new event. */
export const copy = (o: Occ): void => (writable.value.some((c) => c.id !== o.ev.calId) ? push({ kind: 'copy', occ: o }) : duplicateOcc(o));

/** The event that was copied last. `text`: what went to the clipboard for it, to tell whether something else has been copied since. */
export const clip = signal<{ o: Occ; text: string } | null>(null);

/** A copy on another day, or at another hour. Guests and repeats stay behind. */
export function paste(o: Occ, day: Day, from?: number): void {
  const d = draftOf(o);
  const at = o.allDay ? 0 : (from ?? o.startMin);
  const len = o.allDay ? (o.endDay - o.day + 1) * 1440 : (o.endDay - o.day) * 1440 + o.endMin - o.startMin;
  addDraft({
    ...d,
    title: todoState(d.title) ? asTodo(plainTitle(d.title), false) : d.title,
    calId: writable.value.some((c) => c.id === d.calId) ? d.calId : (defaultCalendar.value?.id ?? ''),
    rule: null,
    tz: zone.value.id,
    start: day * DAY_MS + at * 60_000,
    end: day * DAY_MS + (at + len) * 60_000,
  });
}

/** A right click beside the events of a day. `from`: the half hour it was on. `make`: writes something new there. */
export function dayMenu(day: Day, p: Point, node: Element, make: (todo?: boolean) => void, from?: number): void {
  const n = names.value;
  const had = clip.peek();
  const many_ = store.day(day).length;
  menu.value = {
    x: p.x,
    y: p.y + 6,
    top: p.y - 6,
    title: n.full(day, distant(day, today.value)),
    sub: from === undefined ? (many_ ? many(many_, 'thing') : tr`Nothing planned`) : n.time(from),
    items: [
      { label: tr`New event`, icon: 'plus', run: () => make() },
      { label: tr`New to-do`, icon: 'check-circle-fill', run: () => make(true) },
      ...(had ? [{ label: tr`Paste ${plainTitle(had.o.ev.title)}`, icon: 'copy', run: () => paste(had.o, day, from) }] : []),
      ...(openedDay.peek()?.day === day ? [] : [{ label: tr`Open the day`, icon: 'arrow-right', run: () => openDay(day, node) }]),
    ],
  };
}

/** Pass null to close. */
export function eventMenu(o: Occ | null, p?: Point, node?: Element): void {
  if (!o || !p) {
    menu.value = null;
    return;
  }
  const edit = canEdit(o);
  const todo = o.allDay ? todoState(o.ev.title) : null;
  const r = node?.getBoundingClientRect();
  menu.value = {
    x: p.x,
    // Never under the finger or the pointer, where a slip would press something.
    y: Math.max(p.y + 14, Math.min(r?.bottom ?? p.y, p.y + 60)),
    top: Math.min(p.y - 14, Math.max(r?.top ?? p.y, p.y - 60)),
    title: plainTitle(o.ev.title),
    sub: whenText(o, true),
    items: [
      ...(callOf(o.ev) && o.endDay >= today.value ? [{ label: tr`Join the call`, icon: 'video-camera', run: () => join(o) }] : []),
      ...(todo ? [{ label: todo === 'done' ? tr`Not done` : tr`Done¦a to-do`, icon: 'check', run: () => tickTodo(o) }] : []),
      ...(edit ? [{ label: tr`Edit`, icon: 'pencil-simple', run: () => push({ kind: 'edit', draft: draftOf(o), occ: o }) }] : []),
      { label: tr`Copy`, icon: 'copy', run: () => copy(o) },
      { label: tr`Share as text`, icon: 'export', run: () => void shareText(eventText(o)) },
      ...(edit ? [{ label: tr`Delete`, icon: 'trash', danger: true, run: () => void deleteOcc(o) }] : []),
    ],
  };
}
