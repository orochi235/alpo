# Standing Subscriptions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A repository subscribes to a library once and develops against its local checkout until it unsubscribes, while production builds and CI use npm.

**Architecture:** `.alpo.json` gains a `subscribe` flag. A new `src/active.ts` works out every library in force, following each subscribed checkout's own subscriptions; the vite plugin, esbuild plugin, and generated tsconfig all read that one set. A new `src/source.ts` maps an import straight to a source file, without needing a build.

**Tech Stack:** TypeScript run by Node 24, vite 8, esbuild, semver, Node's test runner.

**Spec:** `docs/superpowers/specs/2026-12-18-standing-subscriptions-design.md`

## Global Constraints

- Subscriptions are for `via: vite` only. `file`, `edit`, and `work` links behave as they do now.
- A repository that does not subscribe sees no change, in development or in a build. `activeLinks(root)` with no options returns what it returns today.
- A subscription never applies in `vite build`, with `CI` set (to anything but empty, `0`, or `false`), or when the checkout is missing.
- `ALPO_<LIB>=npm` turns one library off for a run; `ALPO=npm` turns off every link and subscription.
- Source or `dist` is decided per library, never per export.
- No new dependencies. Docs, comments, and messages use the Oxford comma.
- Run only the test files a task names: `node --test test/<file>.test.ts`, plus `npm run typecheck`. The whole suite goes to the fleet with the `onto-test` skill, once, in Task 8.
- Commit messages follow the repository's style: a lowercase imperative sentence with no `feat:` prefix.

## Review Focus

- A fresh worktree with no `dist` at all: a subscribed app still loads the library from source (Task 4).
- An import matched by a wildcard export (`@weasel-js/ui/components/Badge`): served from source like any other (Task 2).
- A checkout whose `.alpo.json` is malformed, perhaps mid-edit: the dev server starts, says so, and skips that checkout's chain (Task 3).
- Ctrl-C during `alpo released`: the generated `paths` are still written back (Task 6).
- An import with a query (`@weasel-js/ui/style.css?inline`): keeps its query and comes from `dist` (Task 4).

---

### Task 1: Subscribe and unsubscribe

**Files:**
- Modify: `src/config.ts`, `src/join.ts`, `src/ops.ts`, `src/cli.ts`, `src/index.ts`
- Test: `test/subscribe.test.ts` (create)

**Interfaces:**
- Produces, in `config.ts`: `LibConfig.subscribe?: true`; `LibConfig.serve?: 'source' | 'dist'`; `Config.dist?: string[]`, the import specifiers this repository, as a library, always serves from `dist` (`"klieg/element/standalone"`). Specifiers rather than the spec's `./` form, because one checkout supplies many packages.
- Produces, in `ops.ts`: `subscribe(root: string, name: string): void`, `unsubscribe(root: string, name: string): boolean` (false if it was not subscribed). Both end in `syncTypes`.
- `joinLib`'s options gain `subscribe?: boolean`, and `serve` takes either value. Joining again keeps an existing `subscribe`.

- [ ] **Step 1: Write the failing tests**, using `library`, `repo`, `scratch`, and `stubTools` from `helpers.ts`
  - `subscribing records it in .alpo.json, and unsubscribing removes it`: `readConfig(app).libs.lib.subscribe` is `true`, then `undefined`; `.alpo.local.json` never exists; a second `unsubscribe` returns `false`.
  - `only a vite library can be subscribed to`: for a `file` library, `subscribe` and `joinLib(..., { subscribe: true })` both throw `/needs --via vite/`, and the config is unchanged.
  - `joining again keeps the subscription`.
- [ ] **Step 2: Run** `node --test test/subscribe.test.ts`. Expected: FAIL, no export `subscribe`.
- [ ] **Step 3: Implement** the functions, and in the CLI: `alpo subscribe <lib>` prints `subscribed to <lib>`; `alpo unsubscribe <lib>` prints `unsubscribed from <lib>` or `<lib> was not subscribed`; `alpo join <lib> --subscribe`; `--serve` takes `source` or `dist`. `alpo unlink` on a subscribed, unlinked library prints:
  `<lib> is subscribed, not linked: \`alpo unsubscribe <lib>\` ends that, and ALPO_<LIB>=npm turns it off for one run`
- [ ] **Step 4: Run** the test and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `let a repository subscribe to a library`

### Task 2: Find an import's source

**Files:**
- Create: `src/source.ts`
- Test: `test/source.test.ts` (create)

