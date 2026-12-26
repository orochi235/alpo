import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import type { ActiveLink, ActiveSet } from './active.ts';
import { matches, packageOf } from './config.ts';
import { satisfies, validRange } from 'semver';
import { installed, packagesIn } from './workspaces.ts';

export { type ActiveLink, activeLinks, envKey, peersOf } from './active.ts';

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

/** Whether a checkout in force has gained the package an import names since `active` was worked out. */
export const gained = (active: ActiveLink[], spec: string): boolean => {
  const name = packageOf(spec);
  try {
    return !!name && active.some((a) => !a.packages.has(name) && matches(a.globs ?? [], name) && packagesIn(a.checkout).has(name));
  } catch {
    // A manifest caught half written; the next import asks again.
    return false;
  }
};

/** What to serve for a file an import resolved to in the checkout: its source, for a source link that has one. */
export function served(a: ActiveLink, id: string): string {
  if (!a.sourceDirs) return id;
  const [file, query] = id.split('?');
  const src = sourceOf(file, a.sourceDirs);
  return src ? (query === undefined ? src : `${src}?${query}`) : id;
}

/** The source a subscribed library answers an import with, any query kept; undefined when it comes from `dist`. */
export const sourceFor = (a: ActiveLink, spec: string): string | undefined => keepingQuery(spec, (bare) => a.sources?.find(bare));

function keepingQuery(spec: string, find: (bare: string) => string | undefined): string | undefined {
  const [bare, ...query] = spec.split('?');
  const file = find(bare);
  return file && [file, ...query].join('?');
}

/**
 * What an import from a subscribed library's file means beyond the libraries in force: a path alias of the
 * library's own, when it is served from source, or one of the repository's own packages, of which the copy the
 * library installed would be a second.
 */
export function forLibrary({ links, own, ownSources }: ActiveSet, spec: string, importer: string | undefined): string | undefined {
  if (!importer || spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('\0')) return undefined;
  const a = links.find((l) => l.subscribed && importer.startsWith(realpathSync(l.checkout) + sep));
  if (!a) return undefined;
  return keepingQuery(spec, (bare) => {
    const name = packageOf(bare);
    if (name && own.has(name)) return ownSources?.find(bare) ?? ownSources?.built(bare);
    return a.sources?.alias(bare);
  });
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
