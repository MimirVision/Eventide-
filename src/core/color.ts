/** OKLCH helpers. Themes are authored in OKLCH so lightness steps look even. */
export interface LCH {
  l: number;
  c: number;
  h: number;
}
export type RGB = [number, number, number];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function lchToLinear({ l, c, h }: LCH): RGB {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}

const inGamut = (rgb: RGB) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);
const gamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Convert to sRGB, lowering chroma until the colour fits the gamut. */
export function toRgb(color: LCH): RGB {
  let lin = lchToLinear(color);
  if (!inGamut(lin)) {
    let lo = 0;
    let hi = color.c;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(lchToLinear({ ...color, c: mid }))) lo = mid;
      else hi = mid;
    }
    lin = lchToLinear({ ...color, c: lo });
  }
  return lin.map((v) => clamp01(gamma(clamp01(v)))) as RGB;
}

export function toHex(color: LCH): string {
  return rgbHex(toRgb(color));
}

export function rgbHex(rgb: RGB): string {
  return '#' + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex: string): RGB {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB;
}

export function rgbToLch(rgb: RGB): LCH {
  const [r, g, b] = rgb.map(linear) as RGB;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

export function luminance(rgb: RGB): number {
  const [r, g, b] = rgb.map(linear) as RGB;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Black or white, whichever is easier to read on this. */
export function inkOn(hex: string): string {
  const rgb = hexToRgb(hex);
  return ['#08131c', '#ffffff'].sort((a, b) => contrast(hexToRgb(b), rgb) - contrast(hexToRgb(a), rgb))[0];
}

/** Interpolate two OKLCH colours, taking the short way round the hue wheel. */
export function mix(a: LCH, b: LCH, t: number): LCH {
  let dh = ((b.h - a.h + 540) % 360) - 180;
  if (a.c < 0.005) dh = 0;
  const h0 = a.c < 0.005 ? b.h : a.h;
  return { l: a.l + (b.l - a.l) * t, c: a.c + (b.c - a.c) * t, h: (h0 + dh * t + 360) % 360 };
}

/** Interpolate in OKLab: crosses through grey instead of around the hue wheel. */
export function blend(a: LCH, b: LCH, t: number): LCH {
  const rad = Math.PI / 180;
  const x = a.c * Math.cos(a.h * rad) * (1 - t) + b.c * Math.cos(b.h * rad) * t;
  const y = a.c * Math.sin(a.h * rad) * (1 - t) + b.c * Math.sin(b.h * rad) * t;
  return { l: a.l + (b.l - a.l) * t, c: Math.hypot(x, y), h: (Math.atan2(y, x) / rad + 360) % 360 };
}

/** Straight mix in sRGB, matching what a translucent layer produces on screen. */
export function over(top: RGB, bottom: RGB, alpha: number): RGB {
  return top.map((v, i) => v * alpha + bottom[i] * (1 - alpha)) as RGB;
}
