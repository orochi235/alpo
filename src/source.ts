import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { packageOf, readConfig } from './config.ts';
import { SOURCE_EXTS, sourceOf } from './links.ts';
import { type Paths, pathsIn, sharedTsconfig } from './tsconfigs.ts';
import { typesConfigOf } from './typepaths.ts';

/** Where a checkout keeps the source behind each import of its packages. */
export interface Sources {
  /** The real path of the source file an import names, or undefined when it comes from `dist`. */
  find(spec: string): string | undefined;
  /** The built file an import names, if it is there. */
  built(spec: string): string | undefined;
  /** The source file an import by one of the checkout's own path aliases names, for a file of the checkout's. */
  alias(spec: string): string | undefined;
  /** JavaScript exports with no source and no exemption. Any at all puts the library on `dist`. */
  missing: string[];
  /** Exports only a build makes, a stylesheet or an exempt bundle, whose file isn't there. */
  unbuilt: string[];
}

interface Pkg {
  dir: string;
  /** Export targets by subpath, `.` for the root; undefined for a private package that declares none. */
  exports?: Record<string, string | undefined>;
}

const SCRIPT = /\.[cm]?[jt]sx?$/;
const DECLARATION = /\.d\.[cm]?ts$/;

/** The file an export serves at run time: its `import` condition, else `default`, however deeply nested. */
function runtimeOf(target: unknown): string | undefined {
  if (typeof target === 'string') return target;
  if (!target || typeof target !== 'object' || Array.isArray(target)) return undefined;
  const conditions = target as Record<string, unknown>;
  return runtimeOf(conditions.import) ?? runtimeOf(conditions.default);
}

function readPackage(dir: string): Pkg {
  const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { exports?: unknown; main?: string; private?: boolean };
  const { exports } = json;
  if (exports === undefined) return json.private ? { dir } : { dir, exports: { '.': json.main && `./${json.main.replace(/^\.\//, '')}` } };
  const bySubpath =
    !!exports && typeof exports === 'object' && !Array.isArray(exports) && Object.keys(exports).every((k) => k.startsWith('.'));
  const map = bySubpath ? (exports as Record<string, unknown>) : { '.': exports };
  return { dir, exports: Object.fromEntries(Object.entries(map).map(([k, v]) => [k, runtimeOf(v)])) };
}

/** The entry of `map` a name matches, exact before the wildcard with the longest prefix, and what its `*` stands for. */
function match<T>(map: Record<string, T>, name: string): { value: T; star: string } | undefined {
  if (Object.hasOwn(map, name)) return { value: map[name], star: '' };
  let best: { value: T; star: string; prefix: number } | undefined;
  for (const [key, value] of Object.entries(map)) {
    const i = key.indexOf('*');
    if (i < 0) continue;
    const [prefix, suffix] = [key.slice(0, i), key.slice(i + 1)];
    if (name.length <= prefix.length + suffix.length || !name.startsWith(prefix) || !name.endsWith(suffix)) continue;
    if (!best || prefix.length > best.prefix) best = { value, star: name.slice(prefix.length, name.length - suffix.length), prefix: prefix.length };
  }
  return best;
}

/** A file's time and size, to tell a rewrite; empty while it is missing. */
const stampOf = (file: string): string => {
  const s = statSync(file, { throwIfNoEntry: false });
  return s ? `${s.mtimeMs}:${s.size}` : '';
};

/**
 * What `read` answers, read again once a file it named has changed, so a server outlives a change to its library.
 * A file caught half written, or gone for a moment as a checkout moves, leaves the last answer standing.
 */
function current<T>(read: () => { value: T; files: string[] }): () => T {
  const stamped = () => {
    const { value, files } = read();
    return { value, files, stamps: files.map(stampOf) };
  };
  let last = stamped();
  return () => {
    if (last.files.some((f, i) => stampOf(f) !== last.stamps[i])) {
      try {
        last = stamped();
      } catch {}
    }
    return last.value;
  };
}

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/**
 * The source behind each import of `packages`, the checkout's, by name with their directories. Needs no build.
 * `exempt` names the imports its config always serves from `dist`. Exports and path aliases follow the checkout as its
 * manifests and tsconfigs change; `missing` and `unbuilt` are as they stood at the start, since `missing` settles where the whole library comes from.
 */
