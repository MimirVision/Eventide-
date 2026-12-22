/** iOS only opens the keyboard inside a tap, but sheets mount a moment later. */
let decoy: HTMLInputElement | null = null;
/** Call from the tap; the real field takes the focus over when it appears. */
export function primeKeyboard(): void {
  if (!matchMedia('(pointer: coarse)').matches) return;
  if (!decoy) {
    decoy = document.createElement('input');
    decoy.setAttribute('aria-hidden', 'true');
    decoy.tabIndex = -1;
    decoy.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;font-size:16px;pointer-events:none';
    document.body.append(decoy);
  }
  decoy.focus({ preventScroll: true });
}

/** Keeps sheets inside the part of the screen the keyboard leaves free. */
export function watchViewport(): void {
  const v = window.visualViewport;
  if (!v) return;
  const root = document.documentElement;
  const read = () => {
    root.style.setProperty('--vvh', `${Math.round(v.height)}px`);
    root.style.setProperty('--vvt', `${Math.max(0, Math.round(v.offsetTop))}px`);
    const typing = innerHeight - v.height > 140;
    root.classList.toggle('typing', typing);
    // iOS can leave the page shifted when the keyboard goes.
    if (!typing && v.scale === 1 && (scrollY || v.offsetTop > 0)) scrollTo(0, 0);
  };
  read();
  v.addEventListener('resize', read);
  v.addEventListener('scroll', read);
}
