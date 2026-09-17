# `/autoplan` on the operator-realm plan — consolidated verdict

Target plan: `logs/2026-08-12-operator-realm-design.md` (341 lines, written and authorised
2026-08-12, **not built**).

Phases run: 0 (scope), 1 (CEO). Phase 2 (design) and Phase 3.5 (developer experience) were
**skipped by measurement, not assumption** — `grep -oiE "[a-z]*form[a-z]*"` over the plan returns
`platform` 71, `platformoperator` 18, `terraform` 3 and no UI term; `grep -oiE "[a-z]*cli[a-z]*"`
returns `clients` 5, `client` 1, `clicks` 1 and no CLI surface. Phase 3 (engineering) was not
reached: Phase 1 returned a stop.

## Both engines independently return the same verdict: do not build this now

| voice | verdict |
| --- | --- |
| `codex gpt-5.6-sol`, read-only xhigh, no Claude context | **reject** the isolated merge-and-deploy sequence — "authorization valid; priority and success definition wrong" |
| Claude independent CEO subagent, no prior session context | **5 CRITICAL, 17 HIGH, 22 MEDIUM, 12 LOW** across seven lenses |

Full texts: `logs/2026-08-12-operator-realm-autoplan-ceo-codex-verdict.md` and
`logs/2026-08-12-operator-realm-autoplan-ceo-claude-findings.md`.

## Consensus table — where the two voices agree, and what only one of them saw

| # | finding | codex | Claude | status |
| --- | --- | --- | --- | --- |
| 1 | **Out of order.** A tenant still cannot be created end to end (`project-catalog` and `verify` are stubs) and no invitation can fire (the create request carries no email field). The operator realm changes neither. | yes, finding 1 | yes, CRITICAL | **agreed** |
| 2 | **The console is read-only inventory.** `view` renders an empty table; `create` returns 202 and parks; `approve` throws because the assertion secret does not exist. One of three granted permissions works and it shows nothing. | yes, finding 2 | yes, CRITICAL | **agreed** |
| 3 | **Success is defined as security closure, not business value.** The plan's live checks prove a realm answers 200 and anonymous access fails. Operator login, binding resolution and inventory are explicitly left unproved. | yes, finding 3 | yes, HIGH | **agreed** |
| 4 | **Highest-privilege identity is a shared operational mailbox with no second factor** — the same address is GCP operator, alert recipient, SMTP relay login and sender. | yes, finding 6 | yes, HIGH | **agreed** |
| 5 | **The separate realm shares its credentials with the realm it separates from** — `ensureClients` is the customer client set, and web reads one shared client secret regardless of realm. | yes, finding 7 | yes (ceiling 7 understated: **two** confidential secrets cover every realm) | **agreed, Claude sharper** |
| 6 | **Revocation does not survive a restart.** Every IAM boot re-upserts the role and the email-based binding. | yes, finding 8 | yes, plus: the binding id is a **fixed literal** and `firstOperatorUsername` is a scalar, so "add an operator" silently revokes the previous one | **agreed, Claude sharper** |
| 7 | **Staff are put through the customer legal gate.** | yes, finding 9 | yes, and adds that the 428 branch is **unreachable** — the BFF collapses 428 into 502 before the mapper sees it | **agreed, Claude sharper** |
| 8 | **Operator identity lands in customer business configuration** (the OIDC issuer allowlist doubles as `OPERATIONS_LEDGER_TENANT_IDS`). | yes, finding 10 | yes, and names four token-verifying services fed by `allowedTenants`, with `signaling` having no issuer/tenant-claim mismatch check | **agreed, Claude sharper** |
| 9 | **The sign-in path uses a form already retired** by TENANT-001 host-only tenant identity. | yes, finding 5 | yes | **agreed** |
| 10 | **THE DEPLOY DOES NOT WORK — and this is about the trunk, not the plan.** | **missed** | CRITICAL, twice, from two independent sections | **Claude only** |
| 11 | **The credential path the plan is built on does not exist and a standing gate forbids it.** | **missed** | CRITICAL, twice | **Claude only** |
| 12 | **A failed detector Job rolls back the entire staging release**, not just the console — `--atomic --wait --wait-for-jobs`. | missed | HIGH, twice | **Claude only** |
| 13 | **A 10x cheaper route to the same information exists** and was never considered. | missed | HIGH | **Claude only** |
| 14 | Global-versus-cell ownership undefined; a second cell duplicates accounts, passwords, bindings, offboarding. | yes, finding 11 | not raised | **codex only** |

## Finding 10, verified by me at the line and against the live project

This is the one that outlives the plan. It is a property of the **merged trunk**, created by this
session's own P0 merge train, and it blocks the first live proof this programme has been working
toward.

Verified, each step measured rather than read off a report:

- `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:7543-7548` — **api-gateway-core** takes
  `TENANCY_OPERATOR_ASSERTION_SECRETS` from a **non-optional `secretKeyRef`** to the Kubernetes
  Secret `tenancy-operator-assertion-runtime-secrets`, guarded only by `.Values.tenancy.enabled`.
