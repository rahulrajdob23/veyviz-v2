# Staging completion handoff — 10 October 2026

**Complete the existing implementation and acceptance programme on `veyviz-staging`.** The historical result remains **111/133 families (83.46%), 22 open, zero new closures in this handoff**. The expanded-case denominator is not yet certified. Source publication, compiled output, signatures, health, a prepared runner and a cleanup receipt each prove only their own boundary.

Read [STAGING-COMPLETION-PLAN.md](STAGING-COMPLETION-PLAN.md) for execution order, [REQUIREMENTS-CROSSWALK.md](REQUIREMENTS-CROSSWALK.md) for all 22 exact open contracts and 17 packets, and [EVIDENCE-MANIFEST.json](EVIDENCE-MANIFEST.json) for source custody. This is a planning snapshot, not a second status ledger. Root maintains `context/ACCEPTANCE_LANES.json`, `context/CURRENT_TASK.md`, and the existing family evidence ledger. Later actual results supersede the dated observations here without changing frozen evidence.

## Immediate next actions

1. **Root release owner:** consume actual terminal results for the two already accepted signing jobs; do not submit them again. Qualify their singleton evidence, then run the three fixed remaining pairs and the budget-zero runtime issuer only when each predecessor gate passes. Preserve incomplete/failed results. Use the original `signing-next-pairs75/ROOT-HANDOFF75.md` and exact current source pins.
2. **While signing progresses:** prepare the narrow staging assertion adapters and fixture/subject manifest, plus Reports, native and performance evidence specifications. Use existing runners, APIs and contracts. Do not start a Windows service stack or another compiler/dependency bridge.
3. **Root:** finish held-chart/source/security/approval admission, canonical Terraform/Helm rollout, convergence and before/after smoke/auth/matrix. Record exact service restarts and pinned digests. This enables connected staging work; it does not close the 22 families by itself.
4. **Connected owners:** execute the controlled staging graph, complete each full oracle and expanded variants, independently cold-read, then clean up precisely. Resolve defects with the smallest maintained source change and affected-image release. Continue unblocked lanes until all requirements pass or a specific missing input prevents further independent progress.

## Target and source

Only target: project, namespace and Helm release `veyviz-staging`; cluster `veyviz-staging-gke-asia-south1`; application `https://staging.veyviz.com`; machine ingress `https://ingest-staging.veyviz.com`. Deployment entry point is `tools/deploy/invoke-veyviz-staging-deploy.ps1`; use Cloud Build, Terraform and Helm, explicit staging inputs/values, and `deploy-test` at execution. No direct Kubernetes mutation.

The clean published release source reported by root is `codex/release-v2` at `add0e00f084a4db71fcf2dbfdfa4bd7d214d1483`, in `C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2`. Primary `E:/vw/veyviz-mobile-app-v2` is detached and dirty; preserve its index, files, evidence and unrelated edits. These four new documents are written only in primary custody. Root integrates/publishes them when safe for the frozen release source; a documentation commit must not silently invalidate a build/runtime resume.

The older published handover commit `df89822a430d249d01a855f364cfca6d1cf5d2f9` is the preserved starting handover, not the current release tip. Before an execution or publication, root verifies current branch/ancestry/remote state rather than treating this snapshot as fresh Git proof.

## Last retained actual state

