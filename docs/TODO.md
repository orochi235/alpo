# TODO

- **Only `via: vite` libraries can be subscribed to.** A `file`, SwiftPM, or Go library still has to be linked and
  unlinked. Go's `go.work` and SwiftPM's `edit` already persist, so a subscription there would mostly mean `bump`
  putting the link back.
- **`alpo released` drops any descriptor past stderr.** onto's vitest reporter writes to fd 3, which Node marks
  close-on-exec at startup, so a suite run as `alpo released -- vitest` loses its progress bar (checked on 2026-12-18:
  the write fails with ENXIO). The `.onto/tests` files of klieg, weasel, and blits start `run:` with `env ALPO=npm`
  instead, which is enough for vitest but leaves tsc's generated paths alone.
- **A subscribed library's stylesheet falls back to npm's copy without a word when its package has no build.** Only JavaScript
  exports are found in source, so `@weasel-js/ui/style.css` from an unbuilt weasel worktree came from blits' own npm
  install, and labkit's `.less`, which imports `@weasel-js/theme/numeric.module.css`, failed to compile (2026-12-18). The spec says
  a new worktree needs no build. The dev server should at least name the package to build.
- **x-xstitch can't subscribe to blits yet.** Its checkout is 3.0 and x-xstitch pins 1.8.2, but it also takes
  labkit, and no released weasel peers blits 3 (2.1.0 wants ^1.7 or ^1.11). It waits for a weasel release built on
  `upstream-majors` (2026-12-23).
- **`alpo bump` always typechecks on this Mac and writes its own commit message.** It runs `npm run typecheck` as
  its own child, which is suite-sized in most repos and has no way to go to the fleet or be skipped, and its commit
  has no room for trailers, so each one was amended (2026-12-23).
- **`alpo bump` fails where npm won't move nested copies.** fiddy's lab held `node_modules/@weasel-js/*` 2.0.0 entries
  under labkit, and npm answered the move to 2.1.0 with ERESOLVE; dropping those lockfile entries let it install.
  klieg's bump failed because weasel 2.1.0 peers blits ^1.11 and klieg pinned 1.6.0 itself: bump could name the
  sibling pin to move. A major bump also says nothing when another dependency still takes the old major as a plain
  dependency, which leaves two copies (astv's windease 3 beside weasel 2.1's ^2.5) (2026-12-23).
- **Repos on `file:../alpo` share one generated tsconfig.** dd and x-helm install alpo as a link to `~/src/alpo`, so
  `alpo types` writes their `paths`, absolute and into their own `node_modules`, to `~/src/alpo/dist/tsconfig.json`,
  and the last to run wins (2026-12-23).
- **A fleet typecheck never sees a subscription.** alpo looks for a library only at `.alpo.json`'s `repo`
  (`~/src/<lib>`), onto sends no subscribed checkout, and a node with `with: ../<lib>` has it beside the repo, so the
  generated file is `{}` and tsc checks npm's release (dd, x-helm, 2026-12-23).
- **Separate vitest configs get no plugin.** `join` wires `vite.config.*` only, so blinken's and dd's
  `vitest.config.ts` never load `alpo()`, and the README's "vitest: yes" does not hold for them (2026-12-23).
- **Links and subscriptions report each other badly.** `alpo active --json` doesn't show a link on a subscribed
  library, so which one serves it is hidden; the vite plugin says "not deduping windease while linked" of a library
  that is only subscribed; `activeLinks()` leaves subscriptions out unless asked (`{ subscriptions: true }`), which
  the README doesn't say, so a Node loader like astv's `scripts/linked.mjs` quietly fell back to npm (2026-12-23).
- **`alpo unlink` on a branch unlinks every branch.** `.alpo.local.json` belongs to the checkout, so unlinking astv's
  blits on `subscribe-libs` took the link off `main` too, without a word (2026-12-23).
- **Peer dedupe can split a library.** blinken's own `@msb235/blits*` paths point at `../blits/src`; the generated
  file swapped `@msb235/blits`, `/gpu`, and `/show` for npm's copies as peers but left `@msb235/blits-panel` on the
  checkout (2026-12-23).
- **Smaller:** `alpo types` prints one "types are older than its source" line per package (65 for weasel) where the
  dev server prints one; `alpo subscribe` re-flows one-line `packages` arrays in `.alpo.json`; and `env ALPO=npm`
  reaches only the first command of a chained `.onto/tests` `run:` line, which iconfab needed `sh -c` for (2026-12-23).
- **Move brent and colm onto alpo.** Both take perch as `.package(path: "../perch")`, and colm takes brent the
  same way; `alpo join perch` then `alpo bump perch` moves perch onto 2.6.0, which carries PerchKit (checked
  on a scratch app, 2026-11-25). brent has no release tags yet, so colm's link to it has nothing to bump to.
- **Move blinken's blits link and brick-icons' `PEZLIE` onto alpo.** Both
  serve a sibling checkout's source, which `join --serve source` and `@msb235/alpo/esbuild` cover; npm's
  0.4.3 carries both. blinken: `alpo join blits --serve source --packages`
  naming blits' five packages (`@msb235/*` would also match alpo), then delete `blits.config.ts` and its uses in
  both vite configs, `vitest.config.ts`, `site/astro.config.ts`, `scripts/bundle.mjs`, and
  `test/program.test.ts`, plus the `../blits` paths in `tsconfig.json`; `prepack`'s `BLITS=npm` becomes
  `ALPO_BLITS=npm`. brick-icons also had uncommitted edits to `lab/vite.config.ts` (2026-11-21). Found on 2026-12-15: blinken pins
  `@msb235/alpo` 0.1.0, so it moves to 0.4.3 first; `site/tsconfig.json` extends `astro/tsconfigs/strict`, not the
  root config, and sets its own `paths`, so alpo's one generated paths file can't reach it (the nested-tsconfig
  gap `join` only warns about); `test/program.test.ts` imports blits' `dist/gpu/shader-patch` by file path, which no
  link redirects; and `scripts/bench.mjs` records `../blits`' commit whether or not it is linked.
  iconfab, fiddy, astv, collego, klieg, and blinken's weasel link are on alpo. flatly and lbx-editor take
  everything from npm and have no linking code to replace. brainhouse's `file:../../icehouse` is not alpo's
  case: icehouse is unpublished, so no release will ever carry it.
- **The vite restart test fails on some fleet nodes.** "the dev server restarts when a link changes and
  reloads once a checkout's dist settles" saw no `full-reload` within 3000 ms there ("saw []") in three of four runs
  on 2026-12-15, `c0e669a` included, and passes on this Mac. The recursive watch on the checkout never fires for the `dist` writes on that
  node; on teitou, on 2026-12-18, it failed four times of four on `main` and on the subscriptions branch alike, once for want
  of the restart instead. Whether that's the node's tmpdir, FSEvents, or the 1500 ms quiet window under load is unknown.
