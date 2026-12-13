# TODO

- **`link` should check the checkout's peer dependencies against the app's installs.** Linking skulkr's dashboard
  to weasel `main` (2026-12-11) passed silently, though weasel's animator needs `@msb235/blits` ^1.11.0 and the
  app had 1.8.2; the page then failed at load on a missing `LAYER` export. `link`, and each dev-server start
  while linked, should name every peer range the app's installed version falls outside.
- **Move brent and colm onto alpo.** Both take perch as `.package(path: "../perch")`, and colm takes brent the
  same way; `alpo join perch` then `alpo bump perch` moves perch onto 2.6.0, which carries PerchKit (checked
  on a scratch app, 2026-11-25). brent has no release tags yet, so colm's link to it has nothing to bump to.
- **Go: `replace` directives and nested modules.** `pins` reads only the root `go.mod`'s `require`s, so a
  consumer already pointing at a checkout through `replace` shows as pinned to the version it replaces, and a
  repository with several modules shows only the root's. `link` puts only `.` in a new `go.work`.

- **Move blinken's blits link and brick-icons' `PEZLIE` onto alpo, once a release carries source mode.** Both
  serve a sibling checkout's source, which `join --serve source` and `@msb235/alpo/esbuild` now cover, but
  consumers install alpo from npm, where 0.1.0 has neither. blinken: `alpo join blits --serve source --packages`
  naming blits' five packages (`@msb235/*` would also match alpo), then delete `blits.config.ts` and its uses in
  both vite configs, `vitest.config.ts`, `site/astro.config.ts`, `scripts/bundle.mjs`, and
  `test/program.test.ts`, plus the `../blits` paths in `tsconfig.json`; `prepack`'s `BLITS=npm` becomes
  `ALPO_BLITS=npm`. brick-icons also had uncommitted edits to `lab/vite.config.ts` (2026-11-21).
  iconfab, fiddy, astv, collego, klieg, and blinken's weasel link are on alpo. flatly and lbx-editor take
  everything from npm and have no linking code to replace. brainhouse's `file:../../icehouse` is not alpo's
  case: icehouse is unpublished, so no release will ever carry it.
- **`join` serves nothing from a checkout whose package is `private`.** `defaultPackages` skips private
  manifests, which suits pins (nothing to bump to) but leaves a vite source link with `"packages": []`, so the
  plugin never resolves the import. logo hit it joining tracey (2026-12-01); `--packages tracey` works around it.
  Default a `--via vite` join to private packages too, or have `join` refuse an empty package list.
- **A vite link leaves the linked packages' CommonJS dependencies unconverted.** The plugin excludes every linked
  package from `optimizeDeps`, so vite never prebundles what they import: blits' playground linked to weasel
  fails in the browser with "polygon-clipping.umd.js does not provide an export named 'default'"
  (2026-12-11). Adding each linked package's `dependencies` to `optimizeDeps.include` as `pkg > dep` fixes that
  error but casts too wide: across weasel's 68 packages it names TypeScript, playwright-core and
  `@msb235/blits` (which blits aliases to its own source). Only the dependencies of linked packages the app
  reaches should go in, minus anything the app aliases; the attempt is `git stash` "depsOf prebundle attempt".
- **`join` misses a vite config with no manifest beside it, and a nested tsconfig's own `paths`.**
  `unwiredViteConfigs` reads only directories holding a `package.json`, so kouhai's `outlets/web/vite.config.ts`
  (no manifest of its own) was left unwired (2026-12-12). The same repo's `outlets/web/tsconfig.json` sets
  `@core/*`; alpo's one generated `dist/tsconfig.json` carries only the root config's `paths`, so moving the
  alias into a config extended before alpo's (as `join` advises) still breaks it unless the root extends that
  file too. Wire every `vite.config.*` under the root, and either write a paths file per tsconfig or say so.
- **`join` defaults blits' packages to `@msb235/*`, which matches `@msb235/alpo` itself.** In kouhai (2026-12-12)
  `alpo join blits` recorded `"packages": ["@msb235/*"]`, so a link would also serve alpo from blits' checkout.
  Exclude alpo from a scope glob, or default to the checkout's own package names.
