import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ALPO } from './config.ts';
import { activeSet, peersOf } from './active.ts';
import { isStale } from './source.ts';
import { installed } from './workspaces.ts';
import { type Paths, pathsIn, sharedTsconfig } from './tsconfigs.ts';

/** How a consumer's tsconfig names the file alpo writes its links' types into. */
export const EXTENDS = '@msb235/alpo/tsconfig.json';

/** The file an export target's types come from: its `types` condition, the `.d.ts` beside its `.js`, or the
 *  TypeScript source it names directly. */
function typesOf(target: unknown, dir: string): string | undefined {
  if (typeof target === 'string') {
    if (/\.[cm]?tsx?$/.test(target)) return target;
    const dts = target.replace(/\.([cm]?)js$/, '.d.$1ts');
    return dts !== target && (dts.includes('*') || existsSync(join(dir, dts))) ? dts : undefined;
  }
  if (!target || typeof target !== 'object' || Array.isArray(target)) return undefined;
  const conditions = target as Record<string, unknown>;
  for (const key of ['types', 'import', 'default', 'require', 'node']) {
    const found = key in conditions ? typesOf(conditions[key], dir) : undefined;
    if (found) return found;
  }
  return undefined;
}

/** `paths` entries sending every import of the package `name` to its declarations in `dir`, export by export. */
export function pathsOf(name: string, dir: string): Paths {
  const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    exports?: unknown;
    types?: string;
    typings?: string;
  };
  const out: Paths = {};
  const { exports } = json;
  const map =
    exports && typeof exports === 'object' && !Array.isArray(exports) && Object.keys(exports).every((k) => k.startsWith('.'))
      ? (exports as Record<string, unknown>)
      : exports !== undefined
        ? { '.': exports }
        : undefined;
  if (map) {
    for (const [key, target] of Object.entries(map)) {
      const types = typesOf(target, dir);
      if (types) out[key === '.' ? name : `${name}/${key.slice(2)}`] = [join(dir, types)];
    }
    return out;
  }
  // No `exports`: the package's root says where its types are, and any subpath is a file in it.
  out[name] = [join(dir, json.types ?? json.typings ?? 'index.d.ts')];
  out[`${name}/*`] = [join(dir, '*')];
  return out;
}

/** Where `@types` keeps the declarations for `name`: `@scope/x` becomes `@types/scope__x`. */
const typesPackage = (name: string) => `@types/${name.replace(/^@/, '').replace('/', '__')}`;

/** What tsc should see: tsc reads a file that outlives any one run, so one run's environment does not count. */
const inForce = (root: string) => activeSet(root, { env: false, subscriptions: true });

/** The packages in force whose build, which tsc takes their types from, is older than their source. */
export const staleTypes = (root: string): string[] =>
  inForce(root).links.flatMap((a) => [...a.packages].filter(([, dir]) => isStale(dir)).map(([name]) => name));

/**
 * The `paths` that give tsc what the vite plugin gives the dev server: each linked package's exports from its
 * checkout, and their peer dependencies from the consumer's own copy, so the two never meet as strangers.
 */
export function typePaths(root: string): Paths {
  const { links: active, own: ours } = inForce(root);
  const paths: Paths = {};
  for (const a of active) for (const [name, dir] of a.packages) Object.assign(paths, pathsOf(name, dir));
  for (const peer of peersOf(active)) {
    // The repository's own package: its tsconfig says where that is, and an installed copy would be another.
    if (ours.has(peer)) continue;
    const own = installed(root, peer);
    if (own && shipsTypes(own)) {
      Object.assign(paths, pathsOf(peer, own));
      continue;
    }
    const typed = installed(root, typesPackage(peer));
    if (typed) Object.assign(paths, rename(pathsOf(typesPackage(peer), typed), typesPackage(peer), peer));
  }
  return paths;
}

/** Whether a package carries its own declarations; one that doesn't has them in `@types`. */
function shipsTypes(dir: string): boolean {
  const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, unknown>;
  if (json.types || json.typings || existsSync(join(dir, 'index.d.ts'))) return true;
  return json.exports !== undefined && Object.keys(pathsOf('_', dir)).length > 0;
}

const rename = (paths: Paths, from: string, to: string): Paths =>
  Object.fromEntries(Object.entries(paths).map(([k, v]) => [to + k.slice(from.length), v]));

/** The config file the consumer's installed alpo ships for its tsconfig to extend, if alpo is installed. */
export function typesConfigOf(root: string): string | undefined {
  const dir = installed(root, ALPO);
  const file = dir && join(dir, 'dist', 'tsconfig.json');
  return file && existsSync(file) ? file : undefined;
}

/**
 * Writes the links' `paths` into the config the consumer extends, or empties it when nothing is linked.
 * tsc takes `paths` whole from the last config that sets them, so the file also carries the consumer's own,
 * made absolute, with a link's entry winning on the same key; it goes last in `extends` to be that config.
 * Empty, it leaves the consumer's own to whatever it extends before. The file where it went, or undefined
 * when this alpo ships none to write.
 */
export function writeTypePaths(root: string): string | undefined {
  const file = typesConfigOf(root);
  if (!file) return undefined;
  const links = typePaths(root);
  const shared = sharedTsconfig(root);
  const paths = Object.keys(links).length ? { ...(shared ? pathsIn(shared, file) : {}), ...links } : {};
  const body = Object.keys(paths).length ? { compilerOptions: { paths } } : {};
  return put(file, `${JSON.stringify(body, null, 2)}\n`);
}

/** Empties the generated config, so tsc sees what npm installed; `writeTypePaths` fills it again. */
export function clearTypePaths(root: string): string | undefined {
  const file = typesConfigOf(root);
  return file && put(file, '{}\n');
}

function put(file: string, text: string): string {
  if (readFileSync(file, 'utf8') !== text) writeFileSync(file, text);
  return file;
}
