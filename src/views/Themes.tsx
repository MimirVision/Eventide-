/** Colour, tried on live: the sheet stays low so the app behind it changes as you tap. */
import { useMemo } from 'preact/hooks';
import { toHex } from '../core/color.ts';
import { mixedTheme, palette as makePalette, skyFor, THEMES, type Mix, type ThemeDef } from '../core/theme.ts';
import { crest } from '../ui/Crest.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Seg } from '../ui/bits.tsx';
import { dissolve } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { isDark, set, settings } from '../state.ts';

const W = 88;
const H = 112;

function Card({ def, on, dark, pick }: { def: ThemeDef; on: boolean; dark: boolean; pick: () => void }) {
  const art = useMemo(() => {
    const p = makePalette(def, dark);
    const sky = skyFor(p, 14);
    const rows = [p.today, ...p.days.slice(1)];
    return { sky, rows, ink: toHex(p.todayInk), hi: toHex(p.today) };
  }, [def, dark]);
  const step = (H - 26) / art.rows.length;
  return (
    <button class={`tcard${on ? ' on' : ''}`} role="radio" aria-checked={on} onClick={pick}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <defs>
          <linearGradient id={`sk-${def.id}`} x1="0" y1="0" x2="0" y2="1">
            <stop stop-color={toHex(art.sky.top)} />
            <stop offset="1" stop-color={toHex(art.sky.bottom)} />
          </linearGradient>
        </defs>
        <rect width={W} height="50" fill={`url(#sk-${def.id})`} />
        {art.rows.map((c, i) => (
          <g key={i} transform={`translate(${i % 2 ? -30 : 0} ${(24 + i * step).toFixed(1)}) scale(.36 .7)`}>
            <path d={crest(9, i * 3 + 2, 2)} fill={toHex(c)} />
            <rect y="8" width="780" height="200" fill={toHex(c)} />
          </g>
        ))}
      </svg>
      <span>
        {on && <Icon name="check" size={13} />}
        {def.name}
      </span>
    </button>
  );
}

export function Themes({ n, leaving }: { n: number; leaving?: boolean }) {
  const s = settings.value;
  const dark = isDark.value;
  const groups = useMemo(() => {
    const m = new Map<string, ThemeDef[]>();
    for (const x of THEMES) m.set(x.group, [...(m.get(x.group) ?? []), x]);
    return [...m];
  }, []);
  const mix = s.mix;
  const own = s.theme === 'mix';
  const tune = (p: Partial<Mix>) => set({ mix: { ...mix, ...p }, theme: 'mix' });
  const hue = 'linear-gradient(90deg in oklch longer hue, oklch(.72 .12 0), oklch(.72 .12 360))';
  const slider = (label: string, k: keyof Mix, max: number, track: string) => (
    <label class="slide">
      <span>{label}</span>
      <input type="range" min={0} max={max} step={max > 1 ? 1 : 0.01} value={mix[k]} style={`--track:${track}`} onInput={(e) => tune({ [k]: Number(e.currentTarget.value) })} />
    </label>
  );
  return (
    <Sheet n={n} leaving={leaving} title="Themes" class="themes" tall side={<Seg small label="Appearance" value={s.appearance} options={[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]} onChange={(v) => dissolve(() => set({ appearance: v }))} />}>
      <div role="radiogroup" aria-label="Themes">
        {groups.map(([g, list]) => (
          <section key={g} class="tgroup">
            <h3>{g}</h3>
            <div class="tcards nopull">
              {list.map((x) => <Card key={x.id} def={x} dark={dark} on={s.theme === x.id} pick={() => dissolve(() => set({ theme: x.id }))} />)}
            </div>
          </section>
        ))}
      </div>
      <section class="tgroup mixer">
        <h3>Mix your own</h3>
        <div class="mixrow">
          <Card def={mixedTheme(mix)} dark={dark} on={own} pick={() => dissolve(() => set({ theme: 'mix' }))} />
          <div>
            {slider('Water', 'sea', 359, hue)}
            {slider('Today', 'today', 359, hue)}
            {slider('Depth', 'depth', 1, 'linear-gradient(90deg, oklch(.95 .03 220), oklch(.25 .07 250))')}
            {slider('Colour', 'rich', 1, `linear-gradient(90deg, oklch(.6 .01 ${mix.sea}), oklch(.6 .17 ${mix.sea}))`)}
          </div>
        </div>
      </section>
      <section class="tgroup">
        <h3>Lettering</h3>
        <div class="fonts" role="radiogroup" aria-label="Lettering">
          {([['plain', 'Plain', 'Familjen', 640], ['serif', 'Serif', 'News', 420], ['wide', 'Wide', 'Anybody', 640]] as const).map(([id, label, font, w]) => (
            <button key={id} role="radio" aria-checked={s.heading === id} class={s.heading === id ? 'on' : ''} onClick={() => dissolve(() => set({ heading: id }))}>
              <b style={`font-family:${font};font-weight:${w}`}>27</b>
              <span>{label}</span>
            </button>
          ))}
        </div>
      </section>
    </Sheet>
  );
}
