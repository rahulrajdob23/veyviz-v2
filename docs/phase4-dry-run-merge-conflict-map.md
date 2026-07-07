# Phase 4 Dry-Run Merge Conflict Map

## Summary

- Date: 2026-05-13
- Current branch: `codex/phase4-dry-run-merge-map`
- Current HEAD before report commit: `0ab4a3298c78a335a54dbff1c46817932db4e2d0`
- Merge source: `origin/veyviz_hub_with_dashboard`
- Merge source SHA: `26785dda9ad34213ec427929f45afb7a60d652b0`
- Command run: `git merge --no-commit --no-ff origin/veyviz_hub_with_dashboard`
- Result: conflict
- Merge state: aborted with `git merge --abort`
- Post-abort status before writing this report: clean

The dry-run merge does not cleanly merge. Git reported content conflicts in
`context/CURRENT_TASK.md` and `libs/shared/src/index.ts`. The larger merge-forward
risk is not the conflict count; it is the broad product-branch delta against the
GKE migration baseline, especially deletion of current GKE/K8s manifests, render
outputs, docs, and validation tooling if the product branch version is accepted
blindly.

## Conflicted Files

| File | Likely owner / area | Risk | Conflict shape | Recommended resolution rule |
| --- | --- | --- | --- | --- |
| `context/CURRENT_TASK.md` | Codex task-state / handoff notes | Medium | Current branch contains Phase 3/GKE runtime execution state; source branch contains completed enterprise LNPR/LPR closeout plus Redis auth split history. | Do not mechanically combine stale task states. Rewrite this file to the active Phase 4 state after merge-forward, preserving only still-relevant blockers and links. Keep historical product work in logs/artifacts or dedicated handoff docs, not as the active task. |
| `libs/shared/src/index.ts` | Shared package public API | High | Current branch exports GKE migration/catalog modules: `capability-pack-catalog`, `service-pack-catalog`, `menu-projection`, `tenant-deployment-profile`, `tenant-deployment-rendering`. Source branch adds product modules: `camera-calibration`, `operations-ledger`, `redis-publisher`. | Resolve by unioning required exports. Do not drop GKE catalog/profile exports while the migration baseline still uses them. Add product exports only when the corresponding modules are also present and type/build validation passes. |

## Special-Path Risk Map

