import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { type Config, CONFIG, expandHome, type LibConfig, type Link, matches, readConfig, readLocal, tildify } from './config.ts';
import { git } from './sh.ts';
import { type Sources, sourcesOf } from './source.ts';
import { packagesIn } from './workspaces.ts';

/** A library this repository is serving from its checkout right now. */
export interface ActiveLink {
  lib: string;
  checkout: string;
  /** The packages it supplies here, by name, with their directories. */
  packages: Map<string, string>;
  /** The names it supplies, as globs, to know one the checkout gains later. */
  globs?: string[];
  reason?: string;
  /** For a link serving `src` in place of `dist`: the packages' directories, symlinks resolved as vite resolves ids. */
  sourceDirs?: string[];
  /** In force through a subscription, the repository's own or one down the chain. */
  subscribed?: true;
  /** For a subscribed library served from source: where that source is. */
  sources?: Sources;
}

export interface ActiveSet {
  links: ActiveLink[];
  /** The repository's own packages, by name, with their directories. */
  own: Map<string, string>;
  /** Where those packages' files are, when a subscribed library might import them. */
  ownSources?: Sources;
  /** Lines for the dev server to print once. */
  notes: string[];
}

export interface ActiveOptions {
  /** Whether `ALPO` and `ALPO_<LIB>` count; not for what outlives the run, the types tsc reads. */
  env?: boolean;
  /** Whether subscriptions apply: in development, not in a build. */
  subscriptions?: boolean;
}

/** `ALPO_WEASEL=npm` turns a library off for one run; `ALPO_WEASEL=<path>` serves another checkout. */
export const envKey = (lib: string) => `ALPO_${lib.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

/** Whether this is a CI run, where only released libraries count. */
export const ciSet = (): boolean => !['', '0', 'false'].includes(process.env.CI ?? '');

/** What identifies the repository a directory belongs to, the same in each of its worktrees. */
function repositoryOf(dir: string): string {
  const r = git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return realpathSync(r.ok ? r.stdout : dir);
}

/** A checkout's config, refused unless every library in it is fit to follow. */
function checkedConfig(checkout: string): Config {
  const config = readConfig(checkout) as Config | null;
  if (!config || typeof config !== 'object') throw new Error('it holds no object');
  for (const [lib, cfg] of Object.entries(config.libs ?? {}))
    if (typeof cfg?.repo !== 'string' || !Array.isArray(cfg.packages)) throw new Error(`${lib} needs a repo and packages`);
  return config;
}

/** A library in force, while the chain is still being followed. */
interface Entry {
  lib: string;
  cfg: LibConfig;
  checkout: string;
  real: string;
  globs: string[];
  subscribed: boolean;
  link?: Link;
  /** The checkout's own config, for a subscribed library. */
  config: Config;
}

/**
 * Every library in force: those this repository links and, with `subscriptions`, those it subscribes to and
 * those each subscribed checkout subscribes to in turn. The nearest to the repository wins.
 */
export function activeSet(root: string, { env: useEnv = true, subscriptions = false }: ActiveOptions = {}): ActiveSet {
  const own = packagesIn(root);
  const notes: string[] = [];
  if (useEnv && process.env.ALPO === 'npm') return { links: [], own, notes };
  const follow = subscriptions && !ciSet();
  const local = readLocal(root);
  const entries: Entry[] = [];
  let self: string | undefined;

  /** Adds the libraries `config`, read at `base`, brings in; `by` is the library it belongs to, if not the repository. */
  const take = (config: Config, base: string, by?: string) => {
    for (const [lib, cfg] of Object.entries(config.libs ?? {})) {
      if (cfg.via !== 'vite') continue;
      const env = useEnv ? process.env[envKey(lib)] : undefined;
      if (env === 'npm') continue;
      const link = by ? undefined : local.links[lib];
      const subscribed = follow && !!cfg.subscribe;
      if (!subscribed && (by || (!env && !link))) continue;
      const checkout = env ? expandHome(env) : expandHome(link?.from ?? cfg.repo, base);
      if (!existsSync(checkout)) {
        if (env || link) throw new Error(`alpo: ${lib} is linked but ${tildify(checkout)} does not exist`);
        notes.push(`${lib}: no checkout at ${tildify(checkout)}, using npm's copy`);
        continue;
      }
      if (by && repositoryOf(checkout) === (self ??= repositoryOf(root))) continue;
      const real = realpathSync(checkout);
      const had = entries.find((e) => e.lib === lib || e.real === real);
      if (had) {
        had.globs.push(...cfg.packages);
        if (had.real !== real)
          notes.push(`${lib}: using ${tildify(had.checkout)}, not ${tildify(checkout)}, which ${by ?? 'this repository'} names`);
        continue;
      }
      let its: Config = { libs: {} };
      if (subscribed)
        try {
          its = checkedConfig(checkout);
        } catch (e) {
          notes.push(
            `${lib}: cannot read ${tildify(join(checkout, CONFIG))}, so its own subscriptions are not followed: ${(e as Error).message}`,
          );
        }
      entries.push({ lib, cfg, checkout, real, globs: [...cfg.packages], subscribed, link, config: its });
    }
  };
  take(readConfig(root), root);
  // Entries join the end as they are found, so this goes breadth first: nearer libraries claim their place first.
  for (const e of entries) if (e.subscribed) take(e.config, e.checkout, e.lib);

  const links = entries.flatMap(({ lib, cfg, checkout, globs, subscribed, link, config }): ActiveLink[] => {
    let found: Map<string, string>;
    try {
      found = packagesIn(checkout);
    } catch (e) {
      if (!subscribed || link) throw e;
      notes.push(`${lib}: cannot read its packages, using npm's copy: ${(e as Error).message}`);
      return [];
    }
    const packages = new Map([...found].filter(([name]) => matches(globs, name)));
    const out: ActiveLink = { lib, checkout, packages, globs, reason: link?.for };
    if (!subscribed) {
      if (cfg.serve === 'source') out.sourceDirs = [...packages.values()].map((d) => realpathSync(d));
      return [out];
    }
    out.subscribed = true;
    if (cfg.serve === 'dist') return [out];
    try {
      const sources = sourcesOf(checkout, packages, config.dist ?? []);
      if (sources.missing.length) notes.push(`${lib} is served from dist: no source for ${sources.missing.join(', ')}`);
      else out.sources = sources;
    } catch (e) {
      notes.push(`${lib} is served from dist: ${(e as Error).message}`);
    }
    return [out];
  });
  return { links, own, notes, ...(links.some((l) => l.subscribed) ? { ownSources: sourcesOf(root, own) } : {}) };
}

/** The libraries in force, without what `activeSet` says of them. With no options, links alone. */
export const activeLinks = (root: string, opts?: ActiveOptions): ActiveLink[] => activeSet(root, opts).links;

/** The peer dependencies of every linked package, which must resolve to the app's one copy; not those a link supplies. */
export function peersOf(active: ActiveLink[]): string[] {
  const supplied = new Set(active.flatMap((a) => [...a.packages.keys()]));
  const peers = new Set<string>();
  for (const a of active)
    for (const dir of a.packages.values()) {
      const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { peerDependencies?: object };
      for (const name of Object.keys(json.peerDependencies ?? {})) if (!supplied.has(name)) peers.add(name);
    }
  return [...peers].sort();
}