| Area | Retained observation | Consequence |
| --- | --- | --- |
| Signing72 | Canonical result: 33 historical IDs, 30 effective proofs, 8 pending, `completed=false`, exit 1. Result SHA `f886eb236dc8999a262ff6b2aa91b9e4e9ac381c0671606bd5a8b6d12a0d6007`; independent known-identity closure SHA `809f8a4af4bf701ab7d7b4b8eb20c899def00a733a28eb0c62645e4a396ec5cb` covered 1,403 identities. | Keep the failed original monitor and incomplete historical descendant census. Independent physical closure does not rewrite the monitor to success. |
| Two accepted jobs, metadata83 update | Signaling `2cfcfd26-d47b-40c9-ac23-5dd6a1356970` SUCCESS, finished `2026-10-09T17:52:04.702147Z`; operator `4497a40d-648f-4bea-8485-6b7fe837b8c0` SUCCESS, finished `2026-10-09T17:52:16.581557Z`; each has14SUCCESS native steps including scan/sign/attest/verify. | Native job status only: the full object/policy qualification is still required. Current distinction is30qualified +2nativeSUCCESS/unqualified +6notlaunched, not32qualified. No duplicate launch. |
| Remaining signing | Prepared pairs: proxy+tenancy, topology+vernemq, Watchlist+Web. Final requirement: 39 historical / 38 effective and budget-zero runtime issuance. | Each pair requires exact prior result, current proof/security captures, genuine issuance and independent closure. Prepared code is not issuance. |
| Reports | Replacement build `78687b06…` SUCCESS; exact image `sha256:a00dea60d49ac397ebdf40e25772445a5d67e4a4db4bbacc0fb2a6917dfae40d`; unchanged validator55 allAdmitted PASS. Original failed Reports job retained. | Live image principal, credential isolation, sandbox, effective egress and fresh customer PDFs remain unrun. Resolve full job/source pins from original receipts before use. |
| Web | Build `7118523c-7483-417e-83eb-1bf3ba469145` SUCCESS, source `400a92a6420b3aa30bbd863b5aca9210836048e7`, image `sha256:a8b93fe10c7f66bb8a07d28fd5aeb5ffa9d29e8dfbf72255ee88d5f1f001ed97`; Next 15.5.24 / TypeScript 5.9.3. | Reuse the frozen qualified affected artifact and its provenance; do not rebuild unchanged Web for a cancelled Windows harness. |
| Optional compiler80 | Uploaded 743 files / 8.7 MiB; SDK returned source-object 403/INVALID_ARGUMENT, no job ID. Acceptance remains uncertain; failure independently closed. | Off the release critical path. No auto-retry. Any future diagnostic first establishes whether a job exists; successful compiler39 used the explicit release-evidence source bucket. |
| Metadata83 partial failure | Two raw successful native job readbacks were preserved. Third compiler80 census failed on command/filter redirection; parent final receipt then failed for missing `Write-New78` helper, exit1. Current-only reconciliation found zero SDK processes and physically acquired the mutex. | Original guardian receipt and historical recorded vector remain unavailable; `resourceAdmissionQualified=false`. Retain partial outputs/failed logs; source80 no-job census is not established. This is not complete historical cleanup. No new cloud submission or runtime write occurred. |
| Permissions | Source70/source04: 38 controls pass, exact 31-route/93-request expectation preparation; no product requests or owner writes. | Existing staging matrix covers 15 UI routes/two roles. Full P01/P02/LP10 need minimal real staging adapters and admitted subjects/owners. |
| Incident performance | Scoped 46,300-row/113-history comparison: candidate DISTINCT_SCAN 50 documents/51 keys/4 ms versus 46,300/473 ms; query p95 440→2.68 ms; nine unit/four cold checks pass. | Historical controlled evidence only. Complete pipeline, concurrent ingestion and five-minute staging contract remain unrun. |
| Connectivity | Watchlist TLS and least-privilege Helm source integrated in the `400a92a6…` source lineage. | Actual business RPC, token/CA/hostname checks, unrelated-caller denial and separately required LPR path remain unrun. |
| Phone | Human connected Samsung `RZ8RB02EZ6B`; package `ai.veyviz.mobile.v1`; EAS project previously created and verified by ID. | Device metadata, installed APK/signing/source identity, app sign-in and lifecycle proof are not established here. Phone53/73 are protocol-source preparation only. |

## Current execution corrections

Server acceptance now runs against qualified staging services and controlled staging fixtures. Laptop work is cloud command control plus the actual connected phone. **Do not run, recover or expand a Windows product test stack before release or after release.** Local database/owner recovery, the Windows full-stack harness and further native compiler/dependency expansion are retired. The user's override retires the local placement of `pnpm run release:docker:verify`; carry its required equivalent assertions to Cloud Build/staging and report any unmet assertion without claiming a pass. Existing local results remain useful only for their actual function/owner/contract scope; they do not become new staging passes.

**An acceptance bug affecting one image builds/signs/deploys only that image. Documentation changes build zero images.** Reuse every unaffected qualified digest, signature and source-provenance entry in the complete release manifest. Expand an image set only for a demonstrated shared-dependency impact. The initial eight missing image qualifications are a distinct initial-release obligation, never a reason to rebuild or re-sign all 38 after one bug. Preserve unselected workload/configuration output and verify the controller actually honors the selected overlay; do not assume an early `RuntimeValuesPath` survives later generated-overlay assignment. The narrow helper's qualification remains to be proved with complete held305-copy/304-identity before/after comparison and exact actual restarts.

