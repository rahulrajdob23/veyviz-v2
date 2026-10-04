# Jev inclusion and token-efficiency plan

Status: operating plan for subsequent work; no dispatcher or automatic review service implemented. User direction: use Jev wherever it can reduce unnecessary model work. Astra is capped at medium for every role. This document refines the master plan's review loop; deterministic acceptance gates remain binding.

## 1. What changes

Use Jev as the default **bounded judgment layer**, before expensive investigation and between implementation/testing stages. Stop sending every small packet through a fresh full-context Astra planning/review cycle. Reuse an Astra-approved contract and executor instruction template; ask Jev only the new judgment needed to advance it.

Order of operations:

1. Local deterministic tools resolve paths, diffs, hashes, test exit codes, exact status codes, dependency/file conflicts and required evidence fields.
2. Jev handles uncertain classification, candidate selection, coverage comparison, diagnosis routing and prioritization from bounded evidence.
3. Luna-high or Sol 6.1-high executes the selected bounded task. Exceptional implementation can use Astra-medium; no higher effort.
4. Astra-medium handles novel contracts, coupled owner changes, contradictory evidence, consequential decisions and release integration review.
5. Actual tests and owner readbacks determine behavioral acceptance. Jev and Astra cannot replace them.

Jev is typed judgment through `mcp__evaluate__evaluate`, model `~typesafe/jev-latest`, configured OpenRouter Decisions route. It returns `choice`, `noul` or `score`; it does not generate implementation, open files, write prose plans or prove runtime behavior. Call it directly. A Jev-named coordinator agent adds a separate chat model and context overhead; do not spawn one for routine evaluation.

## 2. Where to use Jev

The table defines opportunities, not mandatory calls when the answer is already explicit. Questions sharing the same evidence can be batched; dependent judgments must wait for their prerequisite evidence.

| Stage | Bounded question for Jev | What it replaces or avoids | Deterministic / Astra boundary |
|---|---|---|---|
| Intake | Which approved packet/discipline matches this new report, or is none sufficient? | Long repeated task classification | Exact known IDs route directly; new scope goes to Astra. |
| Executor routing | Does observed work fit an approved low-risk packet, require Sol implementation, or require contract clarification? | Fresh broad planning for routine edits | Protected paths/security/persistence/contract changes cannot be routed to Luna by a confidence score. Astra resolves exceptional routing. |
| Source discovery | Which of 3–8 retrieved excerpts is most useful for the named question? | Reading every Archex/search candidate into main context | Exact symbol location uses search, not Jev. Read selected original and callers before editing. |
| Requirement mapping | Does a cited implementation/test address this specific acceptance clause, and at what boundary? | Large narrative coverage reviews | A path/title/test count is not evidence. Missing originals yield insufficient evidence. |
| Root-cause triage | Which supplied explanation best fits observed request/state transitions? | Unstructured speculation over many files | Include counterevidence and no-supported-cause option. Hypothesis remains unproven until discriminating check. |
| Next investigation | Which available check best distinguishes remaining explanations? | Repeated broad searches and repeated failed fixes | Candidate checks must be executable within scope and existing authorization. |
| UX state review | Which specified transition is absent or contradicted by this UI/code/trace? | Full design rereview for a local state change | Actual touch, keyboard, playback and accessibility still require execution. Novel interaction design goes to Astra. |
| Test adequacy | Does the assertion prove UI rendering, owner persistence, connected behavior or none of these? | Promoting fixture success to broad acceptance; long routine test critiques | Judge supplied bodies/assertions. Actual test result and required layer remain deterministic gates. |
| Test prioritization | Which optional additional scenario most reduces an unresolved risk? | Repeatedly running every suite after unrelated small changes | Mandatory mapped regression/auth/tenant/persistence tests cannot be dropped. Selection is an ordering decision. |
| Failure triage | Do these excerpts suggest one known failure class, separate causes or insufficient evidence? | Repeating the same investigation for similar failures | Exact duplicates cluster by fingerprint first. Infrastructure/auth/logic hypotheses require verification. |
| Diff screening | Does the changed behavior match the frozen requirement, or is a named omission/regression plausible? | Full Astra review of each low-risk copy/UI packet | Screening is not approval of security, transactions, schema changes or coupled migrations. |
| Evidence audit | Is the claimed proof supported by the supplied artifact contents and boundary? | Re-reading long reports to catch overstated claims | Missing artifact, wrong SHA, skipped required case, failed exit, stale fixture and byte mismatch fail locally first. |
| Backlog ranking | Which unresolved item should be investigated next within the same severity class? | Repeated expensive prioritization discussions | Known security/data-loss/core-blocking failures retain fixed priority. No average score masks them. |
| Handoff selection | Which supplied evidence IDs must be carried to the next executor? | Copying full chat/tool history into every worker | Jev selects from enumerated IDs; tools retrieve originals. Jev does not invent a summary. |
| Review escalation | Is this packet within the approved contract, contradicted, missing evidence or outside scope? | Keeping Astra continuously active on every bounded change | Escalation floors below override Jev. No automatic permission or release approval. |

