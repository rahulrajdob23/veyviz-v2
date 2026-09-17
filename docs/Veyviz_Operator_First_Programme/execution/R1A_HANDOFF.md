# R1A source handoff — release incomplete, not deployed

The complete extracted package is present: all371 manifest entries matched, including both original handoffs, original archive, controls, packs, prompts, examples and screen briefs/maps. SET-01 reconciled every original ID:169 implementation jobs and149 verification cases. Independent review validated all1406 evidence/test references at their declared source, historical branch or preserved dirty worktree. Dispositions:11 KEEP,17 REBASE,159 TEST-ONLY,131 REIMPLEMENT,0 DROP. Mapping a requirement does not mark it satisfied.

Selected branch: `mtp/operator-first-integration`, at `E:/vw/integration/.worktrees/operator-first-integration`. Product-source candidate: `029d069aecd1e54b3deb62212c9977dc2fe54376`. Source fetched twice during execution remained `2b08cd7dca266891c2c39d64eb6c2ccce3cc89c1`. Existing unfinished branches and dirty Forensics/Rules work were preserved. One writer per resource used separate working copies; each product slice received independent correctness/security and product/data review, then integrated serially. Leases are released except the programme documentation steward.

## Customer problem → change → actual test → staging check → blocker

| Customer problem | Implemented source change | Actual result | Human staging check | Remaining blocker |
|---|---|---|---|---|
| A count can mean people present, crossing activity or an estimate; missing data can look like0. | Additive `operator.fact.v1` keeps units/method/scope/quality distinct, unavailable explicit, real zero valid, approved exterior balance separate. Existing wireV2 retained. |18 contract tests pass, including87 direct people,3/1 crossings,230/232 estimates, missing baseline, calendar/DST and normalized duplicate boundaries. Passed after integration. | Steps2–4 in HUMAN_UI_VERIFICATION.md after paired readers are deployed. | Current endpoints/screens still use their old DTOs; this source contract is not customer-visible. |
| Day rollover can reset a current count or use the viewer's clock. | Required admin-confirmed site policy shape and UTC half-open business-window functions, including DST ambiguity handling. | Included18-test pass; Kolkata07:00, UTC,23/25-hour day and invalid/nonexistent boundaries checked. | Steps5–7; current measurements must survive the business boundary. | Persisted site policy, D02 counter/day strategy and paired D04/D05/E07 consumer migration remain. No reset was removed. |
| Retries or process loss can change crossing totals. | Internal immutable Mongo ledger, full source identity, content conflict, majority+journal acceptance, scoped bounded exact queries. Review fixed reassignment double-count and malformed Unicode. |52 unit +1 real Mongo test pass. Actual Mongo8.0.29 crash/restart preserves500 facts; full/replay fixture stays950 unique,600 entries,350 exits; wrong-tenant access denied. Integrated service build and136 new/existing Analytics tests pass. | Step8 only after a real source adapter and all readers are ready. | Core is unregistered. Camera-side replay identity, current-authority adapter, collection retention/hold/purge, worker recovery and capacity acceptance remain. Single-member restart is not replica failover. |
| Stale ownership documentation points Legal at the wrong database technology. | Legal catalogue/schema/generated references now match its existing Mongo owner, database name and URI-file mount. Provider extraction is bounded to each catalogue object. |66 merged tests,3 standalone checks, generation freshness and data-authority build pass. Independent review also exercised8 negative mutations. | No changed screen. Operator compares owner record with sanitized Legal config/mount evidence. | This corrects Legal metadata only; full D06 startup/physical collection/purge reconciliation remains. No runtime binding or data moved. |

Source IDs partially addressed: D01-T01/T02 and arithmetic/query semantics; D02 policy/range foundation; D03-T01/T02/T03, D08-T03 and bounded local replay/recovery cases; D06 Legal metadata subset. The per-row original reconciliation remains the base observation; this handoff and committed validation files record additive progress. No complete application pack or full R1A acceptance is claimed.

## Exact verification record