**Audit all 111 historical passes for impact before B04/G0/G2 completion.** For each exact ledger ID classify unchanged valid evidence at its original scope, affected proof needing an actual staging rerun, or disproved proof requiring reopening. Trace shared auth/media/owner/config/migration dependencies transitively. Historical111 remains separate from current-staging-verified and expanded-case counts; no current-staging count is certified here. Do not rerun unchanged families indiscriminately, and do not let historical totals conceal regressions.

Root continues only the existing deployment during this handoff turn; these documents authorize no additional execution by their author and claim no runtime acceptance this turn.

This change supersedes old local-launch instructions, old runtime stop labels after the explicit human resume, and the older Astra-medium ceiling for this specifically requested Astra-HIGH planning/review. It does not enlarge credential, recipient, mutation, resource or rollout authority. The heartbeat remains PAUSED; do not resume it.

The exact P01/P02/LP10 local runners have local host, database, realm, original-state and fault-control assumptions. Replacing their URL is not a valid migration. Preserve their assertions and implement only the missing connections to real staging APIs, dedicated human subjects, machine identities where required, read-only privileged owner evidence, and supported inverse operations. If a required staging fault cannot be safely produced through supported controls/canonical release, retain the local proof and hold that specific staging variant.

## Authority, privacy and custody

Carry forward verified approvals. User has authorized cloud compute/deployment and USB work in the existing scope; do not ask again about laptop RAM, Chrome or the existing EAS project. Before consuming login/reset/grant/lease budgets, reconcile their actual receipts and supported session lifecycle. Numeric remaining allowances are unknown until reconciled. No counter reset, forged session, admin-as-viewer, machine-as-human, one-tenant login workaround or stale preimage restoration.

N09 already has exact recipient/message/JPEG, `Snapshot attached.` footer, and actual-event-time substitution approvals. Keep identities and message bodies in their restricted original packets. Actual event freshness must be below 120,000 ms; all other approved fields stay exact. Unknown provider acceptance stops automatic retry. Provider acceptance is not recipient delivery.

No DNS/traffic/Secret Manager payload changes, backfill, restore or destructive cleanup are implied. Fixture cleanup is limited to declared run-owned inverses; preserve ordinary users and failing evidence. Credentials/private overlays stay in the inherited operator channel; do not copy values into docs, argv, logs or prompts. CurrentUser-DPAPI custody is tied to its original user/host.

The earlier evidence archive excluded live database engine stores and contains one explicitly unsealed active log snapshot. It is not a consistent database backup. The performance supplement is separately retained at `artifacts/performance-investigation-20261008-0930/REPORT.md`; do not assume a source clone or earlier archive includes it. Secure transfer is a separate authorized operation; this handoff transfers no payload externally.

## Coordination and review

Use eight logical domains with four actual agent slots including root. Root owns shared Helm/migrations, release source, signing/runtime commands and final ledger. Disjoint owners rotate through the available three execution slots; dispatch is not proof of activity. Consume terminal results and exact holds before reuse. Reserve independent cold/review capacity at the appropriate gate.

Jev is a bounded evaluator through the named OpenRouter route, not a coder or acceptance authority. Astra-HIGH reviews this integrated plan and consequential contracts; root stores exact Jev/Astra review receipts separately. These documents do not predeclare those reviews as passed. No further Ultra is authorized. Use compact fresh briefs; checkpoint at 80k context and hand off before the 100k hard guard. Record native input/cached-input/output/reasoning/latest-context metrics; cached input is a subset, not extra consumption. Do not invent billing, remaining balance or causal speed comparisons.

## Save-progress receipt

- Project state: this staging completion handoff, exact open-family/packet crosswalk and source-evidence manifest added. No acceptance status changed here.
- Lessons retained: source/build/cleanup is not runtime acceptance; never repair a stale seal by editing counts; never repeat an uncertain provider submission; never turn a local harness URL change into staging proof.
- Temporary scope: staging-only execution, current signing continuation and specific Astra-HIGH review. No global durable rule or voice memory changed.
- Open: complete runtime release, real subjects/fixture/owner admission, all 22 families, expanded variants, performance/security/release obligations and independent review receipts.

Skipped here: builds, SDK calls, tests, credentials, browser/phone queries, deployment, fixture writes and external sends. Risk: all runtime observations age; refresh exact jobs, provenance, health and authority before execution.