| Area | Merge result / observation | Risk | Recommended resolution rule |
| --- | --- | --- | --- |
| `package.json` | Auto-merged. Source adds `check:redis:memory`, `smoke:phase0-legal`, and `ioredis`; source removes dashboard-live load-test scripts and the direct `js-yaml` dev dependency. | High | Manually reconcile scripts and dependencies. Keep GKE validation dependencies, especially `js-yaml`, because current `tools/k8s/*` and `tools/gke/*` import it. Add product Redis/legal scripts only after their files are included. |
| `pnpm-lock.yaml` | Auto-merged, with dependency graph churn matching package changes. | High | Regenerate with `pnpm install --lockfile-only` or equivalent only after final `package.json` decisions. Do not hand-edit lockfile conflicts. |
| `libs/shared/**` | Direct conflict in `libs/shared/src/index.ts`; source also adds camera calibration, operations ledger, redis publisher types and removes GKE catalog/profile modules in ref-to-ref diff. | High | Preserve both product domain additions and GKE migration domain modules where consumers still reference them. Run shared package build/typecheck and all affected service tests after resolution. |
| `deploy/k8s/**` | Ref-to-ref diff shows deletion of the entire current K8s baseline from the source branch side: 339 files under `deploy/`, with `deploy/k8s`, overlays, base manifests, ArgoCD, image digest placeholders, and profiles gone. | Critical | Treat current GKE branch as authoritative for `deploy/k8s/**`. Do not accept source-branch deletions unless a specific GKE file is intentionally retired with a replacement. Product changes should be layered into existing manifests, not allowed to erase the baseline. |
| `tools/k8s/**` | Source branch lacks the current K8s validation and helper suite; ref-to-ref diff marks all current image, media-proof, tenant-profile, runtime-config-controller, and kustomize validators as deleted. | Critical | Keep current GKE tools as authoritative. Only add product-side tools after checking they do not replace GKE validation gates. |
| `tools/gke/**` | Source branch lacks current GKE command-plan and readiness validators; ref-to-ref diff marks all current GKE helpers/tests as deleted. | Critical | Keep current GKE command generators and readiness validators. Reconcile any product runtime assumptions into tests instead of deleting tools. |
| `docs/gke/**` | No `docs/gke/` directory-specific delta was observed. However, root-level GKE docs such as `docs/gke-image-build-push-plan.md`, `docs/gke-phase3-readiness-aggregator.md`, and related K8s docs are deleted in the source-branch ref-to-ref diff. | High | Keep current GKE/K8s migration docs unless superseded by an explicit Phase 4 document. Product docs can be added alongside them. |
| `docker-compose.vm.yml` | Auto-merged. Source changes VM compose runtime, including Redis/auth/runtime service wiring. | High | Manually audit compose changes against GKE migration assumptions. Keep local VM validation behavior intact; do not let VM-only runtime changes silently alter GKE baseline expectations. |
| `services/runtime-config-refresher/**` | Auto-merged changes in `src/main.mjs`, `src/renderers.mjs`, and renderer tests. | Medium | Reconcile product runtime rendering changes with current GKE runtime-config consumer contracts. Run focused runtime-config tests after final resolution. |
| Service Dockerfiles | `apps/web/Dockerfile` modified, `services/runtime-config-controller/Dockerfile` deleted, `tools/redis/Dockerfile` added. | High | Keep any Dockerfile required by current GKE image inventory/build-readiness gates. Accept product Dockerfile changes only after rebuilding the image inventory and confirming service ownership. |
| Generated artifacts | Source branch adds 696 `apps/graphify-out` and `services/graphify-out` files, totaling about 418k inserted lines. | Medium | Decide whether generated graph outputs belong in repo before merge-forward. If retained, isolate them from product/GKE source changes and exclude them from conflict resolution noise. |
| `rendered/k8s/**` | Source branch deletes current rendered K8s outputs. | High | Preserve rendered outputs only if they remain canonical migration evidence. If regenerated, do it from the resolved `deploy/k8s/**` baseline, not by accepting deletion. |
| VM/deploy scripts | Source branch changes `vm-setup/*`, Docker TLS/Caddy files, and related runtime bootstrap assets. | Medium | Review separately from GKE baseline merge. Do not run VM/cloud commands during resolution. Keep `.env.vm` untouched. |

## Resolution Plan

1. Start from the current GKE sync branch as the owner of migration baseline files:
   `deploy/k8s/**`, `tools/k8s/**`, `tools/gke/**`, rendered K8s outputs, and GKE/K8s docs.
2. For product branch application/runtime work, selectively forward-port product changes into the GKE branch rather than accepting branch-wide deletes.
3. Resolve `libs/shared/src/index.ts` with a union of still-owned GKE exports and product exports, then verify all referenced modules exist.
4. Reconcile `package.json` before lockfile work. Keep `js-yaml` while current GKE/K8s tooling imports it, add `ioredis` for Redis tooling if the product files are included, and decide explicitly on removed load-test scripts.
5. Regenerate `pnpm-lock.yaml` from the reconciled package manifest.
6. Audit `docker-compose.vm.yml`, service Dockerfiles, and `runtime-config-refresher` changes as runtime-surface changes, not as blind merge acceptances.
7. Exclude or explicitly justify generated `graphify-out` artifacts before final merge to keep review and validation tractable.
8. After final resolution, run focused checks for shared types, runtime-config refresher, package/lock consistency, GKE/K8s validators, Docker image inventory/readiness, and `git diff --check`.

## Commands Run

```text
git rev-parse --show-toplevel
git branch --show-current
git status
git fetch origin
git rev-parse origin/veyviz_hub_with_dashboard
git merge --no-commit --no-ff origin/veyviz_hub_with_dashboard
git diff --name-only --diff-filter=U
git ls-files -u
git diff --cc -- context/CURRENT_TASK.md libs/shared/src/index.ts
git merge --abort
git status --short
git diff --name-status HEAD..origin/veyviz_hub_with_dashboard -- package.json pnpm-lock.yaml libs/shared deploy/k8s tools/k8s tools/gke docs/gke docker-compose.vm.yml services/runtime-config-refresher "runtime-config-refresher" ":(glob)**/Dockerfile*"
git diff --shortstat HEAD..origin/veyviz_hub_with_dashboard
```

## Validation Notes

- Merge was aborted successfully.
- `git status --short` was clean immediately after `git merge --abort`.
- No production, VM, or cloud commands were run.
- No merge result was committed.
