import { existsSync } from 'node:fs';
import {
  type Config,
  expandHome,
  type LibConfig,
  type Link,
  libOf,
  matches,
  readConfig,
  readLocal,
  tildify,
  today,
  type Via,
  writeConfig,
  writeLocal,
} from './config.ts';
import { type BumpResult, checkoutOf, linkedCheckout, type Platform, realTools } from './platform.ts';
import { go } from './platforms/go.ts';
import { node, pinsOf } from './platforms/node.ts';
import { swift } from './platforms/swift.ts';
import { withReleased } from './released.ts';
import { contains, fetchTags, offTrunk, tagFor } from './release.ts';
import { git } from './sh.ts';
import { activeLinks, describeMiss, peerMisses } from './links.ts';
import { writeTypePaths } from './typepaths.ts';
import { packagesIn } from './workspaces.ts';

export { type BumpResult, bumpMessage, checkoutOf, realTools, Skip, type Tools } from './platform.ts';
export { pinsOf } from './platforms/node.ts';

/** The platform a `via` belongs to. */
export const platformOf = (via: Via): Platform => (via === 'edit' ? swift : via === 'work' ? go : node);

export const PLATFORMS: Array<{ platform: Platform; vias: Via[] }> = [
  { platform: node, vias: ['vite', 'file'] },
  { platform: swift, vias: ['edit'] },
  { platform: go, vias: ['work'] },
];

/** Keeps tsc's view of a vite library's links matching the dev server's. */
function syncTypes(root: string, lib: LibConfig) {
  if (lib.via === 'vite') writeTypePaths(root);
}

export function link(
  root: string,
  name: string,
  opts: { for?: string; needs?: string[]; from?: string },
  tools = realTools,
): Link {
  const lib = libOf(readConfig(root), name);
  const from = opts.from ? tildify(expandHome(opts.from)) : undefined;
  const checkout = linkedCheckout(root, lib, from ? { from, needs: [], since: '' } : undefined);
  if (!existsSync(checkout)) throw new Error(`no checkout at ${from ?? lib.repo}`);
  const needs = (opts.needs?.length ? opts.needs : ['HEAD']).map((rev) => {
    const r = git(checkout, 'rev-parse', '--verify', `${rev}^{commit}`);
    if (!r.ok) throw new Error(`${rev} is not a commit in ${lib.repo}`);
    return r.stdout;
  });
  const prior = readLocal(root).links[name];
  const entry: Link = { ...(opts.for ? { for: opts.for } : {}), ...(from ? { from } : {}), needs, since: today() };
  platformOf(lib.via).link(root, name, lib, checkout, entry, tools, prior);
  const local = readLocal(root);
  local.links[name] = entry;
  writeLocal(root, local);
  syncTypes(root, lib);
  return entry;
}

/**
 * The peer ranges an npm library's linked packages declare that the app misses, checked from each manifest
 * taking one of them; for a vite link, other vite links supply their packages as the dev server would.
 */
export function linkPeerMisses(root: string, name: string): string[] {
  const lib = libOf(readConfig(root), name);
  if (platformOf(lib.via) !== node) return [];
  const entry = readLocal(root).links[name];
  if (!entry) return [];
  const checkout = linkedCheckout(root, lib, entry);
  const packages = new Map([...packagesIn(checkout)].filter(([n]) => matches(lib.packages, n)));
  const supplied = new Map([...(lib.via === 'vite' ? activeLinks(root, { env: false }).flatMap((a) => [...a.packages]) : []), ...packages]);
  const froms = [...new Set(pinsOf(root, lib).map((p) => p.m.dir))];
  const lines = (froms.length ? froms : [root]).flatMap((from) => peerMisses(from, packages, supplied).map(describeMiss));
  return [...new Set(lines)];
}

export function unlink(root: string, name: string, tools = realTools) {
  const lib = libOf(readConfig(root), name);
  const local = readLocal(root);
  const entry = local.links[name];
  if (!entry) return false;
  platformOf(lib.via).unlink(root, name, lib, linkedCheckout(root, lib, entry), entry, tools);
  delete local.links[name];
  writeLocal(root, local);
  syncTypes(root, lib);
  return true;
}

/**
 * Moves the library's pins to `version`, or each package's latest release, verifies the result builds against
 * the release, commits just the package files, and drops any link. A failure puts those files back and leaves
 * the link in place.
 */
export async function bump(
  root: string,
  name: string,
  opts: { version?: string; exact?: boolean } = {},
  tools = realTools,
): Promise<BumpResult> {
  const lib = libOf(readConfig(root), name);
  const entry = readLocal(root).links[name];
  // The link goes before the types are written again: its checkout may be a worktree already deleted.
  const move = async () => {
    const r = await platformOf(lib.via).bump(root, name, lib, linkedCheckout(root, lib, entry), entry, opts, tools);
    dropLinks(root, [name]);
    return r;
  };
  // Otherwise the typecheck would read the checkout's types, and pass on what the release lacks.
  return lib.via === 'vite' ? withReleased(root, move) : move();
}

/**
 * Moves several vite libraries' pins at once, each package to its own latest release: one install, one typecheck,
 * one commit, and one way back. Libraries that depend on each other can fail apart where they work together.
 */
