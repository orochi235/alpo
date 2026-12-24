# Handoff: standing subscriptions

alpo 0.5.0 is released (2026-12-18). Every registered repository but x-xstitch now subscribes, most of them on a
branch that waits for weasel (2026-12-23). Nothing below is pushed.

## Waiting on weasel

weasel's `main` wants blits ^2, and a weasel subscriber gets npm's blits 1.11 until weasel itself subscribes to blits.
So the subscriptions of weasel's consumers sit on branches, to merge in this order:

1. **weasel `upstream-majors`**, which adapts weasel to blits 3 and windease 3. On `main` since
   `batch/2026-12-23-upstream` (2026-12-24).
2. **weasel `subscribe-blits`** (`16a67eeba0`, rebased onto `main` 2026-12-24, worktree
   `.worktrees/subscribe-blits`): subscribes to blits, builds against npm, and subscribes to windease. Its
   `.onto/tests` change is gone: `main` already tests against npm with `env ALPO=npm`, and `alpo released` would have
   lost vitest's fd-3 bar. Ready for weasel's next batch, whose run is also the windease commit's first test at run
   time.
3. **Then each consumer's branch:** klieg `subscribe-weasel` (`5c1484f`, rebased onto today's bumps), fiddy
   `subscribe-weasel` (`71418cf`), segmento `subscribe-weasel` (`2711d42`), collego `subscribe-weasel` (`930fa46`),
   iconfab `subscribe-weasel` (`3acf101`), blinken `subscribe-weasel` (`5963a96`), skulkr `subscribe-weasel`
   (`210e7311`, the dashboard), and astv `subscribe-libs` (`fb11c55c`, weasel, blits, and windease). Each passed its
   typecheck and suite on the fleet and served weasel from source in its dev server.
4. **Then `npm install`** in weasel's main checkout (other sessions run dev servers from it: ask Mike first), and in
   each consumer's after merging.

When astv's branch merges, `alpo unlink blits` there: its `main` links blits again (waiting on `8b5163c`), restored
after the branch's unlink took it off every branch.

## On `main` already (2026-12-23)

- Bumps: dd's blinken to 0.3.0; klieg's blits to 1.11.0 and weasel to 2.1.0 (two small fixes for blits 1.11);
  segmento's, fiddy's, collego's, and iconfab's weasel to 2.1.0 (collego's loupe moved from `TrialLoupe`, which labkit
  2.1.0 dropped, to `LiteLoupe`); astv's and x-helm's windease to 3.0.0. blinken's origin had moved its pins already.
- Subscriptions not gated on weasel: dd to blinken, x-helm to windease.

## Watch for

- x-xstitch waits for a weasel release that peers blits 3 (`docs/TODO.md`).
- Fleet typechecks are against npm's releases, not the checkouts (`docs/TODO.md`), and the checkouts' `dist` is older
  than their source, so local tsc sees old types too.
- x-helm's app wasn't rendered in a browser after windease 3, which wraps a store-driven Container's `className`
  element in a frame div; `.layout-root` sizes itself to 100%.
- skulkr's dashboard `package-lock.json` drifts on `npm install` (wake's `file:` range); reverted on `main`, carried
  on the branch.
- Never run alpo in a scratch clone whose `node_modules` is a symlink to a real checkout's: it writes the generated
  tsconfig through the link.
- The ledger is the git-ignored `.superpowers/sdd/2026-12-18-standing-subscriptions/progress.md` in
  `.worktrees/subscriptions`. Remove that worktree once this is finished.
