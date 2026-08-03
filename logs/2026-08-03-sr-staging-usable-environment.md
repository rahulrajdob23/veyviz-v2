# Staging: notifications, MongoDB restore drill, Keycloak password reset

Scope: `deploy/**`, `tools/deploy/**`. No terraform/helm/gcloud/kubectl was run, no cloud
resource touched. Config and tests only. Not committed.

## THE THING THAT DECIDED HOW ALL OF THIS HAD TO BE DONE

`deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml` is **generated**, not
hand-written. `tools/deploy/render-greenfield-target-profile.mjs` renders it from the
production values file, and `deploy:profile:check` turns a hand edit into a red gate.
So every staging value change below is a change to the **generator**, then a re-render.
Hand-editing the yaml is the mistake already recorded in the task log.

---

## 1. Notification switches

### Every "reports success while sending nothing" switch in staging, and what it was

| Switch | Was | Now | Blocked on |
| --- | --- | --- | --- |
| `alerts-aisensy-dry-run` | `'true'` | **`'false'`** | nothing in Git |
| `alerts-notification-provider-mode` | `no-send` | **`live`** | nothing in Git |
| `alerts-email-enabled` | `'false'` | `'false'` | sender identity, below |
| `report-email-enabled` | `'false'` | `'false'` | sender identity, below |
| `alerts-smtp-user` | `''` | `''` | sender identity, below |
| `smtp-from-address` | `''` | `''` | sender identity, below |
| `mobileApi.pushEnabled` | `false` | `false` | Expo project + FCM/APNs |
| `mobileApi.pushProviderMode` | `no-send` | `no-send` | same |

Those eight are the complete set — `grep -in "no-send|dry.run|simulat|mock"` over the
staging values returns nothing else.

### WhatsApp is genuinely on now, and turning it on cannot break anything

`services/alerts/src/notification.service.ts:712-725`: under dry-run the AiSensy adapter
returns `submission: 'simulated'` with no provider message id, and the delivery outbox
records that as a **successful** send. That is the exact defect class — the setting is the
lie. It is now `'false'`.

Enabling it is provably not a regression: `:706-711` throws
`AiSensy API campaign key unavailable` **before** it ever looks at `dryRun`. So with no key
the send failed loudly before and fails loudly now; with the key it now actually sends.

### Email is deliberately still off, and this is the "say which secret is missing" answer

Both email channels need a sender identity that lives in **Git**, not in Secret Manager:
`SMTP_FROM` comes from `smtp-from-address` (used by alerts *and* reports —
`runtime-bundle.yaml:624` and `:1646`) and `SMTP_USER` from `alerts-smtp-user` (`:628`).

The generator deliberately scrubs both to `''` for any copied environment, and
`render-greenfield-target-profile.test.mjs` asserts that production's Brevo login
(`acb0bc001@smtp-brevo.com`) and sender (`product.services@veyviz.com`) never ride along.
That is correct and I did not weaken it.

With an empty `SMTP_USER` the mailer is never constructed
(`notification.service.ts:230-256`) and every email delivery throws
`SMTP alert provider unavailable` (`:896-900`). Flipping `alerts-email-enabled` to `'true'`
on top of that would be enabling a channel that throws on every alert. So instead the
generator now takes two optional environment inputs and enables email **only** when both
are present:

```jsonc
// deploy/config/environments/veyviz-staging.json — ADD THESE TWO LINES
"smtpUser": "<the Brevo SMTP login for staging>",
"smtpFromAddress": "<the address staging alerts are sent from>"
```

then `npx pnpm@9.12.3 run deploy:profile:render`. Half an identity is rejected at input
validation (`must be supplied together or not at all`), because half is worse than none.

**Exactly what is missing, by name:**

| Needed for | Where it lives | Who supplies |
| --- | --- | --- |
| WhatsApp send | Secret `veyviz-staging-premium-cell-alerts-aisensy-api-campaign-key` | operator, via `runtime_secret_value_overrides` in the private staging tfvars — Terraform never generates these (`modules/tenant-cell/main.tf:150-161, 392-400`) |
| Alert email password | Secret `veyviz-staging-premium-cell-alerts-smtp-password` | same |
| Report email login | Secrets `veyviz-staging-premium-cell-reports-smtp-user` and `-reports-smtp-pass` | same |
| Both email channels | `smtpUser` + `smtpFromAddress` in the environment input | owner decision, not a secret |
| Phone push | Expo project + FCM/APNs identity | not requested, not enabled |