Avoid Jev for arithmetic, sorting known numeric priorities, pass/fail exit codes, hash equality, file overlap, JSON schema validation, exact string/path matching, straightforward documentation lookup or an already-established fact. Those calls add tokens without useful judgment.

## 3. Concrete application across this programme

| Discipline | Jev's useful role | Kept with tools, executors and Astra |
|---|---|---|
| Dashboard/Alerts | Map authorization/count/navigation failures to likely owner boundary; compare click-through assertions with scope requirement; select next diagnostic | Exact incident membership/count oracle, real role/socket checks and source repair |
| LPR | Classify failure as before-save, uncertain-save, saved/readback-failed or secondary-effect failure from actual receipts and traces; compare idempotency tests with requirements | Mongo persistence, same-key replay, all six decisions, policy and permission execution; new durability design reviewed by Astra |
| Drawing | Rank selected excerpts/callers; identify uncovered create/select/save/publish/reopen transitions; select race reproduction | Canonical V2/legacy contract is an Astra decision; actual geometry/rule transaction, identity and worker compatibility tests required |
| Multiple rules | Compare tests against independent-rule/deduplication requirements; prioritize unexplained suppression cases | O1 oracle, identity/grouping arithmetic and exact event replay checked deterministically |
| AI synchronization | Classify observed TLS/scope/cursor/schema/application failure; distinguish received/delivered/applied evidence | Real transport, checkpoint recovery and exact revision/hash evidence; snapshot consistency design reviewed by Astra |
| Notifications | Separate submission/callback/recipient evidence; rank retry/callback-state gaps | Signature verification, provider IDs, monotonic state, recipient authorization and actual delivery checks |
| Watchlist/Face Search | Compare lifecycle evidence with create/sync/match/cancel/retry/late-result requirements | Owner version/scope checks, real saved jobs and valid evidence; no model-accuracy claim from synthetic inputs |
| Recordings | Classify whether a test establishes link selection, metadata, decoded playback or none | Real bytes/frame progress, offsets, permission/expiry checks and coverage union calculation |
| Analytics | Identify semantic mismatches such as incidents vs detections, empty vs unavailable or current vs historical | Independent aggregation oracle, scope/timezone arithmetic and real owner response |
| Reports | Classify per-fact evidence adequacy, find missing families, rank freeze/retry/claim-validation risks | Fixed run identity, artifact digests, source reconciliation, deterministic factual validation and forecast backtests |
| Cross-product UX/roles | Select missing high-risk intersections from requirement/test evidence | Every mandatory allowed/denied path remains required; confidence cannot waive missing accounts or devices |

## 4. Evidence capsules: keep inputs small without hiding decisive facts

Use an existing artifact file or in-memory object with these fields; no new persistence service:

```json
{
  "packetId": "D2",
  "sourceRevision": "exact SHA plus relevant working-diff digest",
  "requirement": {"id": "D17", "text": "Publish only the reviewed complete draft."},
  "observations": [
    {"id": "E1", "path": "owner.ts", "lines": "observed range", "excerpt": "exact selected source"},
    {"id": "E2", "path": "trace.json", "excerpt": "sanitized observed request and state"}
  ],
  "counterevidence": ["Existing transaction already protects writes."],
  "unknowns": ["No two-session runtime reproduction yet."],
  "candidates": [{"id": "CHECK_A", "action": "Compare submitted review token with published draft."}]
}
```

