# 03 — Working Rules from the Fights (RCA-derived, binding)

Sources: `docs/product-readiness/rca-current-product-recurrence-audit.md` (the four
recurring classes, with instances), `context/CURRENT_TASK.md` and its archive (the
session-by-session record). These are not style preferences; each rule below was paid
for at least twice in this product's history. Reviewers reject PRs that violate them.

## The four defect classes every reviewer hunts by name

**Class 1 — heavy client at module scope.** A library built at import/constructor makes
every pod pay memory and startup forever (pdfkit ~24 MB, GCS client ~18 MB/pod,
dockerode — all real instances). Rule: `import type` for types, lazy getter or
`await import()` at the call site; a `null`-means-off client stays null when off. Known
counter-examples (metrics collectors, connection-holding clients) must NOT be converted.

**Class 2 — a failure rendered as a successful empty result.** The most damaging class:
the product states something false with confidence ("Segments: 0" on a failed request;
"System healthy" from a failed stats fetch that also killed its own polling loop).
Rule: distinguish **absent / refused / unreachable** at the point of origin; an empty
state must be reachable only from a successful request; no catch that converts failure
into a value the UI can't tell from data. Every new endpoint and screen in this program
ships with its three states tested.

**Class 3 — a gate that fails open.** A count is not a scope check; a SKIPPED baseline
counted as a pass guarded 25 images with nothing; a gate red for two weeks hides the
sixth, real failure. Rules: never add a threshold/count rule where a structural rule is
possible; any PR that changes code a string-gate matches updates the rule **in the same
PR**; every new gate ships with a mutation test proving it can go red; a red gate is a
stop-the-lane event, not background noise.

**Class 4 — a configuration surface that changes nothing.** Decoy flags, values keys
nothing reads, allowlists that a deploy overwrites. Rule: a new config key lands in the
same PR as the code that reads it, with a test that flipping it changes behavior; when
a feature dies, its flag dies with it.

## Two rules added 2026-08-08, each after failing twice in one day

**A lane's own "green" is not evidence.** Twice on 2026-08-08 a lane reported green while
the orchestrator's own run on the same tree found the opposite (telemetry lane: broken
config parity, 23 failing tests, failing gateway tests, failing i18n). Cause: the lane's
sandbox could execute only a subset of its gate bundle. Rules:

- A lane that cannot run its full bundle reports **PARTIAL** and names the exact commands
  it could not execute. Reporting green from a subset is a false claim, not optimism.
- Verification is the **orchestrator's own full-bundle run on the merge RESULT**. Textually
  clean is not correct; a lane's self-report is an input to review, never a substitute.

**A gate that reads an inventory the caller supplies is not a gate.** The public-IP
invariant validator read a file whoever runs it writes — omit the offending entry and it
reports all clear; a reviewer constructed ten violations that passed. A gate must derive
its facts from the artifact under test (rendered plan, rendered chart, live API), never
from a hand-maintained list beside it. One mutation test proving one rule can fail is one
rule's worth of evidence, not a gate. This is RCA class 3 in its purest form: a check that
is trusted and cannot fail.

## Three rules added 2026-08-10, each after a wrong answer reached the owner

**Never describe the product's own behaviour from memory.** A session told the owner that camera
boxes push video to the hub continuously. They do not — SD and HD arrive **on demand**, HD_AI in
`direct` mode never crosses a hub door at all, and vendor alerts arrive on the **ingest API**
door rather than the camera door. The owner corrected it. Every behavioural claim must cite a
flow in **delivery/07** or a measurement. The owner knows this product better than any session
does, and a confident wrong description of their own product destroys their trust in everything
else in the same report.

**Count the unit the system counts.** Google's in-use address quota counts **forwarding rules**,
not addresses — proven by the owner's own control experiment (deleting an idle address moved the
static meter and not the in-use meter; the in-use meter had earlier stepped 3→4 at the exact
second a forwarding rule was created). The entire fixed-four-IP design was budgeted in addresses
and assumed that sharing one address across three services bought headroom. It does not. Before
budgeting any capped resource, establish what the meter increments — with an experiment, not a
document.