### Also fixed: the comment block that would have contradicted the file

The base file carries a paragraph beginning `EVERY WAY OF REACHING A CUSTOMER AWAY FROM THE
APP IS SWITCHED OFF HERE.` Copied verbatim it would have sat directly above
`alerts-aisensy-dry-run: 'false'` and told the reader WhatsApp was simulated. The generator
now replaces it with an environment-accurate paragraph naming the one secret WhatsApp needs
and, when email is off, the two fields to add. Production's paragraph is untouched.

---

## 2. MongoDB backup and restore

### The Terraform half was already done — and it protects nothing yet

`google_compute_resource_policy.mongodb_snapshot` +
`google_compute_disk_resource_policy_attachment.mongodb_snapshot` already exist in
`deploy/terraform/modules/gke-foundation/main.tf:540-...`, and staging already enables them
(`veyviz-staging.premium-shared-cost.tfvars.json:830-834`: daily, 00:00 UTC — clear of the
20:17 logical backup — 14-day retention, `KEEP_AUTO_SNAPSHOTS`, zone `asia-south1-a`).
I added nothing here; it was in-flight work that landed.

**The hard part, stated plainly: `mongodb_snapshot_disk_names` is `[]`, so the schedule is
attached to zero disks and protects nothing.** The disk is created by the GKE PD CSI driver
when the PVC binds, so its `pvc-<uuid>` name does not exist at plan time and Terraform
cannot discover it. After the first apply the operator must read the name off the bound PV
and put it in that list, then re-apply. `mongodb_snapshot_attached_disks`
(`modules/gke-foundation/outputs.tf:64`) is the output that tells you whether it is empty.

### The restore drill — new, and it is the thing that was missing

`tools/deploy/run-mongodb-restore-drill.mjs` (+ `.test.mjs`, 6 tests).

```
node tools/deploy/run-mongodb-restore-drill.mjs \
  --values deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml
```

1. lists `gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/` and takes the newest run
2. reads that run's `manifest.json` and **refuses an archive under 1 MiB** — the 5 KB
   admin-only archives fail here, loudly, before anything else happens
3. applies one Job: cloud-sdk init container downloads the archive and verifies its sha256
   against the manifest; mongo:7 container restores each database into
   `<db>_restore_drill_<runId>`, counts documents per collection, drops the copies, prints
   the counts
4. fails if the archive restored zero documents everywhere

Why it is not the existing `mongodb.backup.proofJob`: that job takes its **own fresh
mongodump off the live server** and restores that, so it would have reported green every
night while the real archives stayed at 5 KB. **It is still `enabled: false` and I did not
enable it.** The drill never runs `mongodump` — asserted in the test.

Safety: `--nsTo` always rewrites to a scratch name, `--drop` is never passed, and
`buildRestoreDrillJob` throws `refusing to restore over a live database` if a target name
collides with a source. All three are asserted.

**What an operator needs:** `gcloud` and `kubectl` on PATH with kubectl already pointed at
the cluster; read on the backup bucket; the `mongodb` Kubernetes service account (already
carries GCS read for the nightly backup); and, because staging runs `mongodb.auth.phase:
enforced`, the `mongodb-authority-secret-manager` SecretProviderClass present so the Job can
read `BACKUP_URI`. `--dry-run` prints the chosen run id and the Job manifest and touches
nothing. **I could not run it here — no cluster credentials.**

---

## 3. The password reset on every upgrade

`keycloak-prod-bootstrap.yaml` renders two Jobs, both annotated
`helm.sh/hook: post-install,post-upgrade`, and `ensureUser` unconditionally PUT
`/reset-password` with `temporary: false`. So every `helm upgrade` overwrote three named
humans' passwords.

**Changed:** new chart value `keycloakBootstrap.preserveExistingPasswords`, **default
`false`**. When true, the password is set only in the create branch and an existing account
is left alone, logging `keycloak-bootstrap: kept the existing password for <user>`. Wired
into both Jobs as `KEYCLOAK_BOOTSTRAP_PRESERVE_EXISTING_PASSWORDS`.

**Staging gets `true`**, inserted by the generator (anchored on the `keycloakBootstrap:`
line) rather than by editing the production values file.

