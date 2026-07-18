# Total Production Closure GO/NO_GO

## Decision

`NO_GO`

Branch: `codex/tpc-final-integration`

Evidence head: `c18e2972`

Final deployed Helm revision: `358`

This document is the single current hard-gate matrix. Older closure artifacts
remain historical evidence and do not override it.

## Current Hard Gates

| Gate                               | Result | Human meaning                                                                                                                                                               |
| ---------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture owner boundaries      | PASS   | Gateway, Topology, DB, native LPR, and Ledger authority changes are deployed and proven.                                                                                    |
| Final images digest-pinned         | PASS   | Final changed Alerts, Device Identity, IAM, and Policy Audit images were built by Cloud Build and deployed by digest.                                                       |
| Terraform release plan             | PASS   | The final plan had zero resource changes, so no apply was required.                                                                                                         |
| Helm deployment                    | PASS   | Revision 354 deploys the bounded Policy Audit verifier and verified-TLS IAM caller.                                                                                         |
| Workload convergence               | PASS   | Affected deployments and app health converged; the secure IAM bootstrap hook completed.                                                                                     |
| DB owner migration/readback        | PASS   | Thirteen service authorities are live; shared fallback is removed; cross-database access is denied.                                                                         |
| Internal identity/dependency paths | PASS   | Dedicated token and owner-facade dependency checks pass.                                                                                                                    |
| Runtime protected-route smoke      | PASS   | Health and authenticated owner-route checks pass on the deployed release.                                                                                                   |
| Final two-tenant release UAT       | FAIL   | Tenant discovery, the shared-user workspace picker, and KGF workspace naming now pass live. The remaining complete product-chain proof still requires KGF legal acceptance. |
| Stream/edge/observability matrix   | FAIL   | Observability, native LPR, and Ledger pass, but five-camera SD+HD_AI continuity failed with 47,015 drops and thermal history.                                               |
| Provider/vendor/Forensics canaries | FAIL   | Report SMTP and AiSensy passed. Alert SMTP auth is repaired, but the send cap is exhausted; webhooks are paused; Forensics callback awaits legal acceptance.                |
| Restore/rollback acceptance        | FAIL   | Mongo/GCS readback and Helm rollback pass. Cloud SQL restore remains required, and historical Policy Audit chains are invalid.                                              |

Result: `8/12` hard gates pass. Production remains `NO_GO`.

## Architecture Claims

| Claim                           | Current status      | What that means                                                                                                              |
| ------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| API Gateway mini-monolith       | PASS                | Domain state and decisions moved behind service-owned facades; gateway retains auth, validation, routing, and translation.   |
| Shared database ownership       | PASS WITH CONDITION | Service authority and Mongo restore/readback pass. Cloud SQL disposable restore is a pre-customer-data condition.            |
| Topology overload               | PASS                | Topology retains inventory/calibration; Device Identity, Runtime Config, Legal, and Policy Audit have separate owners.       |
| Analytics/LPR/Ledger coupling   | PASS                | Native LPR is authoritative and Ledger replay/restart is independent; Analytics consumes facts rather than owning authority. |
| Readiness document sprawl       | PASS                | This matrix is the only current decision; older proof files are historical inputs.                                           |
| Dual runtime                    | PASS                | GKE/Terraform/Helm/Cloud Build is production. Compose is local validation only.                                              |
| External integration weak links | BLOCKED             | Stream continuity, receiver callbacks, final provider correlation, and Forensics callback are not all proven.                |

## Exact Remaining Work

1. Generate a fresh Product-owned enrollment package for Pukalakkatt device `test`, install it on the actual connector, and capture active-certificate readback. The prior serial is present but manually revoked and must remain rejected.
2. Operator accepts the current KGF legal documents; run fresh KGF and Pukalakkatt UI/API UAT and the post-repair Forensics callback.
3. Stabilize the Raspberry Pi path with wired networking/cooling or decode-once fan-out; rerun simultaneous five-camera SD+HD_AI readers.
4. Configure webhook receivers. Grant a new bounded provider-send allowance only if post-fix alert-email acceptance must be proven now.
5. Run the approved disposable Cloud SQL restore/readback before any customer data is onboarded.
6. Establish an audited Product-owned Policy Audit chain epoch for the approved
   pre-production reset, then verify fresh tenant chains.

## Tenant Discovery Closure

Revision 357 fixes the discovery regression without hardcoded per-user routing.
IAM now checks every allowed Keycloak realm using CSI-mounted operator-owned
credentials. A single-tenant user is routed directly; a shared user sees both
authorized workspaces. Analytics receives the same tenant workspace catalog, so
the KGF dashboard now displays `Full Screen Cinemas` instead of `Veyviz`.

No direct Kubernetes mutation, direct database mutation, Secret Manager mutation,
or local Docker build/push was used.
