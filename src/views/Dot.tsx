/** The dot in the colour of a calendar. When the title names somebody of the family, it carries their letter. */
import { computed } from '@preact/signals';
import { inkOn } from '../core/color.ts';
import { finder } from '../core/people.ts';
import { plainTitle } from '../core/store.ts';
import type { Occ } from '../core/types.ts';
import { settings } from '../state.ts';
import { colorOf, tint } from './rows.ts';

const family = computed(() => settings.value.family);
const about = computed(() => finder(family.value));

/** The letters of those this is about. */
export const whoIn = (o: Occ): string[] => (family.value.length ? about.value(plainTitle(o.ev.title)) : []);

export function Dot({ o }: { o: Occ }) {
  const who = whoIn(o);
  const maybe = o.ev.status === 'tentative' ? ' maybe' : '';
  if (!who.length) return <s class={`dot${maybe}`} style={tint(o)} />;
  // The name is in the title for whoever has this read out.
  return (
    <s class={`dot who${maybe}`} style={`${tint(o)};--on:${inkOn(colorOf(o))}`} aria-hidden="true">
      {who.map((l) => <b key={l}>{l}</b>)}
    </s>
  );
}
