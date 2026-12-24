/**
 * The app in more than one language.
 *
 * English is written where it is used, as tr`Moved to ${day}`, and is at the same time the key to every other language. What a
 * book does not have is shown in English; test/words.test.ts sees to it that nothing is missing.
 */
import { signal } from '@preact/signals';
import { NB } from './nb.ts';

export type Lang = 'en' | 'nb';
export const LANGS: [Lang, string][] = [['en', 'English'], ['nb', 'Norsk']];
/** Whatever is said with tr() is said anew when this changes. */
export const lang = signal<Lang>('en');

const BOOKS: Record<Lang, Record<string, string> | null> = { en: null, nb: NB };

/** The language of someone whose device speaks this. */
export const langOf = (tag: string): Lang => (/^(?:nb|nn|no)\b/i.test(tag) ? 'nb' : 'en');

/** After this sign comes what a word is about, where one word in English is two in another language: "None¦alert". */
const ABOUT = '¦';
const bare = (key: string) => {
  const i = key.indexOf(ABOUT);
  return i < 0 ? key : key.slice(0, i);
};
/** A sentence can end in a short form that has a full stop of its own: "until 3 Jan.." has one too many. */
const fill = (s: string, args: unknown[]): string =>
  args.length ? s.replace(/\{(\d)\}/g, (_, i: string) => String(args[Number(i)] ?? '')).replace(/([^.])\.\.(?!\.)/g, '$1.') : s;

export const keyOf = (s: string | readonly string[]): string => (typeof s === 'string' ? s : s.reduce((a, x, i) => `${a}{${i - 1}}${x}`));

export function tr(s: string | TemplateStringsArray, ...args: unknown[]): string {
  const key = keyOf(typeof s === 'string' ? s : s.map((x, i) => x ?? s.raw[i]));
  return fill(BOOKS[lang.value]?.[key] ?? bare(key), args);
}

/** The same for a sentence with something in it that is no text: a link, a name in bold. */
export function trx<T extends unknown[]>(s: TemplateStringsArray, ...parts: T): (string | T[number])[] {
  const key = keyOf(s.map((x, i) => x ?? s.raw[i]));
  return (BOOKS[lang.value]?.[key] ?? bare(key)).split(/\{(\d)\}/).map((x, i) => (i % 2 ? (parts[Number(x)] as T[number]) : x));
}

let shapes: { of: Lang; list: [RegExp, string][] } | undefined;
/** What was put into words elsewhere, by the server or before the language was changed. */
export function heard(said: string): string {
  const book = BOOKS[lang.value];
  if (!book || !said) return said;
  if (book[said]) return book[said];
  if (shapes?.of !== lang.value)
    shapes = {
      of: lang.value,
      list: Object.entries(book)
        .filter(([k]) => /\{\d\}/.test(k) && k.replace(/\{\d\}/g, '').length > 12)
        .map(([k, v]) => [new RegExp(`^${k.replace(/[.*+?^$|()[\]\\]/g, '\\$&').replace(/\{\d\}/g, '(.+?)')}$`), v]),
    };
  for (const [shape, v] of shapes.list) {
    const m = shape.exec(said);
    if (m) return fill(v, m.slice(1).map((x) => book[x] ?? x));
  }
  return said;
}
