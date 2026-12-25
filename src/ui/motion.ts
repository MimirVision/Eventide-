/** Springs, easings and media queries. All movement in the app comes through here. */
import { computed, effect, signal, type Signal } from '@preact/signals';

const media = (q: string): Signal<boolean> => {
  const s = signal(false);
  if (typeof matchMedia === 'function') {
    const m = matchMedia(q);
    s.value = m.matches;
    m.addEventListener('change', (e) => (s.value = e.matches));
  }
  return s;
};
export const prefersReduced = media('(prefers-reduced-motion: reduce)');
export const prefersDark = media('(prefers-color-scheme: dark)');
/** Room for the list of days and another view beside it. The stylesheets use the same conditions, here and below. */
export const wide = media('(min-width: 780px) and (min-height: 560px)');
/** Room for everything that steers the views in one row at the top, so that nothing has to float above them. */
export const desk = media('(min-width: 1200px) and (min-height: 560px)');
/** Low, but not narrow: one view at a time, with the heading and the tools on one line. */
export const low = media('(max-height: 559px) and (min-aspect-ratio: 5/4)');
/** A phone on its side: nothing but the week. A window as low as that, or zoomed in as far, keeps all its views. */
export const sideways = media('(max-height: 480px) and (min-aspect-ratio: 5/4) and (hover: none)');
export const mouse = media('(hover: hover) and (pointer: fine)');

/** 'auto' follows the phone's own setting. */
export const motionPref = signal<'auto' | 'full' | 'less'>('auto');
export const calm = computed(() => motionPref.value === 'less' || (motionPref.value === 'auto' && prefersReduced.value));
if (typeof document !== 'undefined') effect(() => void document.documentElement.toggleAttribute('data-calm', calm.value));

/** A damped spring, sampled into a CSS linear() easing. `ratio` below 1 overshoots. */
function springCss(ratio: number): string {
  const w = ratio < 1 ? 6.4 / ratio : 9;
  const out: string[] = [];
  for (let i = 0; i <= 36; i++) {
    const t = i / 36;
    let x: number;
    if (ratio < 1) {
      const wd = w * Math.sqrt(1 - ratio * ratio);
      x = 1 - Math.exp(-ratio * w * t) * (Math.cos(wd * t) + (ratio / Math.sqrt(1 - ratio * ratio)) * Math.sin(wd * t));
    } else x = 1 - (1 + w * t) * Math.exp(-w * t);
    out.push(i === 36 ? '1' : x.toFixed(4));
  }
  return `linear(${out.join(',')})`;
}
const hasLinear = typeof CSS !== 'undefined' && !!CSS.supports?.('transition-timing-function', 'linear(0, 0.5, 1)');
export const EASE = {
  /** Settles without passing the target. */
  glide: hasLinear ? springCss(1) : 'cubic-bezier(.16,1,.3,1)',
  /** Passes it slightly, like something floating. */
  float: hasLinear ? springCss(0.72) : 'cubic-bezier(.2,1.25,.35,1)',
  /** A clear bob, for things dropped in water. */
  bob: hasLinear ? springCss(0.45) : 'cubic-bezier(.3,1.7,.4,1)',
};

/** `stay`: it keeps its last frame, for something that is taken away afterwards. */
export function run(el: Element | null | undefined, frames: Keyframe[], ms: number, ease: string = EASE.glide, delay = 0, stay = false): Promise<void> {
  if (!el || !el.animate) return Promise.resolve();
  if (calm.value) {
    // Keep fades, drop travel.
    const fade = frames.map((f) => (f.opacity === undefined ? null : { opacity: f.opacity }));
    if (fade.some((f) => !f)) return Promise.resolve();
    frames = fade as Keyframe[];
    ms = Math.min(ms, 140);
    delay = 0;
    ease = 'linear';
  }
  const a = el.animate(frames, { duration: ms, easing: ease, delay, fill: 'both' });
  return a.finished.then(
    () => {
      if (stay) return;
      try {
        a.cancel(); // hand control back to the stylesheet
      } catch {
        /* already gone */
      }
    },
    () => undefined,
  );
}

/** Ends what `run` is doing to it. With two movements at once it would fall out of step with whatever moves beside it. */
export const halt = (el: Element) => el.getAnimations().forEach((a) => a.constructor === Animation && a.cancel());

