# Handoff: standing subscriptions

Mike's request, 2026-12-18: "are we smart enough to know when a local library is in flux? i think i want to make it so
repos can stay "subscribed" to local changes instead of having to manually toggle it on and off". His reason: "it's just
not how i want development to work. these projects are interdependent and tend to get released in batches".

- **Where:** branch `subscriptions`, in `~/src/alpo/.worktrees/subscriptions`. Not merged, pushed, or released.
- **Read:** `docs/superpowers/specs/2026-12-18-standing-subscriptions-design.md`, then the plan of the same name under
  `docs/superpowers/plans/`. The ledger, with every ruling and deferred minor, is the git-ignored
  `.superpowers/sdd/2026-12-18-standing-subscriptions/progress.md` in the worktree; keep it until Task 9 is done.
- **Done:** Tasks 1 to 8, the independent review and its one fix pass, and Task 9 step 1, the trial.
- **Next:** Task 9 step 2. It needs Mike's go-ahead to merge to `main`, push, and release 0.5.0, then steps 3 to 6 move
  klieg, weasel, and blits over. Approval of the plan was not approval to release.

## Decided in conversation

- Mike picked the standing subscription over automatic switching, and approved the spec. He chose native execution.
- Apps that take labkit add `less` themselves; alpo does not compile it for them.
- Subscribing is for `via: vite` only for now. Mike was told Swift and Go are not covered.

## Watch for

- The suite's dist-watch test ("the dev server restarts when a link changes…") passes on this Mac and
  fails on some fleet nodes, on `main` as well as here; see `docs/TODO.md`.
- A hook refuses `npm run typecheck` here. Send it through `onto do --kind typecheck`.
- Never run alpo in a scratch clone whose `node_modules` is a symlink to a real checkout's: it writes the generated
  tsconfig through the link. That happened to weasel and blits on 2026-12-18, and both were put back to `{}`.
- The trial did not cover tsc against real checkouts, because the scratch copies had no `dist`. Task 9 step 5 does.
- blits' playground tsconfig sets `paths` that alpo's generated file would replace: move them before subscribing.