export async function bumpTogether(
  root: string,
  names: string[],
  opts: { exact?: boolean } = {},
  tools = realTools,
): Promise<BumpResult> {
  const config = readConfig(root);
  const libs = names.map((name) => libOf(config, name));
  names.forEach((name, i) => requireVite(name, libs[i]));
  const merged: LibConfig = { ...libs[0], packages: [...new Set(libs.flatMap((l) => l.packages))] };
  return withReleased(root, async () => {
    const r = await node.bump(root, names.join(', '), merged, checkoutOf(root, merged), undefined, opts, tools);
    dropLinks(root, names);
    return r;
  });
}

function dropLinks(root: string, names: string[]) {
  const local = readLocal(root);
  for (const name of names) delete local.links[name];
  writeLocal(root, local);
}

/** Refuses a subscription to a library the repository does not take through vite. */
export function requireVite(name: string, lib: LibConfig) {
  if (lib.via !== 'vite') throw new Error(`subscribing to ${name} needs --via vite; this repository takes it via ${lib.via}`);
}

/** Takes the library from its checkout in development from now on, with no link to make or drop. */
export function subscribe(root: string, name: string) {
  const config = readConfig(root);
  const lib = libOf(config, name);
  requireVite(name, lib);
  lib.subscribe = true;
  writeConfig(root, config);
  syncTypes(root, lib);
}

/** Ends a subscription; false when there was none. */
export function unsubscribe(root: string, name: string): boolean {
  const config = readConfig(root);
  const lib = libOf(config, name);
  if (!lib.subscribe) return false;
  delete lib.subscribe;
  writeConfig(root, config);
  syncTypes(root, lib);
  return true;
}

export interface Status {
  root: string;
  lib: string;
  config: LibConfig;
  /** One per dependency on the library, by manifest: the same package pinned in two workspaces is two pins. */
  pins: Array<{ manifest: string; name: string; spec: string; range?: string; latest?: string; locked?: string }>;
  link?: Link;
  /** For a link: whether every package's latest release has a tag containing every commit it needs. */
  covered?: boolean;
  /** Packages whose latest release left no tag in the checkout. */
  untagged?: string[];
  /** For a link: needed commits the remote's default branch lacks, so no release will contain them. */
  offTrunk?: string[];
  subscribed?: true;
  /** For a subscription: commits touching the pinned packages since the releases installed, and any edits not committed. */
  unreleased?: { commits: number; dirty: boolean };
  /** Why the checkout's tags could not be fetched, when they could not. */
  fetchError?: string;
}

/** What the checkout holds of the pinned packages beyond the releases the lockfile installs; undefined when one left no tag. */
function unreleasedOf(checkout: string, platform: Platform, pins: Status['pins']): Status['unreleased'] {
  const dirs = packagesIn(checkout);
  const commits = new Set<string>();
  const taken: string[] = [];
  for (const { name, locked } of pins) {
    const dir = dirs.get(name);
    const tag = locked && tagFor(checkout, platform.tags(checkout, name, locked));
    if (!dir || !tag) return undefined;
    taken.push(dir);
    const log = git(checkout, 'log', '--format=%H', `refs/tags/${tag}..HEAD`, '--', dir).stdout;
    for (const sha of log.split('\n').filter(Boolean)) commits.add(sha);
  }
  if (!taken.length) return undefined;
  return { commits: commits.size, dirty: !!git(checkout, 'status', '--porcelain', '--', ...taken).stdout };
}

export async function status(root: string, opts: { fetch?: boolean; fresh?: boolean } = {}): Promise<Status[]> {
  const config: Config = readConfig(root);
  const local = readLocal(root);
  return Promise.all(
    Object.entries(config.libs).map(async ([lib, cfg]) => {
      const platform = platformOf(cfg.via);
      const checkout = linkedCheckout(root, cfg, local.links[lib]);
      const found = platform.pins(root, cfg);
      const names = [...new Set(found.map((p) => p.name))];
      const ctx = { root, checkout, fresh: opts.fresh };
      const versions = new Map(await Promise.all(names.map(async (n) => [n, await platform.latest(n, ctx)] as const)));
      const pins = found.map(({ manifest, name, spec, range, locked }) => ({
        manifest,
        name,
        spec,
        ...(range ? { range } : {}),
        latest: versions.get(name),
        ...(locked ? { locked } : {}),
      }));
      const out: Status = { root, lib, config: cfg, pins, link: local.links[lib] };
      if (cfg.subscribe) {
        out.subscribed = true;
        const unreleased = existsSync(checkout) ? unreleasedOf(checkout, platform, pins) : undefined;
        if (unreleased) out.unreleased = unreleased;
      }
      const released = names.flatMap((n) => {
        const v = versions.get(n);
        return v ? [{ name: n, version: v }] : [];
      });
      if (released.length && existsSync(checkout)) {
        if (opts.fetch) {
          const f = fetchTags(checkout, opts.fresh);
          if (!f.ok) out.fetchError = f.error;
        }
        const tags = released.map((r) => ({ ...r, tag: tagFor(checkout, platform.tags(checkout, r.name, r.version)) }));
        const untagged = tags.filter((t) => !t.tag).map((t) => t.name);
        if (untagged.length) out.untagged = untagged;
        if (out.link) {
          // Every package, not the first: each moves to its own latest on a bump, so each must carry the commits.
          out.covered =
            released.length === names.length &&
            tags.every((t) => t.tag && contains(checkout, t.tag, out.link!.needs));
          const off = offTrunk(checkout, out.link.needs);
          if (off.length && !out.covered) out.offTrunk = off;
        }
      }
      return out;
    }),
  );
}
