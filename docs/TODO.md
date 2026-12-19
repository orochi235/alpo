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
- **Subscribe the other registered repositories:** astv, blinken, collego, dd, fiddy, iconfab, segmento, skulkr's
  dashboard, x-helm, and x-xstitch. Each needs alpo 0.5.0 installed first, and `less` if it takes labkit. weasel
  should subscribe to windease as well as blits.
- **dd, klieg, and segmento still hold links that a release covers** (`alpo ls`, 2026-12-18): dd's blinken by 0.3.0, klieg's and
  segmento's weasel by 2.1.0. `alpo bump` in each moves the pin and ends the link.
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
