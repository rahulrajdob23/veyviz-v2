# Operator realm `veyviz-operators` — implementation plan

Base branch: `mtp/l3-operator-realm-plumbing` at **`a8e2e7cd`** rebased onto `integration/mtp`. (The brief's `c0a39bd1` is dangling — `git branch -a --contains c0a39bd1` returns nothing. `a8e2e7cd` is the same change, on the live ref.)

**Shape taken:** Design C — the realm is converged by `services/iam` at application bootstrap, the realm *name* is a chart literal and the values key is a boolean. **Grafted:** B's post-upgrade Job (as a **detector that fails the upgrade**, never as the provisioner), B's render-time `{{ fail }}`, A/B's `bootstrapDemoAccess` refusal *plus* A's direct `upsertRole`/`upsertBinding` (without which the refusal breaks our own path), A's `KeycloakConvergeResult` as the failure record, and the 428 state split.

**One simplification none of the three designs took, and it removes the only real collision:** the operator account is created through the already-public `KeycloakAdminService.openAdminSession()` (`services/iam/src/clients/keycloak-admin.service.ts:392-403`, returning `{ request(path, init) }` rooted at `admin/`) from the **new** service file. Nothing is added to `keycloak-admin.service.ts` — the file `mtp/l2-invitations` grows by 339 lines.

---

## 1. Ordered work list

### WI-0 — Rebase, and do not merge the l3 lane alone
`git rebase origin/integration/mtp` onto `a8e2e7cd`. Lane: L0. No contract request.
The l3 commit plumbs the variable **into the web pod only** and says so in its own message. Merged alone it renders a console whose every read 403s. WI-2 is the rest of it, and both must land together.

---

### WI-1 — Make the realm name untypeable, and make a collision fail the render
**Files:** `deploy/helm/veyviz-hub/values.yaml`, `deploy/helm/veyviz-hub/templates/platform-operator-realm-configmap.yaml`, `deploy/helm/veyviz-hub/templates/_helpers.tpl`. **Lane: L0 only** (values.yaml + chart templates). **Contract request: YES.**

Replace the l3 lane's string key:

```yaml
# values.yaml — replaces `platformOperator: { realm: '' }`
platformOperator:
  enabled: false
  # Mailbox the first operator receives their password-set link at. Never a realm name.
  firstOperatorUsername: ''
```

Add to `_helpers.tpl`, next to `veyviz-hub.defaultTenantRealm` (`_helpers.tpl:123-125`):

```gotemplate
{{- define "veyviz-hub.platformOperatorRealm" -}}veyviz-operators{{- end -}}
```

Rewrite `platform-operator-realm-configmap.yaml` (currently `{{- if .Values.platformOperator.realm }}` … `data.realm: {{ .Values.platformOperator.realm | quote }}`) to render from the include when `.Values.platformOperator.enabled`, and to carry a second key `operatorUsername`. Prepend the collision refusal:

```gotemplate
{{- if .Values.platformOperator.enabled }}
{{- $operator := include "veyviz-hub.platformOperatorRealm" . }}
{{- $customerRealms := list (include "veyviz-hub.defaultTenantRealm" .) }}
{{- range (.Values.tenantCatalog.tenants | default list) }}{{- $customerRealms = append $customerRealms (default .id .realm) }}{{- end }}
{{- range (.Values.keycloakBootstrap.extraRealms | default list) }}{{- $customerRealms = append $customerRealms .realm }}{{- end }}
{{- if has $operator $customerRealms }}
{{- fail (printf "platformOperator: %s is declared as a customer realm in this values file; the operator realm must be its own realm" $operator) }}
{{- end }}
{{- if not .Values.platformOperator.firstOperatorUsername }}
{{- fail "platformOperator.enabled requires firstOperatorUsername" }}
{{- end }}
{{- end }}
```

**Tested** in `tools/deploy/helm-runtime-chart.test.mjs` (this file already has `renderHelmChart`, and the l3 lane added `platformOperatorRealmConfigMaps` at ~:5946).
- Mutation A: change the named template to emit `kgf-studio` → `helm template` fails → the "render succeeds with the operator enabled" test reddens.
- Mutation B: delete the `has $operator $customerRealms` block → a fixture with `tenantCatalog.tenants[0].realm=veyviz-operators` renders clean → the collision test reddens.
- Mutation C: delete `{{- if .Values.platformOperator.enabled }}` → the ConfigMap renders on the default profile → the fail-closed-default test reddens.

---

### WI-2 — Deliver the variable to **all three** pods
**Files:** `deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml` (env list starts `:58`, `INTERNAL_SERVICE_TOKEN_FILE` at `:59`), `deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml` (iam-service container env, the block ending `:217` before `envFrom: configMapRef: iam-service-config` at `:218-221`), both regenerated `runtime-bundle*.yaml`. **Lane: L0 only.** **Contract request: YES.**

Use the exact idiom the l3 lane used for web (`deploy/k8s/base/platform-core/web/deployment.yaml:85-90`): a `configMapKeyRef` with `optional: true`, so absent is legal and the pod does not CrashLoop when the console is off. iam-service additionally takes `PLATFORM_OPERATOR_USERNAME` from the `operatorUsername` key.

Three readers, all of which fail closed when the variable is missing, and each fails differently:
- `apps/web/lib/platform/operator-portal.ts:27-32` → console 404s.
- `services/api-gateway/src/api/platform/platform-realm.guard.ts:30-34, :94-97` → `ForbiddenException('platform operator realm is not configured')`.
- `services/iam/src/domain/iam.service.ts` `platformOperatorRealm()` (the `process.env.PLATFORM_OPERATOR_REALM?.trim() || null` function immediately above `isReservedPermissionKey`) → **every `platform.*` key is refused on write and stripped on read**, so the operator resolves to zero permissions and nothing anywhere says why.

**Tested:** one chart test asserting `PLATFORM_OPERATOR_REALM` is present on **web, api-gateway-core and iam-service** when enabled and **absent** (not empty) on all three when not.
- Mutation: delete the api-gateway-core env entry → test reddens naming that pod. Repeat for iam-service.

---

### WI-3 — Allowlist the realm for OIDC without publishing it to discovery
**File:** `deploy/helm/veyviz-hub/templates/_helpers.tpl:127-140`. **Lane: L0 only.** **Contract request: YES.**

Inside `veyviz-hub.allowedTenants`, before the `gt (len $tenants) 0` test, append `include "veyviz-hub.platformOperatorRealm"` when `.Values.platformOperator.enabled`.

Without this the gateway will not even *verify* an operator token: `resolveOidcVerificationTarget` (`services/api-gateway/src/auth/oidc.guard.ts:477-512`) re-derives the per-realm issuer and JWKS only for an allowlisted realm and otherwise falls back to the primary issuer, which then fails issuer verification. `apps/web/lib/auth/tenant.ts:31-54` filters on the same list.

**Do not put the realm in `tenantCatalog.tenants`.** That list also renders `tenantDiscoveryConfigJson` (`_helpers.tpl:181-194`), which the unauthenticated `POST /api/auth/discovery` probes by email, and it generates a per-realm bootstrap Job that creates **credentialed** accounts (`keycloak-prod-bootstrap.yaml:1074-1099`).

**Known and accepted:** `veyviz-hub.allowedTenants` also renders `OPERATIONS_LEDGER_TENANT_IDS` at `runtime-bundle.yaml:732` and `:1537` (and `runtime-bundle-cost-cell.yaml:759`, `:1576`), so the operator realm gains one operations-ledger settings row (`services/operations-ledger/src/domain/operations-ledger-domain.service.ts:242`). Inert — no cross-tenant read, no auth consequence. Splitting the helper costs a new placeholder in `tools/deploy/render-helm-runtime-bundle.mjs:93`, four kustomize configmaps and both regenerated bundles, for one unread row. `# ponytail: operator realm also lands in OPERATIONS_LEDGER_TENANT_IDS; split the helper only if that row ever matters.`

**Tested:**
- Rendered `KEYCLOAK_ALLOWED_TENANTS` contains `veyviz-operators`; mutation: remove the append → reddens.
- Rendered `TENANT_DISCOVERY_CONFIG_JSON`, `tenantWorkspaceCatalogJson` and `tenantMenuConfigJson` do **not** contain it; mutation: append inside `tenantDiscoveryConfigJson` instead → reddens.
- Rendered `OPERATIONS_LEDGER_TENANT_IDS` **does** contain it — asserted, so the consequence is recorded rather than discovered.

---

### WI-4 — The convergence: realm, clients, one account, one role, one binding
**Files (new):** `services/iam/src/domain/platform-operator-bootstrap.service.ts`, `…/platform-operator-bootstrap.service.spec.ts`. **Edited:** `services/iam/src/iam.module.ts` (one provider line — `IamService` `:58`, `KeycloakAdminService` `:68`, `KeycloakProvisionerService` `:69` are already co-registered). **Lane: L2** (`services/iam/**` — free since `mtp/l2-iam-bootstrap` merged at `08e09996`). **Contract request: no.**

`implements OnApplicationBootstrap` (precedent: `services/device-identity/src/domain/runtime-projection-outbox.worker.ts:11,:42`).

```
OPERATOR_REALM = 'veyviz-operators'          // literal, not read from env
OPERATOR_ROLE_ID = 'platform.operator'
OPERATOR_PERMISSIONS = ['platform.tenants.view','platform.tenants.create','platform.tenants.approve']
```

Only those three of the fourteen `platform.*` keys in `libs/shared/src/domain/permission-catalog.ts:83-93` are reachable by any route (`services/api-gateway/src/api/platform/platform-tenants.controller.ts:70,89,106,128,148`). The other eleven pre-authorise routes nobody has reviewed.

`onApplicationBootstrap()`:
1. `const realm = process.env.PLATFORM_OPERATOR_REALM?.trim(); if (realm !== OPERATOR_REALM) return;` — silent return, no log, so a cell with the console off is quiet.
2. `const username = process.env.PLATFORM_OPERATOR_USERNAME?.trim(); if (!username) { log error; return; }`
3. `provisioner.ensureRealm({ tenantId: realm, displayName: 'Veyviz Operators' })` — `services/iam/src/domain/keycloak-provisioner.service.ts:323`, input type `:93-96`. `veyviz-operators` passes `REALM_NAME_PATTERN` (`:116`) and is not in `reservedRealms()` (`:123-125`). Gives the hardened block: `registrationAllowed:false`, **`resetPasswordAllowed:true`**, brute force, 15-char policy, and the per-realm SMTP block (`:906-926`).
4. `provisioner.ensureClients({ tenantId: realm, nativeCredentialLoginEnabled: false })` — `:393`, input `:99-103`.
5. `ensureOperatorUser(realm, username)` — local private method, using `keycloak.openAdminSession()`:
   - `GET realms/<realm>/users?username=<u>&exact=true` → if a row comes back, **return and write nothing at all** (no PUT, no re-enable, no requiredActions rewrite). That is what makes a re-run safe against an operator who has already chosen a password.
   - else `POST realms/<realm>/users` with `{ username, email: username, enabled: true, emailVerified: false, requiredActions: ['UPDATE_PASSWORD'] }` and **no `credentials` key**.
6. `iam.ensurePermissionCatalogEntries(realm, OPERATOR_PERMISSIONS)` — `services/iam/src/domain/iam.service.ts:2845`, which runs `assertReservedPermissionsAllowed` on its **first line** (`:2846`). This step is load-bearing: `bootstrapDemoAccess` upserts catalog rows **only** when the tenant equals the governance tenant (`iam.service.ts:945-951`), so those rows are not guaranteed present, and `upsertRole` throws ``unknown permission IDs`` without them (`:1263-1266`).
7. `iam.upsertRole({ id: OPERATOR_ROLE_ID, name: OPERATOR_ROLE_ID, permissionIds: OPERATOR_PERMISSIONS }, realm, 'platform-operator-bootstrap', OPERATOR_ROLE_ID)` — signature `:1210`.
8. `iam.upsertBinding({ id: 'platform.operator.binding', principalType: 'user', principalId: username.toLowerCase(), roleId: OPERATOR_ROLE_ID, scope: 'global' }, realm, 'platform-operator-bootstrap', 'platform.operator.binding')` — signature `:1580`. **Not the Keycloak `sub`:** `resolvePrincipalIds` puts the lowercased email into `req.user.principalIds` alongside `sub` (`services/api-gateway/src/auth/oidc.guard.ts:684-692`) and `PermissionsGuard` resolves bindings for every principalId (`permissions.guard.ts:103-119`). That deletes the create-then-read-back ordering entirely.

**Call `upsertRole`/`upsertBinding` directly, never `bootstrapDemoAccess`.** WI-6 refuses the operator realm there; routing through it would break our own path (this is the trap Design C walked into).

**Failure policy:** wrap steps 3-8, `logger.error` with the `KeycloakConvergeResult`'s `failedResource` and `reason` (`keycloak-provisioner.service.ts:67-90` — `converge` at `:971-1004` returns the partial `results[]` rather than throwing), and **do not rethrow**. Crashlooping iam-service over an operator-console config would take the product down for every customer. WI-9 is what makes the failure loud instead.

**Tested** (jest, fake `openAdminSession` recording every request, stub `IamService`):
- (a) `PLATFORM_OPERATOR_REALM=kgf-studio` → zero Keycloak requests, zero IAM writes. **Mutation:** replace `realm !== OPERATOR_REALM` with a truthiness check → reddens.
- (b) the POSTed user body has no `credentials`, no `password`, no `temporary`, and carries `requiredActions:['UPDATE_PASSWORD']`; no request path matches `/reset-password|execute-actions-email|send-verify-email/`. **Mutation:** add a `credentials` array → reddens. (Same assertion shape as the standing gate at `services/iam/src/domain/keycloak-provisioner.service.spec.ts:1135-1157`, which must stay green untouched.)
- (c) second run with the user already present issues **zero** writes. **Mutation:** PUT the existing user → reddens.
- (d) remove the `ensurePermissionCatalogEntries` call → `upsertRole` throws `unknown permission IDs`. **Mutation:** delete step 6 → reddens.
- (e) a thrown `ensureRealm` failure is logged and does not propagate out of `onApplicationBootstrap`. **Mutation:** rethrow → reddens.

---

### WI-5 — Pin IAM's reserved-permission boundary to the literal
**File:** `services/iam/src/domain/iam.service.ts`, `platformOperatorRealm()` (the function immediately above `isReservedPermissionKey`, currently `return process.env.PLATFORM_OPERATOR_REALM?.trim() || null`). **Lane: L2.** **Contract request: no.**

Return the value only when it `=== 'veyviz-operators'`, else `null`. Keep `trim()` and **do not** add `toLowerCase()` — the existing comment is right and `platform-realm.guard.ts:99-101` makes the same choice: Keycloak realm names are case-sensitive and folding would admit a family of realms on one configured value.

This survives what the chart cannot: a hand-edited manifest or `kubectl set env`.

**Tested** in `services/iam/src/domain/iam.reserved-permissions.spec.ts` (which already drives both limbs; `services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:1029-1036` already uses the literal `veyviz-operators` as the positive fixture):
- `PLATFORM_OPERATOR_REALM=kgf-studio` + `upsertRole` with a `platform.*` key → refused. **Mutation:** remove the pin → the write succeeds → reddens.
- `PLATFORM_OPERATOR_REALM=veyviz-operators` still permits it (the boundary is a boundary, not a ban).

---

### WI-6 — Close the widening this task activates
**File:** `services/iam/src/domain/iam.service.ts`, top of `bootstrapDemoAccess` (`:939`). **Lane: L2.** **Contract request: no.**

Three lines: refuse when the trimmed `tenantId` equals `platformOperatorRealm()`, reusing the deliberately-indistinguishable refusal message shape at `:120-127` so a probe cannot learn whether an operator realm exists.

Why this is mandatory rather than optional: `POST /api/internal/iam/demo-access-bootstrap` takes `tenantId` from the request **body**, sits in `OidcGuard`'s bypass list (`services/api-gateway/src/auth/oidc.guard.ts:86`), is **not** covered by `PlatformRealmGuard` (path-scoped to `/api/platform`, `platform-realm.guard.ts:18-20`), and is authenticated only by the one shared `INTERNAL_SERVICE_TOKEN`. `bootstrapDemoAccess` then calls `upsertRole` and `upsertBinding` for that tenant (`:953-967`). Today that is inert because `assertReservedPermissionsAllowed` refuses `platform.*` for **every** tenant. **Setting the variable is what arms it** — one POST from any pod in the namespace would mint full operator rights on an attacker-chosen principal. Design C's "that token is already game over" is wrong on the point that matters: today it cannot reach operator rights at all.

**Tested:** `bootstrapDemoAccess({ tenantId: 'veyviz-operators', … })` throws with `PLATFORM_OPERATOR_REALM` set; `tenantId: 'kgf-studio'` is unaffected. **Mutation:** delete the three lines → reddens.

---

### WI-7 — Pin the gateway realm gate to the literal
**File:** `services/api-gateway/src/api/platform/platform-realm.guard.ts:30-34` (`readPlatformOperatorRealm`), spec alongside. **Lane: L1** (`services/api-gateway/src/api/platform/**`; that lane merged at `414c68ca`). **Contract request: YES** — one line in a merged L1 file.

Return the trimmed value only when it equals `'veyviz-operators'`. The guard already converts `undefined` into `ForbiddenException('platform operator realm is not configured')` at `:95-97`.

Not redundant with WI-5: `PermissionsGuard` reads `req.user.permissions` straight off the token into the allow set with no IAM lookup (`permissions.guard.ts:102`, and the guard's own comment at `platform-realm.guard.ts:40-45` says so), and a realm admin is one Keycloak protocol mapper away from minting that claim inside their own realm. IAM never sees that path; only the realm gate does.

**Tested:** `PLATFORM_OPERATOR_REALM=kgf-studio` + a token whose `tenantId` is `kgf-studio` on `/api/platform/tenants` → still refused. **Mutation:** remove the pin → the request is admitted → reddens.

---

### WI-8 — Web: pin, correct the comment that documents the shortcut, and stop hiding the 428
**File:** `apps/web/lib/platform/operator-portal.ts` (`platformOperatorRealm` `:27-32`, `inventoryStateFromResponse` `:143-155`, `PlatformInventoryState` `:126-131`), spec alongside. **Lane: L3** (owns `apps/web/app/[locale]/platform/**`; `apps/web/lib/platform/**` is in no column). **Contract request: YES**, to L3.

Three edits:
1. Pin to the literal, same as WI-5/WI-7.
2. **Delete the comment at `:26`.** It reads *"The cell's primary realm (`tenant.id` in the Helm values) is the intended value"*. Both readings are wrong and one is dangerous: staging's `tenant.id` is `veyviz-staging` and no Keycloak realm of that name exists (following it fails closed forever), while the realm every pod actually authenticates against is `tenant-realm-overlay: kgf-studio` (`deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml:722`) — so "correcting" it to the value that works **is** the prohibited shortcut. Replace with: the operator realm is the fixed literal `veyviz-operators` and is never a cell's primary realm. Correct `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-1.md:20,:75`, which carries the same wrong value, in the same commit — leaving it is how this gets handed over a third time.
3. Add `{ status: 'legal-acceptance-required' }` to the state union and map HTTP **428** to it, ahead of the `httpStatus !== 200 → unreachable` catch-all. This is not speculative: `/api/platform` is absent from `LegalAcceptanceGuard`'s exempt set (`services/api-gateway/src/auth/legal-acceptance.guard.ts:16-37` — 21 exact paths plus only the `/api/auth/` and `/api/internal/` prefixes) and the guard throws 428 at `:101-109`. A brand-new operator has accepted nothing, so the **first** load of the console today renders "inventory unavailable", pointing the owner at networking.

Deliberately **not** done: splitting `PlatformRealmGuard`'s two distinct 403s into distinct web states. WI-2's chart test makes "the pod never got the variable" structurally impossible rather than detectable, so the split has no live subject. `# ponytail: 403 'not configured' still reads as 'forbidden'; split it if the chart guarantee is ever loosened.`

**Tested:** **Mutation A:** remove the pin → a `kgf-studio` session sees the console with `PLATFORM_OPERATOR_REALM=kgf-studio` → reddens. **Mutation B:** map 428 back to `unreachable` → reddens.

---

### WI-9 — The detector Job: a failed convergence fails the deploy
**File:** `deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml` (new ConfigMap `platform-operator-verify-script` + new Job `platform-operator-verify`, both inside `{{- if .Values.platformOperator.enabled }}`). **Lane: L2** — the matrix names this exact file in L2's row (`docs/platform/multi-tenant-provisioning/delivery/README.md`, the `services/iam/**` row). **Contract request: no.**

This is the answer to "a green deploy sitting over a dead console", which is the defect this programme keeps repeating and the reason Design C could not win unamended. WI-4 deliberately does not throw; this Job is what makes its failure loud.

Copy the existing Job's vehicle verbatim (`keycloak-prod-bootstrap.yaml:911-914` annotations, `:926-928` `serviceAccountName: api-gateway-core` / `automountServiceAccountToken: false` / `restartPolicy: Never`), with `helm.sh/hook-weight: "25"` so it runs after the two existing bootstrap Jobs at 20/21. It mounts **no** secret and carries **no** credential. Image: the same `api-gateway` image reference used at `:935`.

Script, ~18 lines, `command: [node, /scripts/verify-operator-realm.mjs]`, env `KEYCLOAK_BASE_URL=http://keycloak:8080/keycloak`, `PLATFORM_OPERATOR_REALM` from the ConfigMap, `APP_HOST` from `.Values.tenant.domains.hub`:

- poll `${base}/realms/${realm}/.well-known/openid-configuration` for 200 — **the realm exists**, which is the highest-value single fact available without a credential: `ensureRealm` is step 3, is the step most likely to fail (Keycloak down, admin credential wrong, `create-realm` not held), and everything after it runs on an already-open admin session and an already-connected Mongo.
- then fetch the `hub-web` authorization URL for that realm and assert the HTML contains `login-actions/reset-credentials` — **the password-set path the operator will actually use is on the page**. Two lines that close what would otherwise be a total blocker with no fallback.
- retry every 5 s to a 120 s deadline, then `console.error` naming which of the two failed and `process.exit(1)`. A non-zero hook exit **fails `helm upgrade`**.

**Tested** in `tools/deploy/helm-runtime-chart.test.mjs` — and the script gets a real red, which is what makes an in-template script admissible at all: render the chart, extract `data['verify-operator-realm.mjs']`, write it to a temp file, and spawn `node` against a local stub HTTP server.
- Stub serving both → exit 0. Stub 404ing the discovery document → exit 1. Stub serving discovery but a login page without the reset link → exit 1.
- **Mutation:** delete the `process.exit(1)` → the two bad cases exit 0 → both reddens.
- Chart-render mutation: remove the `{{- if .Values.platformOperator.enabled }}` → the Job renders on the default profile → reddens.

---

### WI-10 — Two live checks in the harness AGENTS.md already runs
**File:** `tools/quality/runtime-slo-security-check.mjs` (the `checks` array, `:18-61`). **Lane: L10** (`tools/quality/**`). **Contract request: YES.**

Two declarative entries, no branch, no logic:
- `${defaultHubBase}/keycloak/realms/veyviz-operators/.well-known/openid-configuration` → `expectedStatuses: [200]`. (Public Keycloak is at `/keycloak` — `deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml:111`.) Proves the realm is reachable through the **public** front door, which the in-cluster Job does not.
- `${defaultHubBase}/api/platform/tenants`, no credential → `expectedStatuses: [401, 403]`. Proves the gate is closed.

**No mutation proof, and deliberately so:** two entries in a declarative array with no branch are not a behaviour. YAGNI applies to tests too.

---

### WI-11 — The two values the owner's authorisation turns on
**Files:** `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml` (the hand-maintained base), then `pnpm run deploy:profile:render` regenerates `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`. **Lane: L0 only.** **Contract request: YES.**

```yaml
platformOperator:
  enabled: true
  firstOperatorUsername: product.services@veyviz.com
```

Written in the base because `tools/deploy/render-greenfield-target-profile.mjs` renders staging from it by string replacement (`renderEnvironmentProfile` at `:926`, `BASE.helmPath` at `:42`), and `deploy:profile:check` fails a hand edit of the staging file.

The address is already committed **four** times in `deploy/config/environments/veyviz-staging.json:10-13` — as `operatorIamMember: user:product.services@veyviz.com` (a GCP IAM principal, therefore a real Google account), `infrastructureAlertEmail`, `smtpUser` and `smtpFromAddress`. No new committed personal data, no new Secret Manager entry. A run-scoped `--set-string` is not available: `Test-RotationOverrideValue` excludes `@` (`tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:355-373`).

Because the base file is copied verbatim, this also changes the **rendered output** of `veyviz-product-premium-shared-cost.yaml`. That is a rendered-output diff on a config file that has never been deployed to anything — not an environment.

**Tested:** replace the l3 lane's assertion, do not delete it. `tools/deploy/helm-runtime-chart.test.mjs` currently asserts `platformOperator.realm` is `undefined || ''` across all three profiles ("no committed values profile points the operator console at a customer realm", added by `a8e2e7cd` at ~:6005) — **setting the value turns that test red**, which is exactly the transition it exists to police. Replace with: where `platformOperator.enabled` is true, the rendered ConfigMap's `realm` must equal `veyviz-operators` and must be disjoint from that same file's `tenant-realm-overlay`, `tenantCatalog.tenants[].realm|id` and `keycloakBootstrap.extraRealms[].realm`. **Mutation:** point the named template at `kgf-studio` → reddens.

**No catalog regeneration.** No new `@MessagePattern`, no new HTTP route, no new gateway sender — `contracts:catalog` and `architecture:inventory` produce no diff. That is a design property, not luck: it is why this lane cannot collide with `mtp/l1-project-catalog`'s generated files.

---

## 2. The refusal

Three factors. The first is the one that matters, because it is a **shape, not a check**.

**Factor 1 — there is nowhere to type a customer realm name.** The values key is `platformOperator.enabled`, a boolean. The realm name exists once, as `{{- define "veyviz-hub.platformOperatorRealm" -}}veyviz-operators{{- end -}}` in `_helpers.tpl`. A committed values file, a hand edit, `render-greenfield-target-profile.mjs`, and `helm upgrade --set` all lack a field in which `kgf-studio` can be expressed. This replaces the l3 lane's three prose warnings (configmap template `:11-15`, `values.yaml` platformOperator comment, the web Deployment comment), **none** of which is executable.

**Factor 2 — runtime literal pins in both processes that decide** (WI-5, WI-7, plus WI-8 for visibility). `PLATFORM_OPERATOR_REALM` is honoured only when it equals `veyviz-operators`; anything else reads as unset, and unset already means refuse-everyone. This survives a hand-edited live manifest and `kubectl set env`, which factor 1 cannot. Both processes are needed because the token-claim path (`permissions.guard.ts:102`) bypasses IAM entirely.

**Factor 3 — render-time collision refusal** (WI-1). `{{ fail }}` when the operator literal appears in the union of the customer realms the same values file declares. This is not merely belt-and-braces: it is the **only remaining way the two can meet** — a customer tenant provisioned with the realm name `veyviz-operators`. It fires during `helm template` and `helm upgrade`, so it covers `--set` too.

**Why this is worth three factors.** Measured, not argued: `loadPermissionsByRole`'s read-side backstop exists because — its own comment at `services/iam/src/domain/iam.service.ts:2929-2940` — *"the shipped keycloak-prod-bootstrap Job put the flattened catalog — all 14 platform.\* keys — onto prod.admin in a customer realm"*. Those rows are on disk in staging **now**. Pointing the variable at `kgf-studio` requires zero writes, no binding edit, no role edit, no protocol mapper: the strip stops stripping and every `kgf-studio` admin holding `prod.admin` holds `platform.tenants.delete` and `platform.break_glass.execute` immediately. One string flips all three gates — web visibility (`operator-portal.ts:40-44`), `PlatformRealmGuard` (`:103-105`), and IAM's boundary (`reservedPermissionsAllowedFor`). The shortcut is not slightly too permissive; it is instant and total.

**Mutations that prove each factor fires:**
1. Change the named template to emit `kgf-studio` → WI-1 Mutation A: `helm template` fails; the render test reddens. Delete the `has` block first and the collision test reddens instead.
2. Remove the literal pin from `iam.service.ts` → WI-5: `upsertRole` with a `platform.*` key succeeds for `kgf-studio` → reddens. Remove it from `platform-realm.guard.ts` → WI-7: a `kgf-studio` token is admitted to `/api/platform/tenants` → reddens. Remove it from `operator-portal.ts` → WI-8 Mutation A → reddens.
3. Delete the WI-6 three-liner → a `demo-access-bootstrap` POST naming `veyviz-operators` mints the role and binding → reddens.

**Net authority accounting, honestly:** this lane adds **no** new HTTP route, no `INTERNAL_BYPASS_PATHS` entry and no new consumer of the shared internal token — the operator identity arrives only as a Helm-delivered env var. WI-6 simultaneously removes an existing body-parameterised path to operator rights. Reachable operator-minting surface goes **down**.

---

## 3. The credential path

**The platform never generates, stores, transmits or logs a password.**

1. `ensureRealm` creates `veyviz-operators` with `resetPasswordAllowed: true` and `registrationAllowed: false` (`services/iam/src/domain/keycloak-provisioner.service.ts:340-342`), brute-force protection and a 15-char policy (`:345-352`), and a full per-realm SMTP block composed from iam-service's own env (`:906-926`) — all of which iam-service already has mounted (`deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml:92-99` SMTP block, `:213-216` `SMTP_PASS_FILE` and `IAM_KEYCLOAK_SMTP_HASH_KEY_FILE`).
2. The account is created with `requiredActions: ['UPDATE_PASSWORD']`, `emailVerified: false` and **no `credentials` key**. WI-9 has already asserted, at deploy time, that the login page carries the reset link.
3. The operator opens `https://staging.veyviz.com/login?tenant=veyviz-operators`, clicks **Forgot password**, and sets their own password on Keycloak's own screen from the mail Keycloak itself sends to `product.services@veyviz.com`.

**It does NOT reuse `mtp/l2-invitations`, and that is a decision, not an omission.** No dependency, and none of the four HIGH findings needs closing first — because three of them are structurally unreachable here:

- **HIGH 1** (unbounded caller-initiated resend mints a password-set link for an already-active administrator) cannot occur: nothing in this design calls `execute-actions-email`. The link is initiated by the human at the login screen, requires control of the mailbox, and is rate-limited by the realm's own brute-force settings. This is critical, because the only Job vehicle in this chart is a `post-install,post-upgrade` hook (`keycloak-prod-bootstrap.yaml:911-914`) — a Job carrying an invitation would re-mail a password-set link to the highest-privilege account in the system **on every deploy**.
- **HIGH 2** (an ambiguous PUT retry mints two independently valid links, or a link with no invitation record) cannot occur: no link is ever minted by us.
- **HIGH 4** (resend with a different role leaves both realm roles on the user while the record shows one) cannot occur: WI-4 assigns **zero** Keycloak realm roles. Authorization here is an IAM principal binding, and `realm_access.roles` is read only for `isAdmin` (`services/api-gateway/src/auth/permissions.guard.ts:61,102,108-121`) — a realm role would grant nothing anyway.
- **HIGH 3** (the invitation aggregate is not linearizable) has no subject: there is no aggregate.

**If that lane merges first**, delete `ensureOperatorUser` from WI-4 and call its `createUser` instead — same shape, same `requiredActions`, same absence of a credential. The two must not both exist. Nothing else in this plan changes, and the plan's only file-level contact with that lane is one line in `iam.module.ts`.

---

## 4. Sequencing against the lanes in flight

| Lane | Files it touches that this plan also touches | Resolution |
| --- | --- | --- |
| `mtp/l2-invitations` (tip `52d9e5ca`, **`block` verdict, 4 HIGH**) | **`services/iam/src/iam.module.ts` only** (+4 there, +1 here — both append to `providers`) | Trivial, both-sides-additive. This plan does **not** touch `services/iam/src/iam.controller.ts` (+67 there), `services/iam/src/clients/keycloak-admin.service.ts` (+339 there), or `services/api-gateway/src/api/internal/iam-bootstrap.controller.ts` (+85 there) — that is the whole point of using the already-public `openAdminSession()`. Order is free. |
| `mtp/l1-project-catalog` (tip `1e76750b`, round 2, unreviewed by codex sol) | **none** — it touches `services/tenancy/**`, `tools/security/check-tenant-isolation-source.mjs` and the three generated files | Zero overlap. This plan regenerates nothing, so it cannot collide on the generated catalog either. Order is free. |

Within this plan: WI-4→WI-8 (code) before WI-1→WI-3 and WI-9 (chart mechanism) before WI-11 (enable) before WI-10 (live). Merging WI-11 ahead of the code would set the variable on pods that do not converge.

`mtp/l3-operator-realm-plumbing` (`a8e2e7cd`) is **not** mergeable on its own — see WI-0.

---

## 5. Provable without a cluster, and what needs one

**Provable here — jest, node:test, `helm template`. Every item has a named mutation above.**
- The realm-literal gate refuses `kgf-studio` at three layers (WI-1 A/B, WI-5, WI-7, WI-8 A).
- No credential is ever posted, and a re-run writes nothing to an existing account (WI-4 b, c).
- The catalog-then-role-then-binding order is load-bearing (WI-4 d).
- A Keycloak failure is logged and never crashloops iam-service (WI-4 e).
- `demo-access-bootstrap` refuses the operator realm (WI-6).
- The variable renders onto all three pods when enabled and onto none when not (WI-2).
- The realm reaches `KEYCLOAK_ALLOWED_TENANTS` and does not reach tenant discovery, the workspace catalog or the menu config (WI-3).
- The verifier script exits 1 when the realm is absent and when the login page lacks the reset link (WI-9, against a local stub HTTP server).
- 428 no longer renders as "unreachable" (WI-8 B).

**Gate bundle, run on the merge RESULT, never taken from the lane:** `pnpm --filter @veyviz/iam test` (trunk baseline **211 / 22 suites**), `pnpm --filter @veyviz/api-gateway test` — **read the `Tests:` line, not the exit code**; that suite exits 1 on a jest worker-teardown leak while reporting all passed — `pnpm --filter @veyviz/web test`, `pnpm run deploy:config:test` (trunk **573/573**), `contracts:guardrails`, `check:tenant-isolation`, `check:i18n`. Then `pnpm run deploy:helm:render` must leave the tree clean (parity byteDelta 0) and `pnpm run deploy:profile:check` must report staging up to date — those two are the proof neither generated bundle nor the staging values file was hand-edited. **Take every count from an unfiltered run written to a file**, not from an `rtk`-filtered one; this repo has a recorded incident of stale filtered counts served over a live syntax error.

**Needs a cluster, and is not proved by anything above:**
- That `ensureRealm` works at all. **It has never executed successfully against a live Keycloak for any realm** — all four staging realms were created by the Helm bootstrap Job, and the only existing caller of `iam.keycloak.ensure-realm` is the tenancy saga, which has never completed a tenant. This lane is its first real execution.
- That the master-realm bootstrap admin actually holds `create-realm`. Inferred from it being the same Secret Manager credential Keycloak's own container consumes (`extracted-owner-services.yaml:200-204`, `runtime-bundle.yaml:8409-8430`); never observed.
- That `SMTP_PASS` resolves and Brevo delivers.
- That the operator can sign in, that the binding resolves to three permissions in a live request, and that the console lists tenants.

WI-9 and WI-10 prove exactly two things live — the realm exists and the gate is closed — and nothing more. **No unit test in this plan may be reported as live proof.**

---

## 6. The one yes

> **"Merge the operator-realm lane and run one `veyviz-staging` deploy."**

On that one run, through `tools/deploy/invoke-veyviz-staging-deploy.ps1` (Cloud Build → digest-pinned Artifact Registry → Terraform → Helm, namespace `veyviz-staging`), with no human in the loop:

1. Helm renders the `platform-operator-realm` ConfigMap; web, api-gateway-core and iam-service come up carrying `PLATFORM_OPERATOR_REALM=veyviz-operators`; `veyviz-operators` enters `KEYCLOAK_ALLOWED_TENANTS`.
2. iam-service, at boot, creates the realm with its own SMTP block and clients, creates `product.services@veyviz.com` with **no password**, materialises the three permission catalog rows, and writes the `platform.operator` role and its binding.
3. The post-upgrade Job at weight 25 confirms the realm answers and the login page carries the reset link. **If it does not, the deploy goes red and names which check failed** — a green deploy cannot sit over a dead console.

No Terraform apply, no Secret Manager version, no DNS record, no certificate, no Keycloak screen opened by hand, no credential the owner reads or handles.

What the owner does afterwards is **not** an authorisation — it is him using the product: open `https://staging.veyviz.com/login?tenant=veyviz-operators`, click **Forgot password**, set a password from the mail, accept the legal documents once, open `/platform`.

---

## 7. Declared ceilings — stated as what FAILS

1. **Zero legal documents on the cell ⇒ the console 428s forever and no permission work fixes it.** `productAccessAllowed = currentDocs.length > 0 && missingDocuments.length === 0` (`services/legal/src/legal.service.ts`, the `return` block around `:178-182`) is **false when there are no current documents**, and `hasAcceptedAllRequiredDocuments` returns `status.productAccessAllowed === true` (`services/api-gateway/src/api/legal/legal.service.ts:85-92`). `/api/platform` is not exempt. WI-8 makes the screen *say* "legal acceptance required" instead of "inventory unavailable"; it does not create the documents. **FAILS: the operator signs in, every platform call 428s, and the fix is publishing legal documents — outside this lane.**
2. **`product.services@veyviz.com` may not have an inbox.** It is a GCP IAM principal and the SMTP relay login, which is strong evidence of a real Google account — but sending *as* an address does not prove receiving *at* it, and nobody has read that mailbox. **FAILS: the reset mail goes nowhere, everything is green, and the operator can never set a password.**
3. **Whoever controls that mailbox controls the operator account.** Forgot-password is the only credential path and there is no second factor. **FAILS: mailbox compromise = full operator console.** Moving to a personal address means a Secret Manager entry and a Terraform apply — a second owner authorisation, which is why it is not built now.
4. **A Keycloak outage at iam-service boot costs a whole pod lifetime.** WI-4 catches and logs; nothing retries until the next restart. WI-9 turns that into a failed deploy rather than a silent one, but the recovery is "deploy again". **FAILS: the deploy goes red with a readable reason; the console does not exist until someone re-runs it.**
5. **WI-9 proves the realm and the reset link, not the account, the role or the binding.** No credential-free check can see those. **FAILS: a Mongo write failure in steps 6-8 leaves a green Job and an operator who signs in and is refused on every route** — the confusing failure, not the safe one. The only evidence is the `logger.error` line naming `failedResource`/`reason` in the iam-service pod.
6. **`ensureClients` creates four clients (`keycloak-provisioner.service.ts:774-806`), so `hub-mobile` appears on the operator realm.** Public, standard-flow-only, redirect-locked to `veyviz://auth/callback`. Inert today. **FAILS the day an operator mobile app ships: an unreviewed login surface on the highest-privilege realm.**
7. **One `hub-web` client secret covers every realm.** `apps/web/lib/auth/keycloak.ts:44-48` reads a single value regardless of realm and IAM writes that same value on every realm it creates (`keycloak-provisioner.service.ts:784-789`). Pre-existing across the four customer realms; not introduced or fixed here. **FAILS: a leaked customer-realm `hub-web` secret is the operator realm's secret too.**
8. **TENANT-001 breaks the operator's front door twice.** The operator reaches sign-in via `?tenant=veyviz-operators` (`apps/web/lib/auth/tenant.ts:31-54`), which that decision deletes; and setting `TENANT_HOST_SUFFIX` — unset in both bundles today, so `enforceTenantHostMatch` (`services/api-gateway/src/auth/oidc.guard.ts:560-586`) is inert — would refuse an operator token on `staging.veyviz.com`. **FAILS: whoever builds host-derived tenanting must carve out the operator realm or give it a hostname.**
9. **The bootstrap will not repair a damaged account.** `ensureOperatorUser` returns immediately when the username exists — deliberately, so a re-run can never reset a password the operator chose. (The existing Job does the opposite: `preserveExistingPasswords` defaults to **false** in `values.yaml`, so it rewrites the account password on every upgrade on any cell that has not opted in.) **FAILS: an account that exists but is disabled, or carries a wrong email, reports success on every deploy and still cannot sign in.** The role and binding *are* re-upserted every boot, so a deleted binding self-heals.
10. **Nothing creates a second operator, revokes one, or disables one.** **FAILS: an operator who leaves is removed by an operator-console feature that does not exist, or by hand in Keycloak.**
11. **`veyviz-operators` gains one operations-ledger settings row** (WI-3). Asserted, inert, accepted.
12. **No live proof of anything until the one run.** Every number in this plan is jest / node:test / `helm template`. No pod, no real Keycloak, no Mongo, no browser has reached `/platform`.