**The trunk is not the state of the work.** Roughly 55 commits sit on unmerged lane branches,
so a session reading only `integration/mtp` sees less of the product than exists. This produced
a false report to the owner — "creating a tenant is not built at all" — while the tenancy create
command and the real IAM provisioner sat finished and tested on `mtp/l1-gateway`. Rules: build
the ahead/behind inventory of every `mtp/*` branch at startup; search **all refs**
(`git log --all -S`, `git grep` across the lane branches) before writing any "not built" claim;
and label every status with one of **three** states — `MERGED` / `WRITTEN-UNMERGED` (name the
branch and commit) / `NOT-STARTED`. Collapsing the middle state into the last is what makes the
programme look frozen while sessions are busy, and it is how "blocked on the owner" gets written
when the real answer is an unrun merge train.

**Absence must be proven twice, from the repository root.** A session ran
`git log --all -- "delivery/*"`, got nothing because a git pathspec is anchored at the repo root,
and told the owner the entire rulebook was missing and was his biggest blocker. All 17 files were
in the very commit that said so. It then wrote its own lane-ownership lists from the code — which
is how one lane overwrites another. Any "X does not exist" claim needs a root-anchored path **or**
a `**/` prefix, **and** a second method (`git ls-tree` on the tip tree, or a `Glob` from the root).

## One rule added 2026-08-14, after three of this repository's own notes were measured false

**A cloud-state claim in any note is DEAD unless it was re-measured this session.** Cloud state
is the one class of fact that changes without a commit, so a note about it decays silently and
still reads as current forever. Code claims rot loudly — the file moves, the test goes red, the
build breaks. Infrastructure claims rot quietly: nothing in the repository changes, so nothing
goes red, and a sentence written months ago is indistinguishable from one written today.

The evidence is this repository's own notes, all three measured false on 2026-08-14:

- **"Staging sets `create_cloud_nat: false` and `enable_private_nodes: false`."** Both are now
  `true` in `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json:868-869`, and a
  small Cloud NAT is live and kept by design for outbound errands only — router
  `veyviz-staging-gke-asia-south1-nat-router`, gateway `veyviz-staging-gke-asia-south1-nat`. The
  same note added that `enable_endpoint_independent_mapping` "appears nowhere in this repo"; it is
  at `deploy/terraform/modules/gke-foundation/main.tf:392`.
- **"Staging has no sender identity at all."** The staging values carry `alerts-smtp-user` and
  `smtp-from-address` set to `product.services@veyviz.com` with email enabled, and five SMTP
  secrets exist in Secret Manager. This one had reached the owner as a work request for something
  that already existed.
- **"Global `IN_USE_ADDRESSES` 0/4, so a new IP can be spawned and the TURN-sharing workaround is
  unnecessary."** The meter reads **4.0 / 4.0**. The conclusion was exactly backwards, and the
  workaround it dismissed is now the scheduled fix.

The counter-rule, which matters as much: **re-measuring corrects the FRAMING, not the
arithmetic.** `IN_USE_ADDRESSES` re-measured 4.0 / 4.0 the same day, so "five doors against a
limit of four" stands untouched — what died was calling it an emergency, an owner item or a
rebuild blocker, because `ingest-staging.veyviz.com` now resolves to that reserved address,
register rows **O-3** and **O-4** already record both items as ours or withdrawn, and the merge
that frees the fifth slot is specified in `delivery/07 § 4`. Striking a true measurement because
its framing went stale is the same failure in the other direction.

In practice:

- Before repeating any claim about a cluster, a quota, a DNS name, a secret, an IAM binding or an
  enabled API, re-measure it. Cite the command and its output, not the note you read it in.
- If you cannot re-measure it, say so and label it `investigated-and-unanswered`. Do not relay it
  as fact and do not delete it.
