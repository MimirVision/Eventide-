/** What keys and the mouse can do, for whoever sits at a computer. */
import { tr } from '../core/words.ts';
import { PREVIEW, settings } from '../state.ts';
import { keyOf } from '../ui/Dock.tsx';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { desk } from '../ui/motion.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { MOD } from './keys.ts';

export function KeysSheet({ n, leaving }: { n: number; leaving?: boolean }) {
  const { sets } = settings.value;
  const mod = MOD === '⌘' ? '⌘' : 'Ctrl';
  const shift = MOD === '⌘' ? '⇧' : 'Shift';
  const Key = ({ k }: { k: string }) => <kbd>{/^arrow/.test(k) ? <Icon name={k as IconName} size={13} /> : k}</kbd>;
  /** Keys that stand for one thing each, or [with one held down, another]. */
  const row = (what: string, ...ks: (string | string[])[]) => (
    <li>
      <span>{what}</span>
      <em>{ks.map((k, i) => <span key={i}>{(typeof k === 'string' ? [k] : k).map((x) => <Key key={x} k={x} />)}</span>)}</em>
    </li>
  );
  const does = (what: string, how: string) => (
    <li>
      <span>{what}</span>
      <em>{how}</em>
    </li>
  );
  return (
    <Sheet n={n} leaving={leaving} title={tr`Keyboard and mouse`} class="keysheet">
      <div class="keycols">
        <section>
          <h3>{tr`Around the calendar`}</h3>
          <ul>
            {row(tr`Year, month, week, day`, keyOf('year')!, keyOf('month')!, keyOf('week')!, 'D')}
            {row(tr`Back and on`, 'arrow-left', 'arrow-right')}
            {row(tr`Today`, 'T')}
            {desk.value && row(tr`The list of days, shown or not`, 'L')}
            {row(tr`Go to a date`, 'G')}
            {row(tr`Search`, '/', [mod, 'K'])}
            {row(tr`Settings`, ',')}
            {!PREVIEW && row(tr`Print what is on show`, [mod, 'P'])}
            {sets.length > 0 && row(tr`All calendars, or a set of them`, '0', sets.length > 1 ? `1 – ${Math.min(9, sets.length)}` : '1')}
          </ul>
          <h3>{tr`Something new`}</h3>
          <ul>
            {row(tr`Write it`, 'N')}
            {row(tr`Paste an event, or text`, [mod, 'V'])}
            {does(tr`At an hour`, tr`Click it, or drag as long as it lasts`)}
            {does(tr`On a day`, tr`Double-click it, or drag across several`)}
            {does(tr`From a calendar file`, tr`Drop it on the window`)}
          </ul>
        </section>
        <section>
          <h3>{tr`With an event open`}</h3>
          <ul>
            {row(tr`The one before, the next`, 'arrow-up', 'arrow-down')}
            {row(tr`The day before, the next day`, 'arrow-left', 'arrow-right')}
            {row(tr`Edit`, 'E')}
            {row(tr`Join the call`, 'J')}
            {row(tr`A quarter of an hour earlier, later`, [shift, 'arrow-up'], [shift, 'arrow-down'])}
            {row(tr`A day earlier, later`, [shift, 'arrow-left'], [shift, 'arrow-right'])}
            {row(tr`Copy`, [mod, 'C'])}
            {row(tr`Copy to another calendar`, [mod, 'D'])}
            {row(tr`Delete`, 'Del')}
            {row(tr`Undo`, [mod, 'Z'])}
            {row(tr`Save what you are writing`, [mod, 'Enter'])}
            {row(tr`Close`, 'Esc')}
          </ul>
          <h3>{tr`With the mouse`}</h3>
          <ul>
            {does(tr`Edit`, tr`Double-click`)}
            {does(tr`Move`, tr`Drag it, also to the list or the month`)}
            {does(tr`Everything else`, tr`Right-click`)}
          </ul>
        </section>
      </div>
    </Sheet>
  );
}