/** On its way out: from wherever it is at this moment, also in the middle of coming in. */
export function leave(el: Element | null | undefined, to: Keyframe, ms: number, ease = 'linear'): Promise<void> {
  if (!el) return Promise.resolve();
  const s = getComputedStyle(el);
  const from: Keyframe = {};
  if (to.transform !== undefined) from.transform = s.transform;
  if (to.opacity !== undefined) from.opacity = s.opacity;
  halt(el);
  return run(el, [from, to], ms, ease, 0, true);
}

/** Down and out of sight. Let go of by hand it keeps the speed it had, put away with a button it starts from rest. */
export function drop(el: HTMLElement, speed = 0): Promise<void> {
  if (calm.value) return leave(el, { opacity: 0 }, 140);
  const m = new DOMMatrix(getComputedStyle(el).transform);
  const far = Math.max(1, innerHeight - el.getBoundingClientRect().top + 24);
  const v = Math.max(0, speed);
  const ms = Math.max(140, Math.min(280, far / (v || 0.01)));
  const k = Math.min(1, (v * ms) / far);
  m.f += far;
  return leave(el, { transform: m.toString() }, ms, `cubic-bezier(.4,${(0.4 * k).toFixed(2)},.9,${(0.6 + 0.3 * k).toFixed(2)})`);
}

/** Changes the whole picture in one fade: sky, water and words turn at the same moment. Where a browser cannot, each colour finds its own way. */
export function dissolve(change: () => void): void {
  if (calm.value || !document.startViewTransition) return change();
  const root = document.documentElement;
  root.toggleAttribute('data-swap', true);
  const t = document.startViewTransition(async () => {
    change();
    await new Promise((drawn) => setTimeout(drawn));
    void document.body.offsetHeight; // everything has its new colour before anything may fade by itself again
    root.toggleAttribute('data-swap', false);
  });
  // Cut short by the next one, or by leaving the app.
  for (const p of [t.ready, t.finished, t.updateCallbackDone]) p.catch(() => undefined);
}

export interface Spring {
  /** Retarget without losing speed. */
  to(x: number, v?: number): void;
  jump(x: number): void;
  stop(): void;
  readonly value: number;
  readonly velocity: number;
}

/** Interruptible spring for values that follow a finger. Speeds are per second. */
export function spring(from: number, on: (x: number) => void, o: { k?: number; c?: number; rest?: number; done?: () => void } = {}): Spring {
  const k = o.k ?? 260;
  const c = o.c ?? 30;
  const rest = o.rest ?? 0.1;
  let x = from;
  let v = 0;
  let target = from;
  let id = 0;
  let last = 0;
  const tick = (t: number) => {
    let dt = Math.min(0.04, (t - last) / 1000 || 0.016);
    last = t;
    while (dt > 0) {
      const h = Math.min(dt, 0.004);
      v += (-k * (x - target) - c * v) * h;
      x += v * h;
      dt -= h;
    }
    if (Math.abs(x - target) < rest && Math.abs(v) < rest * 12) {
      x = target;
      v = 0;
      id = 0;
      on(x);
      o.done?.();
      return;
    }
    on(x);
    id = requestAnimationFrame(tick);
  };
  return {
    to(next, speed) {
      target = next;
      if (speed !== undefined) v = speed;
      if (calm.value) {
        cancelAnimationFrame(id);
        id = 0;
        x = target;
        v = 0;
        on(x);
        o.done?.();
        return;
      }
      if (!id) {
        last = performance.now();
        id = requestAnimationFrame(tick);
      }
    },
    jump(next) {
      cancelAnimationFrame(id);
      id = 0;
      x = target = next;
      v = 0;
      on(x);
    },
    stop() {
      cancelAnimationFrame(id);
      id = 0;
      v = 0;
    },
    get value() {
      return x;
    },
    get velocity() {
      return v;
    },
  };
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Something new drops into its place. */
export const plunge = (el: Element | null | undefined) => run(el, [{ transform: 'translateY(-46px) scale(1.08)', opacity: 0 }, { transform: 'none', opacity: 1 }], 900, EASE.bob);
/** The line, card or block of an event, inside `el`. */
export const nodeOf = (el: Element, id: string) => [...el.querySelectorAll<HTMLElement>('[data-occ]')].find((x) => x.dataset.occ === id);
