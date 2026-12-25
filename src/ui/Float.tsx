/** Things that float above everything: toast, press-and-hold menu, dragged event. */
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ghost } from '../views/drop.ts';
import { isCard, layers, menu, toast } from '../state.ts';
import { Icon, type IconName } from './Icon.tsx';
import { safe } from './hooks.ts';
import { byKeys, focused } from './keyboard.ts';
import { clamp, EASE, mouse, run, wide } from './motion.ts';

export function Toast() {
  const t = toast.value;
  const open = layers.value;
  const big = wide.value;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    // In a window a sheet stands in the middle. The message goes below it, or where there is no room for that, above its buttons.
    const top = open.findIndex((l, i) => !l.leaving && !open.some((x, j) => j > i && !x.leaving));
    const sheet = big && open[top] && !isCard(open[top]) ? document.querySelectorAll('.layerwrap')[top]?.querySelector<HTMLElement>('.sheet') : null;
    const h = el.querySelector('div')?.offsetHeight ?? 0;
    const gap = sheet ? (innerHeight - sheet.offsetHeight) / 2 : 0;
    const foot = sheet?.querySelector<HTMLElement>('.sheet-foot')?.offsetHeight ?? 12;
    el.style.bottom = !sheet ? '' : `${gap < h + 10 ? gap + foot + 6 : Math.min(90, (gap - h) / 2)}px`;
  }, [t, open, big]);
  return (
    <div class="toast" ref={ref} role="status" aria-live="polite">
      {t && (
        // A tap on it, and it is out of the way. A short one with a button stays: whoever wanted to undo something may just have missed it.
        <div key={t.n} class={t.action && t.text.length + t.action.label.length > 62 ? 'tall' : undefined} onClick={() => void ((!t.action || t.ms > 10_000) && (toast.value = null))}>
          <span>{t.text}</span>
          {t.action && <button onClick={(e) => { e.stopPropagation(); toast.value = null; t.action!.run(); }}>{t.action.label}</button>}
        </div>
      )}
    </div>
  );
}

/** The label of what is being carried: above a finger, beside a pointer, and never off the screen. */
export function Ghost() {
  const g = ghost.value;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!g || !el) return;
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    const [dx, dy] = mouse.peek() ? [14, 16] : [-w * 0.3, -h - 30];
    const y = g.y + dy < safe.peek().top + 8 ? g.y + 36 : g.y + dy;
    el.style.transform = `translate3d(${clamp(g.x + dx, 8, Math.max(8, innerWidth - w - 8))}px,${Math.min(y, innerHeight - h - 8)}px,0) rotate(-1.5deg)`;
  }, [g]);
  if (!g) return null;
  return (
    <div class="ghost" ref={ref}>
      <s class="dot" style={`--c:${g.color}`} />
      <span>{g.text}</span>
    </div>
  );
}

export function Menu() {
  const m = menu.value;
  const ref = useRef<HTMLDivElement>(null);
  /** What had the focus before, and has it again afterwards. */
  const from = useRef<HTMLElement | null>(null);
  const back = () => from.current?.focus({ preventScroll: true });
  const close = () => {
    menu.value = null;
    back();
  };
  const keys = (e: KeyboardEvent) => {
    const all = [...ref.current!.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: i + 1, ArrowUp: i < 0 ? all.length - 1 : i - 1 + all.length, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === 'Tab') close();
    else if (to !== undefined) all[to % all.length].focus();
    else return;
    e.preventDefault();
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!m || !el) {
      if (!focused()) back();
      from.current = null;
      return;
    }
    from.current = document.activeElement as HTMLElement;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // Beside a pointer, but around a finger.
    const x = Math.min(innerWidth - w - 12, Math.max(12, mouse.peek() ? m.x - 6 : m.x - w * 0.35));
    const below = m.y + 8 + h < innerHeight - 20;
    const y = below ? m.y + 8 : Math.max(12, m.top - h - 8);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.transformOrigin = `${m.x - x}px ${below ? 0 : h}px`;
    void run(el, [{ transform: 'scale(.72)', opacity: 0 }, { transform: 'none', opacity: 1 }], 460, EASE.float);
    // With the mouse nothing is chosen yet; the arrows begin at the first.
    (mouse.peek() && !byKeys.on ? el : el.querySelector('button'))?.focus({ preventScroll: true });
  }, [m]);
  if (!m) return null;
  return (
    <>
      <div class={`menu-veil${mouse.value ? ' clear' : ''}`} onPointerDown={() => (menu.value = null)} onContextMenu={(e) => e.preventDefault()} />
      <div class="menu" ref={ref} role="menu" tabIndex={-1} aria-label={m.title} onKeyDown={keys}>
        <header>
          <b>{m.title}</b>
          <span>{m.sub}</span>
        </header>
        {m.items.map((i) => (
          <button
            key={i.label}
            role="menuitem"
            class={i.danger ? 'danger' : undefined}
            onClick={() => {
              close();
              i.run();
            }}
          >
            <Icon name={i.icon as IconName} size={19} />
            {i.label}
          </button>
        ))}
      </div>
    </>
  );
}
