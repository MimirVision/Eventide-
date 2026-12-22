/** Menus and sharing for events, used from every view. */
import { signal } from '@preact/signals';
import { plainTitle, todoState } from '../core/store.ts';
import type { Occ } from '../core/types.ts';
import { canEdit, deleteOcc, duplicateOcc, menu, names, push, say, tickTodo } from '../state.ts';
import { draftOf } from '../core/event.ts';
import type { Point } from '../ui/press.ts';

/** The event being dragged, following the finger. */
export const ghost = signal<{ x: number; y: number; text: string; color: string; occ: Occ | null; note?: string } | null>(null);

export function whenText(o: Occ): string {
  const n = names.value;
  if (o.allDay) return o.endDay > o.day ? `${n.day(o.day, { weekday: 'short', day: 'numeric', month: 'short' })} – ${n.day(o.endDay, { weekday: 'short', day: 'numeric', month: 'short' })}` : n.full(o.day);
  if (o.endDay > o.day) return `${n.day(o.day, { weekday: 'short', day: 'numeric', month: 'short' })} ${n.time(o.startMin)} – ${n.day(o.endDay, { weekday: 'short', day: 'numeric', month: 'short' })} ${n.time(o.endMin)}`;
  return `${n.full(o.day)}, ${n.range(o.startMin, o.endMin)}`;
}

export async function shareText(text: string, done = 'Copied'): Promise<void> {
  if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ text });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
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
    say(ok ? done : 'Copying is blocked here');
  }
}

export const eventText = (o: Occ): string => [plainTitle(o.ev.title), whenText(o), o.ev.place, o.ev.url].filter(Boolean).join('\n');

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
    sub: whenText(o),
    items: [
      ...(todo ? [{ label: todo === 'done' ? 'Not done' : 'Done', icon: 'check', run: () => tickTodo(o) }] : []),
      ...(edit ? [{ label: 'Edit', icon: 'pencil-simple', run: () => push({ kind: 'edit', draft: draftOf(o), occ: o }) }] : []),
      { label: 'Duplicate', icon: 'copy', run: () => duplicateOcc(o) },
      { label: 'Share as text', icon: 'export', run: () => void shareText(eventText(o)) },
      ...(edit ? [{ label: 'Delete', icon: 'trash', danger: true, run: () => void deleteOcc(o) }] : []),
    ],
  };
}
