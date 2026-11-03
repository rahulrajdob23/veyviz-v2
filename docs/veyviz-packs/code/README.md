# Code supplied with the work orders

**2 November recovery.** Original baseline seed diffs are preserved for traceability and new worktrees only. Check isolated candidate and later main source before editing. Do not reapply current-notice or history changes to U1 just because this bundle includes a seed. Optional structural Cloud job checker is documented in controls/RECOVERY-TOOLS.md.

The three unified diffs contain source and narrow regression-test edits against the exact reviewed GitHub blobs. They were checked with git apply --check in an isolated source snapshot. They have not been built in the repository's Cloud Build environment or accepted on staging. The shipping decision belongs to the owning pack after its scoped checks. They are starting changes, not the complete implementation of their packs.

| File | Owner | Scope and outstanding work |
|---|---|---|
| 01-current-tenant.patch | U1 | Accepts the authenticated tenant when the optional repeated body tenant is omitted; explicitly rejects a different body tenant. Extends relay fixtures to include missing, present and mismatched tenants. D4 still has to implement binding-level committed changes for mixed frames. |
| 02-latest-camera-receipt.patch | D1 | Selects the latest applied readiness receipt per tenant/site camera before capping resulting cameras; includes deterministic tie-break, bounded Mongo execution and query-shape assertion. Preserves the older one-receipt-per-camera read semantics. D1 must complete per-assignment/stream readiness, index and actual high-history fixture, including timeouts. Do not use this intermediate query as proof all independent jobs are ready. |
| 03-live-inventory-limit.patch | U5 | Handles the trusted three-path expansion for a validated inventory up to 1,000 cameras, preserving public raw-path cap. Tests 333/334/1,000, oversized inventory and raw request. U5 still must page MediaMTX correctly, restrict inventory upstream, test active paths beyond page one, handle unavailable controls and measure click-to-first-frame. |

One owning worktree per patch. Example when the bundle is beside the original checkout:

```sh
git apply --check ../veyviz-packs/code/03-live-inventory-limit.patch
```
 For a separate worktree, refer to the actual absolute path to the extracted bundle. If git apply --reverse --check succeeds instead, inspect whether it is already present and use evidence rather than applying twice. If both checks fail, compare at the named symbols and hand-adapt once; do not reset or force. Apply only after a clean preflight, inspect git diff --check, run the named Cloud tests and verify the deployed feature.

See data-kernels.md and packs/I1.md, I4.md, U1.md and U2.md for code shapes for identity, durable acceptance and ACK, transactional counter updates, sampling and safe dispatch. These sketches describe changes to existing methods and models; identifiers marked as proposed need actual integration and migrations before compiling. They are not alternate application libraries.
