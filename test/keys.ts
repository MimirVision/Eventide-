/** Every text the app can say, read out of its source: what stands in tr`…`, in many(…), and in the messages of the server. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keyOf } from '../src/core/words.ts';

const root = join(import.meta.dirname, '..');
const { parseAst } = (await import(pathToFileURL(createRequire(join(root, 'package.json')).resolve('rolldown/parseAst')).href)) as { parseAst: (code: string, o: { lang: string }) => unknown };

type Node = Record<string, unknown> & { type: string; start: number };
export interface Found {
  key: string;
  at: string;
  /** Written in English and only translated when it is shown. */
  told: boolean;
}

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [];
  });

/** The texts of a literal, a template, or either side of a condition. */
function texts(n: Node | undefined): string[] {
  if (!n) return [];
  if (n.type === 'Literal') return typeof n.value === 'string' ? [n.value] : [];
  if (n.type === 'TemplateLiteral') return [keyOf((n.quasis as { value: { cooked: string } }[]).map((q) => q.value.cooked))];
  if (n.type === 'ConditionalExpression') return [...texts(n.consequent as Node), ...texts(n.alternate as Node)];
  if (n.type === 'LogicalExpression') return [...texts(n.left as Node), ...texts(n.right as Node)];
  if (n.type === 'ParenthesizedExpression' || n.type === 'TSAsExpression') return texts(n.expression as Node);
  return [];
}

export function keysIn(): Found[] {
  const out: Found[] = [];
  for (const file of [...walk(join(root, 'src')), join(root, 'server/gateway.ts')]) {
    const code = readFileSync(file, 'utf8');
    const add = (keys: string[], n: Node, told = false) => out.push(...keys.map((key) => ({ key, told, at: `${relative(root, file)}:${code.slice(0, n.start).split('\n').length}` })));
    const visit = (n: unknown): void => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(visit);
      const x = n as Node;
      const name = (y: unknown) => (y as { name?: string } | undefined)?.name;
      const args = (x.arguments ?? []) as Node[];
      if (x.type === 'TaggedTemplateExpression' && /^trx?$/.test(name(x.tag) ?? '')) add(texts(x.quasi as Node), x);
      if (x.type === 'CallExpression' && name(x.callee) === 'tr') add(args[0].type === 'TemplateLiteral' ? [] : texts(args[0]), x);
      if (x.type === 'CallExpression' && name(x.callee) === 'many') {
        const one = texts(args[1])[0];
        add([one, texts(args[2])[0] ?? `${one}s`], x);
      }
      if (x.type === 'NewExpression' && /^(?:Trouble|Problem)$/.test(name(x.callee) ?? '')) add(texts(args[name(x.callee) === 'Trouble' ? 1 : 2]), x, true);
      if (x.type === 'Property' && /^(?:message|note)$/.test(name(x.key) ?? '') && !/Pattern/.test(x.type)) add(texts(x.value as Node), x, true);
      if (x.type === 'VariableDeclarator' && name(x.id) === 'message') add(texts(x.init as Node), x, true);
      for (const [k, v] of Object.entries(x)) if (k !== 'type') visit(v);
    };
    visit(parseAst(code, { lang: file.endsWith('x') ? 'tsx' : 'ts' }));
  }
  return out.filter((f) => /\p{L}/u.test(f.key.replace(/\{\d\}/g, '')) || f.key.includes('“'));
}