export function sourcesOf(checkout: string, packages: Map<string, string>, exempt = readConfig(checkout).dist): Sources {
  const root = realpathSync(checkout);
  const shared = sharedTsconfig(checkout);
  const paths = current((): { value: Paths; files: string[] } => {
    const read = new Set<string>();
    return { value: shared ? pathsIn(shared, typesConfigOf(checkout), read) : {}, files: [...read] };
  });
  const fromDist = new Set(exempt);
  const pkgs = new Map(
    [...packages].map(([name, at]) => {
      const dir = realpathSync(at);
      return [name, current(() => ({ value: readPackage(dir), files: [join(dir, 'package.json')] }))];
    }),
  );

  /** `file` itself when it is the checkout's source, or with the extension it lacks, or the index in it. */
  const accept = (file: string): string | undefined => {
    const found = [file, ...SOURCE_EXTS.map((ext) => file + ext), ...SOURCE_EXTS.map((ext) => join(file, `index${ext}`))].find(isFile);
    if (!found || !SCRIPT.test(found) || DECLARATION.test(found)) return undefined;
    const real = realpathSync(found);
    return real.startsWith(root + sep) && !real.slice(root.length).split(sep).includes('dist') ? real : undefined;
  };

  const alias = (spec: string): string | undefined => {
    const mapped = match(paths(), spec);
    for (const target of mapped?.value ?? []) {
      const file = accept(target.replace('*', () => mapped!.star));
      if (file) return file;
    }
    return undefined;
  };

  /** The package an import names and the file its `exports` send it to, there or not. */
  const exported = (spec: string): { dir: string; file: string } | undefined => {
    const name = packageOf(spec);
    const pkg = name ? pkgs.get(name)?.() : undefined;
    if (!name || !pkg) return undefined;
    const entry = match(pkg.exports ?? {}, `.${spec.slice(name.length)}`);
    return entry?.value ? { dir: pkg.dir, file: join(pkg.dir, entry.value.replaceAll('*', () => entry.star)) } : undefined;
  };

  const find = (spec: string): string | undefined => {
    const name = packageOf(spec);
    if (!name || !pkgs.has(name) || fromDist.has(spec)) return undefined;
    const mapped = alias(spec);
    if (mapped) return mapped;
    const to = exported(spec);
    if (!to || !SCRIPT.test(to.file)) return undefined;
    const src = sourceOf(to.file, [to.dir]);
    return src ? realpathSync(src) : accept(to.file);
  };

  const built = (spec: string): string | undefined => {
    const to = exported(spec);
    return to && isFile(to.file) ? realpathSync(to.file) : undefined;
  };

  /** Whether a wildcard export has source: `paths` cover it, or the directory before its `*` is there under `src`. */
  const covered = (spec: string, target: string, dir: string) =>
    Object.keys(paths()).some((k) => k.includes('*') && spec.startsWith(k.slice(0, k.indexOf('*')))) ||
    (target.startsWith('./dist/') && existsSync(join(dir, 'src', target.slice('./dist/'.length, target.indexOf('*')).replace(/[^/]*$/, ''))));

  const missing: string[] = [];
  const unbuilt: string[] = [];
  for (const [name, pkg] of pkgs) {
    const { dir, exports } = pkg();
    for (const [key, target] of Object.entries(exports ?? {})) {
      const spec = name + key.slice(1);
      if (!target) continue;
      if (!SCRIPT.test(target) || fromDist.has(spec)) {
        if (!key.includes('*') && !isFile(join(dir, target))) unbuilt.push(spec);
        continue;
      }
      if (key.includes('*') ? !covered(spec, target, dir) : !find(spec)) missing.push(spec);
    }
  }
  return { find, built, alias, missing, unbuilt };
}

/** The newest modification time of any file under `dir`, 0 when there is none. */
function newest(dir: string): number {
  if (!existsSync(dir)) return 0;
  return Math.max(
    0,
    ...readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => statSync(join(e.parentPath, e.name)).mtimeMs),
  );
}

/** Whether a package's newest file in `src` is newer than its newest in `dist`, or it has `src` and no `dist`. */
export const isStale = (dir: string): boolean => newest(join(dir, 'src')) > newest(join(dir, 'dist'));
