import { describe, expect, it } from 'vitest';
import { contrast, toRgb } from '../src/core/color.ts';
import { fills, mixedTheme, palette, skyFor, sunFor, THEMES } from '../src/core/theme.ts';
import { knownPlaces, placeForZone, readForecast, sampleForecast, showers, showRain, showWind } from '../src/core/weather.ts';
import { toDay } from '../src/core/cal.ts';
import { lang } from '../src/core/words.ts';

describe('themes', () => {
  const mixes = [0, 0.3, 0.6, 0.95].flatMap((depth) => [0, 1].flatMap((rich) => [30, 100, 200, 300].map((sea) => mixedTheme({ sea, today: (sea + 180) % 360, depth, rich }))));
  for (const def of [...THEMES, ...mixes])
    it(`${def.name}${def.id === 'mix' ? ` ${JSON.stringify(def.mon)}` : ''} keeps text readable, day and night`, () => {
      for (const dark of [false, true]) {
        const p = palette(def, dark);
        const low: string[] = [];
        const check = (what: string, a: any, b: any, min: number) => {
          const c = contrast(toRgb(a), toRgb(b));
          if (c < min) low.push(`${dark ? 'dark' : 'light'} ${what} ${c.toFixed(2)}`);
        };
        p.days.forEach((d, i) => check(`day ${i}`, p.dayInk[i], d, 5.4));
        check('today', p.todayInk, p.today, 5.4);
        // The editor lies on the colour of a day: a field in a group there, and the quiet words beside it.
        [...p.days.map((d, i) => [d, p.dayInk[i]]), [p.today, p.todayInk]].forEach(([d, own], i) => {
          const ink = toRgb(own);
          const over = (under: number[], k: number) => ink.map((v, j) => v * k + under[j] * (1 - k)) as [number, number, number];
          const [g, f] = fills(d, own).map((v) => v / 100);
          const group = over(toRgb(d), g);
          for (const [what, c] of [['field', contrast(ink, over(group, f))], ['quiet words', contrast(over(group, 0.9), group)]] as const) if (c < 4.5) low.push(`${dark ? 'dark' : 'light'} ${what} on ${i} ${c.toFixed(2)}`);
        });
        check('paper', p.paperInk, p.paper, 10);
        check('inset', p.paperInk, p.paper2, 8);
        check('accent on paper', p.accent, p.paper, 2.9);
        check('accent ink', p.accentInk, p.accent, 4.4);
        for (let alt = -20; alt <= 40; alt += 1) {
          const s = skyFor(p, alt);
          check(`sky top at ${alt}`, s.ink, s.top, 4.5);
          check(`sky bottom at ${alt}`, s.ink, s.bottom, 4.5);
        }
        expect(low).toEqual([]);
      }
    });
  it('goes from day to night without passing through green', () => {
    // Themes whose sea is green may have a green sky; the others never.
    for (const def of THEMES)
      for (const dark of [false, true]) {
        const p = palette(def, dark);
        const hues = [-11, 6].flatMap((a) => [skyFor(p, a).top, skyFor(p, a).bottom]).filter((c) => c.c > 0.03).map((c) => c.h);
        if (hues.some((h) => h > 95 && h < 175)) continue;
        for (let a = -11; a <= 6; a += 0.5)
          for (const c of [skyFor(p, a).top, skyFor(p, a).bottom]) if (c.c > 0.03 && c.h > 120 && c.h < 165) throw new Error(`${def.name}, ${dark ? 'dark' : 'light'}: green at ${a}`);
      }
  });
  it('has a sun that stands out from the sky behind it', () => {
    for (const def of THEMES)
      for (const dark of [false, true]) {
        const p = palette(def, dark);
        for (let a = -3; a <= 40; a++) {
          const [s, k] = [toRgb(sunFor(p, a)), toRgb(skyFor(p, a).bottom)];
          const far = Math.hypot(...s.map((v, i) => (v - k[i]) * 255));
          expect(far, `${def.name}, ${dark ? 'dark' : 'light'} at ${a}`).toBeGreaterThan(28);
        }
      }
  });
  it('has unique ids', () => expect(new Set(THEMES.map((x) => x.id)).size).toBe(THEMES.length));
});