- When a claim is refuted, **strike and stamp it in place** — `SUPERSEDED <date>` plus what was
  measured instead. Deleting it destroys the record of how the wrong belief was held, which is the
  only thing that stops it being re-derived.
- Never convert a stale cloud-state claim into an owner item without re-measuring first. Two of
  the three above did exactly that.

## Rules about claims (the process corrections the owner demanded)

- **Label every claim** in reports and log entries: `built` / `decided-not-built` /
  `investigated-and-unanswered` — first sentence, top. The owner lost a day to prose
  that read decided as done.
- Implementer agents must return an explicit **`notImplemented` list**; implementers
  reliably describe designs in prose that reads as delivery.
- **Verify against the wire, never a fixture** — every mobile fixture checked here had
  encoded a shape the server never sends. Capture first, then code.
- **Measure, don't remember**: claims about binaries, images, or infra behavior are
  established by running the real thing (the MediaMTX hook-id answer, the image-size
  numbers, and the distroless verdict all reversed someone's memory).
- A count that goes DOWN in any test suite is a deleted proof — treat as a failure.
- Green gates prove only what they test: `check:i18n` passing has proven nothing about
  files it never reads; say what was actually verified.

## Rules about parallel work and sessions

- One writer per worktree; file-disjoint agents inside a lane; sequential per file.
- Commit at every stage boundary; copy agent reports to `logs/` before session end
  (three workflow runs died here with work on disk and reports lost).
- `git status` before relaunching anything after a kill; salvage means re-establishing
  claims by hand, never trusting a dead agent's report.
- Never `git add -A`, never `git stash`, inspect the index before committing, stage by
  explicit pathspec when two histories share a tree.
- Two sessions must never write one worktree (recorded collision: staging-provisioning
  and cleanup lanes editing the same tree — survived only by explicit-path staging).

## Repo-specific traps (each has bitten at least once)

- **Images that build are not images that run**: two services shipped unbuildable/
  unbootable images behind green checks (undeclared deps visible only at runtime).
  Every new service (tenancy, integration-hub) gets a "build the image and `require()`
  its entrypoint in the container" proof before its first merge.
- **Mongo transactions need a real replica set** — role-permission saves 500 in prod on
  a single-pod `rs0` suspicion; check `rs.status()` before building on transactions
  (L2's Phase-0 item).
- **The IAM swallow-catch shape** (delete-then-insert with a blanket catch) silently
  shrinks permissions; the fix pattern is narrow catches for duplicate-key only, with a
  spec proving a failed insert surfaces and rolls back.
- **i18n trapdoor**: a key missing from the catalogs renders as a raw machine label in
  both languages; every UI string lands in `en` + `ar` in the same PR; the
  `common.`-prefix mistake once made every error message in the product a machine label.
- **Helm parity**: env/resource changes go through the kustomize source + renderer
  (`pnpm run deploy:helm:render`), never hand-edits to generated bundles; parity gate
  enforces byte-equality.
- **Renderer/validator placeholder scanning**: angle-bracket placeholders in comments
  fail deploy gates; gate scripts scan their own source (a legacy hostname in a comment
  once made a checker flag itself).
- **Sonnet limits in this repo**: whole-area briefs blow its window; one file per
  Sonnet agent, Opus for cross-cutting context (see 02).
- **PowerShell/Windows**: ASCII-only in ps1 files; here-string breakage; CMake path
  length (short worktree roots); CRLF from editing tools.
- **Never deploy from a dirty or unpushed tree** — the orchestrator refuses both, late
  and confusingly, so check first.
- **Do not re-litigate settled facts**: the task log's "FACTS ESTABLISHED — do not
  re-derive" blocks (MediaMTX client-cert inability, mTLS-at-HAProxy decision, spot-pool
  shape, credential/backend pinning) are load-bearing; a lane that thinks one is wrong
  brings a measurement, not an opinion.

## The one meta-rule

Every round of this product's history that skipped adversarial review shipped a defect
that only adversarial review later caught — four consecutive rounds, gates green each
time. **Gates green means gates green.** It does not mean done, and it never means true.
