/** How long the drive to an address is: suggested where one looks at it, and taken over with a tap. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Day } from '../core/cal.ts';
import { before, minutes, starts, type Point, type Start } from '../core/drive.ts';
import { holidayOn } from '../core/holidays.ts';
import { span } from '../core/locale.ts';
import { tr, trx } from '../core/words.ts';
import { able, drive, measure } from '../data/ways.ts';
import { Chip } from '../ui/bits.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { holidayCountry, PREVIEW, push, set, settings, store } from '../state.ts';
import { PlaceField, type Where } from './PlaceField.tsx';

export interface Trip extends Start {
  min: number;
}

/**
 * From where somebody may drive there, and how long it takes, the likeliest first. Without `to` there is nothing to know. `not`: the
 * event itself. `every`: also from where hardly anybody sets out then. `wait`: an answer is still to come. `lost`: nobody could say.
 */
export function useTrips(to: Point | null, day: Day, min: number, not?: string, every = false): { trips: Trip[]; wait: boolean; lost: boolean } {
  const { home, work } = settings.value;
  const all = to && able.value && (home || work) ? starts(to, day, min, { home, work, off: !!holidayOn(holidayCountry.value, day) }, before(store, day, min, not)).filter((s) => every || !s.odd) : [];
  const open = all.filter((s) => drive(s.at, to!) === undefined).map((s) => s.at);
  const key = open.length ? JSON.stringify([to, open]) : '';
  const [lost, setLost] = useState('');
  useEffect(() => {
    if (!key) return;
    // Whoever is still choosing a time or a place goes past a few.
    const t = setTimeout(() => void measure(open, to!).catch(() => setLost(key)), 250);
    return () => clearTimeout(t);
  }, [key]);
  const trips = all.flatMap((s) => {
    const m = minutes(drive(s.at, to!));
    return m ? [{ ...s, min: m }] : [];
  });
  return { trips, wait: !!key && lost !== key, lost: !!key && lost === key };
}

/** "20 min from home" */
export const tripText = (t: Trip): string => (t.from === 'home' ? tr`${span(t.min)} from home` : t.from === 'work' ? tr`${span(t.min)} from work` : tr`${span(t.min)} from ${t.name}`);

/** In the editor, below the time to get there. */
export function Trips({ to, day, min, not, travel, set: put }: { to: Point | null; day: Day; min: number; not?: string; travel: number; set: (travel: number) => void }) {
  const { trips, wait, lost } = useTrips(to, day, min, not, true);
  /** From where it was taken over, and as what. As long as it is still that, it follows when the place changes. */
  const taken = useRef<{ from: Start['from']; travel: number } | null>(null);
  const as = trips.filter((t) => t.min === travel);
  const on = as.find((t) => t.from === taken.current?.from) ?? as[0];
  const take = (t: { from: Start['from']; travel: number } | null) => {
    taken.current = t;
    put(t?.travel ?? 0);
  };
  useEffect(() => {
    const was = taken.current;
    if (on) taken.current = { from: on.from, travel };
    else if (was?.travel === travel) {
      const now = trips.find((t) => t.from === was.from)?.min ?? 0;
      if (now !== travel) take({ from: was.from, travel: now });
    }
  });
  if (!to || !able.value) return null;
  if (!settings.value.home && !settings.value.work)
    return (
      <div class="quicklen trips">
        <Chip icon="car" onClick={() => push({ kind: 'bases' })}>{tr`Suggest the driving time`}</Chip>
      </div>
    );
  if (!trips.length) return wait || lost ? <p class="fine tripnote" role="status">{wait ? tr`Looking up the driving time…` : tr`The driving time could not be looked up.`}</p> : null;
  return (
    <>
      <div class="quicklen trips" role="group" aria-label={tr`Driving time`}>
        {trips.map((t) => (
          <Chip key={t.from} icon="car" on={t === on} onClick={() => take(t === on ? null : { from: t.from, travel: t.min })}>{tripText(t)}</Chip>
        ))}
      </div>
      <p class="fine tripnote">{PREVIEW ? tr`Estimated from the distance. The installed app asks for the way there.` : trx`Without traffic. Roads © ${<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>} contributors`}</p>
    </>
  );
}

function BaseField({ k }: { k: 'home' | 'work' }) {
  const is = settings.value[k];
  const [w, setW] = useState<Where>({ place: is?.place ?? '', geo: is?.at ?? null });
  const put = (x: Where) => {
    setW(x);
    // The middle of the street is near enough to set out from.
    const at = x.geo ?? x.near;
    if (at) set({ [k]: { place: x.place, at } });
    else if (!x.place.trim()) set({ [k]: null });
  };
  const open = !!w.place.trim() && !w.geo && !w.near;
  return (
    <div class="group">
      <PlaceField place={w.place} set={put} as={k === 'home' ? { icon: 'house', label: tr`Home`, hint: tr`Your address at home` } : { icon: 'briefcase', label: tr`Work`, hint: tr`The address of your work` }} />
      {open && <p class="fine source">{tr`Choose the address from the list, so that Eventide knows where it is.`}</p>}
    </div>
  );
}

export function BasesSheet({ n, leaving }: { n: number; leaving?: boolean }) {
  return (
    <Sheet n={n} leaving={leaving} title={tr`Home and work`} class="bases">
      <p class="lead">{tr`For an event with an address, Eventide suggests how long the drive is. Add it, and with notifications on you are told when it is time to leave.`}</p>
      <BaseField k="home" />
      <BaseField k="work" />
      <p class="fine">{tr`To find out, your server asks a free route service. That gets the two spots on the map and the address of your server, but nothing else about you or the event. It does not know about traffic.`}</p>
    </Sheet>
  );
}
