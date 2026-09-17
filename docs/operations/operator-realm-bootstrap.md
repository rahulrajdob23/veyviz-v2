# Operator realm bootstrap — standing the Veyviz operator console up on a cell

The Veyviz **operator** console at `/en/platform` lists every customer on a cell and can create,
approve, suspend and reactivate them. It is signed into against a realm of our own —
**`veyviz-operators`** — and never against a customer realm.

This runbook stands that realm up. It is a **converge**: running it twice is safe, running it after a
partial failure resumes rather than restarts, and running it against a settled realm reports
`unchanged` and writes nothing.

> **This is not a deploy runbook.** Deployment is Cloud Build → Terraform → Helm, per `AGENTS.md`.
> Steps 1 and 2 below are things a deploy already does; they are listed because step 3 refuses
> without them and the refusal codes are otherwise hard to read.

> **OUTSTANDING FOR THE NEXT DEPLOY — `mtp/console-plan-features`.** That branch adds
> **`platform.entitlements.manage`** to `OPERATOR_PERMISSION_IDS` (9 → 10) and gates
> `POST /api/platform/tenants/:id/modules` on it. **The Runtime phase of the deploy that ships it
> MUST pass `-OperatorRealmBootstrapAdminEmail cloud.admin@veyviz.com`.** Without it the operator
> opens Plan & Features, ticks a module, presses Save and is refused **403** — byte for byte the
> Staff-tab wall from revision 22. The flag is Runtime-only; passing it on Builds is refused. See
> step 4 for why a key never arrives on its own.

---

## What already exists, and what does not

| Piece                                                       | State                                                                                                        |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| The provisioner (`iam.operator-realm.bootstrap`)            | **Built and merged.** `services/iam/src/domain/operator-realm-bootstrap.service.ts`.                         |
| The realm name (`platformOperator.realm: veyviz-operators`) | **Set** in the committed cell profiles. `values.yaml` keeps an empty default, so an unprofiled chart is off. |
| Sign-in routing for the operator realm                      | **Built.** web resolves it and api-gateway verifies against its issuer, both from `PLATFORM_OPERATOR_REALM`. |
| The authorizing secret, in Terraform                        | **Declared** — `deploy/terraform/modules/tenant-cell/main.tf`, in `random_runtime_secret_names`.             |
| The secret **version** in Secret Manager                    | **Does not exist until Terraform is applied.** Until then step 3 refuses `..._unconfigured`.                 |
| A **caller** for the command                                | **Built.** A run-scoped deploy flag renders a Job running the service's own entrypoint. Off by default.      |
| An operator who can actually sign in                        | **NOT YET.** Needs the sequence in step 3 — two Job runs with a human setting a password between them.       |

### The operator realm is deliberately NOT in `KEYCLOAK_ALLOWED_TENANTS`

That list means "the customers this cell serves", not "the realms this cell accepts a token from",
and four separate things treat its entries as customers: the rollout validator demands a discovery
entry, a workspace-catalog entry, a reports-catalog entry and an operations-ledger tenant config for
each; and `signaling-config` carries the same list while the public edge routes `/signaling` past
the gateway entirely. Putting the operator realm there fails the rollout validator **before any
chart operation** and exposes operator tokens on a customer live-video surface. It was tried, it was
reverted, and `tools/deploy/helm-runtime-chart.test.mjs` now fails if anyone reintroduces it.

Instead, the realm is admitted at the two places that need it, from `PLATFORM_OPERATOR_REALM` —
`resolveTenantFromRequestState` (`apps/web/lib/auth/tenant.ts`) and `resolveOidcVerificationTarget`
(`services/api-gateway/src/auth/oidc.guard.ts`). Both were silently substituting the cell's primary
CUSTOMER realm before that, so the console rendered against the wrong workspace and every
`/api/platform/*` call was 401'd with nothing saying why.

**That is resolution only. It grants nothing** — `isPlatformOperatorTenant` still gates the console,
`PlatformRealmGuard` still gates every platform call, and IAM still refuses `platform.*` outside this
realm. Match is exact and never case-folded in all three, so a realm differing only in case is
refused.

---

## 1. Terraform: the authorizing secret