**Production is untouched.** `veyviz-product-premium-shared-cost.yaml` does not set the key,
the chart default is `false`, and the rendered production env var is `"false"` — asserted in
the new test. The operator may rely on the re-seed to recover those accounts, so that
decision stays theirs.

---

## Mutation proofs (break it, watch exactly the right test fail, restore, re-run green)

| Mutation | Result |
| --- | --- |
| `'alerts-aisensy-dry-run': "'true'"` | ✖ `a copied environment sends WhatsApp for real instead of simulating it` (+ the profile-sync test). 14 pass / 2 fail |
| `const emailEnabled = true` | ✖ `email stays off until the environment brings its own sender identity` (+2). 13 pass / 3 fail |
| `if (created \|\| !preserveExistingPasswords)` → `if (true)` | ✖ `seeded Keycloak passwords can be preserved across a Helm upgrade`. 131 pass / 1 fail |
| `if (archiveBytes < minimumBytes)` → `if (false)` | ✖ `a 5 KB archive is a failed backup, not a small one`. 5 pass / 1 fail |
| `--nsTo='${pair.target}'` → `${pair.source}` | ✖ `the drill restores into disposable databases only`. 5 pass / 1 fail |

Every mutation restored; all suites re-run green afterwards.

## Verbatim check output

```
> npx pnpm@9.12.3 run deploy:profile:check
> node tools/deploy/render-greenfield-target-profile.mjs --environments --check
veyviz-staging: up to date

> node --test tools/deploy/helm-runtime-chart.test.mjs
ℹ tests 132
ℹ suites 0
ℹ pass 132
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 13404.7616

> npx pnpm@9.12.3 run deploy:config:test
ℹ tests 441
ℹ suites 3
ℹ pass 441
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 15213.3873
```

Also green, unasked: `deploy:readiness:static` (helm runtime chart validation OK, bundle
parity `byteDelta 0 / changedResources []`, `OK Veyviz Product greenfield config`), and
`eslint --max-warnings=0` on all five changed/new tool files — `No issues found`.

## Files

Modified: `deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml`,
`deploy/helm/veyviz-hub/values.yaml`,
`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml` (**comment only** — three
lines pointing at the new drill; zero behaviour change),
`deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml` (**generated**),
`tools/deploy/render-greenfield-target-profile.mjs`,
`tools/deploy/render-greenfield-target-profile.test.mjs`,
`tools/deploy/helm-runtime-chart.test.mjs`.
New: `tools/deploy/run-mongodb-restore-drill.mjs`, `tools/deploy/run-mongodb-restore-drill.test.mjs`.

## Deliberately NOT done

- Did not invent a Brevo login or sender address for staging. The generator's own test
  forbids inheriting production's, and guessing one would ship a channel that throws.
- Did not enable `mongodb.backup.proofJob`.
- Did not enable phone push.
- Did not change production behaviour anywhere. The only production-file edit is a comment.
- Did not add a gate that fails when `mongodb_snapshot_disk_names` is empty — on day one,
  before the PVC binds, empty is the correct state and such a gate would block the first
  deploy.

## Still needed, outside my paths

1. **`package.json` (repo root)** — `tools/deploy/run-mongodb-restore-drill.test.mjs` is not
   in the `deploy:config:test` list, so it runs only when invoked directly. One entry.
2. **The private staging tfvars, outside Git** — four `runtime_secret_value_overrides`
   entries: `...-alerts-aisensy-api-campaign-key`, `...-alerts-smtp-password`,
   `...-reports-smtp-user`, `...-reports-smtp-pass`.
3. **`deploy/config/environments/veyviz-staging.json`** is in my paths but I left it alone:
   it needs `smtpUser` + `smtpFromAddress` from the owner before email can go on.
4. **After the first apply** — read the bound MongoDB PV's `pvc-<uuid>` disk name into
   `mongodb_snapshot_disk_names` and re-apply, or the snapshot schedule protects nothing.
5. **Bucket retention lock** on `gs://veyviz-staging-mongodb-backups` — cheapest remaining
   safety change, not attempted here.
6. **`ALERTS_NOTIFICATION_NO_SEND_ENABLED` is `'false'` in the base chart**, so the
   `alerts.notification` deep health check reports `warn` (criticality `optional`, not
   blocking) until email is configured. Pre-existing, unchanged by this work.