describe('weather', () => {
  it('reads an Open-Meteo answer onto the right local days', () => {
    const off = 3600;
    const day = toDay(2026, 12, 22);
    const t0 = day * 86400 - off;
    const f = readForecast({
      utc_offset_seconds: off,
      hourly: { time: [t0, t0 + 3600], temperature_2m: [1.2, null], apparent_temperature: [-1, -2], precipitation: [0, 0.4], precipitation_probability: [10, 70], weather_code: [3, 71], wind_speed_10m: [3, 4], relative_humidity_2m: [80, 90], cloud_cover: [100, 100] },
      daily: { time: [t0], weather_code: [71], temperature_2m_max: [2], temperature_2m_min: [-3], precipitation_sum: [1.4], precipitation_probability_max: [70], wind_speed_10m_max: [6], uv_index_max: [0.3] },
    }, 59.9, 10.7);
    expect(f.days[0]).toMatchObject({ day, sky: 'snow', hi: 2, lo: -3 });
    expect(f.hours[0]).toMatchObject({ t: t0 * 1000, sky: 'cloud', temp: 1.2 });
    expect(f.hours).toHaveLength(1); // the second hour has no temperature, and that is not the same as 0°
  });
  it('joins wet hours into showers', () => {
    const wet = (min: number, rain: number, sky: 'rain' | 'snow' = 'rain') => ({ t: 0, temp: 1, feels: 1, rain, prob: 80, sky, wind: 1, humidity: 80, cloud: 90, min });
    const s = showers([wet(0, 0), wet(60, 0.4), wet(120, 2), wet(180, 0), wet(240, 1), wet(300, 1, 'snow')]);
    expect(s.map((x) => [x.from, x.to, x.snow])).toEqual([[60, 180, false], [240, 300, false], [300, 360, true]]);
    expect(s[0].fade).toMatch(/^linear-gradient\(rgb\(0 0 0\/0\.\d\d\),.*%,.*%,/);
    expect(showers([])).toEqual([]);
  });
  it('speaks the units of the place', () => {
    expect(showWind(5, 'NO', false)).toBe('5\u00a0m/s');
    expect(showWind(5, 'DE', false)).toBe('18\u00a0km/h');
    expect(showWind(5, 'GB', false)).toBe('11\u00a0mph');
    expect(showWind(5, 'US', true)).toBe('11\u00a0mph');
    expect(showRain(0.6, false)).toBe('0.6\u00a0mm');
    expect(showRain(14.2, false)).toBe('14\u00a0mm');
    expect(showRain(14.2, true)).toBe('0.56\u00a0in');
    expect(showRain(0.1, true)).toBe('0.01\u00a0in');
  });
  it('offers the nearest cities first', () => {
    const names = (q: string, zone: string) => knownPlaces(q, placeForZone(zone)).slice(0, 3).map((x) => x.name);
    expect(names('', 'Europe/Berlin')).toEqual(['Berlin', 'Prague', 'Copenhagen']);
    expect(names('', 'Pacific/Auckland')[0]).toBe('Auckland');
    expect(names('os', 'Europe/Berlin')).toContain('Oslo');
  });
  it('calls cities by their Norwegian names, and finds them by either', () => {
    lang.value = 'nb';
    const names = (q: string) => knownPlaces(q, placeForZone('Europe/Copenhagen')).slice(0, 3).map((x) => `${x.name}, ${x.detail}`);
    expect(names('')[0]).toBe('København, Europa');
    expect([names('praha'), names('prag'), names('Cope')]).toEqual([['Praha, Europa'], ['Praha, Europa'], ['København, Europa']]);
    expect(placeForZone('Africa/Cairo').name).toBe('Kairo');
    lang.value = 'en';
    expect(names('praha')).toEqual([]);
  });
  it('makes seasonal sample weather', () => {
    const oslo = placeForZone('Europe/Oslo');
    const mean = (m: number) => sampleForecast(oslo, toDay(2026, m, 20), 0).days.reduce((a, d) => a + d.hi, 0) / 16;
    expect(mean(12)).toBeLessThan(5);
    expect(mean(7)).toBeGreaterThan(17);
    expect(sampleForecast(placeForZone('Australia/Sydney'), toDay(2026, 12, 20), 0).days[3].hi).toBeGreaterThan(18);
  });
});
