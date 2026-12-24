/**
 * A light tap in the hand when something is done. A page cannot ask an iPhone for one. But a switch gives it when it is turned, also one
 * that nobody sees and that is turned from here, as long as that happens within the touch of a finger. Elsewhere this does nothing.
 */
let label: HTMLLabelElement | null | undefined;
export function tap(): void {
  if (label === undefined) {
    label = null;
    const box = typeof document === 'undefined' ? null : document.createElement('input');
    if (!box || !('switch' in box) || !matchMedia('(pointer: coarse)').matches) return;
    box.type = 'checkbox';
    box.setAttribute('switch', '');
    label = document.createElement('label');
    label.append(box);
    // Nobody else needs to hear of these clicks.
    for (const what of ['click', 'input', 'change']) label.addEventListener(what, (e) => e.stopPropagation());
    document.head.append(label);
  }
  label?.click();
}
