/** Where it is: places from the calendar itself, and any address there is. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { searchPlaces, type Found } from '../core/places.ts';
import { suggestPlaces, whole } from '../core/suggest.ts';
import { place as home, PREVIEW, store } from '../state.ts';
import { Chip } from '../ui/bits.tsx';
import { Icon } from '../ui/Icon.tsx';
import { composing, entered } from '../ui/keyboard.ts';
import { onMap } from './rows.ts';

interface Where {
  place: string;
  geo: [number, number] | null;
}

export function PlaceField({ place, set }: { place: string; set: (w: Where) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  /** Something has been typed since a place was last chosen. */
  const [typed, setTyped] = useState(false);
  const [found, setFound] = useState<Found[]>([]);
  const [note, setNote] = useState('');
  const line = place.replace(/\s*\n\s*/g, ', ');
  const want = typed && open && line.trim().length > 2 && onMap(line) ? line.trim() : '';

  useEffect(() => {
    setNote('');
    if (!want) return setFound([]);
    if (PREVIEW) return setNote('The installed app also looks up addresses here.');
    const off = new AbortController();
    // What was found for fewer letters stays until there is something better.
    const t = setTimeout(async () => {
      try {
        const list = await searchPlaces(want, home.peek(), off.signal);
        if (off.signal.aborted) return;
        setFound(list);
        if (!list.length) setNote('No address found. What you typed is kept as it is.');
      } catch {
        if (off.signal.aborted) return;
        setFound([]);
        setNote('Could not look up addresses. What you typed is kept as it is.');
      }
    }, 280);
    return () => {
      clearTimeout(t);
      off.abort();
    };
  }, [want]);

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
    set({ place: w.place, geo: w.geo });
    setTyped(false);
    setFound([]);
    if (byKey) field.current!.focus();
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
  const own = open ? suggestPlaces(store, line) : [];
  return (
    <div ref={box} onKeyDown={step} onFocusIn={() => setOpen(true)}
      onFocusOut={(e) => !box.current!.contains(e.relatedTarget as Node | null) && setTimeout(() => box.current && !box.current.contains(document.activeElement) && setOpen(false), 200)}>
      <label class="line text">
        <Icon name="map-pin" size={19} />
        <input ref={field} value={line} placeholder="Place or address" aria-label="Place" autocomplete="off" autocorrect="off" spellcheck={false} enterkeyhint="done"
          onKeyDown={(e) => entered(e) && (e.preventDefault(), e.currentTarget.blur())}
          onInput={(e) => { setTyped(true); set({ place: e.currentTarget.value, geo: null }); }} />
      </label>
      {own.length > 0 && (
        <div class="quicklen">
          {own.map((p) => <Chip key={p} onClick={() => pick(whole(store, p), false)}>{p}</Chip>)}
        </div>
      )}
      {want && found.length > 0 && (
        <>
          <ul class="finds" aria-label="Addresses">
            {found.map((f) => (
              <li key={f.place}>
                <button onClick={(e) => pick(f, e.detail === 0)}>
                  <b>{f.title}</b>
                  {f.detail && <em>{f.detail}</em>}
                </button>
              </li>
            ))}
          </ul>
          <p class="fine source">Addresses © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors</p>
        </>
      )}
      {want && note && <p class="fine source" role="status">{note}</p>}
    </div>
  );
}
