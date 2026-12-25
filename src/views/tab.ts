/** In a browser's row of tabs: what is on show, and today's date for an icon. A window of its own has its name and icon already. */
import { effect } from '@preact/signals';
import { fromDay } from '../core/cal.ts';
import { toHex } from '../core/color.ts';
import { standalone } from '../data/device.ts';
import { palette, today } from '../state.ts';
import { heading } from './Print.tsx';

const SIZE = 64;

/** A small sea under the day of the month. */
function draw(day: number): string | null {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const x = c.getContext('2d');
  if (!x) return null;
  const p = palette.peek();
  x.beginPath();
  x.roundRect(0, 0, SIZE, SIZE, 15);
  x.clip();
  x.fillStyle = toHex(p.today);
  x.fillRect(0, 0, SIZE, SIZE);
  x.fillStyle = toHex(p.days[4]);
  x.beginPath();
  x.moveTo(0, 53);
  x.bezierCurveTo(14, 47, 24, 48, 34, 53);
  x.bezierCurveTo(44, 58, 54, 57, SIZE, 51);
  x.lineTo(SIZE, SIZE);
  x.lineTo(0, SIZE);
  x.fill();
  x.fillStyle = toHex(p.todayInk);
  x.font = '700 47px Familjen, sans-serif';
  x.textAlign = 'center';
  x.fillText(String(day), SIZE / 2 - 1, 43);
  return c.toDataURL('image/png');
}

export function watchTab(): void {
  effect(() => {
    document.title = standalone() ? heading() : `${heading()} · Eventide`;
  });
  if (standalone()) return;
  const ready = document.fonts?.load('700 47px Familjen').catch(() => undefined) ?? Promise.resolve();
  effect(() => {
    const { d } = fromDay(today.value);
    void palette.value;
    void ready.then(() => {
      const href = draw(d);
      const link = document.querySelector<HTMLLinkElement>('link[rel=icon]');
      if (!href || !link) return;
      link.type = 'image/png';
      link.href = href;
    });
  });
}
