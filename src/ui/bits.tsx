/** Small controls shared by the views and sheets. */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { Icon, type IconName } from './Icon.tsx';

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

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <input type="checkbox" class="toggle" role="switch" aria-label={label} checked={on} onChange={(e) => onChange(e.currentTarget.checked)} {...{ switch: true }} />;
}

export function Chip({ on, onClick, children, color, icon }: { on?: boolean; onClick: () => void; children: ComponentChildren; color?: string; icon?: IconName }) {
  return (
    <button class={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>
      {color && <s class="dot" style={`--c:${color}`} />}
      {icon && <Icon name={icon} size={15} />}
      <span class="ell">{children}</span>
    </button>
  );
}

/** The time before a title. One that says when something ends that began the day before ("– 12:45 pm") may be set smaller. */
export const At = ({ t }: { t: string }) => <time class={t.startsWith('–') ? 'till' : undefined}>{t}</time>;
