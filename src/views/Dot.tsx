/** The dot in the colour of a calendar. It can be a bar instead, or carry the letter of somebody in the family whom the title names. */
import { computed } from '@preact/signals';
import { inkOn } from '../core/color.ts';
import { finder, fromContacts } from '../core/people.ts';
import { plainTitle, todoState } from '../core/store.ts';
import type { Occ } from '../core/types.ts';
import { tr } from '../core/words.ts';
import { Icon } from '../ui/Icon.tsx';
import { lettered, settings, store, unsure } from '../state.ts';
import { colorOf, tint } from './rows.ts';

const family = computed(() => settings.value.family);
const about = computed(() => finder(family.value));

/** The letters of those this is about. */
export const whoIn = (o: Occ): string[] => (lettered.value ? about.value(plainTitle(o.ev.title)) : []);

export function Dot({ o }: { o: Occ }) {
  const who = whoIn(o);
  const maybe = unsure(o.ev) ? ' maybe' : '';
  // What is to be ticked off keeps its circle.
  const bar = settings.value.mark === 'bar' && !(o.allDay && todoState(o.ev.title)) ? ' bar' : '';
  if (!who.length) return <s class={`dot${bar}${maybe}`} style={tint(o)} />;
  // The name is in the title for whoever has this read out.
  return (
    <s class={`dot who${maybe}`} style={`${tint(o)};--on:${inkOn(colorOf(o))}`} aria-hidden="true">
      {who.map((l) => <b key={l}>{l}</b>)}
    </s>
  );
}

/** Instead of a dot for a birthday. Where only the name is written beside it, it says what it is to whoever has this read out. */
export const Cake = ({ o }: { o: Occ }) => <Icon class="cake" name="cake-fill" size={15} label={fromContacts(store, o) ? tr`Birthday` : undefined} />;
/** In small print only beside a name that would not say it by itself. */
export const Crumb = ({ o }: { o: Occ }) => (fromContacts(store, o) ? <Icon class="crumb" name="cake-fill" size={11} label={tr`Birthday`} /> : null);
