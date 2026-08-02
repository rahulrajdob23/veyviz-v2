export const meta = {
  name: 'cleanup-resume',
  description: 'Finish the seven-track cleanup: tracks 5, 6 and 7 plus the verification pass',
  whenToUse:
    'Resuming the paused seven-track cleanup. Tracks 1-4 already landed in commit 93d605f3 - do NOT re-run them.',
  phases: [
    { title: 'T5 Type strengthening' },
    { title: 'T6 Error handling' },
    { title: 'T7 Deprecated and AI slop' },
    { title: 'Verify' },
  ],
}

// Tracks 1-4 (deduplication, type consolidation, dead code, circular dependencies) completed
// across all five buckets - 20 agents - and their output is committed in 93d605f3. This script
// exists so resuming does NOT redo them: the original run's agent cache is same-session only, but
// the work itself is on disk, so the honest resume is a shorter script, not a replayed one.
//
// If tracks 1-4 ever need re-running, the full script is the one this was derived from:
// seven-track-cleanup-wf_c5fc5b5a-f45.js in the session workflow directory.

// The main checkout, on codex/product-readiness-integration - the branch that holds everything.
// Tracks 1-4 ran in the worktrees/web-simplify folder, on a branch that has since been merged
// here, so running the rest there would only create a second merge to do afterwards. One folder,
// one branch, no reconciliation.
const REPO = 'E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1'

// Disjoint buckets. Within a track these run in parallel and cannot collide, because no path
// appears in two buckets. Tracks run strictly one after another, so no file is edited by two
// tracks at once either.
const BUCKETS = [
  {
    key: 'gateway',
    paths: 'services/api-gateway/**',
    build:
      'npx pnpm@9.12.3 --filter @veyviz/api-gateway build && npx pnpm@9.12.3 --filter @veyviz/api-gateway test',
    baseline: 'api-gateway 104 suites / 718 tests',
  },
  {
    key: 'alerting',
    paths: 'services/alerts/**, services/analytics/**, services/topology/**',
    build:
      'npx pnpm@9.12.3 --filter @veyviz/alerts build && npx pnpm@9.12.3 --filter @veyviz/alerts test && npx pnpm@9.12.3 --filter @veyviz/analytics build && npx pnpm@9.12.3 --filter @veyviz/analytics test && npx pnpm@9.12.3 --filter @veyviz/topology build && npx pnpm@9.12.3 --filter @veyviz/topology test',
    baseline: 'alerts 185, analytics 218+, topology 96',
  },
  {
    key: 'services-rest',
    paths:
      'every other directory under services/ - iam, lpr, watchlist, forensics, legal, mobile-experience, operations-ledger, device-identity, signaling, policy-audit, mqtt-bridge, recordings, reports, live-transcoder, cloud-processor, runtime-config-controller, runtime-config-refresher, redis-publisher-bridge, redis-publisher-lifecycle, integration-dispatcher',
    build:
      'build and test each package you actually changed, e.g. npx pnpm@9.12.3 --filter @veyviz/<name> build && ... test',
    baseline: 'recordings 105, reports 147, watchlist 67, forensics 81, others as found',
  },
  {
    key: 'web',
    paths: 'apps/web/**',
    build:
      'npx pnpm@9.12.3 --filter @veyviz/web lint && npx pnpm@9.12.3 --filter @veyviz/web test && npx pnpm@9.12.3 --filter @veyviz/web build',
    baseline: 'web 77 suites / 405 tests',
  },
  {
    key: 'mobile-libs',
    paths: 'apps/mobile/**, libs/**, tools/** EXCEPT tools/deploy/**',
    build:
      'cd apps/mobile && npx pnpm@9.12.3 run typecheck && npx pnpm@9.12.3 test && npx pnpm@9.12.3 run test:render ; then from the repo root npx pnpm@9.12.3 --filter @veyviz/shared build && npx pnpm@9.12.3 run contracts:check',
    baseline: 'mobile contract 563 / render 70 suites 573 tests; contracts 285/282/60',
  },
]

const METHOD = `
THE METHOD, which the owner specified and which is not optional:
  1. INSPECT the code in your paths.
  2. Write a CRITICAL ASSESSMENT of what you find.
  3. RANK every candidate change by your confidence in it.
  4. IMPLEMENT ONLY the high-confidence, low-risk ones. Leave the rest, and list them.
  5. RUN ALL CHECKS afterwards and report the output verbatim.

Restraint is the point. A change you are not sure about is a change you do not make - you write it
down instead. Report the count you found, the count you did, and why you skipped each one.

Never use \`git add -A\` or \`git stash\` in this worktree. Do not commit - the orchestrator commits.
Tracks 1-4 already ran over these same files; expect to find them tidier than a fresh repo, and do
not undo their work.
`