**Interfaces:**
- Consumes: `pathsIn`, `sharedTsconfig` (`tsconfigs.ts`), `typesConfigOf` (`typepaths.ts`), `sourceOf` (`links.ts`), `Config.dist`.
- Produces:

```ts
export interface Sources {
  /** The real path of the source file an import names, or undefined when it comes from `dist`. */
  find(spec: string): string | undefined;
  /** JavaScript exports with no source and no exemption. Any at all puts the library on `dist`. */
  missing: string[];
}
export function sourcesOf(checkout: string, packages: Map<string, string>): Sources;
/** Whether a package's newest file in `src` is newer than its newest in `dist`, or it has `src` and no `dist`. */
export function isStale(dir: string): boolean;
```

How `find` decides, in order:
1. A specifier in the checkout's `Config.dist` gives `undefined`.
2. The checkout's `paths` (`pathsIn(shared, typesConfigOf(checkout))`): the exact key, else the wildcard key with the longest prefix, `*` substituted. Accept a target only if it exists (trying the usual source extensions when it has none), is inside the checkout, is not in a `dist` directory, and is not a `.d.ts`.
3. The package's `exports` entry for the subpath, exact before longest wildcard, reading `import`, then `default`, and nested conditions. A string that is not JavaScript gives `undefined`; a `dist` path goes through `sourceOf`. With no `exports`, `main` stands for `.`.

`missing` walks every export, skipping `./package.json`, anything not JavaScript, and exempted specifiers. A wildcard export counts as having source when a `paths` key covers it or the directory before its `*` exists under `src`. A private package with no `exports` is skipped.

- [ ] **Step 1: Write the failing tests.** None of the fixtures has a `dist` directory.
  - `an export is found through the checkout's paths, then by the dist-to-src rule`: with `paths` sending `@lib/a/math` to `packages/a/src/shims/math.ts`, `find('@lib/a/math')` is that file's real path and `find('@lib/a')` is `packages/a/src/index.ts`.
  - `a wildcard export finds its source`: `"./components/*": "./dist/components/*/index.js"` sends `@lib/a/components/Badge` to `packages/a/src/components/Badge/index.tsx`.
  - `a stylesheet comes from dist and is not missing`: `find('@lib/a/style.css')` is `undefined`; `missing` is `[]`.
  - `an export with no source is missing unless the library exempts it`: `missing` is `['@lib/a/standalone']`, and `[]` once the checkout's `.alpo.json` is `{ "libs": {}, "dist": ["@lib/a/standalone"] }`.
  - `a paths target in dist is not source`.
  - `a package is stale when its source is newer than its build`: set times with `utimesSync`; check older, newer, and no `dist`.
- [ ] **Step 2: Run** `node --test test/source.test.ts`. Expected: FAIL, cannot find `src/source.ts`.
- [ ] **Step 3: Implement** `src/source.ts`.
- [ ] **Step 4: Run** the test and the typecheck. Expected: PASS.
- [ ] **Step 5: Check against the real checkouts** with a throwaway script in the scratchpad that prints `sourcesOf(...).missing` for `~/src/weasel`, `blits`, `blinken`, `windease`, and `klieg`. Expected: only klieg's `klieg/element/standalone`. Investigate anything else before going on.
- [ ] **Step 6: Commit** `map a library's imports to its source without a build`

### Task 3: The active set

**Files:**
- Create: `src/active.ts`, taking `ActiveLink`, `activeLinks`, `envKey`, and `peersOf` from `src/links.ts`, which re-exports them
- Modify: `src/links.ts`
- Test: `test/active.test.ts` (create)

**Interfaces:**
- Consumes: `sourcesOf`, `Sources`, `isStale` (Task 2).
- Produces:

```ts
export interface ActiveLink {
  lib: string; checkout: string; packages: Map<string, string>;
  reason?: string; sourceDirs?: string[];   // as now
  subscribed?: true;                        // in force through a subscription, its own or one down the chain
  sources?: Sources;                        // set when a subscribed library is served from source
}
export interface ActiveSet {
  links: ActiveLink[];
  /** The repository's own packages, by name, with their directories. */
  own: Map<string, string>;
  /** Lines for the dev server to print once. */
  notes: string[];
}
export interface ActiveOptions { env?: boolean; subscriptions?: boolean }   // default true, false
export function activeSet(root: string, opts?: ActiveOptions): ActiveSet;
export function activeLinks(root: string, opts?: ActiveOptions): ActiveLink[];   // activeSet(...).links
export const ciSet: () => boolean;
```