`iam.operator-realm.bootstrap` is authorized by a secret that only `iam-service` can read. It is
deliberately **not** `IAM_INTERNAL_SERVICE_TOKEN`: that key is mounted into every pod in the cell, so
while it was the only credential in front of this command, anything that compromised any workload
could have minted a Veyviz operator over every customer.

- Secret: `<secret-prefix>-iam-operator-bootstrap-secret`
  (staging: `veyviz-staging-premium-cell-iam-operator-bootstrap-secret`)
- Material: 48 random characters, generated by `random_password.runtime_secret` and published by
  `google_secret_manager_secret_version.runtime`, exactly like every other runtime secret.
- Readers: `iam-service` **only** — `secret_access_bindings` in the cell tfvars names one service, and
  `tools/deploy/helm-runtime-chart.test.mjs` fails if that list ever grows.

Nothing to do here but apply Terraform through the sanctioned deploy path. Verify afterwards:

```bash
gcloud secrets versions list veyviz-staging-premium-cell-iam-operator-bootstrap-secret \
  --project veyviz-staging --format='value(name,state)'
```

One `enabled` version is what step 3 needs. **Never print the payload.**

## 2. Helm: the realm name reaches the three readers

`PLATFORM_OPERATOR_REALM` is one ConfigMap (`platform-operator-realm`) read by three pods, so the
console, the API guard and the permission authority cannot disagree about who an operator is:

| Pod                | Without it                                                                       |
| ------------------ | -------------------------------------------------------------------------------- |
| `web`              | `/platform` answers a real Next 404 for everyone.                                |
| `api-gateway-core` | `PlatformRealmGuard` denies every `/api/platform/*` call.                        |
| `iam-service`      | No tenant at all may hold a `platform.*` permission — including a real operator. |

The variable is delivered as an **optional** `configMapKeyRef`, so an unset realm renders no
ConfigMap and the variable is **absent** rather than empty. That is the fail-closed day-one state and
it is what an unprofiled chart still does.

Because the value arrives by environment and environment is fixed at container start, all three pod
templates carry a checksum derived from the realm — otherwise `helm upgrade` would converge green
without restarting anything and the console would stay dead while every signal said converged.

After the upgrade:

```bash
kubectl -n veyviz-staging get configmap platform-operator-realm -o jsonpath='{.data.realm}'
# expect: veyviz-operators
```

## 3. Invoke the bootstrap

**One run-scoped flag on one deploy starts it. That is NOT the whole sequence — see below.** You
never edit a file, never handle the secret and never compute anything.

The full sequence, because a summary that drops a step is how an operator plans for one afternoon
and needs two:

| #   | step                                                                              | who        |
| --- | --------------------------------------------------------------------------------- | ---------- |
| 1   | deploy Runtime with `-OperatorRealmBootstrapAdminEmail <address>` (below)         | operator   |
| 2   | the Job creates the realm, the clients, the role and a **pending invitation**     | automatic  |
| 3   | the invited human opens the emailed link and sets a password                      | that human |
| 4   | **deploy Runtime with the same flag again** — converges the authorization binding | operator   |
| 5   | prove sign-in in both directions (step 5 at the end of this document)             | operator   |

Step 4 is not optional and not a retry-on-failure. Until it runs, the account exists and holds no
product permission, and the command reports `operator_invitation_binding_pending` as a FAILURE
rather than as success — deliberately, because an operator told "done" here would reach the console
and be refused on every route with nothing to read.

```powershell
./tools/deploy/invoke-veyviz-staging-deploy.ps1 -Phase Runtime `
  -RunId 20260813T091028Z `
  -PrivateConfigPath C:/secure/veyviz-staging-greenfield.private.json `
  -OperatorRealmBootstrapAdminEmail ops@veyviz.com -Execute
