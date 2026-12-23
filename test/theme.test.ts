import { describe, expect, it } from 'vitest';
import { contrast, toRgb } from '../src/core/color.ts';
import { mixedTheme, palette, skyFor, THEMES } from '../src/core/theme.ts';
import { readForecast, sampleForecast, placeForZone } from '../src/core/weather.ts';
import { toDay } from '../src/core/cal.ts';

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
        p.days.forEach((d, i) => check(`day ${i}`, p.dayInk[i], d, 4.5));
        check('today', p.todayInk, p.today, 4.5);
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
  it('makes seasonal sample weather', () => {
    const oslo = placeForZone('Europe/Oslo');
    const mean = (m: number) => sampleForecast(oslo, toDay(2026, m, 20), 0).days.reduce((a, d) => a + d.hi, 0) / 16;
    expect(mean(12)).toBeLessThan(5);
    expect(mean(7)).toBeGreaterThan(17);
    expect(sampleForecast(placeForZone('Australia/Sydney'), toDay(2026, 12, 20), 0).days[3].hi).toBeGreaterThan(18);
  });
});
