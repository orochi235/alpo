import { existsSync, type FSWatcher, readFileSync, watch } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { type Plugin, searchForWorkspaceRoot, type ViteDevServer } from 'vite';
import { CONFIG, findRoot, LOCAL, packageOf, readConfig, tildify } from './config.ts';
import { type ActiveLink, type ActiveSet, activeSet, envKey, peersOf } from './active.ts';
import { describeMiss, forLibrary, gained, linkFor, type PeerMiss, peerMisses, served, servedDirs, sourceFor } from './links.ts';
import { isStale } from './source.ts';
import { writeTypePaths } from './typepaths.ts';

export { activeLinks, peersOf, sourceOf } from './links.ts';

/** The config and local files' contents, to tell a real change from a stray event. */
const linkFiles = (root: string) =>
  [CONFIG, LOCAL].map((f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : '')).join('\0');

/** How long a checkout's `dist` files stay unwritten before its build is taken as done. */
const BUILD_QUIET_MS = 1500;

/** Whether this run's environment overrides every library, or one the repository takes. */
const overridden = (root: string) => !!process.env.ALPO || Object.keys(readConfig(root).libs).some((lib) => process.env[envKey(lib)]);

/** The names, the first few of a long list. */
const some = (names: string[]) => (names.length > 6 ? `${names.slice(0, 5).join(', ')}, and ${names.length - 5} more` : names.join(', '));

/**
 * Vite's `Plugin`, typed without naming vite: a alpo linked from its checkout brings its own vite,
 * and two vites' `Plugin` types are too deep for TypeScript to compare.
 */
export type AlpoPlugin = { name: string; [hook: string]: any };

/**
 * Serves each library this repository has linked (`alpo link`) from its checkout's built output
 * instead of the version npm installed, and in development each one it subscribes to from its source. Imports resolve from the checkout's root, so its own
 * workspace links answer them and every package's `exports` still apply.
 */
