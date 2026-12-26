/** The top row of every view: a large title that shrinks away, and two buttons. */
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Day } from '../core/cal.ts';
import { unread } from '../data/journal.ts';
import { focus, goTo, inUse, openedDay, push } from '../state.ts';
import { Field } from './bits.tsx';
import { Icon } from './Icon.tsx';
import { primeKeyboard } from './keyboard.ts';
import { desk, wide } from './motion.ts';
import { canType } from './Typed.tsx';
import { tr } from '../core/words.ts';

/** Text that rolls like an odometer when it changes. `order` decides the direction. */
function Roll({ text, order }: { text: string; order: number }) {
  const last = useRef({ text, order, dir: 0 });
  if (last.current.text !== text) last.current = { text, order, dir: order >= last.current.order ? 1 : -1 };
  const dir = last.current.dir;
  return (
    <span class="roll">
      <span key={text} class={dir ? 'rolled' : undefined} style={dir ? `--dir:${dir}` : undefined}>
        {text}
      </span>
    </span>
  );
}

/** A view's title, with small print on the same baseline that is set smaller where it would not fit. */
export function Title({ text, order, small }: { text: string; order: number; small?: string | false }) {
  const el = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const s = el.current!.querySelector('small');
    if (!s) return;
    const fit = () => {
      s.style.fontSize = '';
      const over = s.scrollWidth / (s.clientWidth || 1e9);
      if (over > 1) s.style.fontSize = `${Math.max(12, parseFloat(getComputedStyle(s).fontSize) / over - 0.3).toFixed(1)}px`;
    };
    fit();
    // Turning the phone, another lettering, "Week 9" becoming "Week 10".
    const watch = new ResizeObserver(fit);
    watch.observe(s.closest('header, .thead')!);
    watch.observe(s.previousElementSibling!);
    return () => watch.disconnect();
  }, [small]);
  return (
    <span class="tline" ref={el}>
      <Roll text={text} order={order} />
      {small && <small>{small}</small>}
    </span>
  );
}

/** Beside the title on large screens, where there may be no finger to swipe with. Larger ones have it in the bar (see Dock.tsx). */
export function Turn({ by, what }: { by: (n: 1 | -1) => void; what: 'week' | 'month' | 'year' | 'three days' }) {
  if (!wide.value || desk.value) return null;
  const [back, on] = { week: [tr`Previous week`, tr`Next week`], month: [tr`Previous month`, tr`Next month`], year: [tr`Previous year`, tr`Next year`], 'three days': [tr`Previous three days`, tr`Next three days`] }[what];
  return (
    <span class="turn">
      <button class="round" onClick={() => by(-1)} aria-label={back} aria-keyshortcuts="ArrowLeft"><Icon name="caret-left" size={19} /></button>
      <button class="round" onClick={() => by(1)} aria-label={on} aria-keyshortcuts="ArrowRight"><Icon name="caret-right" size={19} /></button>
    </span>
  );
}

export function HeadActions() {
  const n = unread.value;
  const part = inUse.value;
  return (
    <div class="head-acts">
      <button class="round" onClick={() => { primeKeyboard(); push({ kind: 'search' }); }} aria-label={tr`Search`} aria-keyshortcuts="/">
        <Icon name="magnifying-glass" size={21} />
      </button>
      <button class="round" onClick={() => push({ kind: 'menu' })} aria-label={[tr`Calendars and settings`, part && tr`showing ${part.name}`, n > 0 && tr`${n} new`].filter(Boolean).join(', ')}>
        <Icon name="sliders-horizontal" size={21} />
        {n > 0 && <s class="new" />}
        {part && <i class="part">{part.name}</i>}
      </button>
    </div>
  );
}

/** With a mouse a heading is also the way to a date: a click opens a small month, and one can write where to go. */
export function Jump({ children, class: cls = '' }: { children: ComponentChildren; class?: string }) {
  if (!wide.value || !canType()) return <>{children}</>;
  return (
    <label class={`jump ${cls}`} title={`${tr`Go to a date`} (G)`}>
      {children}
      <Icon name="caret-down" size={19} />
      <Field type="date" value={focus.value} label={tr`Go to a date`} set={leap} />
    </label>
  );
}
/** There, on the page of that day if one is open. */
function leap(day: Day): void {
  if (openedDay.peek()) openedDay.value = { day, from: null, num: null };
  goTo(day);
}

/** What a view is headed by. */
export function Heading({ children, open, label }: { children: ComponentChildren; open?: () => void; label?: string }) {
  if (wide.value && canType()) return <Jump class="head-title">{children}</Jump>;
  return open ? <button class="head-title" onClick={open} aria-label={label}>{children}</button> : <div class="head-title">{children}</div>;
}

export function Head({ children, actions = true }: { children: ComponentChildren; actions?: boolean }) {
  return (
    <header class="head">
      <div class="head-title">{children}</div>
      {actions && <HeadActions />}
    </header>
  );
}
