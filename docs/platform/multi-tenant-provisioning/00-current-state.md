# 00 — Current State, Uncalled-Out Dependencies, and Blockers

Everything here was verified against this repository on 2026-08-04 unless marked
**[cross-repo, unverified here]** or **[task-log record]**. Read this before any pack.

## A. What exists today (the short version)

- **Tenant isolation is real and layered**: tenant fixed at auth time from the Keycloak
  realm (`services/api-gateway/src/auth/oidc.guard.ts:386-427,585-599`), every IAM
  collection except the global permission catalog is tenant-keyed, the internal RPC
  adapter refuses calls without a tenantId
  (`services/api-gateway/src/common/internal-rpc-client.ts:37-51`), and ~266 source-gate
  assertions defend specific isolation shapes
  (`tools/security/check-tenant-isolation-source.mjs`).
- **Realm-per-tenant in a shared cell**: one Helm release, one namespace, N Keycloak
  realms (`deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:1061-1073`;
  production runs 4 tenant realms beside the primary `veyviz-product` realm).
- **Adding a tenant is a 21-step engineering runbook** touching 2 values/tfvars files, a
  hardcoded validator array (`tools/deploy/validate-veyviz-product-greenfield-config.mjs:12`),
  a hand-written test, Terraform, Cloud Build, and a Helm deploy
  (`docs/operations/hosted-tenant-provisioning-handbook.md`). The handbook says plainly:
  "The hosted Veyviz application currently has no safe Create tenant button."
- **Strong external-AI identity primitives** (Pack 07 current-state) and a strong Redis
  cross-tenant validation chain (Pack 08 current-state).
- **No operator console, no tenant CRUD API, no user-creation code, no invitation code**
  — all verified absences (Packs 02 and 04 current-state).

## B. Corrections to the owner's cross-repo review (verified against this repo)

These claims in the review are stale or belong to the other repositories. Recording them
prevents engineers from "fixing" working code:

| Review claim                                                                             | Reality in this repo                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service-client rotation revokes the active certificate before issuing the replacement    | The replacement is signed **first**; revoke+insert commit in one DB transaction (`device-identity-authority.service.ts:555-605`, `device-identity.store.ts:372-386`)                                                      |
| `parseAuthority` validates only that the PEM parses                                      | It now proves key possession, checks ≥2048-bit RSA, the CA basic constraint, and the validity window (`certificate-authority.service.ts:196-303`). Real remaining gaps: no EKU/keyUsage check, no chain support, RSA-only |
| Every Helm upgrade force-resets bootstrap passwords                                      | The reset is now gated by `keycloakBootstrap.preserveExistingPasswords` (`keycloak-prod-bootstrap.yaml:667`, env at `:41`) — verify the default and enable it (Pack 04 WI-6)                                              |
| Identity provisioning is entirely deploy-time                                            | IAM already exposes a runtime internal bootstrap endpoint the Helm job itself calls (`POST /internal/iam/demo-access-bootstrap` → `bootstrapDemoAccess`, `iam.service.ts:789-825`) — the saga reuses this path shape      |
| "Platform user with no tenant gets every permission", federation endpoints ignore grants | Not this repo. No cross-tenant principal exists here at all; health contracts hardcode `crossTenantVisibilityClaimed: false`. Those findings belong to the external AI control plane **[cross-repo, unverified here]**    |

## C. The uncalled-out dependency register

Numbered so packs can reference them. **These are the things the review did not say and
an engineer will hit.**

### Tenant catalog and allowlists are deploy-time — five separate env JSONs