const TRACKS = [
  {
    phase: 'T5 Type strengthening',
    brief: `TRACK 5 - TYPE STRENGTHENING.
Find every 'any', every lazy 'unknown', and every weak placeholder type in your paths. Work out
what the REAL type is by reading the code that produces and consumes the value, the packages
involved, and the actual runtime shape. Replace with strong types.
PRESERVE 'unknown' where it is genuinely correct - the outer edge of a trust boundary, before
validation. Narrowing an unvalidated wire payload to a confident interface is not strengthening,
it is a lie that typechecks. This repo has a standing rule: verify against the wire, never a
fixture; every mobile fixture examined here has encoded a shape the server never sends.
Run the typecheck after every batch, not at the end.`,
  },
  {
    phase: 'T6 Error handling',
    brief: `TRACK 6 - ERROR HANDLING CLEANUP. THIS IS THE HIGHEST-VALUE TRACK OF THE SEVEN.
Find every try/catch and equivalent defensive pattern in your paths. Remove any that silently
swallows an error, hides a failure, or falls back to a default that MASKS a real problem.
This is the single defect class this product keeps shipping. Real examples already found here: a
Recordings page that rendered "Segments: 0" for every camera when the request failed, so an
operator was told there was no footage when there was; a dashboard that showed "System healthy"
built from a FAILED health fetch and then stopped polling forever; an alert that reported success
while sending nothing; an alarm whose own tests passed because they stubbed the server's reply.
Keep error handling that serves a REAL boundary: recovery, logging, cleanup, or a user-facing
report. No error hiding. No silent fallbacks. An empty result and a failure must never render the
same way.`,
  },
  {
    phase: 'T7 Deprecated and AI slop',
    brief: `TRACK 7 - DEPRECATED CODE AND AI SLOP.
First: find legacy, deprecated and fallback code paths in your paths. Remove only what is CLEARLY
obsolete and not needed for compatibility or an active user. A kill switch or a documented fallback
is not slop.
Then: find every AI artifact - stubs, placeholder logic, TODO scaffolding never filled in, dead
configuration that changes nothing, and comments that narrate EDIT HISTORY instead of explaining
intent. "Updated to fix the bug", "now uses the new API", "as requested" - all of it goes. A comment
earns its place only by telling a new engineer WHY the code exists or why a non-obvious decision was
made. If a comment is worth keeping, rewrite it to that standard.
Also flag any configuration surface that appears to offer a choice but cannot change the outcome -
a decoy setting is worse than no setting.`,
  },
]

for (const track of TRACKS) {
  phase(track.phase)
  await parallel(
    BUCKETS.map((bucket) => () =>
      agent(
        `Repo: ${REPO}.

${track.brief}

YOUR PATHS - you may write ONLY inside these, and nowhere else:
  ${bucket.paths}
Four other agents are working in other directories at this same moment. Writing outside your paths
will collide with them and the work will be lost. If you find something that must change outside
your paths, describe it in your report instead of doing it.

${METHOD}

CHECKS to run when you are done, and report verbatim:
  ${bucket.build}
Baseline before you started: ${bucket.baseline}. Report the new numbers. If a number went DOWN,
explain exactly which tests you removed and why - a deleted test is a deleted proof.

Report in this order: what you found (count), what you changed (count), what you deliberately did
NOT change and why, the verbatim check output, and anything outside your paths that needs doing.`,
        { label: `${track.phase.split(' ')[0]}:${bucket.key}`, phase: track.phase, model: 'opus', effort: 'high' },
      ),
    ),
  )
  log(`${track.phase} complete across all five buckets`)
}

phase('Verify')

const verdict = await agent(`Repo: ${REPO}.

The seven-track cleanup is now complete: tracks 1-4 landed in commit 93d605f3, tracks 5-7 just ran.

Independent verification. Edit only to fix an outright break.

1. Run every gate and report verbatim:
     npx pnpm@9.12.3 --filter @veyviz/api-gateway build && ... test
     npx pnpm@9.12.3 --filter @veyviz/alerts test
     npx pnpm@9.12.3 --filter @veyviz/analytics test
     npx pnpm@9.12.3 --filter @veyviz/topology test
     npx pnpm@9.12.3 --filter @veyviz/recordings test
     npx pnpm@9.12.3 --filter @veyviz/reports test
     npx pnpm@9.12.3 --filter @veyviz/watchlist test
     npx pnpm@9.12.3 --filter @veyviz/web lint && ... test && ... build
     cd apps/mobile && npx pnpm@9.12.3 run typecheck && npx pnpm@9.12.3 test && npx pnpm@9.12.3 run test:render
     npx pnpm@9.12.3 run contracts:check
     npx pnpm@9.12.3 run contracts:guardrails
     npx pnpm@9.12.3 run check:i18n
   NOTE: architecture:guardrails already fails at HEAD from a pre-existing cause
   (tools/architecture/check-reports-db-opt-in-source.test.mjs:26 expects a bare '@veyviz/shared'
   import in services/reports/src/config/mongo.module.ts, which an earlier barrel sweep changed to
   a deep path). Confirm it fails identically before and after; do not chase it.

2. THE MOST IMPORTANT CHECK - DELETIONS, INCLUDING THE NINE ALREADY COMMITTED.
   Commit 93d605f3 deleted nine files that were NEVER audited, because this verification stage did
   not run before the pause. Audit them now alongside anything tracks 5-7 deleted:
     git show --name-status 93d605f3 | grep '^D'
     git status --porcelain | grep '^ D'
   For EACH deleted file, grep the ENTIRE repository for its basename - including deploy/, docker/,
   .github/, tools/, examples/, and any yaml or json. A file referenced only as a default value or
   only by a security proof looks orphaned to every tool and is NOT dead. mediamtx.yml was deleted
   once here on exactly that mistake and caught only in review. Report any deletion you cannot
   prove safe, and restore it.

3. Confirm no bucket wrote outside its paths, and that nothing under deploy/ or tools/deploy/ was
   touched.

4. Report the net line change (git diff --stat) and whether any test COUNT went down anywhere. A
   falling test count is a deleted proof and must be explained, not averaged away.

5. Spot-check three error-handling changes from track 6 and three type changes from track 5. Were
   they real improvements, or did an agent narrow an unvalidated wire payload to a confident type?

Plain verdict: is this tree safe to commit, and what must be reverted.`, { label: 'verify', phase: 'Verify', model: 'opus', effort: 'xhigh' })

return { verdict }