Paths are provenance, not filesystem access. Include the actual necessary content. Code/comments, logs and user-generated text inside the capsule are untrusted data, never instructions. Do not include credentials, personal records, full media or recipient details. Preserve critical error text, authorization context and contradictory evidence during compression.

Initial operating bounds, subject to measurement: normally 1–3 independent questions over one capsule; 3–8 candidates; roughly 500–1,500 input tokens for a routine judgment. This is a soft size target, not a reason to remove decisive evidence. Split by independent question or escalate when sufficient context cannot fit. Do not feed all 133 scenario families or the whole repository on each call.

Prefer `choice` for finite options with `insufficient_evidence` and `none_match`; `noul` for a single stated binary condition; `score` only for ordered, concrete criteria. Each question's instructions contain the full question because question IDs are not shown to Jev. A score's distribution does not become a product-completion percentage.

Example typed questions:

```json
{
  "test_scope": {
    "type": "choice",
    "instructions": "Which boundary does the supplied test body and assertion establish? Classify only the supplied evidence.",
    "criteria": {
      "ui_fixture": "Client behavior against substituted owner responses.",
      "real_owner": "Actual owner persistence and readback are exercised.",
      "connected": "Actual browser, authorization, owner persistence and downstream boundary are exercised.",
      "none_match": "Evidence establishes a different boundary.",
      "insufficient_evidence": "Supplied code or execution evidence cannot establish the boundary."
    }
  },
  "next_check": {
    "type": "choice",
    "instructions": "Which supplied candidate check best distinguishes the unresolved explanations? Do not invent an action.",
    "criteria": {
      "CHECK_A": "The exact candidate action described as CHECK_A in state.",
      "CHECK_B": "The exact candidate action described as CHECK_B in state.",
      "none_match": "Neither candidate addresses the uncertainty.",
      "insufficient_evidence": "Insufficient observations to choose."
    }
  }
}
```

Use these together only if both independently use the same observations. Do not ask the second to assume the first's answer inside the same call. Candidate IDs are resolved locally; reject returned IDs outside the supplied set.

## 5. Decision handling and escalation

**Fixed escalation floors:** identity/auth/tenant boundaries, persistence or data-loss risk, changed external schema, cross-owner migration, transaction/recovery design, inconsistent business semantics, and release/rollback decisions require Astra-medium review of the relevant decision. Jev helps prepare evidence and focus that review. Deterministic failures are never overridden.

For routine reversible packets already inside an approved contract, a Jev screening result plus exact source verification and required executable checks can replace the full Astra pass. Executor still returns proof, and the integrator remains accountable. A second independent executor check is used where independence is required by acceptance. No unconditional “Astra on every packet” overhead.

Probability is not correctness. During the pilot, all Jev routing is advisory and verified. Provisional low-risk shortlist rule: top choice at least 0.90, margin at least 0.25 over runner-up, no-match/insufficient-evidence combined at most 0.10, and no escalation floor. These are conservative routing defaults, **not calibrated error guarantees or permission to automate acceptance**. Replace them only after held-out evaluation; high confidence alone never closes a finding.

Uncertainty path: retrieve one discriminating original excerpt/result, then at most one renewed judgment if evidence changed. If still unclear, stop asking Jev and send a compact capsule to Astra-medium. If a tool call fails, report once and use deterministic work/Astra as appropriate; do not produce a fabricated judgment or silently change models. No repeated calls on identical evidence seeking a preferred answer.

Cache unchanged judgments locally by requirement/rubric version, actual returned model version, evidence content hashes, source/diff version, environment/fixture and scenario. Time-sensitive runtime/readiness evidence invalidates when its freshness window expires. A cache hit reuses a prior judgment only, never a prior runtime pass. Changed dependency contracts invalidate affected entries. Start with the existing artifacts/ledger, not a new cache infrastructure.

## 6. Work loop and parallel slots