**C1.** The "tenant list" is not one thing. It is rendered from `tenantCatalog.tenants`
into at least five independent runtime surfaces, each with its own consumer:
`TENANT_DISCOVERY_CONFIG_JSON` (web login discovery + gateway tenant labels),
`TENANT_WORKSPACE_CATALOG_JSON` (analytics/topology/web workspace names),
`REPORT_TENANT_CATALOG_JSON` (the reports scheduler's **only** tenant source),
`OPERATIONS_LEDGER_TENANT_CONFIG_JSON`, and the allowlists
(`KEYCLOAK_ALLOWED_TENANTS`, `MOBILE_API_V1_ALLOWED_TENANTS`,
`MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS`,
`runtimePlaceholders.keycloak-allowed-tenants-overlay`). All are baked into ConfigMaps
at Helm render time. Any "create tenant without a deploy" must replace **all** of them
coherently (Pack 03 WI-4) or the tenant exists in some screens and not others.

**C2.** `tools/deploy/validate-helm-runtime-chart.mjs:544-683` **enforces** those env
JSONs: every allowed tenant must appear in the report catalog with non-blank fields,
discovery JSON must match between web and gateway, workspace JSON between web and
topology. When the authority moves to runtime, this gate must be retargeted in the same
change or it will either fail or, worse, keep validating a fallback nobody reads.

**C3.** The internal RPC adapter **requires a tenantId on every call** and cross-checks
it against the payload (`internal-rpc-client.ts:37-51`). Platform-level commands
("list tenants", "create tenant") have no tenant. The reserved governance tenant string
`platform` already exists in IAM (`iam.service.ts:767-787`) — adopt it as the convention
for platform-scope RPC rather than weakening the adapter. Nobody called this out; it is
the first thing Pack 01's gateway wiring hits.

### Identity and credential delivery

**C4.** No code anywhere creates users, invites users, or resets passwords at runtime;
the Keycloak admin client has no `createUser`
(`services/iam/src/clients/keycloak-admin.service.ts`), and realm registration is
disabled (`registrationAllowed: false`). "Invite first admin" is a **build**, not
wiring (Pack 04).

**C5.** Every outbound customer channel is off: production values state only the in-app
inbox is live; staging has `alerts-notification-provider-mode: live` but ~~**no sender
identity** (`smtp-from-address: ''`, empty SMTP user); push has no FCM/APNs/Expo
credentials anywhere. Credential delivery is email-only and email must first be stood up
in staging — an owner dependency (sender identity + SPF/DKIM at the DNS host).~~

**SUPERSEDED 2026-08-14 (session 18): the struck half is dead. Staging DOES have a sender
identity, and it is not an owner dependency.** The staging values carry
`report-email-enabled: 'true'`, `alerts-email-enabled: 'true'`,
`alerts-smtp-user: product.services@veyviz.com` and
`smtp-from-address: product.services@veyviz.com`
(`deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml:953,:957,:962,:977`). The
SMTP credentials are present as `runtimeSecretValueOverrides` in the operator's private
config and as **five live Secret Manager secrets** under the `veyviz-staging-premium-cell-`
prefix, enumerated over the full 126-secret list rather than a trimmed one. Register row
**O-4** withdrew this as an owner item on 2026-08-12. **The remaining gap, stated exactly:
no email has been sent from staging, and no realm in the running Keycloak carries an
`smtpServer` block — configuration is present, delivery is unproven.** The push half of the
claim is separately dead: the FCM push identity now exists in `veyviz-staging` and is
adopted by Terraform.

**C6.** One human across two tenants = two separate Keycloak users; login discovery can
return `status: 'multiple'` and shows a picker
(`apps/web/lib/auth/tenant-discovery.ts:71-100`,
`login-redirect-client.tsx:247-257,364-386`). The invitation flow must handle
"email already exists in another realm" as a normal case, and Pack 05's platform
operators must not be modelled by copying users into every realm (today's documented
practice, `docs/architecture/phase-12o-admin-superadmin-rbac-readiness.md`).

### The exact write path the saga depends on is defective

**C7.** `upsertRole` wraps delete-then-insert of role permissions in an empty
`catch {}` (`services/iam/src/domain/iam.service.ts:1131-1144`): any insert failure
after the delete silently leaves the role with fewer permissions and reports success.
The saga's IAM bootstrap step rides this exact function. Fix before Pack 03
(narrow the catch to duplicate-key errors only, with a spec).

**C8. [task-log record]** Saving role permissions returned HTTP 500 in production; the
prime suspect is Mongo transactions on a single-pod `rs0` that may never have been
initiated (`withSecurityTransaction` uses `session.withTransaction`,
`live-reader-security-outbox.service.ts:31-54`). Check `rs.status()` on the target
environment **before** building on this path; every saga IAM write uses it.

### Lifecycle enforcement points don't exist yet

**C9.** Nothing checks a tenant lifecycle state anywhere: `OidcGuard` derives the tenant
from the realm and proceeds. Suspension (Pack 06) needs a central gateway-side check
plus Keycloak realm disable plus the machine-path cutoffs — none exist.

**C10.** Revocation propagation is slow by design where it exists: the mTLS status
cache serves stale up to a 10-minute grace
(`mtls-certificate-status.service.ts:64-69,176-179`); Redis ACLs reconcile on a 60 s
timer with no event trigger and no verification
(`redis-publisher-runtime-registry-refresh.ts:58-83`). "Suspend tenant now" needs the
push-invalidation work in Packs 07/08 first.

### The repo's own gates will fight naive changes

**C11.** The tenant-isolation source gate is ~266 literal string/regex assertions over
~40 files, including the reports catalog rule
(`check-tenant-isolation-source.mjs:1287-1349`), IAM binding rules (`:984-1028`), and
redis ACL patterns (`:657-666`). Every refactor these packs make in those files must
update the matching rule **in the same commit**, or the gate goes red and hides real
regressions (this has already happened once for two weeks — task-log record).

**C12.** The release gate has **stale tenant assumptions baked in**: the worklist gate
pins a 26-row markdown artifact from June; the evidence gate and
`audit-tenant-isolation-boundary.mjs` read the legacy `vevyiz-tenants` values file with
their own hardcoded tenant lists (the handbook flags this as a known gap). The moment
tenants become dynamic, these gates must become catalog-driven or they certify nothing
(Pack 10 owns this).

**C13.** Adding the new `tenancy` service touches at least: `libs/data-authority`
`SERVICE_DATABASE_AUTHORITIES` **plus** the separate hand-maintained `requiredServices`
list in `tools/architecture/check-database-authority-catalog.mjs:6-19`; a Dockerfile +
a step in `cloudbuild.images.yaml` + its own `cloudbuild.<name>.yaml`; the runtime-bundle
renderer's hand-maintained maps (`IMAGE_KEYS`, `WORKLOAD_RESOURCE_VALUE_KEYS`,
selector overrides — `tools/deploy/render-helm-runtime-bundle.mjs:54-212,907-1015`)
followed by re-rendering **both** bundle files; a size-budget baseline recorded only via
a real build (`tools/quality/size-budget-baseline.json` header rule); and the command
catalog regeneration. Pack 01 carries this as an explicit checklist.