```

**`-RunId` is not optional and it is not a new value.** Runtime REUSES the RunId of a completed
Builds phase — it reads that run's Cloud Build evidence and image digests out of
`artifacts/deploy/veyviz-staging-greenfield/<RunId>/`. Omitting it makes the script mint a fresh
UTC timestamp, which names a directory no Builds phase ever wrote, and the run stops at
`Assert-Artifact` before Helm. The script's own message says so: a missing artifact almost always
means Runtime was given a **different** RunId than Builds, not that Builds never ran.

Take the RunId from the Builds phase you are deploying. **Both runs in the sequence below use the
same one** — step 4 is another Runtime deploy of the same build, not a new build.

**Do NOT edit the staging values file to do this.** That file is GENERATED, and Preflight
re-renders it in `--check` mode, so a hand edit fails the deploy before anything happens. Committing
the enablement instead fails `deploy:config:test`, whose chart gate requires every committed profile
to keep this Job off. Both refusals are correct and neither is weakened: `-OperatorRealmBootstrapAdminEmail`
is **run-scoped**, so the committed profiles stay off, the generated values stay authoritative, and
the activation is gone the moment the run ends.

The address is the enable — there is deliberately no separate on/off switch, because "enabled with
nobody to invite" is a state the Job refuses anyway. `Runtime` is the only phase that accepts it, and
asking for it on any other phase is refused rather than silently discarded.

Omit the flag on every other deploy. A normal upgrade renders no Job at all.

### Reading the result

```bash
kubectl -n veyviz-staging logs job/operator-realm-bootstrap
```

The Job is **kept after it succeeds** on purpose — `helm.sh/hook-delete-policy` omits
`hook-succeeded`, so the success line survives long enough for a human to read it. It is cleared by
`ttlSecondsAfterFinished` (one hour) and by the next run. Helm waits for the hook, so a failure
fails the deploy loudly rather than leaving a green rollout over a Job that never ran.

One JSON line. Success looks like:

```json
{
  "event": "operator_realm_bootstrap",
  "ok": true,
  "realm": "veyviz-operators",
  "invitationStatus": "pending",
  "smtpConfigured": true,
  "outcomes": ["realm=created", "iam-role:admin=created", "invitation=created"]
}
```

`pending` means the link is out and nobody has redeemed it. **`smtpConfigured: true` means the SMTP
block was applied to the realm — not that a message was delivered.**

The `outcomes` are what makes a re-run legible: a settled realm reports every resource `unchanged`
and writes nothing. That is inherited from the provisioner, which is composition over `ensureRealm`
/ `ensureClients` / `ensureRealmRoles` and compares stored state before touching anything.

A refusal exits **non-zero** with `"ok": false` and a `reason` from the closed vocabulary in the
table below — so an operator reading Job logs can tell `realmUnconfigured` from
`authorizationUnconfigured`, which both mean "a deploy has not landed" but point at different
deploys.

### If you must drive it by hand instead

You should not need to, and there is no supported client. If you are debugging the command itself,
the assertion is:

```bash
printf 'command=%s
realm=%s
adminEmail=%s'   iam.operator-realm.bootstrap veyviz-operators ops@veyviz.com |
  openssl dgst -sha256 -hmac "$IAM_OPERATOR_BOOTSTRAP_SECRET" -hex |
  awk '{print $NF}'
