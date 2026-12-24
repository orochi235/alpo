# Handoff: standing subscriptions

alpo 0.5.0 is released (2026-12-18): npm, the `v0.5.0` tag, and the Homebrew formula. What is left is Task 9 of
`docs/superpowers/plans/2026-12-18-standing-subscriptions.md`, moving klieg, weasel, and blits onto it.

- **blits:** landed on its local `main` (`484187998`), not pushed. Suite and typecheck pass on the fleet, and the
  playground renders on local weasel with nothing from npm.
- **weasel:** branch `subscribe-blits` (`c5327d9f3f`), in `~/src/weasel/.worktrees/subscribe-blits`, ready for weasel's next batch;
  weasel takes branches only through one. Its fleet run had 3 failures in 59,148 tests, all 5 s timeouts under load, in
  `streamScene.test.ts` and `pickIndex.equivalence.test.ts`; both files pass alone on the same node at the branch and
  at its base. Its second commit (2026-12-19) builds packages and runs fleet CI with subscriptions off, since a build against `~/src/blits` (3.0) ran forge out of memory. It merges cleanly with weasel's `main` and `upstream-majors`. Best landed with or after
  `upstream-majors`, which adapts weasel to blits 3: blits' `main`, which a subscription serves, is already 3.0 work.
- **klieg:** branch `subscribe-weasel` (`59301ac`), no worktree. Suite and typecheck pass on the fleet. **Merge it only after
  weasel's branch is on weasel's `main`:** until then klieg's lab gets blits 1.6.0 from npm under a weasel that
  wants 2.0, and renders nothing. With weasel's branch it renders on local weasel and blits, with no errors.
- **Then:** `npm install` in weasel's main checkout once its branch lands; alpo 0.4.3 there ignores the setting. Other
  sessions run dev servers from it, so ask Mike first. blits' main checkout was done on 2026-12-19.

## Watch for

- Typechecks against the local checkouts have not been run. A hook sends every typecheck to the fleet, and a node has no
  checkouts, so those passes are against the released libraries. weasel's `dist` is also older than its source.
- The `.onto/tests` files use `env ALPO=npm`, not `alpo released --`, which drops the descriptor onto reports on
  (`docs/TODO.md`).
- Never run alpo in a scratch clone whose `node_modules` is a symlink to a real checkout's: it writes the generated
  tsconfig through the link.
- The ledger, with every ruling, is the git-ignored `.superpowers/sdd/2026-12-18-standing-subscriptions/progress.md` in
  `.worktrees/subscriptions`. Remove that worktree once this is finished.