**C14.** Every new cross-service command requires `pnpm run contracts:catalog` and a
committed regenerated `libs/contracts/src/generated/internal-command-catalog.ts`;
`contracts:check` in CI fails byte-for-byte otherwise. Packs 02, 03, 04, 07, 08 all add
commands.

**C15.** CI is thinner than it looks: `guardrails.yml` deliberately does **not** run
`deploy:readiness:static`, `check:forbidden-artifacts`, or `check:domain-boundaries`
(documented in the workflow at lines 12-21); the `tools/product-proof/*` scripts are
manual CLI tools wired to nothing; and `check:i18n:hardcoded-ui` scans only 4 hardcoded
files when run without arguments — full coverage happens only on staged files at
pre-commit. Don't assume a green CI proves what it doesn't.

**C16.** Mongo index declarations exist in **two independently maintained copies**
(`tools/migrations/*.mjs` and `values.yaml` `mongodbIndexMigrations.authorities`), kept
aligned only by a test. New tenancy collections must ship migrations in both places or
the pre-upgrade hook and the test disagree.

### Distribution plumbing

**C17.** `runtime-config-controller` is real runtime-config plumbing but narrow (three
targets: `acl`, `processor`, `transcoder`) and its apply path patches workload
annotations and **waits for a rollout** — i.e., it restarts pods. Fine for camera
manifests; wrong for "a tenant was just created." Catalog distribution should be
RPC + short-TTL cache (Pack 03 WI-4), not env vars, not pod restarts.

