/** Themes. Each weekday owns one step of a colour ramp; today is lit differently. */
import { blend, contrast, mix, toHex, toRgb, type LCH, type RGB } from './color.ts';

export interface ThemeDef {
  id: string;
  name: string;
  group: string;
  mon: LCH;
  sun: LCH;
  today: LCH;
  sky: [LCH, LCH];
  /** Always dark, whatever the phone says. */
  night?: boolean;
}

const L = (l: number, c: number, h: number): LCH => ({ l, c, h });
const t = (id: string, name: string, group: string, mon: LCH, sun: LCH, today: LCH, a: LCH, b: LCH, night = false): ThemeDef => ({ id, name, group, mon, sun, today, sky: [a, b], night });

export const THEMES: ThemeDef[] = [
  t('eventide', 'Eventide', 'Sea', L(0.8, 0.055, 185), L(0.29, 0.06, 240), L(0.72, 0.165, 35), L(0.96, 0.045, 95), L(0.9, 0.075, 78)),
  t('skagerrak', 'Skagerrak', 'Sea', L(0.6, 0.095, 205), L(0.27, 0.07, 258), L(0.92, 0.06, 95), L(0.86, 0.05, 215), L(0.93, 0.03, 205)),
  t('fjord', 'Fjord', 'Sea', L(0.7, 0.065, 232), L(0.28, 0.055, 265), L(0.82, 0.12, 65), L(0.9, 0.035, 250), L(0.95, 0.03, 75)),
  t('lagoon', 'Lagoon', 'Sea', L(0.86, 0.085, 188), L(0.43, 0.085, 220), L(0.93, 0.12, 105), L(0.92, 0.05, 210), L(0.97, 0.02, 190)),
  t('kelp', 'Kelp', 'Sea', L(0.72, 0.085, 145), L(0.28, 0.05, 168), L(0.9, 0.13, 108), L(0.92, 0.035, 150), L(0.96, 0.035, 110)),
  t('open-water', 'Open water', 'Sea', L(0.6, 0.17, 256), L(0.29, 0.13, 268), L(0.965, 0.02, 90), L(0.8, 0.09, 245), L(0.91, 0.045, 235)),

  t('low-sun', 'Low sun', 'Evening', L(0.87, 0.1, 78), L(0.42, 0.13, 8), L(0.985, 0.03, 98), L(0.9, 0.07, 60), L(0.93, 0.08, 85)),
  t('afterglow', 'Afterglow', 'Evening', L(0.76, 0.13, 38), L(0.32, 0.09, 330), L(0.93, 0.075, 88), L(0.87, 0.06, 20), L(0.92, 0.07, 65)),
  t('boathouse', 'Boathouse', 'Evening', L(0.62, 0.17, 32), L(0.29, 0.09, 18), L(0.94, 0.03, 80), L(0.88, 0.045, 45), L(0.95, 0.025, 60)),
  t('rosehip', 'Rosehip', 'Evening', L(0.78, 0.11, 8), L(0.36, 0.12, 2), L(0.95, 0.045, 60), L(0.93, 0.035, 5), L(0.97, 0.025, 40)),
  t('plum', 'Plum dusk', 'Evening', L(0.68, 0.11, 348), L(0.27, 0.07, 318), L(0.88, 0.1, 68), L(0.86, 0.05, 340), L(0.93, 0.05, 50)),
  t('heather', 'Heather', 'Evening', L(0.84, 0.06, 320), L(0.4, 0.1, 295), L(0.9, 0.11, 105), L(0.93, 0.03, 330), L(0.97, 0.015, 340)),

  t('dune', 'Dune', 'Shore', L(0.93, 0.035, 88), L(0.62, 0.065, 62), L(0.42, 0.085, 238), L(0.9, 0.035, 225), L(0.965, 0.015, 90)),
  t('sea-glass', 'Sea glass', 'Shore', L(0.94, 0.04, 165), L(0.66, 0.075, 188), L(0.7, 0.16, 32), L(0.93, 0.03, 190), L(0.98, 0.015, 160)),
  t('buoy', 'Buoy', 'Shore', L(0.85, 0.15, 82), L(0.63, 0.2, 38), L(0.31, 0.07, 255), L(0.94, 0.035, 230), L(0.98, 0.03, 90)),
  t('driftwood', 'Driftwood', 'Shore', L(0.8, 0.035, 70), L(0.36, 0.035, 48), L(0.93, 0.055, 95), L(0.89, 0.02, 80), L(0.95, 0.02, 85)),
  t('samphire', 'Samphire', 'Shore', L(0.91, 0.1, 118), L(0.52, 0.1, 146), L(0.32, 0.06, 165), L(0.95, 0.04, 130), L(0.985, 0.025, 110)),
  t('slate', 'Harbour wall', 'Shore', L(0.76, 0.02, 250), L(0.32, 0.02, 262), L(0.85, 0.13, 88), L(0.88, 0.012, 250), L(0.94, 0.01, 240)),

  t('foam', 'Foam', 'Pale', L(0.98, 0.005, 220), L(0.86, 0.025, 232), L(0.45, 0.1, 240), L(0.92, 0.03, 230), L(0.975, 0.01, 220)),
  t('oyster', 'Oyster', 'Pale', L(0.98, 0.005, 60), L(0.86, 0.018, 45), L(0.4, 0.05, 30), L(0.93, 0.015, 50), L(0.975, 0.008, 60)),
  t('shell', 'Shell', 'Pale', L(0.975, 0.015, 25), L(0.87, 0.055, 12), L(0.53, 0.18, 16), L(0.94, 0.03, 20), L(0.98, 0.015, 40)),
  t('mist', 'Morning mist', 'Pale', L(0.975, 0.012, 165), L(0.86, 0.035, 180), L(0.4, 0.07, 192), L(0.93, 0.025, 185), L(0.98, 0.012, 165)),
  t('primrose', 'Primrose', 'Pale', L(0.985, 0.035, 100), L(0.9, 0.1, 95), L(0.33, 0.06, 262), L(0.96, 0.03, 220), L(0.99, 0.02, 100)),

  t('slack-water', 'Slack water', 'Night', L(0.38, 0.05, 245), L(0.18, 0.03, 262), L(0.82, 0.09, 220), L(0.15, 0.03, 262), L(0.24, 0.045, 250), true),
  t('new-moon', 'New moon', 'Night', L(0.25, 0.006, 260), L(0, 0, 0), L(0.9, 0.08, 95), L(0, 0, 0), L(0.14, 0.015, 265), true),
  t('aurora', 'Aurora', 'Night', L(0.42, 0.085, 165), L(0.18, 0.05, 285), L(0.88, 0.14, 158), L(0.15, 0.045, 285), L(0.27, 0.07, 190), true),
  t('ember', 'Ember', 'Night', L(0.38, 0.075, 35), L(0.16, 0.03, 20), L(0.79, 0.15, 55), L(0.13, 0.025, 25), L(0.25, 0.055, 35), true),
  t('trench', 'Trench', 'Night', L(0.36, 0.09, 290), L(0.16, 0.05, 275), L(0.84, 0.1, 340), L(0.13, 0.04, 280), L(0.23, 0.07, 290), true),
];

