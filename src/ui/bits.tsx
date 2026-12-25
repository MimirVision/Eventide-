/** Small controls shared by the views and sheets. */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { isoDate, isoTime, parseIsoDate, parseIsoTime, toDay } from '../core/cal.ts';
import { Icon, type IconName } from './Icon.tsx';
import { clamp } from './motion.ts';
import { canType, Typed } from './Typed.tsx';

/** Two or three choices with a marker that slides between them. */
export function Seg<T extends string>({ value, options, onChange, label, small }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const place = (slide: boolean) => {
    const on = ref.current?.querySelector<HTMLElement>('[aria-checked=true]');
    const m = mark.current;
    if (!on || !m) return;
    if (!slide) m.style.transition = 'none';
    m.style.width = `${on.offsetWidth}px`;
    m.style.transform = `translateX(${on.offsetLeft}px)`;
    if (!slide) {
      void m.offsetWidth; // in place before it may move again
      m.style.transition = '';
    }
  };
  const met = useRef(false);
  useLayoutEffect(() => {
    place(met.current);
    met.current = true;
  });
  // Letters get their final width once the typeface has arrived.
  useEffect(() => void document.fonts?.ready.then(() => place(false)), []);
  return (
    <div class={`seg${small ? ' small' : ''}`} role="radiogroup" aria-label={label} ref={ref}>
      <span class="seg-mark" ref={mark} />
      {options.map(([v, text]) => (
        <button key={v} role="radio" aria-checked={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/**
 * A few steps from less to more. A finger may drag it from anywhere, or touch where it should go; one on its way up or down the sheet
 * leaves it alone. `usual`: the step with a mark. Keys and screen readers use the browser's own slider, which lies unseen on top.
 */
export function Scale({ label, names, value, usual, onChange }: { label: string; names: string[]; value: number; usual: number; onChange: (v: number) => void }) {
  const last = names.length - 1;
  const held = useRef<{ x: number; on: boolean } | null>(null);
  const pick = (e: PointerEvent) => {
    const r = (e.currentTarget as Element).getBoundingClientRect();
    const v = clamp(Math.round(((e.clientX - r.left - 14) / (r.width - 28)) * last), 0, last);
    if (v !== value) onChange(v);
  };
  return (
    <div class="scale" style={`--n:${last}`}>
      <span>{label}</span>
      <div
        onPointerDown={(e) => {
          if (e.button) return;
          held.current = { x: e.clientX, on: e.pointerType === 'mouse' };
          if (held.current.on) pick(e);
        }}
        onPointerMove={(e) => {
          const h = held.current;
          if (!h || (!h.on && Math.abs(e.clientX - h.x) < 6)) return;
          h.on = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          pick(e);
        }}
        onPointerUp={(e) => {
          if (held.current) pick(e);
          held.current = null;
        }}
        onPointerCancel={() => (held.current = null)}
      >
        {names.map((_, i) => <s key={i} class={i === usual ? 'usual' : undefined} style={`--i:${i}`} />)}
        <b style={`--i:${value}`} />
        <input type="range" min={0} max={last} step={1} value={value} aria-label={label} aria-valuetext={names[value]} onInput={(e) => onChange(Number(e.currentTarget.value))} />
      </div>
      <em>{names[value]}</em>
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <input type="checkbox" class="toggle" role="switch" aria-label={label} checked={on} onChange={(e) => onChange(e.currentTarget.checked)} {...{ switch: true }} />;
}

/** Days are numbers here as everywhere, times are minutes. */
const KIND = {
  date: { text: isoDate, read: parseIsoDate, min: toDay(1900, 1, 1), max: toDay(2199, 12, 31) },
  time: { text: isoTime, read: parseIsoTime, min: 0, max: 1439 },
  number: { text: String, read: (s: string) => (s ? Math.round(Number(s)) : null), min: 1, max: 500 },
};

export interface FieldProps {
  type: keyof typeof KIND;
  value: number | null;
  min?: number;
  max?: number;
  label: string;
  set: (v: number) => void;
  /** What it means when it is emptied. Otherwise it goes back to what it had. */
  clear?: () => void;
  /** Somebody has come into it. */
  enter?: () => void;
  /** For when something ends: when it starts, in minutes. */
  from?: number;
}
export function Field(p: FieldProps) {
  return p.type !== 'number' && canType() ? <Typed {...p} min={p.min ?? KIND[p.type].min} max={p.max ?? KIND[p.type].max} /> : <Native {...p} />;
}

/**
 * The browser's own field for a date, a time or a number. While somebody is in it, what it shows is theirs: on the way to the 24th it says 2.
 * Only what makes sense is passed on. A phone's picker can also empty it.
 */
function Native({ type, value, min = KIND[type].min, max = KIND[type].max, label, set, clear, enter }: FieldProps) {
  const el = useRef<HTMLInputElement>(null);
  const { text, read } = KIND[type];
  const show = () => void (el.current && (el.current.value = value === null ? '' : text(value))); // it may lose the focus by being taken away
  useLayoutEffect(() => {
    if (document.activeElement !== el.current) show();
  });
  return (
    <input ref={el} type={type} inputMode={type === 'number' ? 'numeric' : undefined} min={text(min)} max={text(max)} aria-label={label} onFocus={enter} onBlur={show} onInput={(e) => {
      const v = read(e.currentTarget.value);
      if (v === null) clear?.();
      else if (v >= min && v <= max) set(v);
    }} />
  );
}

export function Chip({ on, onClick, children, color, icon, label }: { on?: boolean; onClick: () => void; children: ComponentChildren; color?: string; icon?: IconName; label?: string }) {
  return (
    <button type="button" class={`chip${on ? ' on' : ''}`} aria-pressed={on} aria-label={label} onClick={onClick}>
      {color && <s class="dot" style={`--c:${color}`} />}
      {icon && <Icon name={icon} size={15} />}
      <span class="ell">{children}</span>
    </button>
  );
}

/** The time before a title. One that says when something ends that began the day before ("– 12:45 pm") may be set smaller. */
export const At = ({ t }: { t: string }) => <time class={t.startsWith('–') ? 'till' : undefined}>{t}</time>;