- `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml:70-71` — `tenancy.enabled: true`.
- `deploy/helm/veyviz-hub/templates/gke-csi-runtime-secret-materializer.yaml:77-89` — that
  Kubernetes Secret is written by a Job with `helm.sh/hook: post-install,post-upgrade`,
  `backoffLimit: 1`, service account `secret-materializer-tenancy-assertion`.
- `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:12817,12827` — **tenancy-service**
  separately CSI-mounts `<prefix>-tenancy-operator-assertion-secrets`, and
  `runtime-bundle.yaml:9876` mounts that SecretProviderClass into the pod.
- **Live, this session:** `gcloud secrets describe
  veyviz-staging-premium-cell-tenancy-operator-assertion-secrets --project veyviz-staging` returns
  `NOT_FOUND`. `gcloud iam service-accounts list --filter="email~materializer"` returns **nothing**.
  Neither the secret nor the service account exists.
- `tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1971` — the Runtime phase runs
  `helm upgrade --atomic --wait --wait-for-jobs --timeout 30m`.

**Consequence, by construction.** `--wait` waits for workloads to become Ready *before* running
post-upgrade hooks. The new api-gateway-core pod references a Secret that does not exist and never
becomes Ready, so the materializer Job that would create that Secret never runs. The wait times
out at 30 minutes and `--atomic` rolls the entire release back. The one authorised deploy produces
nothing.

`context/CURRENT_TASK.md` already carried the warning in words — "do not run that upgrade before a
Terraform apply" — and it was right. What is new here is that it is now **measured against the
live project rather than recorded**, that it reaches **api-gateway-core** (the single HTTP entry
point) and not only tenancy-service, and that the failure mode is a **30-minute hang followed by a
full rollback**, not a degraded pod.

And the Terraform apply that creates those two resources is the same plan already measured at
**`Plan: 8 to add, 0 to change, 34 to destroy`**, whose destructions include both live public IPs.

**The smallest honest unblock is a one-line change, not an apply:** make the api-gateway
`secretKeyRef` `optional: true`. The gateway then starts, `platform.tenants.approve` degrades to
the 502 it would give anyway, and the deadlock is broken. The tenancy-service CSI mount and the
materializer Job still need the Terraform resources, so this is a partial unblock — it converts a
whole-release rollback into a named, contained failure. That is a decision, not a shortcut to take
quietly.

## Finding 11, verified

`keycloak/themes/veyviz/login/login.ftl` has no password-reset link. Commit `5c011147` deleted it,
and `tools/deploy/keycloak-theme-packaging.test.mjs:41-42` is a **standing gate** asserting
`loginResetCredentialsUrl` and `doForgotPassword` stay absent.
`docs/design/mobile-v2/HELD-SERVER-WORK.md:239` states it flatly: *"There is no password reset
flow anywhere in this product."*

The plan's Section 3 step 3 is "the operator opens `/login?tenant=veyviz-operators` and clicks
**Forgot password**". **That control is not on the page and a live gate exists to keep it off.**
The plan's own deploy-gating check (WI-9) greps the login page for `login-actions/reset-credentials`
and would therefore fail on every deploy, forever — and under `--atomic` that failure rolls the
release back. Its unit tests are green because they run against a stub server, which is exactly the
"green over a dead thing" failure WI-9 was written to prevent.

## The 10x reframe, which is the most useful thing either voice produced

`services/tenancy/src/tenancy-command.controller.ts:98` — `tenantCreate` is guarded only by the
class-level `PlatformCommandGuard`: the shared internal token plus a payload `tenantId` pinned to
the platform literal. Only `:74 tenantApprove` additionally requires an operator assertion.

So **driving the saga live needs no realm, no Keycloak account, no console, no mailbox, no legal
gate and no operator assertion.** A one-shot in-cluster Job speaking Nest TCP to `tenancy-service`
with the internal token exercises `validate-intent`, `reserve-placement`, `provision-identity` and
`bootstrap-iam-roles` against a real Keycloak, a real Mongo and a real cell id, and surfaces
exactly where the saga dies. Highest information per unit of risk currently available, and it
adds no permanent authority surface.

Caveat measured and stated: the currently deployed Helm revision 7 (2026-08-10) predates the
merge that delivers `TENANCY_CELL_ID`, so on today's cluster that Job would park at
`reserve-placement` on `WAITING_CONFIGURATION`. Reaching further needs the Helm upgrade, which is
finding 10. The Job is still worth running first, because parking visibly at a known step is
itself the proof that the saga executes at all against real infrastructure.

## What is NOT in dispute

The owner's authorisation is valid and neither voice questions it. Nothing here says the operator
realm should never be built. Both say it is the wrong **next** thing, and Claude's side additionally
says the plan as written **cannot execute** — it would consume the one authorisation and roll back.

## notImplemented

- Phase 3 (engineering review) not run — Phase 1 returned a stop.
- Nothing from the plan has been built. No code was written, no realm created, no deploy run.
- The `--atomic` rollback consequence is derived from Helm's documented ordering and the flags in
  the deploy script; it has **not** been observed on this cluster.
- Whether the currently deployed Helm revision 7 manifest already carries the tenancy assertion
  CSI mount was not read out of the cluster; it is inferred from commit dates.