Rules, with `subscriptions: true`:
- Walk breadth first from the root's `vite` libraries that are subscribed or linked. Follow only subscribed ones, reading the served checkout's `.alpo.json` (the worktree's, for a link made `--from` one) and taking its `vite` libraries with `subscribe`. Relative `repo` paths are taken from the checkout that names them.
- Two entries are the same library when they share a name or a checkout's real path. The nearest wins the checkout, and the package globs are combined. If the checkouts differ, add the note `<lib>: using <checkout>, not <other>, which <by> names`.
- Never add a checkout reached down the chain that is the root's own repository: compare `git rev-parse --path-format=absolute --git-common-dir`. This does not apply to the root's direct subscriptions.
- A library with `serve: 'dist'`, or with anything in `missing`, gets no `sources`. The second adds the note `<lib> is served from dist: no source for <missing, comma separated>`.
- A missing checkout adds the note `<lib>: no checkout at <path>, using npm's copy` for a subscription, and throws, as now, for a link.
- `ciSet()` acts as `subscriptions: false`. `ALPO=npm`, with `env` on, returns no links at all. `ALPO_<LIB>=<path>` on a subscribed library changes only its checkout.
- `peersOf` leaves out every package any active link supplies, not just the declaring library's own. Without this, the generated `paths` would send a linked blits back to npm's.

- [ ] **Step 1: Write the failing tests**
  - `with no options, a subscription is not in force`: `activeLinks(app)` is `[]`.
  - `a subscription follows the chain`: app subscribes to `mid`, `mid` to `base`; the libraries are `['mid', 'base']`, each with `sources`.
  - `a link to an unsubscribed library brings no chain`.
  - `a loop ends, and the repository is never its own library`: `mid` and `base` take each other; from app, each appears once; from `mid`, only `base`; from a `git worktree` of `mid`, only `base`.
  - `the same checkout reached twice combines its packages, and a different one is reported`.
  - `a missing checkout is a note for a subscription and an error for a link`.
  - `CI and ALPO=npm turn subscriptions off`: `CI=false` does not; an explicit link survives `CI` but not `ALPO=npm`. Restore the environment in `finally`, and delete any ambient `CI` first so the suite passes in CI.
  - `a link on a subscribed library changes its checkout and still serves source`.
  - `a library with an export that has no source is served from dist whole`: `sources` is undefined and the note names the export.
  - `a malformed .alpo.json down the chain is a note, not a crash`.
  - `a linked library's peer that is itself linked is not a peer`.
- [ ] **Step 2: Run** `node --test test/active.test.ts`. Expected: FAIL, cannot find `src/active.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it with `test/vite.test.ts`, `test/esbuild.test.ts`, and `test/typepaths.test.ts`, and the typecheck. Expected: PASS, with no existing test edited.
- [ ] **Step 5: Commit** `follow a library's own subscriptions`

### Task 4: Serve subscriptions

**Files:**
- Modify: `src/vite.ts`, `src/esbuild.ts`
- Test: `test/vite.test.ts`, `test/esbuild.test.ts`

**Interfaces:**
- Consumes: `activeSet`, `isStale`.
- Produces: the esbuild plugin's options become `{ from?: string; subscriptions?: boolean }`, default false.

Behavior:
- The vite `config` hook takes `(user, env)` and passes `subscriptions: env.command === 'serve'`.
- `resolveId(source, importer)`: for a link with `sources`, split off any query, return `find(spec)` with the query put back, and fall through to today's resolution when it is undefined. The result needs no `dist`.
- An import of one of the set's `own` packages, from an importer whose real path is in an active checkout, resolves from the root's `package.json`.
- At startup, print each of `activeSet`'s notes, and for each subscribed library `alpo: <lib>'s build is older than its source, so tsc sees old types: <packages>`. When it is served from `dist`, say `so this serves an old build` instead.
- In `vite build`, each explicit link warns `alpo: this build takes <lib> from <checkout>, not npm`.
- The `dist` watch stays for every link with neither `sourceDirs` nor `sources`.

- [ ] **Step 1: Write the failing vite tests**
  - `a subscription serves source with no build, down the chain`: no `dist` anywhere; `@lib/a`, and `@base/x` imported from lib's source, both resolve to `src`.
  - `an import with a query keeps it`: `@lib/a/style.css?inline` resolves into `dist` and ends in `?inline`.
  - `a library that takes the app's own package gets the app's copy`.
  - `a production build ignores a subscription, and warns of a link`: run vite's `build` with `write: false` over an app whose installed `@lib/a` exports `'npm'` and whose checkout exports `'local'`; the output holds `npm` when subscribed, and `local`, with the warning, when linked.
  - `the dev server says when a subscribed library's build is stale`.
- [ ] **Step 2: Write the failing esbuild test** `a subscription applies only when asked for`: the bundle holds npm's copy by default and the source with `{ subscriptions: true }`.
- [ ] **Step 3: Run** both files. Expected: the new tests FAIL and the old ones pass.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** both files and the typecheck. Expected: PASS.
- [ ] **Step 6: Commit** `serve subscribed libraries in development`

### Task 5: Types

**Files:**
- Modify: `src/typepaths.ts`, `src/vite.ts`, `src/cli.ts`
- Test: `test/typepaths.test.ts`

**Interfaces:**
- Consumes: `activeSet`, `isStale`.
- Produces: `typePaths(root)` covers subscriptions, with `env: false`. `clearTypePaths(root: string): string | undefined` writes `{}` to the same file `writeTypePaths` writes. `staleTypes(root: string): string[]` names the stale packages of active libraries.

- [ ] **Step 1: Write the failing tests**
  - `tsc sees a subscribed library's types, and its chain's`: a subscribed version of the file's first test; also, `@base/x` maps into base's checkout even though `@lib/a` declares it a peer.
  - `CI writes no subscription into the generated config`.
  - `a server started under ALPO=npm or ALPO_<LIB> leaves the generated config alone`: create one under each; the file's text is unchanged.
- [ ] **Step 2: Run** `node --test test/typepaths.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** In the vite plugin, skip `writeTypePaths` when `ALPO` or any configured library's `ALPO_<LIB>` is set. `alpo types` rewrites the file, then prints `<package>: types are older than its source` for each stale package, or `types are current`.
- [ ] **Step 4: Run** it, `test/vite.test.ts`, and the typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `give tsc a subscribed library's types`

### Task 6: Run against npm, and bump against the release

**Files:**
- Create: `src/released.ts`
- Modify: `src/ops.ts`, `src/cli.ts`
- Test: `test/released.test.ts` (create)

**Interfaces:**
- Consumes: `clearTypePaths`, `writeTypePaths` (Task 5).
- Produces: `withReleased<T>(root: string, fn: () => Promise<T>): Promise<T>` clears the `paths`, sets `process.env.ALPO` to `npm`, and puts both back in `finally`. `runReleased(root: string, command: string[]): Promise<number>` spawns the command with inherited stdio, forwards SIGINT and SIGTERM to it, and resolves to its exit code, or 128 plus the signal's number.

- [ ] **Step 1: Write the failing tests**
  - `bump typechecks against the release, not the checkout`: link a `vite` library with alpo's tsconfig installed as in `typepaths.test.ts`; a stub `npm` reads that file when called with `run typecheck`. It must be `{}` then. This confirms the bug the spec suspects: before the fix it holds the checkout's `paths`. If it does not, stop and report that.
  - `a failed bump writes the paths back`.
  - `alpo released empties the paths for the command and restores them after`: the child writes out the file's text and `process.env.ALPO`; then exit code 3 passes through with the `paths` restored.
  - `interrupting alpo released restores the paths`: spawn the CLI with a child that sleeps, send SIGINT once the child has printed `ready`; the file is restored and the exit code is 130.
- [ ] **Step 2: Run** `node --test test/released.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `ops.bump` wraps the platform's bump in `withReleased` when `lib.via === 'vite'`. Add `alpo released -- <command>` to the CLI.
- [ ] **Step 4: Run** it, `test/alpo.test.ts`, and the typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `check a bump against the release, and add alpo released`

### Task 7: Sweep, ls, and check

**Files:**
- Modify: `src/ops.ts`, `src/sweep.ts`, `src/report.ts`
- Test: `test/sweep.test.ts`, `test/report.test.ts`

**Interfaces:**
- Consumes: `withReleased`, and `pinState` (`pins.ts`).
- Produces:
  - `bumpTogether(root: string, names: string[], opts?: { exact?: boolean }, tools?: Tools): Promise<BumpResult>` calls the node platform's `bump` once with the libraries' `packages` merged into one `LibConfig`, then drops any links among `names`. Vite libraries only.
  - `Status.subscribed?: true`, and `Status.unreleased?: { commits: number; dirty: boolean }`: distinct commits touching the pinned packages' directories since each one's locked version's tag, and whether those directories have uncommitted changes. Left out when a tag or lockfile version is missing.

- [ ] **Step 1: Write the failing sweep tests**
  - `sweep moves a repository's subscribed libraries in one commit and keeps the subscriptions`: two libraries behind; exactly one `npm install`, one typecheck, and one new commit; both still subscribed.
  - `a failed sweep puts every library back`: typecheck fails; the manifests are as before and there is no commit.
  - `sweep skips a subscribed library linked to unreleased commits, and says so`: logs `<repo> <lib>: skipped: linked to commits no release has yet`; the pin and link stay, and the repository's other subscribed library still moves.
  - `a covered link on a subscribed library is bumped and dropped`.
  - `check names a subscribed library whose pins are behind`: `alpo: <repo> subscribes to <lib> and is behind <version>: run \`alpo bump <lib>\``.
- [ ] **Step 2: Write the failing report tests**: the link column reads `subscribed`, or `linked: <reason> (subscribed)`. The state adds `; 4 commits past 1.0.0`, `; uncommitted edits`, both, or neither, singular for one commit.
- [ ] **Step 3: Run** both files. Expected: the new tests FAIL.
- [ ] **Step 4: Implement.** Libraries without a subscription keep today's path through `sweep`. `sweep <lib>` still moves only that one.
- [ ] **Step 5: Run** both files and the typecheck. Expected: PASS.
- [ ] **Step 6: Commit** `sweep subscribed libraries together`

### Task 8: `alpo active`, and the documentation

**Files:**
- Modify: `src/cli.ts`, `src/index.ts` (export `activeSet`, `ActiveSet`, and `withReleased`), `README.md`, `docs/TODO.md`
- Test: `test/active.test.ts`

- [ ] **Step 1: Write the failing test** `alpo active --json prints the set`: an array of `{ lib, checkout, packages, subscribed, serves }`, with `packages` an object of name to directory and `serves` `'source'` or `'dist'`, chain included.
- [ ] **Step 2: Run** `node --test test/active.test.ts`. Expected: FAIL, unknown command.
- [ ] **Step 3: Implement.** Without `--json`, print one line per library: `<lib>  <serves>  <checkout>`.
- [ ] **Step 4: Document** in the README: subscribing, the table of where a subscription applies, the chain, the top-level `dist` exemption, `alpo released`, `alpo types`, and `alpo active`. Give the costs from the spec. In `docs/TODO.md`, add that `file`, SwiftPM, and Go libraries cannot be subscribed to yet.
- [ ] **Step 5: Run the whole suite on the fleet** with the `onto-test` skill, and `npm run typecheck` here. Expected: PASS, apart from the studio-only restart failure already in `docs/TODO.md`; rerun that file here if it appears.
- [ ] **Step 6: Commit** `document subscriptions`

### Task 9: Move the first repositories over

Publishing and pushing need Mike's go-ahead when this task is reached. Do not infer it from approval of the plan.

**Files:**
- Modify, in alpo: `package.json` (version 0.5.0)
- Modify, in `~/src/klieg`, `~/src/weasel`, and `~/src/blits`: `.alpo.json`, `package.json`, the lockfile, and `.onto/tests`

- [ ] **Step 1: Try it before releasing.** Pack alpo with `npm pack` and install the tarball in scratch clones of the three, subscribed klieg to weasel, weasel to blits, and blits to weasel. Start klieg's lab with `emilia up`. Expected: the log names weasel and blits as served from source, the page loads without console errors, and an edit to a weasel source file appears without a build. Stop the server afterward.
- [ ] **Step 2: Ask Mike** to approve releasing 0.5.0, then follow the README's release steps, the Homebrew formula included.
- [ ] **Step 3: In each repository,** install 0.5.0 and subscribe as above. Add `less` to klieg's devDependencies, for labkit's styles. Before blits subscribes, move the `paths` its playground's tsconfig sets into the shared config: alpo's generated file replaces them while anything is in force. Add `"dist": ["klieg/element/standalone"]` to klieg's `.alpo.json`. Change each `.onto/tests` `run:` line to start with `node_modules/.bin/alpo released -- `.
- [ ] **Step 4: Wrap local publishing.** Where a repository is published from this Mac rather than CI, run its publishing build through `alpo released --`.
- [ ] **Step 5: Verify** each with its typecheck here and its suite on the fleet, then commit there with `subscribe to <lib>`.
- [ ] **Step 6: File the rest** in `docs/TODO.md`: the other registered repositories, windease for weasel, and dd, klieg, and segmento's leftover links. Note in onto's P1 that `alpo active --json` now gives it the set.
