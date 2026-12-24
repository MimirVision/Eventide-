/** Menus and sharing for events, used from every view. */
import { DAY_MS } from '../core/cal.ts';
import { yearOf } from '../core/find.ts';
import { cap, distant, many, span } from '../core/locale.ts';
import { describeRule } from '../core/nlp.ts';
import type { RRule } from '../core/rrule.ts';
import { plainTitle, todoState } from '../core/store.ts';
import { zoneFor } from '../core/tz.ts';
import type { Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { on } from '../data/bell.ts';
import { canEdit, deleteOcc, duplicateOcc, menu, names, push, say, settings, tickTodo, today, writable, zone } from '../state.ts';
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

/** Into another calendar when there is one, otherwise beside it as a new event. */
export const copy = (o: Occ): void => (writable.value.some((c) => c.id !== o.ev.calId) ? push({ kind: 'copy', occ: o }) : duplicateOcc(o));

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
      ...(todo ? [{ label: todo === 'done' ? tr`Not done` : tr`Done¦a to-do`, icon: 'check', run: () => tickTodo(o) }] : []),
      ...(edit ? [{ label: tr`Edit`, icon: 'pencil-simple', run: () => push({ kind: 'edit', draft: draftOf(o), occ: o }) }] : []),
      { label: tr`Copy`, icon: 'copy', run: () => copy(o) },
      { label: tr`Share as text`, icon: 'export', run: () => void shareText(eventText(o)) },
      ...(edit ? [{ label: tr`Delete`, icon: 'trash', danger: true, run: () => void deleteOcc(o) }] : []),
    ],
  };
}