export function alpo(opts: { from?: string } = {}): AlpoPlugin {
  let set: ActiveSet = { links: [], own: new Map(), notes: [] };
  let active: ActiveLink[] = [];
  let root: string | undefined;
  let loaded = '';
  let misses: PeerMiss[] = [];
  let restarting = false;
  // One plugin instance can serve several servers (vitest's projects share a plugin list), so every
  // server's watches are kept, and none holds the process open.
  const servers = new Set<ViteDevServer>();
  const watching = new Set<FSWatcher>();
  const closeWatchers = () => {
    for (const w of watching) w.close();
    watching.clear();
  };
  const plugin: Plugin = {
    name: 'alpo',
    enforce: 'pre',
    config(user, env) {
      restarting = false;
      root = findRoot(opts.from ?? user.root ?? process.cwd());
      if (!root) return;
      loaded = linkFiles(root);
      // Rewritten at each start as well as on link, so an `npm install` that put back alpo's empty copy is undone.
      // Under an override for this run it is left alone: tsc reads it in other runs too.
      if (!overridden(root)) writeTypePaths(root);
      set = activeSet(root, { subscriptions: env.command === 'serve' });
      active = set.links;
      if (!active.length) return;
      misses = peerMisses(resolve(user.root ?? process.cwd()), new Map(active.flatMap((a) => [...a.packages])));
      return {
        // Prebundled, a checkout's build would be frozen at startup; the exclusion also changes the
        // config hash, so vite cannot reuse bundles it made from npm's copy.
        optimizeDeps: { exclude: active.flatMap((a) => [...a.packages.keys()]) },
        // A checkout's `dist` would otherwise take its peers (react, say) from the checkout's own node_modules: a second copy.
        resolve: { dedupe: peersOf(active) },
        // Setting `allow` at all drops vite's default, so the workspace root goes back in beside the checkouts.
        server: { fs: { allow: [searchForWorkspaceRoot(user.root ?? process.cwd()), ...servedDirs(active)] } },
      };
    },
    configResolved(config) {
      for (const note of set.notes) config.logger.warn(`alpo: ${note}`);
      for (const a of active) {
        if (config.command === 'build') config.logger.warn(`alpo: this build takes ${a.lib} from ${tildify(a.checkout)}, not npm`);
        const why = a.reason ? ` (for "${a.reason}")` : '';
        config.logger.info(`alpo: serving ${a.lib}${a.sourceDirs || a.sources ? "'s source" : ''} from ${tildify(a.checkout)}${why}`);
      }
      for (const m of misses) config.logger.warn(`alpo: ${describeMiss(m)}`);
      // Vite resolves a deduped package from the app's root, which would serve npm's copy of a linked one: the
      // app's own `dedupe` may list a library it also links. Spliced in place, where the resolver holds the arrays.
      const linked = new Set(active.flatMap((a) => [...a.packages.keys()]));
      const lists = [config.resolve.dedupe, ...Object.values(config.environments ?? {}).map((e) => e.resolve?.dedupe)];
      const dropped = new Set<string>();
      for (const list of new Set(lists))
        for (let i = (list?.length ?? 0) - 1; i >= 0; i--)
          if (linked.has(list![i])) dropped.add(list!.splice(i, 1)[0]);
      if (dropped.size) config.logger.info(`alpo: not deduping ${[...dropped].sort().join(', ')} while linked`);
    },
    configureServer(server) {
      if (!root) return;
      // It reads every file's time, a second or so for a large library: worth it for a server, not for each test run.
      for (const a of process.env.VITEST ? [] : active.filter((x) => x.subscribed)) {
        const stale = [...a.packages].filter(([, dir]) => isStale(dir)).map(([name]) => name);
        const effect = a.sources ? 'tsc sees old types' : 'this serves an old build';
        const unbuilt = a.sources?.unbuilt ?? [];
        if (unbuilt.length) {
          const build = some([...new Set(unbuilt.map((spec) => packageOf(spec)!))]);
          server.config.logger.warn(`alpo: ${a.lib} has no build of ${some(unbuilt)}, so npm's copy is served: build ${build}`);
        }
        if (stale.length) server.config.logger.warn(`alpo: ${a.lib}'s build is older than its source, so ${effect}: ${some(stale)}`);
      }
      const watchers: FSWatcher[] = [];
      // Linking or unlinking rewrites the local file; the server picks it up without a manual restart.
      // FSEvents can deliver a write from just before the watch began, so only a real change restarts.
      const at = root;
      watchers.push(
        watch(at, (_event, name) => {
          if ((name === LOCAL || name === CONFIG) && linkFiles(at) !== loaded) void server.restart();
        }),
      );
      // A library served from source needs no watch of its own: vite watches the source files it served.
      for (const a of active.filter((x) => !x.sourceDirs && !x.sources)) {
        // Vite watches each file it served, which a rebuild deletes and writes anew, so the new file
        // goes unseen. A watch on each `dist` dies with the directory; one from the checkout outlives it.
        const dists = [...a.packages.values()].map((dir) => `${relative(a.checkout, dir) || '.'}/dist/`.replace(/^\.\//, ''));
        let settled: ReturnType<typeof setTimeout> | undefined;
        watchers.push(
          watch(a.checkout, { recursive: true }, (_event, name) => {
            if (!name || name.includes('node_modules/') || !dists.some((d) => name.startsWith(d))) return;
            clearTimeout(settled);
            settled = setTimeout(() => {
              server.moduleGraph.invalidateAll();
              server.hot.send({ type: 'full-reload' });
            }, BUILD_QUIET_MS);
          }),
        );
      }
      // A test run is not restarted halfway for a package its library gained.
      if (!process.env.VITEST) servers.add(server);
      for (const w of watchers) {
        w.unref();
        watching.add(w);
      }
      server.httpServer?.once('close', () => {
        servers.delete(server);
        for (const w of watchers) {
          w.close();
          watching.delete(w);
        }
      });
    },
    closeBundle() {
      servers.clear();
      closeWatchers();
    },
    async resolveId(source, importer) {
      const a = linkFor(active, source);
      if (!a) {
        const file = forLibrary(set, source, importer);
        // What is served, prebundled, and deduped was settled at startup, so a package the library gains needs a new start.
        if (!file && servers.size && !restarting && gained(active, source)) {
          restarting = true;
          for (const server of servers) {
            server.config.logger.info(`alpo: restarting, since ${source} is new in its checkout`);
            void server.restart();
          }
        }
        return file ?? null;
      }
      const src = sourceFor(a, source);
      if (src) return src;
      const built = await this.resolve(source, join(a.checkout, 'package.json'), { skipSelf: true });
      return built && { ...built, id: served(a, built.id) };
    },
  };
  return plugin as AlpoPlugin;
}

export default alpo;