export interface Mix {
  sea: number;
  today: number;
  depth: number; // 0 pale … 1 deep
  rich: number; // 0 grey … 1 vivid
}
export const DEFAULT_MIX: Mix = { sea: 200, today: 35, depth: 0.6, rich: 0.55 };

/** A theme from four sliders. */
export function mixedTheme(m: Mix): ThemeDef {
  const c = 0.02 + m.rich * 0.14;
  const top = 0.97 - m.depth * 0.42;
  const bottom = 0.86 - m.depth * 0.62;
  return {
    id: 'mix',
    name: 'My mix',
    group: 'Mine',
    mon: L(top, c * (top > 0.9 ? 0.45 : 0.9), m.sea),
    sun: L(bottom, c * (bottom > 0.8 ? 0.6 : 0.8), (m.sea + 28) % 360),
    today: m.depth < 0.3 ? L(0.45, 0.06 + m.rich * 0.12, m.today) : L(0.8, 0.04 + m.rich * 0.12, m.today),
    sky: [L(0.93, 0.015 + m.rich * 0.035, m.sea), L(0.965, 0.01 + m.rich * 0.03, m.today)],
    night: m.depth > 0.93,
  };
}

const WHITE: RGB = [1, 1, 1];

/** Near-black in the colour's own hue, or white, whichever reads better. */
export function inkOn(c: LCH): LCH {
  const bg = toRgb(c);
  const dark: LCH = { l: 0.2, c: Math.min(0.035, c.c), h: c.h };
  const w = contrast(WHITE, bg);
  // Prefer white on real colours: it looks calmer, as long as small text still passes.
  return w >= 4.6 || w > contrast(toRgb(dark), bg) ? { l: 1, c: 0, h: 0 } : dark;
}