- Package/reference only: original146 checks; programme113; reference20. Original files retained byte-identical; supplied verifier output ran in an isolated copy.
- Execution records:17 checks, including graph cycles, coverage and competing-writer refusal. This is not application certification.
- Contracts: `pnpm --filter @veyviz/contracts build`, `node libs/contracts/src/operator-facts.test.mjs`:18 PASS at integrated `b6aa4580`.
- Analytics: `node node_modules/@nestjs/cli/bin/nest.js build` from `services/analytics`:PASS at `8ce0d123`; initial root-directory invocation could not locate the CLI and was superseded by this correct working directory.
- Analytics merged tests: direct Node Jest on exact-crossing-ledger, Analytics service, queries and Redis-retry specs:4 suites/136 PASS at `8ce0d123`. Expected mock error logs are not staging outages.
- Real Mongo:53 PASS at rebased source `6a965e82`, evidence committed in `8ce0d123`; actual source hashes are in `services/analytics/src/operator-first/VALIDATION.json`. Separate abrupt process-restart proof PASS. Task helper stopped and loopback port closed. No customer database used.
- D06 merged: Node test runner on catalogue, config-schema, generator and tenancy-contract-set specs:66 PASS at `029d069a`. Catalog/config/env-reference checks PASS; regenerated outputs produced an empty scoped Git diff. `pnpm --filter @veyviz/data-authority build`:PASS. Imported billing/tenancy tests do not activate checkout.
- `pnpm run release:docker:verify`:FAILED precondition, `.env.local.vm` absent. Docker engine also unavailable. Not bypassed or labelled passed.
- Existing staging baseline: runtime5/5 PASS; auth-entry9/9 PASS; protected-route matrix2 PASS/1 FAIL because no separate viewer credentials. These ran against the already deployed images, before any new rollout. No R1A live acceptance is implied.

Raw test/review logs are under `execution/evidence/`; actual local database proof and reproducible harness are under `artifacts/operator-first/local-mongo/` in the integration copy.

## Staging and design truth

Only target: `veyviz-staging`, cluster context `gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1`, namespace/release `veyviz-staging`. Observed Helm revision30; inspected relevant image provenance reports source `aa1588014190618e5b75692c3d3f12c09afd0c84`, build `fa258098-b15d-43c0-9dda-bb14c7834bc6`. Digests are recorded in sanitized evidence. **Services restarted by this task: none. New build/deploy/Terraform plan: none.**

Baseline URLs checked include `https://staging.veyviz.com/api/healthz`, `/api/healthz/deep`, `/login` and the protected routes listed in the existing browser matrix. An actual authenticated dashboard reference was captured; `/en/analytics` redirected to `/en`. One count-card design proposal was actually generated. It is not approved or implemented, and full element/state mapping remains incomplete. See DESIGN_STATUS.md. No image-to-code implementation, PWA/Arabic walkthrough or manual verification is claimed.

Exact human acceptance procedure: HUMAN_UI_VERIFICATION.md. Its fixtures are specifications, not staged data. Person/name/time/results remain **NOT_RUN**. No real alert fixture was sent; verified dry-run or isolated recipients are still required.

## Resume and rollback

Resume this branch; do not recreate SET-01 or redo accepted source slices. First lock the actual source-adapter contract and collection policy, complete the paired site-policy/readers and full D06 ownership obligations, then finish the image/map/approval gate. Keep current base alerts working. Do not switch reads or retire reset/legacy paths before their cohort tests pass. Measure controlled staging input/replay and limits after safe test scope is prepared. R2 remains blocked; P0 remains closed; subscriptions/checkout remain held; operators control feature grants.

The release steward has inspected the canonical `tools/deploy/invoke-veyviz-staging-deploy.ps1` and forwarded supported options. Eventual deployment uses a frozen pushed SHA, affected Cloud Build images, digest-pinned Helm and any required reviewed Terraform plan. No guessed environment flag, DNS, quota or secret mutation is bundled. Previous digest presence/pullability must be checked before selecting rollback; recorded provenance alone does not prove rollback readiness.

There is no new staging release to roll back. Reverting these source commits removes the unregistered source slice and metadata correction. Once a customer writer is later registered, rollback must retain exact accepted facts and coherent receipts; do not delete data or return to sampled exactness claims.
