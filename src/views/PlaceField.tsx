/** Where it is: places from the calendar itself, and any address there is. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { searchPlaces, type Found } from '../core/places.ts';
import { suggestPlaces, whole } from '../core/suggest.ts';
import { knownPlaces } from '../core/weather.ts';
import { tr, trx } from '../core/words.ts';
import { place as home, PREVIEW, store } from '../state.ts';
import { Chip } from '../ui/bits.tsx';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { composing, entered } from '../ui/keyboard.ts';
import { onMap } from './rows.ts';

export interface Where {
  place: string;
  geo: [number, number] | null;
  /** About where it is, when the spot itself is not known. */
  near?: [number, number];
}

/** Addresses for what is written, once somebody has stopped to look. What was found for fewer letters stays until there is something better. */
export function useAddresses(want: string, wait = 280): { found: Found[]; note: string } {
  const [found, setFound] = useState<Found[]>([]);
  const [note, setNote] = useState('');
  useEffect(() => {
    setNote('');
    if (!want) return setFound([]);
    if (PREVIEW) {
      const some = knownPlaces(want, home.peek()).slice(0, 4);
      setFound(some.map((p) => ({ title: p.name, detail: p.detail, place: p.name, geo: [p.lat, p.lon] })));
      return setNote(some.length ? '' : tr`The preview knows about sixty large cities. The installed app finds any address.`);
    }
    const off = new AbortController();
    const t = setTimeout(async () => {
      try {
        const list = await searchPlaces(want, home.peek(), off.signal);
        if (off.signal.aborted) return;
        setFound(list);
        if (!list.length) setNote(tr`No address found. What you typed is kept as it is.`);
      } catch {
        if (off.signal.aborted) return;
        setFound([]);
        setNote(tr`Could not look up addresses. What you typed is kept as it is.`);
      }
    }, wait);
    return () => {
      clearTimeout(t);
      off.abort();
    };
  }, [want]);
  return { found: want ? found : [], note };
}

/** The addresses to choose from, and who has them. */
export const Finds = ({ list, pick, pins }: { list: Found[]; pick: (f: Found, byKey: boolean) => void; pins?: boolean }) => (
  <>
    <ul class={`finds${pins ? ' pins' : ''}`} aria-label={tr`Addresses`}>
      {list.map((f) => (
        <li key={f.place}>
          <button type="button" onClick={(e) => pick(f, e.detail === 0)}>
            {pins && <Icon name="map-pin" size={16} />}
            <b>{f.title}</b>
            {f.detail && <em>{f.detail}</em>}
          </button>
        </li>
      ))}
    </ul>
    <p class="fine source">{PREVIEW ? tr`The preview knows about sixty large cities. The installed app finds any address.` : trx`Addresses © ${<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>} contributors`}</p>
  </>
);

/** `done`: it has been opened for this one thing, and can go. True when somebody is through with it, false when they have gone elsewhere. */
export function PlaceField({ place, set, done, as }: { place: string; set: (w: Where) => void; done?: (through: boolean) => void; as?: { icon: IconName; label: string; hint: string } }) {
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(!!done);
  /** Something has been typed since a place was last chosen. */
  const [typed, setTyped] = useState(!!done && !!place);
  const line = place.replace(/\s*\n\s*/g, ', ');
  const want = typed && open && line.trim().length > 2 && onMap(line) ? line.trim() : '';
  const { found, note } = useAddresses(want);
  useLayoutEffect(() => {
    if (!done) return;
    field.current!.focus({ preventScroll: true });
    field.current!.select();
  }, []);

  // They come below the field, where the keyboard of a phone may be: up with it, so that they can be seen.
  const some = found.length > 0;
  useLayoutEffect(() => {
    const body = some && box.current!.closest('.sheet-body');
    if (!body) return;
    const [a, b] = [box.current!.getBoundingClientRect(), body.getBoundingClientRect()];
    const by = Math.min(a.bottom - b.bottom + 12, a.top - b.top - 24);
    if (by > 0) body.scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [some]);

  const pick = (w: Where, byKey: boolean) => {
    set({ place: w.place, geo: w.geo, ...(w.near && { near: w.near }) });
    setTyped(false);
    if (done) done(true);
    else if (byKey) field.current!.focus();
    else setOpen(false);
  };
  const step = (e: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!by || composing(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const all = [field.current!, ...box.current!.querySelectorAll<HTMLElement>('.finds button')];
    const to = all[all.indexOf(e.target as HTMLElement) + by];
    if (!to || !all.includes(e.target as HTMLElement)) return;
    e.preventDefault();
    to.focus();
  };
  // For an address of one's own only what is on the map will do, and nobody lives where they go swimming.
  const own = !open || (as && !line.trim()) ? [] : suggestPlaces(store, line).filter((p) => !as || whole(store, p).geo);
  return (
    <div ref={box} onKeyDown={step} onFocusIn={() => setOpen(true)}
      onFocusOut={(e) => !box.current!.contains(e.relatedTarget as Node | null) && setTimeout(() => box.current && !box.current.contains(document.activeElement) && (setOpen(false), done?.(false)), 200)}>
      <label class="line text">
        <Icon name={as?.icon ?? 'map-pin'} size={19} />
        <input ref={field} value={line} placeholder={as?.hint ?? tr`Place or address`} aria-label={as?.label ?? tr`Place`} autocomplete="off" autocorrect="off" spellcheck={false} enterkeyhint="done"
          onKeyDown={(e) => entered(e) && (e.preventDefault(), done ? done(true) : e.currentTarget.blur())}
          onInput={(e) => { setTyped(true); set({ place: e.currentTarget.value, geo: null }); }} />
        {done && <button type="button" class="chip" onClick={() => done(true)}>{tr`Done`}</button>}
        {!done && line && (
          <button type="button" class="wipe" aria-label={tr`${line}. Remove`} onMouseDown={(e) => e.preventDefault()} onClick={() => { setTyped(false); set({ place: '', geo: null }); }}><Icon name="x" size={14} /></button>
        )}
      </label>
      {own.length > 0 && (
        <div class="quicklen">
          {own.map((p) => <Chip key={p} onClick={() => pick(whole(store, p), false)}>{p}</Chip>)}
        </div>
      )}
      {found.length > 0 && <Finds list={found} pick={pick} />}
      {want && note && <p class="fine source" role="status">{note}</p>}
    </div>
  );
}
