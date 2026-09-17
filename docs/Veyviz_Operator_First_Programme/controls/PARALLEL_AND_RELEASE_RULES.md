# Parallel execution and phase gates

## One integration owner; no parallel programmes
Use execution-time `origin/integration/mtp`; reconcile `mtp/vip1-integration`, all active worktrees and current programme records. Create/resume `mtp/operator-first-integration` only if no existing compatible integration branch should be retained. Do not reset another branch or run any coordinator from sources/. Document the selected branch in PROGRAM_STATE.

## Worktree safety
One unique writable worktree per active lane. Reviewers get separate detached worktrees. No `reset --hard`, `clean -fdx`, blanket checkout or auto-stashing another person's files. Root lockfiles, shared contract exports, global service registration and combined permission catalogue edits have one steward. Localization files and apps/web also have one writer unless exact file leases are subdivided and proven disjoint. Batch worktrees do not imply multi-GiB cost; measure disk/RAM/process capacity and limit concurrency accordingly.

## Resource locks
Before launch, acquire all resources in RESOURCE_OWNERSHIP.json atomically. Pack E01, E02, E03, E04 and E08 all involve the Alerts owner and therefore cannot independently edit the same Alerts service at the same time. Implement their co-dependent pieces as an owner-owned slice, or sequence packs. The same applies to Analytics D01/D02/D03/D08 and later storage/rule work. Backend and Web may progress in parallel against locked fixtures. Never resolve a contract conflict by creating a second schema.

## Launch waves
R1A: contract/data authority preparation, analytics correctness owner, independent QA/design baseline; topology/time changes via explicit leased topology sublane.
R1B: one Alerts acceptance/evidence/delivery slice, one Topology applied-config slice, evidence storage owner, contract-review steward; no second Alerts writer.
R1C: Alerts review/staff-workflow owner, Analytics quality/typed-threshold coordination, Web source-screen image-first owner. Shared severity contract first; deployment release waits for all paired migrations.
R1D: Reports data-owner plumbing and frozen facts; Forensics/fact-tool retrieval; QA and deploy validation. E12 is the integrated gate across all R1 outcomes.
R2: Dashboard backend projection, operator-grant/time setting projection, image generation/function mapping, then one Web owner. Deploy/read back before R3 changes activate.
R3: contract slice -> topology/setup/readiness, analytics rule runtime, Alerts severity/recipients, design. Web once image+contract ready. Stage narrow end-to-end slices R3a setup/readiness, R3b rule/grade, R3c delivery/actions; preserve one active implementation per feature.
R4+: use pack dependencies and resource locks; no bypass of prior release acceptance. Optional future design planning may run read-only while an earlier release is underway, but not consume the deployment queue.

## Source pack dependencies
The original source packs reference one another in cycles because they describe a business workflow, not an executable build DAG. Do not discard those obligations to break a cycle. Contract-lock shared shapes first, implement same-owner co-dependent parts in one slice, and require end-to-end evidence at R1D. New IMPLEMENTATION_GRAPH.json is the execution DAG.

## Before review and merge
Fetch; compare current integration SHA; rebase only the lane's own commits; rerun gates on rebased result. Validate path leases, index/data migrations, permission changes, i18n and no secret leakage. Two independent reviews (correctness/security and product/data/UX) must identify evidence, not simply approve text. One merger runs at a time. Rerun relevant tests on merge result; do not trust lane count claims. Freeze accepted commit for deploy.

## Staging execution
Read current AGENTS/context and actual `tools/deploy/invoke-veyviz-staging-deploy.ps1` parameters. It pins the staging environment; do not supply a guessed EnvironmentName. Current approved Cloud Build, Terraform plan and Helm procedures only. Build affected images, capture digests and approved plan; never share a deployment lock between sessions. No unrelated DNS/certificate/quota changes. P0 stays closed unless a new smoke test provides a new regression, handled separately.

## Release acceptance
Source test, mock, schema validation, deployed service readiness, provider end-to-end and manual UI are distinct evidence classes. Every release has one frozen SHA, migration versions, image digests, feature flags, site/tenant fixtures, rollback trigger and evidence path. Test notification provider dry-run or dedicated recipients BEFORE any alert-generating scenario; live WhatsApp/email must not message real contacts. Run desktop/mobile-PWA/Arabic and viewer-denied flows; native mobile artifact is a separate distribution, not delivered by Helm.

All R1 mandatory tests must pass before R2 activates. A missing supplier dependency is BLOCKED for that path, not PASS; owner may explicitly accept a partial release with recorded limitations, never an agent's silent waiver. Resume the remaining scope with exact pack IDs.