```

**The `awk` is load-bearing, not tidiness.** `openssl dgst -hex` prints a _labelled_ line
(`SHA2-256(stdin)= <hex>`), and the verifier compares the whole string — so pasting the labelled
line always answers `operator_bootstrap_authorization_invalid`, which reads like a wrong secret and
sends you hunting for the wrong thing. `openssl mac` is not the alternative: it emits bare hex but
UPPER-CASE, and the expected digest is lower-case, so it fails the same way. The address is bound
verbatim (trimmed, not case-folded).

Two constraints if you attempt it, both measured: IAM listens on **Nest TCP wrapped in TLS**
(`services/iam/src/main.ts`), and `iam-service-boundary` admits ingress only from **named
workloads**. A client certificate is **not** one of them — `loadTlsOptions` sets
`requestCert: false, rejectUnauthorized: false`, so IAM presents a server certificate and never asks
the caller for one. The Job avoids all of this by not using the network at all.

## 4. The human sets their password — then run step 3 again

The administrator opens the emailed link and sets a password. **Nothing binds their permissions until
they do**, and that is deliberate: pre-binding would hand the operator role to whoever signed in
first.

Re-run the identical command. The `status` read it makes is not passive — it settles
pending → accepted and runs `convergeAdminBinding`, which is what actually writes the authorization
binding. The realm role `admin` becomes the IAM role carrying exactly the keys named by
**`OPERATOR_PERMISSION_IDS`** (`services/iam/src/domain/operator-realm-bootstrap.service.ts`).

**READ THE CONSTANT, DO NOT TRUST A LIST HERE.** This section used to name four keys and a count,
and it went quietly false twice — the count is the thing that rots, and a stale count here reads as
a specification rather than as a stale note. Print what a cell actually holds instead:

```bash
kubectl -n veyviz-staging exec deploy/mongodb -- mongosh --quiet iam   --eval 'db.iam_role_permissions.find({tenantId:"veyviz-operators"},{permissionId:1,_id:0})'
```

A `platform.*` key that is NOT in that constant gates a route that does not exist yet, or one nobody
has authorised this account for. `platform.tenants.suspend` gates BOTH the stop and the start
button, so an operator who can suspend a customer can always start them again.

**EVERY TIME A KEY IS ADDED TO THAT CONSTANT, THE NEXT DEPLOY MUST CARRY
`-OperatorRealmBootstrapAdminEmail` OR THE NEW SCREEN 403s ON SAVE.** This has now bitten twice:
`platform.tenants.suspend` (2026-08-14) and `platform.operators.view|invite` (revision 22, the Staff
tab). A key reaches the live `prod.admin` role only when this Job's `ensureOperatorRole` runs, and
`operatorRealmBootstrap.enabled` is `false` in the chart and in every committed profile — so a
routine upgrade converges nothing and the operator can open the screen and be refused on the button.
The flag is **Runtime-phase only**; the orchestrator refuses it on Builds and says so before anything
runs. Re-running against an accepted invitation is safe: the role converges by set-compare under an
unchanged role id, so bindings need no repair, and the invitation settles `unchanged` with no new
link mailed.

**A cell bootstrapped before a key was added does not gain it on its own, and this procedure
is what gives it.** The role write is a converge, not a one-time seed: it compares the stored role
against the current list and rewrites it to exactly that list, keeping the same role ID so existing
bindings need no repair. What it cannot do is run itself — `operatorRealmBootstrap.enabled` is
`false` in the chart and in every committed profile, so a routine upgrade renders no Job and
converges nothing. If an operator on an existing cell is refused on the stop or start button, run
this procedure again: switch the Job on for one deploy exactly as above, then switch it off. The
role comes back `converged` rather than `unchanged`, and an operator who has already accepted their
invitation keeps it — the invitation resource reports `unchanged` and no new link is mailed.

**Do not use `iam.users.invite` to "resend" from step 3.** Calling the bootstrap again on a row whose
link was already mailed is exactly what this command refuses to do, because recycling the Keycloak
account kills the link already sitting in somebody's inbox. Resending a live link is
`iam.users.invite`'s job and stays there.

## 5. Prove it — both directions

The console is only correct if it opens for an operator **and refuses a customer administrator**.
Check both; one without the other proves nothing.

1. Sign in at `https://staging.veyviz.com` as the new operator, against the `veyviz-operators`
   workspace. `/en/platform` renders the customer inventory.
2. Sign in as a **customer** administrator (for example the `kgf-studio` admin) and open the same URL.
   It must answer a real 404 — not an error page, not an empty list. `isPlatformOperatorTenant()` is a
   plain string equality against the configured realm, so any other realm is refused.
3. Confirm the operator sees identity, lifecycle status, plan and revisions **only**. No alert
   content, no recordings, no customer business data — `platformTenantInventorySchema` drops unknown
   upstream fields rather than relaying them.

---

## Rotating the secret

Rotating `<secret-prefix>-iam-operator-bootstrap-secret` invalidates every previously computed
assertion and nothing else. No realm, account, role or binding is affected — the secret authorizes the
_command_, not the operator. Rotate, redeploy so `iam-service` picks up the new version, and recompute
the assertion the next time you run step 3.

## Known ceilings, stated so nobody re-derives them

- **There is no nonce, timestamp or replay ledger on the assertion.** An assertion for (this command,
  this realm, this address) stays valid as long as the secret does, and replaying it re-drives the same
  converge — whose only durable act on a settled realm is `unchanged`. What it does not defend against
  is a holder of the bootstrap _secret_ minting a second administrator at a second address; that holder
  is the deployment authority, which is who this command is for.
- **A public realm probe proves nothing.** `https://staging.veyviz.com/realms/<anything>` answers
  `307` for a bogus realm and a real one alike. Do not conclude the realm exists, or does not, from it.
- **The realm inherits the cell's SMTP sender**, applied by `ensureRealm` from the platform's own SMTP
  environment. `smtpConfigured: true` means the block was applied — not that a message was delivered.
