/** Things that float above everything: toast, press-and-hold menu, dragged event. */
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ghost } from '../views/drop.ts';
import { menu, toast } from '../state.ts';
import { Icon, type IconName } from './Icon.tsx';
import { safe } from './hooks.ts';
import { clamp, EASE, mouse, run } from './motion.ts';

export function Toast() {
  const t = toast.value;
  return (
    <div class="toast" role="status" aria-live="polite">
      {t && (
        <div key={t.n}>
          <span>{t.text}</span>
          {t.action && <button onClick={() => { toast.value = null; t.action!.run(); }}>{t.action.label}</button>}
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
  useLayoutEffect(() => {
    const el = ref.current;
    if (!m || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const x = Math.min(innerWidth - w - 12, Math.max(12, m.x - w * 0.35));
    const below = m.y + 8 + h < innerHeight - 20;
    const y = below ? m.y + 8 : Math.max(12, m.top - h - 8);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.transformOrigin = `${m.x - x}px ${below ? 0 : h}px`;
    void run(el, [{ transform: 'scale(.72)', opacity: 0 }, { transform: 'none', opacity: 1 }], 460, EASE.float);
    el.querySelector('button')?.focus({ preventScroll: true });
  }, [m]);
  if (!m) return null;
  return (
    <>
      <div class="menu-veil" onPointerDown={() => (menu.value = null)} onContextMenu={(e) => e.preventDefault()} />
      <div class="menu" ref={ref} role="menu" aria-label={m.title}>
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
              menu.value = null;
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