export interface Palette {
  id: string;
  dark: boolean;
  days: LCH[];
  dayInk: LCH[];
  today: LCH;
  todayInk: LCH;
  paper: LCH;
  paper2: LCH;
  paperInk: LCH;
  accent: LCH;
  accentInk: LCH;
  def: ThemeDef;
}

/** Nudge a colour until its ink reaches the target contrast. */
export function readable(c: LCH, target = 4.5): LCH {
  let cur = c;
  for (let i = 0; i < 40; i++) {
    const ink = inkOn(cur);
    if (contrast(toRgb(ink), toRgb(cur)) >= target) return cur;
    cur = { ...cur, l: Math.min(1, Math.max(0, cur.l + (ink.l > 0.5 ? -0.012 : 0.012))) };
  }
  return cur;
}

export function palette(def: ThemeDef, prefersDark: boolean): Palette {
  const dark = !!def.night || prefersDark;
  let { mon, sun, today } = def;
  if (dark && !def.night) {
    // The same water at night: the order stays, light goes, and the shallows take on some of the deep.
    const shallow = mix(mon, sun, 0.42).h;
    mon = { l: 0.26 + mon.l * 0.165, c: Math.min(mon.c * 0.78 + 0.008, 0.12), h: shallow };
    sun = { l: 0.1 + sun.l * 0.2, c: Math.min(sun.c * 0.9 + 0.01, 0.12), h: sun.h };
    if (today.l < 0.6) today = { l: 0.8, c: Math.min(today.c, 0.12), h: today.h };
    else today = { ...today, l: Math.min(today.l, 0.86) };
  }
  // More than text needs, so times and other quiet words can be slightly faded.
  const days = Array.from({ length: 7 }, (_, i) => readable(mix(mon, sun, i / 6), 5.5));
  today = readable(today, 5.5);
  const hue = def.sun.c > 0.004 ? def.sun.h : 250;
  const paper: LCH = dark ? L(def.id === 'new-moon' ? 0.13 : 0.2, Math.min(0.03, def.sun.c * 0.5), hue) : L(0.985, Math.min(0.008, def.mon.c * 0.1), def.mon.h);
  const paper2: LCH = dark ? { ...paper, l: paper.l + 0.06 } : { ...paper, l: 0.945, c: paper.c * 1.6 };
  const paperInk: LCH = dark ? L(0.97, 0.006, hue) : L(0.22, Math.min(0.04, def.sun.c), hue);
  // Accent sits on paper, so it needs contrast with the paper, not only with its own ink.
  // A pale "today" would turn to mud on the way there, so those themes borrow from their own water.
  let accent: LCH = !dark && today.l > 0.78 ? readable(mix(mon, sun, 0.55)) : { ...today };
  for (let i = 0; i < 40 && contrast(toRgb(accent), toRgb(paper)) < 3; i++) accent = { ...accent, l: accent.l + (dark ? 0.015 : -0.015), c: Math.max(accent.c, 0.06) };
  return { id: def.id, dark, days, dayInk: days.map(inkOn), today, todayInk: inkOn(today), paper, paper2, paperInk, accent, accentInk: inkOn(accent), def };
}

/** The colour of an event lying on the water: a shade lighter, or deeper where its words would suffer. */
export function blockOn(bg: LCH, ink: LCH): LCH {
  const up: LCH = { ...bg, l: bg.l + 0.065, c: bg.c * 0.92 };
  const down: LCH = { ...bg, l: Math.max(0.04, bg.l - 0.055) };
  return bg.l > 0.87 || contrast(toRgb(ink), toRgb(up)) < 4.6 ? down : up;
}

/** How much of the ink the ground of a full day may take on, from 0 to 1, before the number on it gets hard to read. */
export function shade(bg: LCH, ink: LCH): number {
  const [a, b] = [toRgb(ink), toRgb(bg)];
  let k = 0.28;
  while (k > 0.08 && contrast(a, a.map((v, i) => v * k + b[i] * (1 - k)) as RGB) < 4.5) k -= 0.02;
  return k;
}

