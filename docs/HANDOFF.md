# Handoff: standing subscriptions

alpo 0.5.0 is released (2026-12-18), and 0.5.1 (2026-12-26): a running dev server follows its library's new exports, tsconfig
paths, and packages. Every consumer is on 0.5.1 but weasel, which takes changes only through a batch: bump its pin in the next one. Every registered repository but x-xstitch now subscribes on its `main`
(2026-12-24). Nothing below is pushed.

## Merged (2026-12-24)

weasel's `upstream-majors` and then `subscribe-blits` (in `batch/2026-12-24-msb6`, `main` at `0cc5523686`) are on
weasel's `main`, which now subscribes to blits and windease. Each consumer's branch was then fast-forwarded into its
`main`: klieg `5c1484f`, fiddy `71418cf`, segmento `2711d42`, collego `930fa46`, iconfab `3acf101`, blinken
`5963a96`, astv `fb11c55c`, and skulkr `76fd42ab` (rebased first, 10 commits behind). astv's blits link is gone
(`alpo unlink blits`); its weasel link stays, since `cad72cf` is on weasel's `main` but in no release.

## Installed (2026-12-24)

`npm install` ran in weasel's main checkout and in each consumer (skulkr in `dashboard/`). No lockfile moved, each
has alpo 0.5.0, and astv's `alpo active` serves weasel, blits, and windease from source. The rollout is finished;
`.worktrees/subscriptions` and its ledger are gone. What it left open is in `docs/TODO.md`.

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
- skulkr's dashboard `package-lock.json` drifts on `npm install` (wake's `file:` range); it didn't on 2026-12-24,
  after the branch merged.
- Never run alpo in a scratch clone whose `node_modules` is a symlink to a real checkout's: it writes the generated
  tsconfig through the link.
