/** The dot in the colour of a calendar. It can be a bar instead, or carry the letter of somebody in the family whom the title names. */
import { computed } from '@preact/signals';
import { inkOn } from '../core/color.ts';
import { finder } from '../core/people.ts';
import { plainTitle, todoState } from '../core/store.ts';
import type { Occ } from '../core/types.ts';
import { lettered, settings } from '../state.ts';
import { colorOf, tint } from './rows.ts';

const family = computed(() => settings.value.family);
const about = computed(() => finder(family.value));

/** The letters of those this is about. */
export const whoIn = (o: Occ): string[] => (lettered.value ? about.value(plainTitle(o.ev.title)) : []);

export function Dot({ o }: { o: Occ }) {
  const who = whoIn(o);
  const maybe = o.ev.status === 'tentative' ? ' maybe' : '';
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
