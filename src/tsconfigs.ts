import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export type Paths = Record<string, string[]>;

/** The config a repository's projects share: `tsconfig.base.json` where there is one, else `tsconfig.json`. */
export function sharedTsconfig(root: string): string | undefined {
  return ['tsconfig.base.json', 'tsconfig.json'].map((f) => join(root, f)).find((f) => existsSync(f));
}

/** JSON with comments and trailing commas, as tsc reads a tsconfig. */
export function parseJsonc(text: string): unknown {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      out += text.slice(start, i + 1);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
      out += ' ';
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** The file an `extends` entry names, by tsc's rules: a path against the config's directory, else a package. */
function extendsTarget(spec: string, from: string): string | undefined {
  const dir = dirname(from);
  if (isAbsolute(spec) || spec.startsWith('./') || spec.startsWith('../')) {
    const file = resolve(dir, spec);
    return [file, `${file}.json`].find((f) => existsSync(f));
  }
  try {
    const found = createRequire(from).resolve(spec);
    if (found.endsWith('.json')) return found;
  } catch {}
  for (let d = dir; ; d = dirname(d)) {
    const base = join(d, 'node_modules', spec);
    const found = [base, `${base}.json`, join(base, 'tsconfig.json')].find((f) => existsSync(f) && f.endsWith('.json'));
    if (found) return found;
    if (dirname(d) === d) return undefined;
  }
}

type Effective = { paths?: { map: Paths; dir: string }; baseUrl?: string };

/** The `paths` and `baseUrl` a config ends up with: each `extends` entry in turn, then its own, the later winning. */
function effective(file: string, skip: (file: string) => boolean, configDir: string, seen: Set<string>): Effective {
  if (seen.has(file)) return {};
  seen.add(file);
  let json: { extends?: string | string[]; compilerOptions?: { paths?: Paths; baseUrl?: string } };
  try {
    json = parseJsonc(readFileSync(file, 'utf8')) as typeof json;
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
  }
  const out: Effective = {};
  for (const spec of [json.extends ?? []].flat()) {
    const target = extendsTarget(spec, file);
    if (!target || skip(target)) continue;
    const base = effective(target, skip, configDir, seen);
    if (base.paths) out.paths = base.paths;
    if (base.baseUrl) out.baseUrl = base.baseUrl;
  }
  const own = json.compilerOptions ?? {};
  const sub = (s: string) => s.replaceAll('${configDir}', configDir);
  if (own.paths) out.paths = { map: own.paths, dir: dirname(file) };
  if (own.baseUrl) out.baseUrl = resolve(dirname(file), sub(own.baseUrl));
  if (out.paths) out.paths = { ...out.paths, map: Object.fromEntries(Object.entries(out.paths.map).map(([k, v]) => [k, v.map(sub)])) };
  return out;
}

/**
 * The `paths` a tsconfig ends up with, following its `extends` but passing over `skip` (alpo's own config),
 * every target made absolute against the effective `baseUrl`, or the declaring config's directory without one.
 * Each config read along the way is added to `read`.
 */
export function pathsIn(file: string, skip?: string, read = new Set<string>()): Paths {
  const real = (f: string) => (existsSync(f) ? realpathSync(f) : f);
  const skipped = skip && real(skip);
  const { paths, baseUrl } = effective(real(file), (f) => real(f) === skipped, dirname(file), read);
  if (!paths) return {};
  const base = baseUrl ?? paths.dir;
  return Object.fromEntries(Object.entries(paths.map).map(([k, v]) => [k, v.map((t) => resolve(base, t))]));
}
