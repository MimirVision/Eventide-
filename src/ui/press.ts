/**
 * Hold, then drag. Touch needs a hold first so scrolling keeps working; a mouse
 * drags straight away and uses right-click for the menu.
 */
export interface Point {
  x: number;
  y: number;
}
export interface HoldOptions<T> {
  pick(target: Element, e: PointerEvent | MouseEvent): T | null;
  hold?(item: T, p: Point): void;
  /** A right click. Without this it is the same as a hold. */
  menu?(item: T, p: Point): void;
  /** Finger lifted after a hold without moving. */
  release?(item: T, p: Point): void;
  drag?: {
    /** Return false to refuse. */
    start(item: T, p: Point): boolean | void;
    move(p: Point): void;
    end(p: Point): void;
    cancel(): void;
  };
  /** How long a finger rests before it counts. */
  ms?: number;
  /** Mouse drags are off where they would fight with text or scrolling. */
  mouseDrag?: boolean;
}

export function onHold<T>(el: HTMLElement, o: HoldOptions<T>): () => void {
  let item: T | null = null;
  let from: Point = { x: 0, y: 0 };
  let timer = 0;
  let held = false;
  let dragging = false;
  let pointer = -1;
  let swallow = 0;

  const reset = () => {
    clearTimeout(timer);
    item = null;
    held = dragging = false;
    pointer = -1;
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', cancel);
    removeEventListener('keydown', key, true);
  };
  const begin = (p: Point): boolean => {
    if (!o.drag || item === null || o.drag.start(item, p) === false) return false;
    dragging = true;
    return true;
  };
  /** Puts back what is on its way. */
  const drop = () => {
    if (dragging) o.drag!.cancel();
    reset();
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    // Let go while another button is down, a mouse only tells of a movement. If nobody told at all, it was let go somewhere else.
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) return e.button === 0 ? up(e) : drop();
    const p = { x: e.clientX, y: e.clientY };
    const far = Math.hypot(p.x - from.x, p.y - from.y);
    if (dragging) o.drag!.move(p);
    else if (held) {
      if (far > 7 && !begin(p)) reset();
    } else if (e.pointerType === 'mouse') {
      if (far > 5 && (!o.mouseDrag || !begin(p))) reset();
    } else if (far > 9) reset();
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    if (held || dragging) swallow = performance.now();
    if (dragging) o.drag!.end({ x: e.clientX, y: e.clientY });
    else if (held && item !== null) o.release?.(item, { x: e.clientX, y: e.clientY });
    reset();
  };
  const cancel = (e: PointerEvent) => {
    if (e.pointerId === pointer) drop();
  };
  // Escape puts back what the mouse has picked up; letting go of the button afterwards is no click.
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !dragging) return;
    e.stopPropagation();
    addEventListener('pointerup', () => (swallow = performance.now()), { once: true });
    drop();
  };
  const down = (e: PointerEvent) => {
    // A second finger means a pinch, not a hold.
    if (!e.isPrimary && pointer !== -1 && !dragging) reset();
    if (!e.isPrimary || e.button !== 0) return;
    drop();
    const hit = o.pick(e.target as Element, e);
    if (hit === null) return;
    item = hit;
    pointer = e.pointerId;
    from = { x: e.clientX, y: e.clientY };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', cancel);
    addEventListener('keydown', key, true);
    if (e.pointerType !== 'mouse')
      timer = window.setTimeout(() => {
        held = true;
        if (item !== null) o.hold?.(item, from);
      }, o.ms ?? 360);
  };
  // Must be registered up front and non-passive, or iOS has already begun to scroll.
  const touch = (e: TouchEvent) => {
    if ((held || dragging) && e.cancelable) e.preventDefault();
  };
  const click = (e: MouseEvent) => {
    if (performance.now() - swallow < 350) {
      e.stopPropagation();
      e.preventDefault();
      swallow = 0;
    }
  };
  const context = (e: MouseEvent) => {
    const hit = o.pick(e.target as Element, e);
    if (hit === null) return;
    e.preventDefault();
    if (!held && matchMedia('(pointer: fine)').matches) (o.menu ?? o.hold)?.(hit, { x: e.clientX, y: e.clientY });
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('touchmove', touch, { passive: false });
  el.addEventListener('click', click, true);
  el.addEventListener('contextmenu', context);
  return () => {
    // Whatever it was picked up from is going, as when the phone is turned.
    drop();
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('touchmove', touch);
    el.removeEventListener('click', click, true);
    el.removeEventListener('contextmenu', context);
  };
}
