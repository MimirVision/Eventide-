/** How everything is laid out, tried on live: the second half of Appearance. */
import { useRef } from 'preact/hooks';
import { tr } from '../core/words.ts';
import { Chip, Scale, Seg } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { calm, dissolve, wide } from '../ui/motion.ts';
import { names, push, say, set, settings, STANDARD, tuning, type Layout as L, type View } from '../state.ts';

/** What is somewhere or is not. */
type Flag = { [K in keyof L]: L[K] extends boolean ? K : never }[keyof L];

const own = () => (Object.keys(STANDARD) as (keyof L)[]).some((k) => settings.value[k] !== STANDARD[k]);
function reset(): void {
  const { value: s } = settings;
  const was = Object.fromEntries((Object.keys(STANDARD) as (keyof L)[]).map((k) => [k, s[k]]));
  set(STANDARD);
  say(tr`Everything is laid out as usual again`, { label: tr`Undo`, run: () => set(was) });
}

export function Layout() {
  const s = settings.value;
  const hint = useRef<HTMLButtonElement>(null);
  /** It comes below the choice that needs it, which may be the last thing to be seen of the sheet. */
  const showHint = () => requestAnimationFrame(() => hint.current?.scrollIntoView({ block: 'nearest', behavior: calm.peek() ? 'auto' : 'smooth' }));
  const percent = new Intl.NumberFormat(names.value.tag, { style: 'percent' });
  const flags = (list: [Flag, string][]) => list.map(([k, label]) => <Chip key={k} on={s[k]} onClick={() => set({ [k]: !s[k] })}>{label}</Chip>);
  /** Brings into view what is about to change. */
  const shows = (what: 'sky' | 'days') => ({ onPointerDownCapture: () => (tuning.value = what), onFocusIn: () => (tuning.value = what) });
  // Beside another view the days are always there: what can be chosen is the other one.
  const usual: View = wide.value ? 'month' : 'timeline';
  const start = s.start === null || (wide.value && s.start === 'timeline') ? usual : s.start;
  return (
    <>
      <section class="tgroup" {...shows('sky')}>
        <h3>{tr`The sky`}</h3>
        <Scale label={tr`Height`} value={s.sky} usual={STANDARD.sky} names={[tr`Lowest`, tr`Low¦sky`, tr`Medium`, tr`High¦sky`, tr`Highest`]} onChange={(sky) => set({ sky })} />
        <div class="wrapchips" role="group" aria-label={tr`What is in the sky`}>
          {flags([['brief', tr`The day in words`], ['sun', tr`Sun and moon`], ['stars', tr`Stars at night`], ['rain', tr`Rain and snow as it falls`]])}
        </div>
      </section>
      <section class="tgroup" {...shows('days')}>
        <h3>{tr`The days`}</h3>
        <Scale label={tr`Text`} value={s.words} usual={STANDARD.words} names={[1, 1.1, 1.2, 1.3].map((x) => percent.format(x))} onChange={(words) => set({ words })} />
        <Scale label={tr`Space`} value={s.room} usual={STANDARD.room} names={[tr`Tight`, tr`Usual`, tr`Airy`, tr`Airiest`]} onChange={(room) => set({ room })} />
        <Scale label={tr`Waves`} value={s.waves} usual={STANDARD.waves} names={[tr`None¦waves`, tr`Low¦waves`, tr`Usual¦waves`, tr`High¦waves`]} onChange={(waves) => set({ waves })} />
        <div class="choose">
          <span>{tr`Mark`}</span>
          <Seg small label={tr`Mark before an event`} value={s.mark} options={[['dot', tr`Dot`], ['bar', tr`Bar`], ['letter', tr`Letter`]]} onChange={(mark) => (set({ mark }), showHint())} />
        </div>
        {s.mark === 'letter' && !s.family.length && (
          <button class="line hintline" ref={hint} onClick={() => push({ kind: 'people' })}>
            <span>{tr`The letter is that of somebody at home`}<em>{tr`Give their names under People`}</em></span>
            <Icon name="caret-right" size={14} />
          </button>
        )}
        <div class="wrapchips" role="group" aria-label={tr`What is shown`}>
          {flags([['weather', tr`Weather¦of a day`], ['ends', tr`End time`], ['places', tr`Place`], ['weekNumbers', tr`Week numbers`], ['moon', tr`New and full moons`], ['slim', tr`Narrow empty days`]])}
        </div>
      </section>
      <section class="tgroup">
        <h3>{tr`Lettering`}</h3>
        <div class="fonts" role="radiogroup" aria-label={tr`Lettering`}>
          {([['plain', tr`Plain`, 'Familjen', 640], ['serif', tr`Serif`, 'News', 420], ['wide', tr`Wide`, 'Anybody', 640]] as const).map(([id, label, font, w]) => (
            <button key={id} role="radio" aria-checked={s.heading === id} class={s.heading === id ? 'on' : ''} onClick={() => dissolve(() => set({ heading: id }))}>
              <b style={`font-family:${font};font-weight:${w}`}>27</b>
              <span>{label}</span>
            </button>
          ))}
        </div>
      </section>
      <section class="tgroup">
        <h3>{tr`The app`}</h3>
        <div class="group">
          <label class="line"><span>{tr`Opens with`}</span>
            <select value={start} onChange={(e) => { const v = e.currentTarget.value as View | 'last'; set({ start: v === usual ? null : v }); }}>
              {!wide.value && <option value="timeline">{tr`The days`}</option>}
              <option value="week">{tr`The week`}</option>
              <option value="month">{tr`The month`}</option>
              <option value="year">{tr`The year`}</option>
              <option value="last">{tr`The view used last`}</option>
            </select>
          </label>
          <div class="line"><span>{tr`Plus button`}</span><Seg small label={tr`Plus button`} value={s.left ? 'left' : 'right'} options={[['left', tr`Left`], ['right', tr`Right`]]} onChange={(v) => set({ left: v === 'left' })} /></div>
          <button class="line" onClick={() => push({ kind: 'arrange' })}><span>{tr`Sections of the day page`}</span><Icon name="caret-right" size={14} /></button>
        </div>
      </section>
      {own() && <button class="linkish reset" onClick={reset}>{tr`Back to the usual`}</button>}
    </>
  );
}
