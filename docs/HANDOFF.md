# Handoff: standing subscriptions

What is left is Task 9 of `docs/superpowers/plans/2026-12-18-standing-subscriptions.md`: moving weasel and klieg onto
alpo 0.5.0.

- **weasel:** branch `subscribe-blits` (`291712ee9c`), ready for weasel's next batch;
  weasel takes branches only through one. Its fleet run had 3 failures in 59,148 tests, all 5 s timeouts under load, in
  `streamScene.test.ts` and `pickIndex.equivalence.test.ts`; both files pass alone on the same node at the branch and
  at its base. `upstream-majors`, which it had to follow, is on weasel's `main`.
- **klieg:** branch `subscribe-weasel` (`59301ac`), no worktree. Suite and typecheck pass on the fleet. **Merge it only after
  weasel's branch is on weasel's `main`:** until then klieg's lab gets blits 1.6.0 from npm under a weasel that
  wants 2.0, and renders nothing. With weasel's branch it renders on local weasel and blits, with no errors.
- **Then:** `npm install` in weasel's main checkout once its branch lands; alpo 0.4.3 there ignores the setting. Other
  sessions run dev servers from it, so ask the maintainer first.

## Watch for

- Typechecks against the local checkouts have not been run. A hook sends every typecheck to the fleet, and a node has no
  checkouts, so those passes are against the released libraries. weasel's `dist` is also older than its source.
- Never run alpo in a scratch clone whose `node_modules` is a symlink to a real checkout's: it writes the generated
  tsconfig through the link.
- The ledger, with every ruling, is the git-ignored `.superpowers/sdd/2026-12-18-standing-subscriptions/progress.md` in
  `.worktrees/subscriptions`. Remove that worktree once this is finished.
