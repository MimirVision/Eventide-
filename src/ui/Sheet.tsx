/** Sheets rise like a tide: a wavy edge that sloshes, then settles. */
import type { ComponentChild, ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { toHex, type LCH } from '../core/color.ts';
import { tr } from '../core/words.ts';
import { gone, pop } from '../state.ts';
import { useBeside, type Anchor } from './beside.ts';
import { Icon } from './Icon.tsx';
import { useBack } from './keyboard.ts';
import { calm, drop, EASE, leave, run, wide } from './motion.ts';
import { onPull } from './pull.ts';
import { Tide } from './Tide.tsx';
import { surface } from './tone.ts';

export interface SheetProps {
  n: number;
  leaving?: boolean;
  title?: string;
  /** Extra controls beside the title. */
  side?: ComponentChildren;
  children: ComponentChildren;
  footer?: ComponentChildren;
  /** Fills the height even with little in it. */
  tall?: boolean;
  /** Colours of a day, when the sheet belongs to one. */
  tone?: { bg: LCH; ink: LCH };
  label?: string;
  class?: string;
  /** On a large screen a card beside this, instead of a window in front of everything. */
  by?: Anchor;
  /** What stays at the top of a card. */
  head?: ComponentChildren;
}

export function Sheet({ n, leaving, title, side, children, footer, tall, tone, label, class: cls = '', by, head }: SheetProps) {
  const panel = useRef<HTMLDivElement>(null);
  const veil = useRef<HTMLDivElement>(null);
  const speed = useRef(0);
  const close = () => pop(n);
  const card = by && wide.value ? by : null;
  useBeside(panel, card, close);

  useLayoutEffect(() => {
    const el = panel.current!;
    void run(veil.current, [{ opacity: 0 }, { opacity: 1 }], 260, 'linear');
    if (card) void run(el, [{ transform: 'scale(.9)', opacity: 0 }, { transform: 'none', opacity: 1 }], 300);
    else if (wide.value || calm.value) void run(el, [{ transform: 'translateY(36px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 420);
    else {
      void run(el, [{ transform: 'translateY(102%)' }, { transform: 'none' }], 640, EASE.float);
      el.querySelectorAll('.crest path').forEach((x) => void run(x, [{ transform: 'scaleY(2.6)' }, { transform: 'scaleY(.7)', offset: 0.6 }, { transform: 'scaleY(1)' }], 1300, 'ease-out'));
    }
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
  }, []);
  useBack(panel, leaving);

  useLayoutEffect(() => {
    if (!leaving) return;
    const el = panel.current!;
    el.style.pointerEvents = 'none';
    void leave(veil.current, { opacity: 0 }, 240);
    void (card ? leave(el, { transform: 'scale(.96)', opacity: 0 }, 130) : wide.value ? leave(el, { transform: 'translateY(30px)', opacity: 0 }, 200, 'ease-in') : drop(el, speed.current)).then(() => gone(n));
  }, [leaving]);

  useEffect(() => {
    const el = panel.current!;
    if (card) return;
    return onPull(el, {
      panel: () => el,
      scroller: (t) => t.closest<HTMLElement>('.sheet-body') ?? null,
      move: (y) => (el.style.transform = y ? `translateY(${y}px)` : ''),
      close: (v) => {
        speed.current = v;
        close();
      },
    });
  }, []);

  // On its way out it stays as it was, whatever has just been saved or deleted in it.
  const shown = useRef<ComponentChild>(null);
  if (!leaving || !shown.current) shown.current = (
    <div class={`layer${tall ? ' tall' : ''}${card ? ' beside' : ''} ${cls}`}>
      {!card && <div class="veil" ref={veil} onClick={close} />}
      <div class="sheet" ref={panel} role="dialog" aria-modal={card ? undefined : 'true'} aria-label={label ?? title} tabIndex={-1} style={tone ? surface(tone.bg, tone.ink) : undefined}>
        <Tide bg={tone ? toHex(tone.bg) : 'var(--paper)'} seed={n % 7} width={820} foam />
        {title !== undefined && (
          <header class="sheet-head">
            <h2>{title}</h2>
            {side}
            <button class="round" onClick={close} aria-label={tr`Close`} aria-keyshortcuts="Escape">
              <Icon name="x" size={19} />
            </button>
          </header>
        )}
        {head && <header class="card-head">{head}</header>}
        <div class="sheet-body">{children}</div>
        {footer && <footer class="sheet-foot">{footer}</footer>}
      </div>
    </div>
  );
  return <>{shown.current}</>;
}
