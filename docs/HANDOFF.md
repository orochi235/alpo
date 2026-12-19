# Handoff: standing subscriptions

alpo 0.5.0 is released (2026-12-18): npm, the `v0.5.0` tag, and the Homebrew formula. What is left is Task 9 of
`docs/superpowers/plans/2026-12-18-standing-subscriptions.md`, moving klieg, weasel, and blits onto it.

- **blits:** landed on its local `main` (`484187998`), not pushed. Suite and typecheck pass on the fleet, and the
  playground renders on local weasel with nothing from npm.
- **weasel:** branch `subscribe-blits`, in `~/src/weasel/.worktrees/subscribe-blits`. Its suite must pass before it merges. The first
  run never started: teitou ran out of heap building `@weasel-js/forge`, so the second went to studio.
- **klieg:** the changes are uncommitted in `~/src/klieg` on `main`. Suite and typecheck pass on the fleet. **Commit it only after weasel's
  branch is on weasel's `main`:** until then klieg's lab gets blits 1.6.0 from npm under a weasel that wants 2.0, and
  renders nothing. With weasel's branch it renders on local weasel and blits, with no errors.
- **Then:** `npm install` in the weasel and blits main checkouts, which still hold alpo 0.4.3 and so ignore the
  setting. Other sessions run dev servers from both, so pick the moment with Mike.

## Watch for

- Typechecks against the local checkouts have not been run. A hook sends every typecheck to the fleet, and a node has no
  checkouts, so those passes are against the released libraries. weasel's `dist` is also older than its source.
- The `.onto/tests` files use `env ALPO=npm`, not `alpo released --`, which drops the descriptor onto reports on
  (`docs/TODO.md`).
- Never run alpo in a scratch clone whose `node_modules` is a symlink to a real checkout's: it writes the generated
  tsconfig through the link.
- The ledger, with every ruling, is the git-ignored `.superpowers/sdd/2026-12-18-standing-subscriptions/progress.md` in
  `.worktrees/subscriptions`. Remove that worktree once this is finished.
