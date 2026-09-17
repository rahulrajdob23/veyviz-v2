# 01 — Worktrees, Branches, and Merges

Main repo on the owner's machine: `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1`
Remote: `https://github.com/accumenbridge/veyviz-mobile-app-v1.git`
Owner-named base branch: `codex/product-readiness-integration` (verified on origin).

## Step 0 — create the integration branch and land the plan (run once, by L0)

**The main repo directory may have live work in it at any time. Nothing in this
program — Step 0 included — checks out a branch or modifies files there.** `git fetch`
and `git worktree add` are safe to run from that directory (neither touches its
checked-out files or its index); everything else happens inside worktrees.

```powershell
cd E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1
git fetch origin
# Create the integration branch in its OWN worktree - the main checkout is NOT switched:
git worktree add E:\vw\integration -b integration/mtp origin/codex/product-readiness-integration
cd E:\vw\integration
git merge --no-ff origin/claude/veyviz-multitenant-status-nq6ikd
#  ^ docs-only (packs, diagrams, delivery). Expected conflict: context/CURRENT_TASK.md
#    — resolve by KEEPING BOTH sides, newest entry at the top. If any non-docs file
#    conflicts, STOP and inspect: that means the base branch diverged in code and the
#    plan's "current state" claims need re-verification against it before building.
git push -u origin integration/mtp
```

The `E:\vw\integration` worktree stays for the program's life: merge trains land there.
Corollary rules: the live work in the main directory must never check out
`integration/mtp` or any `mtp/<lane>` branch (a branch can be checked out in only one
worktree at a time), and no lane ever edits files in the main directory.

## Worktrees — one per lane, short paths, never shared

Long worktree paths break CMake on this host (recorded; `E:/vz` exists for exactly this
reason). Use a short root:

```powershell
# from the main repo directory, per lane (example: L1)
git worktree add E:\vw\l1-tenancy -b mtp/l1-tenancy integration/mtp
cd E:\vw\l1-tenancy
npx pnpm@9.12.3 install          # each worktree gets its own node_modules;
                                 # the ambient pnpm version mismatches — always npx pnpm@9.12.3
```

Branch names: `mtp/l0-contracts`, `mtp/l1-tenancy`, `mtp/l2-identity`, `mtp/l3-web`,
`mtp/l4-ai`, `mtp/l5-redis`, `mtp/l6-connector`, `mtp/l7-integrations`, `mtp/l8-signup`,
`mtp/l9-mobile`, `mtp/l10-certification`.

Hard rules, each one paid for in the task log:

- **One writer per worktree, ever.** Two agents racing one tree is how good edits get
  reverted. A lane running multiple agents runs them file-disjoint inside its own
  owned paths, sequentially per file.
- **Never `git add -A` / `git add .`** — this repo has eaten 350 MB binary adds and a
  hook wipe from exactly that. Stage explicit paths only, small batches (lint-staged
  OOMs on big ones).
- **Never `git stash` in a worktree** — a pathspec stash has already reverted an
  agent's fresh edits here. Compare with `git show HEAD:<path>` instead.
- **Inspect the index before every commit** (`git status --porcelain`): a staged
  deletion left by a tool commits silently into whatever comes next.
- **Commit at every stage boundary** — one workflow finishing, one gate passing.
  Sessions die without warning; an uncommitted result is a lost one. Agent reports are
  ephemeral — copy anything worth keeping into `logs/` (force-add; it is gitignored)
  or the lane's PR description before the session ends.
- **Watch line endings**: the Edit tooling has written CRLF into LF files on this host
  and inflated a diff by ~590 lines. `git diff --stat` before commit; a file-wide diff
  you didn't intend is CRLF, fix it before staging.
- **Windows shell quirks**: PowerShell here-strings break some agent Bash tools — use
  `git commit -F -` heredocs; `MSYS2_ARG_CONV_EXCL='*'` for adb paths; scripts under
  `tools/deploy/*.ps1` must stay pure ASCII (one em-dash has already produced six
  cascading parser errors).
- Commit messages: conventional commits; `wip` is rejected by commitlint — use `chore`.

## The merge train (per lane, at most every 2 working days while active)

```powershell
cd E:\vw\l1-tenancy
git fetch origin
git rebase origin/integration/mtp          # rebase, don't back-merge; keep history linear
# resolve; for GENERATED files never hand-merge — re-run the generator:
#   libs/contracts/src/generated/**  -> pnpm run contracts:catalog
#   deploy/helm/**/runtime-bundle*.yaml -> pnpm run deploy:helm:render
pnpm run <lane gate bundle - see 04, your lane's Gates section>
git push --force-with-lease origin mtp/l1-tenancy
# open PR: mtp/l1-tenancy -> integration/mtp
```

Merge rules:

1. **L0 merges first in every train.** Contract/shared-surface changes land before the
   lanes that depend on them rebase.
2. A PR merges only with: lane gate bundle green, both reviews complete (see 02), no
   diff outside the lane's owned paths (reviewers enforce), and `context/CURRENT_TASK.md`
   updated with the lane's stage entry.
3. Squash-merge lanes into `integration/mtp` (one commit per PR, PR link in the body);
   L0 merges stay unsquashed when they regenerate files (the regen must be its own
   commit for bisectability).
4. **Serialized merge windows**: two PRs touching any shared surface (even via L0
   requests) never merge in the same train slot — L0 sequences them.
5. `integration/mtp` -> `codex/product-readiness-integration` only at phase gates
   (G1, G3, G5, G7, G8), owner-acknowledged, full umbrella gates green:
   `pnpm run architecture:guardrails && pnpm run contracts:guardrails && pnpm run deploy:config:test && pnpm run check:i18n`.

## Cloud/remote agent sessions

Remote sessions (Claude Code web, CI-driven agents) get a fresh clone, not the E:\ tree.
Same rules apply with one addition: a remote session works ONLY on its lane branch
(`git checkout -B mtp/<lane> origin/mtp/<lane>` or from `origin/integration/mtp` if the
lane branch doesn't exist yet), pushes with `git push -u origin mtp/<lane>`, and never
pushes to `integration/mtp` directly — integration merges happen through PRs a human or
L0 fires.

## Removing a worktree when a lane closes

```powershell
cd E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1
git worktree remove E:\vw\l1-tenancy      # refuses if dirty - that refusal is the point
git branch -d mtp/l1-tenancy              # only after its PR merged
```
