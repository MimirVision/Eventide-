/** A date or a time at a computer: typed as one would say it, or picked from a small month or a list. Phones have better fields of their own. */
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { dow, fromDay, toDay, weekNumber, type Day } from '../core/cal.ts';
import { cap, span } from '../core/locale.ts';
import { readDate, readTime } from '../core/typed.ts';
import { holidayCountry, locale, names, nowMin, settings, store, today, weekStart } from '../state.ts';
import type { FieldProps } from './bits.tsx';
import { Icon } from './Icon.tsx';
import { composing } from './keyboard.ts';
import { clamp, mouse } from './motion.ts';

/** What drops down has to be able to leave the sheet it belongs to. */
export const canType = (): boolean => mouse.value && 'showPopover' in HTMLElement.prototype;

export function Typed({ type, value, min, max, label, set, clear, enter, from }: FieldProps & { min: number; max: number }) {
  const n = names.value;
  const el = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  /** What is being typed. Nothing else is touched until it is finished. */
  const [text, draw] = useState<string | null>(null);
  /** The same without waiting for the next picture: the field may be left in the same moment. */
  const last = useRef<string | null>(null);
  const setText = (s: string | null) => draw((last.current = s));
  const had = useRef(value);
  const date = type === 'date';
  const say = (v: number | null) => (v === null ? '' : date ? cap(n.date(v, today.value)) : n.time(v));
  const within = (v: number | null) => (v !== null && v >= min && v <= max ? v : null);
  const read = (s: string) => {
    const { tag, region, dayFirst, h12 } = locale.peek();
    return within((date ? readDate : readTime)(s, value, { today: today.peek(), now: nowMin.peek(), locale: tag, region, dayFirst, h12, holidays: holidayCountry.peek() }));
  };
  const at = text === null ? value : read(text);
  const give = (v: number | null) => {
    setText(null);
    if (v !== null && v !== value) set(v);
  };
  /** In quick entry the words are what everything returns to. A heading is only a heading again. */
  const back = () => (el.current!.closest('.jump') ? el.current!.blur() : el.current!.closest('.quick')?.querySelector('textarea')?.focus());
  const done = () => {
    setOpen(false);
    const s = last.current;
    if (s === null) return;
    if (s.trim() || !clear) return give(read(s));
    setText(null);
    clear();
  };
  const pick = (v: number) => {
    setOpen(false);
    give(v);
    back();
  };
  // Whole after each step, so that the next key replaces it.
  useLayoutEffect(() => {
    if (text === null && document.activeElement === el.current) el.current!.select();
  }, [value, text]);
  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.currentTarget as HTMLInputElement;
    if (composing(e)) return;
    if (e.key === 'Escape') {
      if (!open && text === null) return;
      e.stopPropagation();
      setOpen(false);
      setText(null);
      if (had.current !== null && had.current !== value) set(had.current);
      if (el.current!.closest('.jump')) el.current!.blur();
      return;
    }
    if (e.key === 'Enter') return done(), back();
    const all = !t.value || (t.selectionStart === 0 && t.selectionEnd === t.value.length);
    const base = at ?? value ?? (date ? today.peek() : nowMin.peek());
    const { y, m, d } = fromDay(date ? base : 0);
    const step = date
      ? { ArrowUp: base - 7, ArrowDown: base + 7, ...(all && { ArrowLeft: base - 1, ArrowRight: base + 1 }), PageUp: Math.min(toDay(y, m - 1, d), toDay(y, m, 1) - 1), PageDown: Math.min(toDay(y, m + 1, d), toDay(y, m + 2, 1) - 1) }[e.key]
      : { ArrowUp: (Math.ceil(base / 15) * 15 + 1425) % 1440, ArrowDown: (Math.floor(base / 15) * 15 + 15) % 1440 }[e.key];
    if (step === undefined || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    setOpen(true);
    if (within(step) !== null) give(step);
  };
  return (
    <>
      <input ref={el} type="text" class={`typed ${date ? 'ofday' : 'ofclock'}`} aria-label={label} autocomplete="off" spellcheck={false} value={text ?? say(value)}
        onMouseDown={(e) => {
          // The first click takes all of it, the next one puts the cursor somewhere.
          if (document.activeElement !== e.currentTarget) {
            e.preventDefault();
            e.currentTarget.focus();
          }
          setOpen(true);
        }}
        onFocus={(e) => {
          had.current = value;
          enter?.();
          setOpen(true);
          e.currentTarget.select();
        }}
        onBlur={done}
        onInput={(e) => {
          setText(e.currentTarget.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown} />
      {open && (
        <Drop by={el} class={type}>
          {date
            ? <SmallMonth at={at} min={min} max={max} pick={pick} />
            : <Times at={at} from={from} pick={pick} />}
        </Drop>
      )}
    </>
  );
}

/** Hangs below the field, or stands on it where there is more room above. */
function Drop({ by, class: cls, children }: { by: { current: HTMLElement | null }; class: string; children: ComponentChildren }) {
  const el = useRef<HTMLDivElement | null>(null);
  /** On show before anything in it looks for its place. */
  const appear = (p: HTMLDivElement | null) => {
    if (!p || el.current === p) return;
    el.current = p;
    p.showPopover();
  };
  useLayoutEffect(() => {
    const p = el.current!;
    const place = () => {
      const r = by.current!.getBoundingClientRect();
      const [w, h] = [p.offsetWidth, p.offsetHeight];
      p.style.left = `${clamp(by.current!.closest('.chip, .jump') ? r.left : r.right - w, 8, Math.max(8, innerWidth - w - 8))}px`;
      p.style.top = `${r.bottom + 6 + h > innerHeight - 8 && r.top - 6 - h > 8 ? r.top - 6 - h : Math.min(r.bottom + 6, innerHeight - h - 8)}px`;
    };
    place();
    const moved = (e: Event) => void (p.contains(e.target as Node) || place());
    addEventListener('scroll', moved, true);
    addEventListener('resize', place);
    return () => {
      removeEventListener('scroll', moved, true);
      removeEventListener('resize', place);
    };
  }, []);
  // The keys and what is typed do the same, so nobody has to find their way in here without a mouse.
  return (
    <div ref={appear} popover="manual" class={`typedrop ${cls}`} aria-hidden="true" onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.preventDefault()}>
      {children}
    </div>
  );
}

const ROW = 33;
const HIGH = 252;

/** Quarters of an hour. From when something starts, each with how long it would last then. */
function Times({ at, from, pick }: { at: number | null; from?: number; pick: (min: number) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const n = names.value;
  const all = Array.from({ length: from === undefined ? 96 : 95 }, (_, i) => (from === undefined ? i * 15 : from + (i + 1) * 15));
  const near = at === null ? -1 : all.findLastIndex((m) => m <= (from !== undefined && at <= from ? at + 1440 : at));
  const met = useRef(false);
  useLayoutEffect(() => {
    if (near >= 0 || !met.current) list.current!.scrollTop = (near < 0 ? 36 : near) * ROW - (HIGH - ROW) / 2;
    met.current = true;
  }, [near]);
  return (
    <div ref={list} class="times slim" tabIndex={-1}>
      {all.map((m, i) => (
        <button key={m} type="button" tabIndex={-1} class={i === near ? 'on' : undefined} onClick={() => pick(m % 1440)}>
          {n.time(m)}
          {from !== undefined && <em>{span(m - from)}</em>}
        </button>
      ))}
    </div>
  );
}

function SmallMonth({ at, min, max, pick }: { at: Day | null; min: Day; max: Day; pick: (d: Day) => void }) {
  const n = names.value;
  const t = today.value;
  /** Months away from the one the date is in. */
  const [away, turn] = useState(0);
  const kept = useRef(at ?? t);
  if (at !== null) kept.current = at;
  useLayoutEffect(() => turn(0), [at]);
  const { y, m } = fromDay(kept.current);
  const first = toDay(y, m + away, 1);
  const start = first - ((dow(first) - weekStart.value + 7) % 7);
  const weeks = settings.value.weekNumbers;
  return (
    <>
      <header>
        <b>{n.month(first)} {fromDay(first).y}</b>
        <button type="button" tabIndex={-1} onClick={() => turn(away - 1)}><Icon name="caret-left" size={16} /></button>
        <button type="button" tabIndex={-1} onClick={() => turn(away + 1)}><Icon name="caret-right" size={16} /></button>
      </header>
      <div class={`days${weeks ? ' weeks' : ''}`}>
        {weeks && <i />}
        {Array.from({ length: 7 }, (_, i) => <i key={i}>{n.wd((weekStart.value + i) % 7, 'narrow')}</i>)}
        {Array.from({ length: 42 }, (_, i) => start + i).flatMap((d, i) => {
          const dots = [...new Set(store.day(d).map((o) => store.calendar(o.ev.calId)?.color ?? '#888'))].slice(0, 3);
          return [
            weeks && i % 7 === 0 && <u key={`w${d}`}>{weekNumber(d, weekStart.value)}</u>,
            <button key={d} type="button" tabIndex={-1} disabled={d < min || d > max} class={`${d === at ? 'on ' : ''}${d === t ? 'now ' : ''}${fromDay(d).m === fromDay(first).m ? '' : 'out'}`} onClick={() => pick(d)}>
              {fromDay(d).d}
              <span>{dots.map((c) => <s key={c} style={`--c:${c}`} />)}</span>
            </button>,
          ];
        })}
      </div>
    </>
  );
}
