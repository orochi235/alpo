import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { expandHome, matches, packageOf, readConfig, readLocal, tildify } from './config.ts';
import { satisfies, validRange } from 'semver';
import { installed, packagesIn } from './workspaces.ts';

/** A library this repository is serving from its checkout right now. */
export interface ActiveLink {
  lib: string;
  checkout: string;
  /** The packages it supplies here, by name, with their directories. */
  packages: Map<string, string>;
  reason?: string;
  /** When serving `src` in place of `dist`: the packages' directories, symlinks resolved as vite resolves ids. */
  sourceDirs?: string[];
}

/** `ALPO_WEASEL=npm` turns a link off for one run; `ALPO_WEASEL=<path>` serves another checkout. */
export const envKey = (lib: string) => `ALPO_${lib.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

/**
 * The vite links in force: as recorded, under any `ALPO_<LIB>` override for this run unless `env` is false,
 * as it is for what outlives the run (the types tsc reads).
 */
export function activeLinks(root: string, { env: useEnv = true }: { env?: boolean } = {}): ActiveLink[] {
  const config = readConfig(root);
  const local = readLocal(root);
  return Object.entries(config.libs).flatMap(([lib, cfg]) => {
    if (cfg.via !== 'vite') return [];
    const env = useEnv ? process.env[envKey(lib)] : undefined;
    if (env === 'npm') return [];
    const link = local.links[lib];
    if (!env && !link) return [];
    const checkout = env ? expandHome(env) : expandHome(link?.from ?? cfg.repo, root);
    if (!existsSync(checkout)) throw new Error(`alpo: ${lib} is linked but ${tildify(checkout)} does not exist`);
    const packages = new Map([...packagesIn(checkout)].filter(([name]) => matches(cfg.packages, name)));
    const sourceDirs = cfg.serve === 'source' ? [...packages.values()].map((d) => realpathSync(d)) : undefined;
    return [{ lib, checkout, packages, reason: link?.for, ...(sourceDirs ? { sourceDirs } : {}) }];
  });
}

/** The peer dependencies of every linked package, which must resolve to the app's one copy. */
export function peersOf(active: ActiveLink[]): string[] {
  const peers = new Set<string>();
  for (const a of active)
    for (const dir of a.packages.values()) {
      const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { peerDependencies?: object };
      for (const name of Object.keys(json.peerDependencies ?? {})) if (!a.packages.has(name)) peers.add(name);
    }
  return [...peers].sort();
}

/** A peer range a linked package declares that the copy the app resolves falls outside, or that nothing answers. */
export interface PeerMiss {
  pkg: string;
  peer: string;
  range: string;
  /** The version the app resolves, undefined when it has none. */
  found?: string;
}

const versionAt = (dir: string): string | undefined =>
  (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version?: string }).version;

/**
 * The peer ranges `packages` (linked packages, by name, with their directories) declare that the app at `from`
 * misses. A peer some link supplies resolves to that checkout's copy, as vite and a `file` install serve it; any
 * other to the nearest installed one. An optional peer nothing answers is no miss; a range semver can't read is skipped.
 */
export function peerMisses(from: string, packages: Map<string, string>, supplied: Map<string, string> = packages): PeerMiss[] {
  const misses: PeerMiss[] = [];
  for (const [pkg, dir] of packages) {
    const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    for (const [peer, range] of Object.entries(json.peerDependencies ?? {})) {
      if (!validRange(range)) continue;
      const at = supplied.get(peer) ?? installed(from, peer);
      const found = at && versionAt(at);
      if (!found && json.peerDependenciesMeta?.[peer]?.optional) continue;
      if (!found || !satisfies(found, range, { includePrerelease: true })) misses.push({ pkg, peer, range, ...(found ? { found } : {}) });
    }
  }
  return misses.sort((a, b) => a.pkg.localeCompare(b.pkg) || a.peer.localeCompare(b.peer));
}

export const describeMiss = ({ pkg, peer, range, found }: PeerMiss): string =>
  `${pkg} wants ${peer} ${range}, and the app has ${found ?? 'none'}`;

export const SOURCE_EXTS = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs'];

/**
 * The source file a package's built `dist/<path>.js` came from, at `src/<path>` under any usual extension,
 * when the package mirrors `src` into `dist`; undefined when it does not.
 */
export function sourceOf(file: string, packageDirs: string[]): string | undefined {
  for (const dir of packageDirs) {
    const rel = relative(dir, file);
    if (!rel.startsWith(`dist${sep}`)) continue;
    const stem = join(dir, 'src', rel.slice('dist/'.length)).replace(/\.[cm]?js$/, '');
    return SOURCE_EXTS.map((ext) => stem + ext).find((f) => existsSync(f));
  }
  return undefined;
}

/** The active link supplying the package an import names, if any. */
export const linkFor = (active: ActiveLink[], spec: string): ActiveLink | undefined => {
  const name = packageOf(spec);
  return name ? active.find((a) => a.packages.has(name)) : undefined;
};

/** What to serve for a file an import resolved to in the checkout: its source, for a source link that has one. */
export function served(a: ActiveLink, id: string): string {
  if (!a.sourceDirs) return id;
  const [file, query] = id.split('?');
  const src = sourceOf(file, a.sourceDirs);
  return src ? (query === undefined ? src : `${src}?${query}`) : id;
}

/**
 * The directories vite must allow to serve `active`: each checkout, and the package directory any symlink at a linked
 * package's top level points into. Vite serves a file at its real path, so a `dist` linked in from another checkout
 * (a worktree borrowing builds) would otherwise have the files beside it, a stylesheet's `../fonts`, refused.
 */
export function servedDirs(active: ActiveLink[]): string[] {
  const dirs = new Set(active.map((a) => a.checkout));
  for (const dir of active.flatMap((a) => [...a.packages.values()])) {
    for (const name of readdirSync(dir)) {
      const at = join(dir, name);
      if (!lstatSync(at).isSymbolicLink() || !existsSync(at)) continue;
      const real = realpathSync(at);
      if (!dirs.has(real) && ![...dirs].some((d) => real.startsWith(d + sep))) dirs.add(dirname(real));
    }
  }
  return [...dirs];
}