### Environment, money, and scope

**C18.** There is no environment to build this in yet: staging is blocked on owner-side
DNS (Hostinger), Tailscale OAuth credentials, and the Terraform apply approval; a
validated plan is saved and waiting (task-log, 2026-08-04 entry). Production is
`NOT_READY`. **Phase 0 = unblock staging.**

**C19.** The measured cell burn is ~5× the owner's stated cost ceiling with 4 tenants
[task-log record, 2026-08-03 cost session]. Self-service signup without a per-tenant
margin model bleeds money; per-namespace billing labels were just enabled, giving
~2 weeks of data. Pack 09 gates GA on a cost-per-tenant readout.

**C20.** Payment/billing does not exist in any repo surface found. Plan selection at
signup is an intent capture until the owner picks a provider (Decision D3).

**C21.** The AI runtime (managed deployments, cluster connectors) and the connector
agent live in other repositories **[cross-repo]**. The review's P0s there (connector
selection, default credentials, no-op network policy) are acceptance conditions in the
cross-repo release manifest (Pack 10), not work items here.

**C22.** Per-tenant Terraform artifacts today exist mostly to deliver **bootstrap
passwords** (`keycloak_realm_bootstrap_credentials`, per-tenant secret bindings,
optional per-tenant GSAs). The invitation flow (Pack 04) removes the need for bootstrap
passwords entirely, which is what makes zero-Terraform Tier S provisioning possible.
Audit each per-tenant tfvars entry: "needed operationally" vs "needed only to hand a
password over" (Pack 03 WI-2).

**C23.** `img:stream` — one of the five allowed publisher streams — has no confirmed
consumer in any service source. Decide its fate before onboarding vendors onto it
(Pack 08 WI-2).

## D. Phase 0 checklist (before Pack 01 starts)

| #   | Item                                                                                                                                                                                                                                                             | Who                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 1   | Staging DNS records at Hostinger (`staging.veyviz.com`, ingest, + SPF/DKIM for the sender domain)                                                                                                                                                                | Owner                       |
| 2   | Tailscale OAuth client id/secret into the staging private config                                                                                                                                                                                                 | Owner                       |
| 3   | Run the saved, validated Terraform apply for staging (plan digest recorded in `context/CURRENT_TASK.md`)                                                                                                                                                         | Owner / sanctioned operator |
| 4   | ~~Staging sender identity (Brevo) and SMTP values populated~~ — **SUPERSEDED 2026-08-14 (session 18): done, and never an owner item (register O-4).** Remaining: one proven end-to-end email; no realm in the running Keycloak carries an `smtpServer` block yet | Engineering                 |
| 5   | Verify `rs.status()` on the target Mongo; fix or fall back if transactions are unavailable (C8)                                                                                                                                                                  | Engineering                 |
| 6   | Fix the IAM swallow-catch with a spec (C7)                                                                                                                                                                                                                       | Engineering                 |
| 7   | Set `keycloakBootstrap.preserveExistingPasswords: true` across committed values (Pack 04 WI-6)                                                                                                                                                                   | Engineering                 |
| 8   | Rotate `kgf-studio-admin@veyviz.com` and invalidate the old pasted session token (standing item)                                                                                                                                                                 | Owner                       |
