# alpo

*If anyone asks, alpo stands for alpha-linking package orchestrator.*

When a project needs an unreleased change in one of your libraries, alpo serves that library from its local
checkout, records which commits the project is waiting on, and moves the project's pins once a release contains
them. Projects developed together can subscribe instead: development always uses the checkout, and what ships uses
npm. It replaces the per-repo `WEASEL=` / `BLITS=` / `file:` arrangements, which each repo did its own way and
none of which knew when to stop.

## Install

```sh
brew install orochi235/tap/alpo     # the CLI
npm install -D @msb235/alpo          # in a repo that serves a linked library through vite
```

## In a consumer

```sh
alpo join weasel                        # once: writes .alpo.json, registers the repo
alpo link weasel --for "F2 Glass lens"  # serve ~/src/weasel; waits on its current HEAD
alpo unlink weasel                      # back to npm
alpo bump weasel [1.20.0] [--exact]     # move pins, npm install, typecheck, commit the package files

alpo subscribe weasel                   # or take it from ~/src/weasel in development, always
alpo unsubscribe weasel
```

`join` takes the packages the checkout publishes (for a `vite` link, its private ones when it publishes none), as
`@scope/*` when they share a scope that holds nothing else the repo takes, alpo included; `~/src/<lib>` as the
checkout; and `vite` when the repo depends on vite (`file` otherwise). `--packages`, `--repo` and `--via` override
each.
`bump` leaves a range alone when it already admits the target and the lockfile installs it, which is exactly when
`ls` calls it current; anything else, and everything under `--exact`, is pinned exactly. `link --needs <rev>`
(repeatable) names the commits being waited on when `HEAD` is not the right answer. A relative `--repo` is taken
from the repository root. For an npm library, `link` names every peer range a linked package declares that the
app's copy falls outside, a linked peer counting at its checkout's version; the vite plugin warns of the same at
each dev-server start.

| File | Tracked | Holds |
|---|---|---|
| `.alpo.json` | yes | which libraries the repo takes: package globs, checkout, `via`, and whether it subscribes |
| `.alpo.local.json` | no (`join` ignores it) | what this checkout is linked to now, why, and the commits it needs |
| `~/.alpo/registry.json` | — | every repo that has joined something |
| `~/.alpo/cache.json` | — | npm `latest` per package and each checkout's last tag fetch, an hour each; one entry per package |

### `via: vite`

Nothing in the manifests changes when you link. `join` loads the plugin in every `vite.config.*` in the repo and
adds `@msb235/alpo` to the devDependencies of the nearest manifest at or above it; a config built in a function gets the wiring line printed
instead, to add by hand. With the plugin loaded, a linked library's imports resolve from its checkout's
root, so the checkout's own workspace links answer them and each package's `exports` apply. Its packages are kept
out of prebundling, their peer dependencies are deduped to the app's copy (and the app's own `resolve.dedupe` loses any linked package, which it would otherwise take from npm), the checkout joins `server.fs.allow`, the page reloads when a `dist` is rewritten, and the
server restarts itself when you link or unlink. A running server follows its library: an export or a tsconfig path the
checkout gains is served without a restart, and a package it gains restarts the server when something first imports it.

```ts
import { alpo } from '@msb235/alpo/vite';
export default defineConfig({ plugins: [alpo()] });
```

It serves the checkout's **built** `dist`, so a library change needs a library build first, and the page reloads
once the build settles. `join --serve source` (`"serve": "source"` in `.alpo.json`) serves `src` instead: each
import resolves through the package's `exports` as usual, then `dist/<path>.js` becomes `src/<path>.ts` (or
`.tsx`, `.js`, …) where that file exists, so edits arrive by hot module replacement with no build. It suits a
library whose build only compiles TypeScript; types still come from `dist`. For one run,
`ALPO_WEASEL=npm` turns a link off and `ALPO_WEASEL=<path>` serves another checkout (a worktree, say).