/** How strongly a group and a field in it are shaded with the ink, in percent. Less on a colour where what is written there would get hard to read. */
export function fills(bg: LCH, ink: LCH): [group: number, field: number] {
  const a = toRgb(ink);
  const over = (under: RGB, k: number) => a.map((v, i) => v * k + under[i] * (1 - k)) as RGB;
  let k = 1;
  const clear = () => {
    const group = over(toRgb(bg), 0.065 * k);
    return contrast(a, over(group, 0.085 * k)) >= 4.6 && contrast(over(group, 0.9), group) >= 4.6;
  };
  while (k > 0.3 && !clear()) k -= 0.1;
  return [6.5 * k, 8.5 * k];
}

/** A step deeper than the deepest day. */
const below = (c: LCH): LCH => readable({ ...c, l: c.l > 0.6 ? c.l - 0.045 : c.l * 0.84 });

/** Layers under a day: its own colour, then ever deeper water. */
export function depths(p: Palette, wd: number, isToday: boolean, n: number): { bg: LCH; ink: LCH }[] {
  const out: LCH[] = [isToday ? p.today : p.days[wd]];
  let last = p.days[wd];
  for (let k = 1; k < n; k++) {
    const i = isToday ? wd + k - 1 : wd + k;
    last = i <= 6 ? p.days[i] : below(last);
    out.push(last);
  }
  return out.map((bg) => ({ bg, ink: inkOn(bg) }));
}

export interface Sky {
  top: LCH;
  bottom: LCH;
  ink: LCH;
  /** 0 at night, 1 in full day: drives stars and the sun's glow. */
  light: number;
}

const smooth = (a: number, b: number, x: number) => {
  const v = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return v * v * (3 - 2 * v);
};

/** The colours of a theme's evening: how blue the night is, and how warm the light on the horizon. */
function evening(def: ThemeDef): { hue: number; c: number; warm: number; haze: (t: number) => number } {
  // Pale themes keep their deepest colour for today. Their nights follow it; from pale yellow they would turn to mud.
  const deep = def.today.l < 0.6 ? def.today : def.sun;
  const hue = deep.c > 0.004 ? deep.h : 262;
  const t = def.today.h;
  const warm = def.today.l < 0.6 || (t > 110 && t < 330) ? 55 : Math.min(t > 330 ? t - 360 : t, 70);
  // From green or blue water to a warm horizon the way leads through violet, as in any evening sky, never back through green.
  const from = hue > 140 ? hue - 360 : hue;
  return { hue, c: deep.c, warm: (warm + 360) % 360, haze: (k) => (from + (warm - from) * k + 720) % 360 };
}

