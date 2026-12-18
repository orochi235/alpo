# Standing subscriptions

## Intent

Mike's projects are interdependent and tend to be released in batches. Between batches, a project should run
against its libraries' local checkouts as a matter of course. Today that takes `alpo link` before and `alpo
unlink` or `bump` after, per library and per repository, and the switch gets left on: on 2026-12-18 dd, klieg,
and segmento were still linked for commits whose release tags already existed.

## Goals

- A repository subscribes to a library once. Development then uses the checkout until it unsubscribes.
- A subscription follows the chain: klieg on local weasel also gets weasel's local blits.
- A library edit reaches a running app without a library build, where the library can be served from source.
- A production build uses the released packages.
- After a batch release, one command moves every subscribed repository's pins, and subscriptions stay on.

Non-goals: detecting that a library is "in flux" (local is the normal state, so nothing has to switch);
publishing the libraries, or ordering their releases; building libraries automatically; `file`, SwiftPM, and Go
links, which keep working as they do now and can gain subscriptions later.

It has failed if unreleased code reaches a production bundle unannounced, if an app ends up with two copies of one
library, or if a repository without the checkouts stops working.

## Approaches

1. **Standing subscription.** A committed setting; development always uses the checkout. An app can come to
   depend on unreleased code, so that has to be visible. **Mike picked this**, on the understanding that subscribing
   per repository and library gives him the second approach's effect where he wants it.
2. **Automatic switching**: local while the library has unreleased changes, npm otherwise. Closest to what ships,
   but what runs changes underneath the app, for little gain when something is nearly always unreleased.
3. **One npm workspace over `~/src`.** Native linking, but one install and lockfile for every repository, and
   nothing for Swift and Go.

## Design

Everything below is the author's proposal unless marked as Mike's.

### Subscribing

`alpo subscribe <lib>` and `alpo unsubscribe <lib>` set and remove `"subscribe": true` on the library in
`.alpo.json`; `alpo join <lib> --subscribe` does both steps. It is refused for a `via` other than `vite`. The
setting is committed, because it describes how the project is developed, not one checkout's state.

An explicit link still works and wins over a subscription to the same library: `link --from <worktree>` is how a
subscribed repository points at a branch. Ending it returns to the subscription. `unlink` on a library that is
subscribed but not linked changes nothing and says so, naming `unsubscribe` and `ALPO_<LIB>=npm`.

### When a subscription applies

| Where | Subscription | Explicit link |
|---|---|---|
| vite dev server, vitest | yes | yes, as now |
| `vite build` | no | yes, as now, with a warning |
| esbuild plugin | only with `alpo({ subscriptions: true })` | yes, as now |
| tsc | yes | yes, as now |
| `CI` set, or the checkout is missing | no | as now |

esbuild gives a plugin no dependable sign of development or production, so the caller says. `ALPO_<LIB>=npm` turns
one library off for a run, and a new `ALPO=npm` turns off every link and subscription. Neither reaches tsc, which
reads a file rather than the environment, and a server started under either leaves that file alone; with `CI` set,
the file is written without subscriptions.

`alpo released -- <command>` is the form that does reach tsc: it empties the generated `paths`, runs the command
under `ALPO=npm`, and writes them back, on failure too. A library's publishing build needs it (blits builds with
`tsc -b`, and its declarations must not be generated against unreleased types), and `bump` uses the same mechanism. A missing checkout for a
subscription is one log line; for an explicit link it stays an error.

### Following the chain

The active set starts with the repository's own subscriptions, and any links. For each subscribed library, alpo reads that
checkout's committed `.alpo.json` and adds its `vite` subscriptions, and so on. It does not read the checkout's
`.alpo.local.json`: a link made there is that checkout's business.

- A link to a library the repository does not subscribe to brings in no chain, in development or in a build, so
  links behave exactly as they do now. `vite build` follows no chain at all.
- Each library appears once. The nearest to the repository wins; a different checkout for it further down is
  reported. This also ends loops (weasel and blits take each other).
- A checkout that is the repository itself is never added, and "itself" includes another worktree of the same git
  repository. Otherwise, work in a weasel worktree would pull in the main weasel checkout through blits. An import
  of one of the repository's own packages from a library in the set resolves to the repository's copy.
- Peer dependencies of everything in the set are deduped to the app's copy, as they are for links.

### Source and `dist`

A subscription serves source. The choice is made per library, never per export: some modules from source and
others from a bundled `dist` would load the same module twice, and weasel keeps registries in module state.

To find an export's source, alpo tries the checkout's shared tsconfig `paths`, then today's
`dist/<path>.js` to `src/<path>` rule. weasel needs the first: the rule misses 20 of its 180 JavaScript exports
(`@weasel-js/core/math`, for one), and its `tsconfig.base.json` already carries a generated map of them. An export
that is not JavaScript, such as `@weasel-js/ui/style.css`, comes from `dist` either way.

A library's files may import through path aliases of its own (weasel's `core/*`), so an import from a checkout served
from source is also looked up in that checkout's `paths`. Vite finds a CSS preprocessor only from the app, so an app
taking labkit's `.less` files needs `less` installed. Both came out of the trial on 2026-12-18.

If any JavaScript export of a package the repository takes has no source, the whole library is served from `dist`,
and the dev server names the exports responsible. A library can exempt a
self-contained bundle by listing the export under a top-level `"dist"` in its own `.alpo.json`; klieg needs that
for `./element/standalone`, which has no source file of its own. `"serve": "dist"` chooses that outright. For anything served from
`dist`, the dev server warns when the package's source is newer than its build.

A link, or `ALPO_<LIB>=<path>`, on a subscribed library changes only which checkout is served: it is still served
from source, so a new worktree needs no build to run. Other links keep today's `serve` behavior, so nothing changes for a repository that does not subscribe.

### Types

Types keep coming from the checkout's `dist`. Pointing tsc at source would check the library's `.ts` files under
the app's compiler options, which `skipLibCheck` does not prevent, and a composite project such as klieg's rejects
files outside its own list. So a new library API runs at once, but tsc sees it only after the library is
built. `alpo types` reports packages whose declarations are older than their source, and the dev server says so once
at startup.

`alpo subscribe`, `unsubscribe`, and each dev-server start rewrite the generated `paths`, as links do.

### Releases

- `alpo sweep` also bumps each subscribed repository whose pins are behind npm's latest. The subscription stays.
- A sweep moves all of a repository's subscribed libraries that are behind together: one install, one typecheck,
  one commit, and one rollback. They depend on each other, so weasel moved without blits can fail where the
  pair works.
- A subscribed library that is also linked, for commits no release has yet, is skipped by the sweep and reported.
  Once covered, it is bumped and the link dropped, as now.
- `bump` must check against the release. From reading the code, it does not now: it runs the repository's
  typecheck while the generated `paths` still point at the checkout. It will do both with the
  `paths` emptied, as `alpo released` does. Confirm with a failing test first.
- `alpo ls` shows `subscribed`, with the number of commits to the taken packages since the version the lockfile
  installs, and whether they have uncommitted edits. This says unreleased code is in use, not that the app needs
  it; only a check against npm can say that.
- `alpo check` reports a subscribed repository whose pins are behind.

### Fleet runs

`onto test` does not carry alpo's libraries to the node (the P1 at the top of onto's `docs/TODO.md`). A subscribed
repository tested there would get npm's copy, or whatever old checkout sits at `~/src/<lib>` on that node. alpo's
part is `alpo active --json`: the resolved set, chain included, with each library's checkout and packages. onto's
part, sending those checkouts and using them, is separate work in onto. Until it lands, a fleet run
of a subscribed repository goes through `alpo released`, so it tests the released libraries and never a stale checkout.

### Known costs

- A library broken mid-edit breaks every subscribed app until it is fixed; `ALPO_<LIB>=npm` is the way around it.
- Subscribers get whatever branch the library's main checkout has checked out.
- A subscribed repository pushed between batches can fail CI, because CI has only the released library.
- Programs run by plain Node, outside vite, vitest, and esbuild, still get npm's copy.

## Moving the repositories over

The plugin runs from each repository's installed alpo, and older versions ignore the new setting, so each needs
the release that carries this. Start with klieg, weasel, and blits, which exercise the chain and the loop, then
the rest.

## Testing

The existing scratch-repository tests cover resolution. New cases: the chain, a loop, a worktree of the
repository, a missing checkout, `CI`, `vite build` ignoring a subscription, a library falling back to `dist`
whole, source found through `paths`, sweep keeping the subscription and moving
libraries together, and bump typechecking against npm.

## Left to the builder

Module boundaries, message wording, and caching of the chain and source map.
