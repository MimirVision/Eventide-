/** Reads the XML that calendar servers send. Neither a Worker nor Node has a parser of its own. */
import type { El } from '../src/core/caldav.ts';

class Element implements El {
  localName: string;
  namespaceURI: string | null;
  children: Element[] = [];
  parts: (string | Element)[] = [];
  attributes: Map<string, string>;
  constructor(localName: string, namespaceURI: string | null, attributes: Map<string, string>) {
    this.localName = localName;
    this.namespaceURI = namespaceURI;
    this.attributes = attributes;
  }
  get textContent(): string {
    return this.parts.map((p) => (typeof p === 'string' ? p : p.textContent)).join('');
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
}

const NAMED: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
/** &amp;lt; and the like. */
export const plain = (s: string): string =>
  s.includes('&')
    ? s.replace(/&(?:(lt|gt|quot|apos|amp)|#(\d{1,7})|#x([\da-f]{1,6}));/gi, (whole, name?: string, dec?: string, hex?: string) => {
        if (name) return NAMED[name.toLowerCase()];
        const n = dec ? Number(dec) : parseInt(hex!, 16);
        return n && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
      })
    : s;

const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s<>/]+)\s*>|<([^\s<>/!?]+)((?:\s+[^\s<>/=]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/gy;
const ATTRIBUTE = /([^\s<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Null for what is no well-formed XML: half an answer is no answer. */
export function parseXml(source: string): El | null {
  const text = source.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  let root: Element | null = null;
  const open: { el: Element; name: string; ns: Map<string, string> }[] = [];
  let at = 0;
  while (at < text.length) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(text);
    if (!m) return null;
    at = TOKEN.lastIndex;
    const top = open.at(-1);
    const words = m[1] ?? (m[6] === undefined ? undefined : plain(m[6]));
    if (words !== undefined) {
      if (top) top.el.parts.push(words);
      else if (words.trim()) return null;
    } else if (m[2]) {
      if (top?.name !== m[2]) return null;
      open.pop();
    } else if (m[3]) {
      if (!top && root) return null;
      const attributes = new Map<string, string>();
      let ns = top?.ns ?? new Map<string, string>();
      for (const [, name, a, b] of m[4].matchAll(ATTRIBUTE)) {
        const value = plain(a ?? b);
        if (name === 'xmlns' || name.startsWith('xmlns:')) ns = new Map(ns).set(name.slice(6), value);
        else attributes.set(name, value);
      }
      const colon = m[3].indexOf(':');
      const el = new Element(m[3].slice(colon + 1), ns.get(m[3].slice(0, Math.max(0, colon))) || null, attributes);
      if (top) {
        top.el.children.push(el);
        top.el.parts.push(el);
      } else root = el;
      if (!m[5]) open.push({ el, name: m[3], ns });
    }
  }
  return open.length ? null : root;
}