tsc sees a vite link too. `join` puts `@msb235/alpo/tsconfig.json` last in the `extends` of
`tsconfig.base.json` (or `tsconfig.json`), and `link`, `unlink`, `bump` and each dev-server start fill that
file with `paths`: every export of each linked package to its declarations in the checkout, and each of their
peer dependencies to the app's own copy, which tsc would otherwise take from the checkout's `node_modules` as a
second, incompatible type. tsc takes `paths` whole from the last config that sets them rather than merging, so
while something is linked the file also carries the `paths` that config gets from the rest of its `extends`,
made absolute, with a link's entry winning on the same key; with nothing linked it is `{}`. Edit your own
`paths` while linked and they reach tsc at the next `link` or dev-server start. A tsconfig that sets `paths` in
its own `compilerOptions` beats everything it extends, alpo's file included: `join` names each one, and their
`paths` belong in a config it extends before alpo's:

```jsonc
// tsconfig.json
{ "extends": ["./tsconfig.paths.json", "@msb235/alpo/tsconfig.json"] }
```
`link --from <path>` serves another checkout (a worktree, say) until unlinked, for tsc and vite alike; an
`ALPO_<LIB>` override lasts one run, which tsc cannot see.

An esbuild build beside the dev server (a script bundling a player or a worker, say) takes the same links
with `import { alpo } from '@msb235/alpo/esbuild'` in its `plugins`. Outside any bundler, `activeLinks(root)`
from `@msb235/alpo` says which libraries are linked, from which checkout, and whether as source.

### Subscriptions

`alpo subscribe <lib>` (or `join --subscribe`) suits projects that are developed together and released in batches.
There is nothing to turn on before a change or off after a release. It is for `via: vite` libraries.

| Where | Subscription | Link |
|---|---|---|
| vite dev server, vitest | yes | yes |
| `vite build` | no | yes, with a warning |
| esbuild plugin | with `alpo({ subscriptions: true })` | yes |
| tsc | yes | yes |
| `CI` set, or no checkout there | no | yes; a missing checkout is an error |

- **It follows the chain.** Each subscribed checkout's own `.alpo.json` is read for the libraries it subscribes to, and
  so on. The nearest to the repository wins, loops end, and the repository is never its own library, from any of its
  worktrees. `alpo active [--json]` prints the result.
