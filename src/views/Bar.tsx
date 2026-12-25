/** On a computer: the way back and on, the views, and something new, in one row at the top. Nothing of a week or a month lies under it. */
import { useLayoutEffect } from 'preact/hooks';
import { tr } from '../core/words.ts';
import { away, Add, choose, home, keyOf, viewName, VIEWS } from '../ui/Dock.tsx';
import { HeadActions } from '../ui/Head.tsx';
import { useSize } from '../ui/hooks.ts';
import { Icon } from '../ui/Icon.tsx';
import { calm } from '../ui/motion.ts';
import { openedDay, set, settings, today, view } from '../state.ts';
import { strideNames, strideNow, turn } from './turn.ts';

/** The list of days goes, and the view has the whole window; or it comes back. */
export function foldDays(): void {
  const turn = () => set({ days: !settings.peek().days });
  if (calm.peek() || !document.startViewTransition) return turn();
  document.startViewTransition(async () => {
    turn();
    await new Promise((r) => setTimeout(r)); // drawn by then
  });
}

export function Bar({ wide: tell }: { wide: (px: number) => void }) {
  const [row, size] = useSize<HTMLElement>();
  useLayoutEffect(() => tell(size.w), [size.w]);
  const page = openedDay.value;
  const at = page ? 'timeline' : view.value;
  const here = !(page ? page.day - today.value : away[view.value].value);
  const [back, on] = strideNames(strideNow());
  const { days } = settings.value;
  return (
    <nav class="helm" ref={row} aria-label={tr`Views`}>
      <div class="pill">
        <button class="step" onClick={foldDays} aria-label={days ? tr`Hide the list of days` : tr`Show the list of days`} aria-keyshortcuts="L"><Icon name="sidebar-simple" size={18} /></button>
        {!days && <HeadActions />}
        <button class="step" onClick={() => turn(-1)} aria-label={back} aria-keyshortcuts="ArrowLeft"><Icon name="caret-left" size={17} /></button>
        <button class={`now${here ? ' here' : ''}`} onClick={home} aria-keyshortcuts="T">{tr`Today`}</button>
        <button class="step" onClick={() => turn(1)} aria-label={on} aria-keyshortcuts="ArrowRight"><Icon name="caret-right" size={17} /></button>
        <span class="vs" style={`--at:${VIEWS.indexOf(at)}`}>
          <span class="drop-ind" />
          {VIEWS.map((v) => (
            <button key={v} class={v === at ? 'on' : undefined} aria-current={v === at ? 'page' : undefined} aria-keyshortcuts={keyOf(v) ?? 'D'} onClick={() => choose(v)}>
              {viewName(v)}
            </button>
          ))}
        </span>
      </div>
      <Add />
    </nav>
  );
}
