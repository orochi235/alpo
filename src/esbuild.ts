import { findRoot } from './config.ts';
import { type ActiveSet, activeSet } from './active.ts';
import { linkFor, served, wantsOwn } from './links.ts';

/** The part of esbuild's plugin API this uses, typed here so alpo needs no esbuild of its own. */
interface Build {
  initialOptions: { absWorkingDir?: string };
  onResolve(
    options: { filter: RegExp },
    callback: (args: { path: string; importer: string; kind: string; pluginData?: unknown }) => Promise<{ path: string } | undefined>,
  ): void;
  resolve(
    path: string,
    options: { kind: string; resolveDir: string; pluginData: unknown },
  ): Promise<{ path: string; errors: unknown[] }>;
}

/** esbuild's `Plugin`, typed loosely as the vite plugin is: esbuild's own types are not alpo's to depend on. */
export type AlpoEsbuildPlugin = { name: string; setup: (build: any) => void };

const SELF = Symbol('alpo');

/**
 * The vite plugin's resolution for esbuild: each library this repository has linked (`alpo link`) is
 * resolved from its checkout, and from its `src` under `serve: source`. esbuild gives no dependable sign of a
 * production bundle, so subscriptions apply only when `subscriptions` says this one is for development.
 */
export function alpo(opts: { from?: string; subscriptions?: boolean } = {}): AlpoEsbuildPlugin {
  return {
    name: 'alpo',
    setup(build: Build) {
      const root = findRoot(opts.from ?? build.initialOptions.absWorkingDir ?? process.cwd());
      if (!root) return;
      const set: ActiveSet = activeSet(root, { subscriptions: opts.subscriptions });
      if (!set.links.length) return;
      for (const note of set.notes) console.warn(`alpo: ${note}`);
      build.onResolve({ filter: /^[^./]/ }, async (args) => {
        if (args.pluginData === SELF) return undefined;
        const from = (resolveDir: string) => build.resolve(args.path, { kind: args.kind, resolveDir, pluginData: SELF });
        const a = linkFor(set.links, args.path);
        if (!a) {
          const r = wantsOwn(set, args.path, args.importer) ? await from(root) : undefined;
          return r && !r.errors.length ? { path: r.path } : undefined;
        }
        const source = a.sources?.find(args.path);
        if (source) return { path: source };
        const r = await from(a.checkout);
        return r.errors.length ? undefined : { path: served(a, r.path) };
      });
    },
  };
}

export default alpo;