- **It serves source**, so an edit shows with no build. Source is found through the library's shared tsconfig
  `paths`, then by `dist/<path>.js` to `src/<path>`, and the library's files can use its own path aliases. Vite
  looks for a CSS preprocessor only in the app, so one taking a library with `.less` files (weasel's labkit) needs
  `less` as a devDependency. If any JavaScript export has no source, the whole library is
  served from `dist`, since a mix would load some modules twice; `"serve": "dist"` asks for that. A library lists an
  export that is meant to be a bundle under a top-level `dist` in its own `.alpo.json`:
  `"dist": ["klieg/element/standalone"]`.
- **Stylesheets come from `dist`** too, and from npm's copy where the checkout has none. The dev server names each
  package to build for one at startup.
- **Types come from `dist`**, so a new API runs at once but reaches tsc when the library is built. `alpo types` names
  the packages whose build is old, as the dev server does at startup. It also points tsc at the checkouts again after
  an `npm install` that reinstalled alpo.
- **A link still wins.** `link --from <worktree>` points a subscribed repository at a branch, served from source too.
  `ALPO_WEASEL=npm` turns one library off for a run, and `ALPO=npm` turns off everything.

`alpo released -- <command>` runs a command against what npm installed, types included. Use it for a library's
publishing build, which would otherwise write declarations against unreleased types. The command gets the
descriptors `alpo` was started with, counting up from 3, so a reporter that writes to fd 3 still can.

What it costs: a library broken mid-edit breaks every subscriber until it is fixed; subscribers get whatever
branch the checkout is on; a subscriber pushed between releases can fail CI, which has only the released library;
and programs run by plain Node still get npm's copy.

### `via: file`

For consumers outside vite. `link` rewrites each dependency the library supplies to `file:<checkout package>`
and runs `npm install`; `unlink` and `bump` put the saved specs back. While linked, the manifests are modified
in the working tree and must not be committed.

### SwiftPM (`via: edit`) and Go (`via: work`)

`join` works out what kind of package the repository and the checkout are, and takes the library the way
that package manager links natively; neither changes a manifest.

| | SwiftPM | Go |
|---|---|---|
| packages | the checkout's identity: `perch` | its module paths: `github.com/orochi235/perch/v2` |
| `link` | `swift package edit <id> --path <checkout>` | a `go.work` using each of the repository's modules and the checkout, or `go work use` on the one already there |
| `unlink` | `swift package unedit <id>` | deletes the `go.work` alpo made, or `go work edit -dropuse` |
| latest | the checkout's newest stable `v1.2.3` or `1.2.3` tag | its newest stable `v1.2.3` tag of the major the module path names (`sub/v1.2.3` for a nested module) |
| `bump` | rewrites the requirement in `Package.swift`, `swift package update`, `swift build` | `go get <module>@<version>` and `go build` in each module requiring it, with `GOWORK=off` |
| commits | `Package.swift`, and `Package.resolved` when it is tracked | each module's `go.mod` and `go.sum` |
| ignores | `Packages/`, where `edit` leaves its symlink | `go.work` and `go.work.sum`, unless the repository tracks a `go.work` |

A Swift `path:` dependency on the library shows as `unpinned`; `link` refuses it, and `bump` turns it into a
`url:` dependency on the checkout's origin (GitHub's over https) at the release. A requirement keeps its shape
when it moves: `from:` stays `from:`, `exact:` stays `exact:`, `.upToNextMinor` stays itself. A Go module a
`replace` directive points elsewhere shows as `unpinned` too, and `bump` drops the `replace` before its `go get`.
Xcode resolves packages on its own and does not see `swift package edit`.

## After a release

```sh
alpo ls          # every registered repo: pin, link, and whether the latest release covers it
alpo ls --deps   # the same, one row per package in each manifest
alpo sweep       # bump and unlink every repo whose link the latest release now covers, and bump subscribers
alpo check       # this repo only, one line per covered link or outdated subscription: for a SessionStart hook
```

`sweep` moves all of a repository's subscribed libraries that are behind in one commit, or puts them all back if
the install or typecheck fails. The subscriptions stay. One that is also linked, to commits no release has yet, is
skipped. For a subscription, `ls` counts the commits and edits its checkout has beyond the installed release. A
`vite` library's `bump` typechecks against the release, with the checkouts' types out of the way.

A link is covered when npm's `latest` for its packages has a tag in the checkout (`<name>@<version>`,
`v<version>` or `<version>`; tags are fetched, since a release made in CI only leaves them on the remote) that
contains every commit the link needs, for every package the repo pins. `ls` warns when a needed commit is not on
the remote's default branch: unpushed, or squashed away, in which case `link --needs` should name its replacement. `bump` refuses a repo whose package files have uncommitted changes, and a
failed install or typecheck puts the package files back and keeps the link. Its commit holds only the manifests
and the lockfile, so other work in the tree is left alone.

## Developing

`npm test` runs the suite on Node's own test runner; `npm run build` writes `dist`, which the CLI
(`node dist/cli.js` from a checkout) and the vite plugin both run from. The suite stubs `npm`, `swift` and
`go`; `scripts/e2e-swift.sh` and `scripts/e2e-go.sh`, run from the repository root, drive the real toolchains
against perch from GitHub in a temporary directory.

To release, bump `version` in `package.json`, commit, and push a `v<version>` tag: `release.yml` typechecks,
tests and publishes through npm trusted publishing (`npm trust list @msb235/alpo` shows the link), with no
token or one-time password. Then point `orochi235/homebrew-tap`'s `Formula/alpo.rb` at the new tarball.