/** The sky for a given sun altitude, in the theme's own colours. */
export function skyFor(p: Palette, altitude: number): Sky {
  const { def, dark } = p;
  const { hue, c, warm, haze } = evening(def);
  const own = !!def.night;
  const cool = hue > 140;
  // At night the water stands out against the sky, whichever of the two is the darker one.
  const rim = dark ? 0.33 : Math.abs(p.today.l - 0.3) > Math.abs(p.today.l - 0.52) ? 0.3 : 0.52;
  // Four skies, from the middle of the night to full day.
  const night: [LCH, LCH] = own ? def.sky : [L(0.2, Math.min(0.06, c * 0.8 + 0.01), hue), L(rim, Math.min(0.075, c + 0.01), hue)];
  const day: [LCH, LCH] = own ? def.sky : dark ? [L(0.29, Math.min(0.05, c), hue), L(0.42, Math.min(0.065, c + 0.01), hue)] : def.sky;
  const blue: [LCH, LCH] = own
    ? [def.sky[0], { ...blend(def.sky[1], def.today, 0.2), l: 0.33 }]
    : dark
      ? [L(0.23, Math.min(0.06, c * 0.8 + 0.01), hue), L(0.38, 0.07, haze(cool ? 0.4 : 0.15))]
      : [L(0.33, Math.min(0.075, c + 0.01), haze(0.06)), L(0.49, 0.09, haze(cool ? 0.45 : 0.15))];
  const dusk: [LCH, LCH] = own
    ? [def.sky[0], { ...blend(def.sky[1], def.today, 0.3), l: 0.4 }]
    : dark
      ? [L(0.26, 0.055, haze(0.2)), L(0.44, 0.08, haze(cool ? 0.74 : 0.4))]
      : [L(0.79, 0.055, haze(cool ? 0.45 : 0.1)), L(0.85, 0.09, warm)];
  const steps: [number, [LCH, LCH]][] = [[-11, night], [-6, blue], [-1.5, dusk], [6, day]];
  const at = (k: 0 | 1): LCH => {
    let i = 0;
    while (i < 2 && altitude > steps[i + 1][0]) i++;
    return blend(steps[i][1][k], steps[i + 1][1][k], smooth(steps[i][0], steps[i + 1][0], altitude));
  };
  let top = at(0);
  let bottom = at(1);
  // Ink must work over the whole gradient; pick by the worse end.
  const white: LCH = L(1, 0, 0);
  const deep = L(0.2, Math.min(0.045, def.sun.c), hue);
  const worst = (ink: LCH) => Math.min(contrast(toRgb(ink), toRgb(top)), contrast(toRgb(ink), toRgb(bottom)));
  const ink = worst(white) >= worst(deep) ? white : deep;
  // For a few minutes at twilight the sky is mid-toned; lean it away from the ink.
  const lean = (c: LCH): LCH => {
    let cur = c;
    for (let i = 0; i < 40 && contrast(toRgb(ink), toRgb(cur)) < 4.6; i++) cur = { ...cur, l: cur.l + (ink === white ? -0.01 : 0.01) };
    return cur;
  };
  top = lean(top);
  bottom = lean(bottom);
  return { top, bottom, ink, light: smooth(-9, -1, altitude) * 0.5 + smooth(-1, 6, altitude) * 0.5 };
}

/** How different two colours look. */
function apart(a: LCH, b: LCH): number {
  const rad = Math.PI / 180;
  return Math.hypot(a.l - b.l, a.c * Math.cos(a.h * rad) - b.c * Math.cos(b.h * rad), a.c * Math.sin(a.h * rad) - b.c * Math.sin(b.h * rad));
}

/** The sun wears the colour of today. Close to the water, which is today, it takes on a light of its own. */
export function sunFor(p: Palette, altitude: number): LCH {
  const pale = L(0.975, 0.05, 92);
  // From one to the other it turns golden: straight from pale to coral it would pass through the colour of the sky and vanish.
  const gold = L(0.85, 0.165, 84);
  if (altitude < 3) {
    const low = Math.min(apart(pale, p.today), apart(pale, skyFor(p, 0).bottom)) > 0.13 ? pale : L(0.7, 0.17, 42);
    return blend(low, gold, smooth(1, 2.6, altitude));
  }
  // As dark as deep water it would look like a hole in the sky; as pale as the sky, now or on the way there, it would not be seen.
  const { top, bottom } = skyFor(p, 6);
  const behind = blend(top, bottom, 0.7);
  const lost = (p.today.l < 0.6 && p.today.c < 0.12) || [0.25, 0.5, 0.75, 1].some((k) => apart(blend(gold, p.today, k), behind) < 0.075);
  return lost ? gold : blend(gold, p.today, smooth(3, 5.5, altitude));
}

export function cssVars(p: Palette): Record<string, string> {
  const deep = below(p.days[6]);
  const v: Record<string, string> = {
    '--deep': toHex(deep),
    '--deep-ink': toHex(inkOn(deep)),
    '--today': toHex(p.today),
    '--today-ink': toHex(p.todayInk),
    '--today-b': toHex(blockOn(p.today, p.todayInk)),
    '--paper': toHex(p.paper),
    '--paper-2': toHex(p.paper2),
    '--paper-ink': toHex(p.paperInk),
    '--accent': toHex(p.accent),
    '--accent-ink': toHex(p.accentInk),
  };
  p.days.forEach((c, i) => {
    v[`--d${i}`] = toHex(c);
    v[`--i${i}`] = toHex(p.dayInk[i]);
    v[`--b${i}`] = toHex(blockOn(c, p.dayInk[i]));
  });
  return v;
}

export const themeById = (id: string, m: Mix): ThemeDef => (id === 'mix' ? mixedTheme(m) : (THEMES.find((x) => x.id === id) ?? THEMES[0]));