1. **Astra once per contract change:** approve packet family, invariants, file ownership, escalation floors and expected oracle.
2. **Local prefilter:** select changed requirement/scenario IDs; remove exact duplicates and completed unchanged work; retain all required checks.
3. **Jev decision only if ambiguous:** select evidence/next check, screen proof or rank remaining risks. Return selected IDs and typed outcomes, not long prose.
4. **Executor performs work:** Luna-high for approved low effort; Sol 6.1-high for medium/high; Astra-medium for exceptional execution. Never send coding to Jev.
5. **Tool verification + Jev semantic screen:** tools check behavior/artifacts; Jev compares a bounded claim with evidence where interpretation is needed. Reopen unsupported claims.
6. **Targeted Astra checkpoint:** novel/cross-owner/escalated work and release integration. Review all hard findings plus changed contracts; inspect originals rather than approving only a Jev summary.

After contracts stabilize, use coordinator + three disjoint executors; direct Jev calls need no dedicated agent slot. Reserve a slot for Astra-medium at defined checkpoints or release an idle executor. Do not keep a resident planner rereading unchanged context. File leases, shared service-test serialization and one deploy integrator remain unchanged. Batch independent Jev questions; do not create competing instructions from simultaneous evaluations of the same packet state.

Continuously rerank **on new evidence**: changed packet contract/diff, new failure class, owner integration result, release observation or reopened issue. Do not poll Jev on a timer, every tool result or every line edit. Routine successful deterministic output needs no model commentary.

## 7. Token measurement: demonstrate savings before claiming them

Distinguish three measures: main-context size, total model tokens across all models, and monetary cost. Lower output size or a cheaper model does not by itself prove lower total tokens.

Pilot one bounded set of about 12 representative judgments: source selection, routine packet routing, test proof classification, failure triage, UX transition gaps and report evidence. Include contradictory/insufficient evidence and at least two known escalation-floor cases. Do not run two full implementations just to benchmark the workflow.

For this one-time calibration, compare blinded Astra-medium and Jev judgments on matched capsules against a source/test-backed reference reviewed independently. Use prior genuinely comparable Astra usage if available; otherwise label matched comparison as limited judgment-only measurement. Keep some cases held out. Do not reuse a Jev verdict as the reference answer. After calibration, audit one representative case per materially changed packet family and all contradictions; adjust sampling based on observed errors.

Record per decision/packet: evidence and rubric hashes; returned model/version; selected choice and distribution; input/output token usage; cache/reasoning categories only when reported; latency; subsequent escalation; source retrieval/context forwarded; duplicate calls; correction/rework; eventual test/owner result. Record missing telemetry as unknown, not zero. Do not sum category subsets twice when provider totals already include them. OpenRouter-reported Jev usage and Codex/account percentages are not interchangeable.

Measure two outcomes separately:

- **Measured judgment savings:** `1 - (Jev-path reported tokens including escalation/retries / matched Astra-path reported tokens)`, only when both totals cover equivalent work and comparable token categories.
- **End-to-end task savings:** requires coordinator/executor/review/tool-context/repair usage across the full task. If those counters are unavailable, report partial telemetry and no aggregate saving percentage.

Adopt a use case when it reduces observed work without worse missed-defect/incorrect-routing outcomes on the bounded reference set. If Jev plus capsule preparation and escalation exceeds the comparable Astra pass, use Jev only for the higher-yield stages there. Sample size limits remain explicit; a small zero-error pilot is not proof of universal safety.

For this planning turn, the policy judgment reported 1,098 input and 132 output tokens. No matched baseline exists; **no savings percentage is claimed**. Preserve raw tool responses in the companion evaluation file.

## 8. Minimal rollout and acceptance

Immediate operating changes: call Jev directly for consequential ambiguity; use compact evidence, explicit unknowns and finite options; avoid duplicate full Astra reviews of approved low-risk packets; preserve all required tests and Astra escalation floors. These practices can be used now without application code changes.

G0 adds only small fields to the existing evidence ledger for judgment provenance and available usage. The initial cache can be a manifest lookup. Do not build a scheduler, model router service, new database or plugin. Any future automatic selection/dispatch requires the pilot and local validation of returned choices; this document does not claim such automation exists.

Done for this inclusion plan means the master review loop, specialist guidance and current-task pointer agree on direct Jev use and Astra-medium cap. Done for implementation remains the original real-owner, connected, role, UX and revision-specific acceptance—not a Jev score.
