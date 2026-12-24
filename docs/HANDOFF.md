# Handoff: standing subscriptions

alpo 0.5.0 is released (2026-12-18). Every registered repository but x-xstitch now subscribes, most of them on a
branch that waits for weasel (2026-12-23). Nothing below is pushed.

## Merged (2026-12-24)

weasel's `upstream-majors` and then `subscribe-blits` (in `batch/2026-12-24-msb6`, `main` at `0cc5523686`) are on
weasel's `main`, which now subscribes to blits and windease. Each consumer's branch was then fast-forwarded into its
`main`: klieg `5c1484f`, fiddy `71418cf`, segmento `2711d42`, collego `930fa46`, iconfab `3acf101`, blinken
`5963a96`, astv `fb11c55c`, and skulkr `76fd42ab` (rebased first, 10 commits behind). astv's blits link is gone
(`alpo unlink blits`); its weasel link stays, since `cad72cf` is on weasel's `main` but in no release.

## Left to do

- **`npm install` in weasel's main checkout.** Other sessions run dev servers from it: ask Mike first.
- **`npm install` in each consumer.** Until then their `node_modules` hold the old alpo (astv has 0.4.3, which knows
  no `active`) and the old lockfile's packages.
- Remove `.worktrees/subscriptions` once that's done.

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
