# Deployment RCA — August 2026 greenfield install

Every item here stopped, or nearly stopped, a **fresh install** of this product.
Together they are the reason `veyviz-staging` sat at Helm revision 4, status
`failed`, `mongodb.auth.phase=bootstrap`, `networkPolicy.mode=closed`, and could
not be moved forward by re-running the same command.

The common shape is worth naming before the list: **almost none of these could
happen on an upgrade of a running system, and every gate in this repo tests an
upgrade.** A chart that renders, lints, validates and passes 518 config tests can
still be a chart that has never once been installed from nothing.

Sections are ordered by when they blocked the install, not by severity.

---

## 1. Pre-install hook ConfigMaps carried no ownership metadata

**Symptom**

```
Error: UPGRADE FAILED: rendered manifests contain a resource that already exists.
Unable to continue with update: ConfigMap "runtime-config-status" in namespace
"veyviz-staging" exists and cannot be imported into the current release: invalid
ownership metadata; label validation error: missing key
"app.kubernetes.io/managed-by": must be set to "Helm"; annotation validation
error: missing key "meta.helm.sh/release-name"
```

Five ConfigMaps across three templates:
`deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml` (three
skeletons), `runtime-config-request.yaml`, `runtime-config-status.yaml`.

**Root cause**

The runtime-config skeletons install as `helm.sh/hook: pre-install` and carry
`helm.sh/resource-policy: keep`, so they outlive the hook by design — the
runtime-config controller owns their _data_ and must not have it reset. Helm does
not write `meta.helm.sh/release-name`, `meta.helm.sh/release-namespace` or
`app.kubernetes.io/managed-by: Helm` onto hook resources; it treats hooks as
outside the release. The templates' `IsUpgrade` branch then renders the very same
ConfigMaps as ordinary release members. Helm refuses to adopt an existing object
that carries no ownership metadata, so pass 2 of every fresh install found five
objects it had created itself and could not claim.

**Why no gate caught it**

Every chart gate renders (`helm template`) or lints. Neither executes the
install→upgrade transition, and the ownership conflict exists only in the live
cluster's object metadata, which no rendered manifest contains. The templates
were also correct in isolation: the install branch and the upgrade branch each
produce valid YAML.

**Permanent fix**

Commit `6d112b2a`. The three templates now emit the two `meta.helm.sh`
annotations Helm would have written itself. Verified still present in the tree:
`runtime-config-generated-skeletons.yaml:38-39`, `runtime-config-request.yaml:29-30`,
`runtime-config-status.yaml:31-32`.

**Regression test**

`tools/deploy/helm-runtime-chart.test.mjs` — "the install-time skeleton hooks
carry the ownership metadata the next pass adopts them by". It asserts every
ConfigMap annotated `runtime.veyviz.com/helm-skeleton: "true"` is a `pre-install`
hook AND carries both ownership annotations. Finding two further offenders in
sibling templates was the test's doing, not a human's. Mutation-proven by removing
one annotation.

---

## 2. The two-pass bootstrap deadlock

**Symptom**

Pass 2 of the Runtime phase fails its `--wait`, `--atomic` rolls the release back
to the sealed pass-1 state, and the install can never converge. Preceding it, on
`veyviz-staging`: the ~10 Mongo-owning Deployments (alerts, analytics, legal, lpr,
mobile-experience, operations-ledger, topology, watchlist, recordings, reports)
crashlooping — **81 restarts observed over ~40 minutes**.

**Root cause**

`tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1`, the `Runtime` phase,
installs in two passes:

- **pass 1** — `mongodb.auth.phase=bootstrap`, `mongodb.networkPolicy.mode=closed`,
  deliberately **no** `--wait` and **no** `--atomic`, so post-install Mongo user
  reconciliation can run before anything else is judged ready. It nonetheless
  deploys **every** application Deployment.
- **pass 2** — `phase=enforced`, `mode=clients`, with `--atomic --wait
--wait-for-jobs --timeout 30m`.

For the whole of pass 1 the Mongo owners cannot reach their database, because the
closed NetworkPolicy is doing exactly what it was written to do. They crashloop.

Kubernetes defaults `progressDeadlineSeconds` to **600s** — verified live
(`kubectl get deploy alerts-service -o jsonpath='{.spec.progressDeadlineSeconds}'`
= 600) and by absence: the string appeared **nowhere** under `deploy/` before this
fix. Ten minutes into a forty-minute window, the deployment controller therefore
writes `Progressing=False` with reason `ProgressDeadlineExceeded` onto each of
them.

That reason is not advisory. Helm's `kstatus`-based readiness waiter maps a
`Progressing` condition whose reason is `ProgressDeadlineExceeded` to **Failed**,
not to "still trying". So pass 2's `--wait` did not wait — it read a terminal
verdict that had been written before it started, gave up, and `--atomic` rolled
the release back to the sealed pass-1 state. The next attempt began from the same
place. **This is not a slow install; it is an install that cannot finish.**

**Why no gate caught it**

The default is invisible. Nothing in the repo sets `progressDeadlineSeconds`, so
nothing in the repo mentions it, so no test could compare it to anything. And the
value it must beat is not a chart value at all — it is the `--timeout 30m` of a
PowerShell orchestrator two directories away. No gate read both.

**Permanent fix**

Commit `b04a2e44`. `DEPLOYMENT_PROGRESS_DEADLINE_SECONDS = 4200` in
`tools/deploy/render-helm-runtime-bundle.mjs`, applied inside
`rewriteDeploymentApplyCompatibility()` alongside the selector rewrite — the one
function every Deployment in the bundle passes through, which is how other
cross-cutting Deployment fields are already applied. Both bundles regenerated
with the two render commands; 24 Deployments in each now carry it.

**4200s is derived, not picked**: pass 1's own 30-minute helm timeout + pass 2's
30-minute `--wait` + 10 minutes of slack. It does not license a slow rollout —
`--timeout 30m` on pass 2 remains the real bound, and a genuinely broken rollout
still fails there, on time. The deadline only stops Kubernetes issuing a terminal
verdict during a window the deploy script itself opened and is about to close.

**Regression test**

`tools/deploy/runtime-install-convergence.test.mjs` — "every Deployment outlives
the sealed-Mongo bootstrap window, in both bundles". It parses the pass-2
`--timeout` **out of the PowerShell script** rather than restating it, so
shortening the wait there cannot silently outrun the deadline the bundles declare,
and it asserts one `progressDeadlineSeconds` per Deployment in both bundles.
Mutation-proven: deleting a single `progressDeadlineSeconds: 4200` line from the
cost-cell bundle fails it.

### Decided with evidence: is raising the deadline enough, or must pass 1 stop deploying app services?

**Raising the deadline is sufficient. Recommend not changing pass 1 now.**

- With no terminal condition written, the crashlooping pods stay in
  `CrashLoopBackOff` and keep retrying. The moment pass 2 opens the policy they
  connect. Kubernetes' CrashLoopBackOff interval caps at 5 minutes, so worst-case
  recovery is ~5 minutes per pod — comfortably inside pass 2's 30-minute wait.
- The larger change is not small. Gating every application Deployment on
  `mongodb.networkPolicy.mode` means a cross-cutting Helm conditional over ~24
  generated Deployments in two bundles, and it makes pass 2 the **first** time
  those manifests are ever applied. Today a manifest defect surfaces in pass 1,
  where nothing is waiting on it; afterwards it would surface inside the
  `--atomic --wait` that rolls the release back. That trades a diagnosable
  failure for an opaque one.
- Pass 1 also is not wasted work: image pulls, CSI secret mounts and
  SecretProviderClass resolution all happen there, off the clock of pass 2's
  30-minute budget.

**Follow-up, only if measured**: if pass 2 is ever observed timing out because
pods are sitting in a long CrashLoopBackOff, the cheap next step is not gating
pass 1 — it is a `kubectl rollout restart` of the Mongo owners between the two
passes, which resets the backoff without changing what either pass deploys.

---

## 3. tenancy-service missing from the Mongo NetworkPolicy allow-list

**Symptom**

Not yet observed at runtime — caught by reading, before tenancy ever started
against a sealed cluster. It would have presented as `tenancy-service` never
becoming ready after pass 2 opened the policy for every other service, with
`MongoServerSelectionError` in its log and, because of its boot index check
(`services/tenancy/src/tenancy.service.ts:74-95`), a pod that refuses to start
rather than one that starts degraded.

**Root cause**

`deploy/helm/veyviz-hub/templates/mongodb-network-policy.yaml` builds
`$runtimeClients` (lines 10-26) as a hand-maintained literal list of the services
allowed to reach MongoDB once the policy closes to clients. `tenancy-service` owns
`veyviz_tenancy` (`libs/data-authority/src/database-authority.ts:259-263`) and was
never added. Two lists that must agree, with nothing comparing them.

**Why no gate caught it**

There was no gate. The authority catalog and the network policy are in different
languages in different trees, and the only thing linking them was whoever last
edited both.

**Permanent fix**

Commit `b04a2e44`. `(dict "component" "platform-core" "name" "tenancy-service")`
added to `$runtimeClients`; the component label matches the tenancy Deployment's
own (`deploy/k8s/base/platform-core/tenancy/deployment.yaml:11,17`).

**Regression test**

`tools/deploy/runtime-install-convergence.test.mjs` — "every MongoDB authority is
allowed through the Mongo NetworkPolicy". It parses every `provider: 'mongodb'`
authority out of `libs/data-authority/src/database-authority.ts` and requires a
matching `"name" "<deployment>"` entry in the policy's runtime client list, with
one named override (`runtime-config` → `runtime-config-controller`) rather than a
guess. Structural, so the **next** Mongo owner cannot repeat this.
Mutation-proven: removing the tenancy entry fails it.

---

## 4. A libs type error invisible to every repo gate

**Symptom**

```
src/service-database-config.ts(354,12): error TS1360: Type '{ ... }' does not
satisfy the expected type 'Record<"mobile-experience" | ... | "tenancy",
ProviderEnvKeys>'.
src/service-database-config.ts(357,19): error TS7053: Element implicitly has an
'any' type ...
```

Surfaced inside a service Docker build, at step 21 of a ~50-minute Cloud Build.

**Root cause**

The tenancy merge added `tenancy` to `SERVICE_DATABASE_AUTHORITIES` but not to
`SERVICE_ENV_KEYS` in `libs/data-authority/src/service-database-config.ts`. The
type is a `Record` keyed by the authority union, so adding an authority makes the
env-key map incomplete — a genuine, well-typed error the compiler catches
instantly.

**Why no gate caught it**

`pnpm -r run build` compiles the libs and would have caught it, but **no lane gate
runs it**. `deploy:config:test`, `architecture:guardrails` and
`deploy:readiness:static` are all `node --test` / node-script gates; `pnpm lint`
runs ESLint, which is not type-aware here. The first thing in the whole pipeline
that type-checks `libs/**` is `tsc` inside a service Dockerfile, which is 50
minutes and a Cloud Build away.

**Permanent fix**

The error itself: commit `723b6da3` (one line, `tenancy: mongoEnv('TENANCY')`),
confirmed present at `libs/data-authority/src/service-database-config.ts:354`.

The **gap**: commit `b04a2e44`. New root script
`libs:typecheck` = `pnpm --filter "./libs/*" run build && pnpm --filter
@veyviz/mobile-runtime run typecheck`, wired as the **first** step of
`architecture:guardrails` so it fails fastest. Runs in ~26 seconds and covers all
six libs (five have a `build`; `mobile-runtime` has `typecheck`).

**Regression test**

The gate is the test — but it was proven against the original defect class, not
assumed: deleting `tenancy: mongoEnv('TENANCY')` again makes `pnpm run
libs:typecheck` exit 2 with the identical TS1360, and restoring it returns to
exit 0.

---

## 5. Runtime requires the same `-RunId` as Builds, and said so late and badly

**Symptom**

```
Missing first-party Cloud Build evidence at
E:\...\artifacts\deploy\veyviz-staging-greenfield\<RunId>\cloudbuild-first-party.json.
Re-run the prerequisite phase with the same RunId.
```

**Root cause**

Not a defect — a design. Each phase writes evidence into
`artifacts/deploy/<target>/<RunId>/`, and Runtime asserts the Builds artifacts
exist so it can only ever deploy images whose provenance this exact run recorded
(`invoke-veyviz-product-greenfield-deploy.ps1`, `Runtime` phase, the two
`Assert-Artifact` calls). The failure is a **usability** defect: the message
described the state, not the fix, and its one piece of advice — "re-run the
prerequisite phase" — points at a ~50-minute rebuild that in practice is almost
never what is needed. The real cause is nearly always a different `-RunId` typed
into Runtime, with a perfectly good Builds artifact sitting one directory over.

**Why no gate caught it**

Error-message quality is not gate-shaped. The orchestrator's own test suite
(34 tests) asserts the guard fires; nothing asserts it is followable.

**Permanent fix**

Commit `b04a2e44`. `Assert-Artifact` now scans the sibling run directories for the
same filename and names up to five `-RunId`s that already have it, newest first —
turning a dead end into a copy-paste. If genuinely no run has produced it, it says
so plainly and names the phase to run.

Deliberately **not** implemented: auto-discovering and silently using the newest
Builds artifact. That would let a Runtime deploy pick up images from a run the
operator did not name, which is precisely the provenance link the `-RunId`
coupling exists to keep explicit.

**Regression test**

None. This is a message, not behaviour; the existing
`invoke-veyviz-product-greenfield-deploy.test.mjs` (34 tests, still green) proves
the guard still fires. Asserting on prose would break on the next rewording for no
safety gain.

---

## 6. `RunId resume refused because source commit or release configuration hashes changed`

**Symptom**

The exact string above. Triggered by **any** commit between Builds and Runtime,
including a documentation-only one, and costing a full ~50-minute rebuild.

**Root cause**

`Assert-OrchestratorOnlyResume` compares the whole source commit and the whole
release-config digest against what the RunId recorded. It is deliberate: images
are provenance-pinned to a commit, and a resume that ignored the commit could
deploy a chart that describes something the recorded images are not.

**Why no gate caught it**

Nothing to catch — it is working as designed. What was missing is that the message
named only the refusal, so it read as "rebuild everything", while **two narrow
escape hatches already existed** and went unmentioned.

**Permanent fix**

Commit `b04a2e44`. The refusal now states that any commit trips it, a docs-only
one included, and names both ways out:

- `-AllowOrchestratorOnlyResume` — Runtime only; allows changes confined to
  `tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1` and its test.
- `-AllowInfrastructureOnlyResume` — additionally allows the tfvars, the prod
  Terraform env and tenant-cell module, and the config/chart validators.

Both re-verify that the recorded image commit is an ancestor of the executor
commit and refuse on **any** other changed file.

**Operational rule, stated loudly because it is not enforceable in code:**

> **Do not commit between Builds and Runtime.** Not a fix, not a doc tweak, not a
> `context/CURRENT_TASK.md` checkpoint. Finish the phase chain first, then commit.
> The guard cannot tell a docs commit from a code commit, and it is right not to
> try to guess.

**Recommended, not implemented** (a deploy-authority decision, not a code one):
add `context/**`, `docs/**` and `*.md` to `$allowedChanges` in
`Assert-OrchestratorOnlyResume`. None of those paths is an input to an image or a
manifest, and the checkpoint discipline this repo runs on collides directly with a
guard that treats a checkpoint as a release change. It should still require
`-AllowOrchestratorOnlyResume` — the exemption should widen what a guarded resume
tolerates, never make an unguarded resume possible.

---

## 7. Cloud Build transient: no active account in `export-vulnerability-evidence`

**Symptom**

```
ERROR: (gcloud.storage.cp) You do not currently have an active account selected.
Please run: $ gcloud auth login
```

in step `export-vulnerability-evidence`, while steps 8 and 9
(`export-release-evidence`, `export-provenance-evidence`) — the **same image, the
same second, the same service account** — both succeeded.

**Root cause**

Not a permissions fault; the sibling steps prove the account and its bucket access
were fine. All three uploads declared `waitFor: ['cosign-attest-provenance']`, so
Cloud Build started them concurrently and three `gcloud` processes asked the
metadata server for a token at once. One lost.

**Why no gate caught it**

It is a race in the build platform, not in this repo. `release-evidence-export-config.test.mjs`
proved the steps were correct; nothing proved they were not racing each other.

**Permanent fix**

Commit `b04a2e44`. The three evidence uploads are chained
(`export-release-evidence` → `export-provenance-evidence` →
`export-vulnerability-evidence`) instead of fanned out. This removes the race
outright, costs a few seconds, and — unlike wrapping each step in a shell retry —
leaves the `entrypoint: gcloud` / exact-args / `--if-generation-match=0`
create-only upload contract that `release-evidence-export-config.test.mjs` gates
completely untouched.

Retry was considered and rejected as the first move: it would require replacing
`entrypoint: gcloud` with a shell, which weakens the strongest guarantee those
steps carry (they cannot overwrite existing evidence, because they cannot run
anything but that one `cp`). If the failure recurs _after_ serialisation, then the
mechanism is not contention and a retry is the right answer.

**Regression test**

`tools/deploy/release-evidence-export-config.test.mjs` — the existing test now
also asserts the two `waitFor` chains, so a future edit cannot quietly restore the
fan-out.

---

## 8. Cloud Build transient (historical): cosign/Rekor 409 then 404

**Symptom**

On `web` and `watchlist-service`, during signing: a Rekor `409 Conflict` (the log
entry already exists) immediately followed by a `404` when cosign fetched the
entry it had just been told existed. Both images succeeded on retry with no
change.

**Root cause**

Read-after-write on Rekor's public transparency log, upstream of this repo. A 409
means the identical entry is already present; the follow-up GET raced the log's
own indexing. Nothing in `cloudbuild.sign-image.yaml` influences either side.

**Why no gate caught it**

Nothing here to catch. It is a property of a third-party append-only log, not of
our configuration, and it is non-deterministic by nature.

**Permanent fix**

**None possible from this repo.** The reason: we neither run Rekor nor control
cosign's retry behaviour, and the operation is idempotent by construction — a 409
means the signature is already logged, so a retry is always safe and always
sufficient. Suppressing it locally (e.g. `--tlog-upload=false`) would remove
transparency-log coverage to fix a retryable hiccup, which is a strictly worse
trade for a product that gates its release on signing evidence.

**Regression test**

None, and none should be written. A test cannot assert the absence of a third
party's race. The operational rule is the mitigation: **a cosign/Rekor 409-then-404
is a retry, not a build failure — re-run the signing build for that one image
before investigating.**

---

## 9. The index-migration hook could not survive a database with no collections

**Symptom**

```
Error: UPGRADE FAILED: pre-upgrade hooks failed: resource
Job/veyviz-staging/mongodb-index-migrations not ready. status: Failed, message:
Job Failed. failed: 2/1
```

Job log, complete — one line, nothing before it:

```
MongoServerError: ns does not exist: veyviz_prod_alerts.notification_delivery_jobs
```

**Root cause**

`notification_delivery_jobs` is the **first collection of the first authority** in
`mongodbIndexMigrations.authorities` (`deploy/helm/veyviz-hub/values.yaml:668-673`).
On a greenfield install no service has ever written, so it does not exist and
MongoDB answers `listIndexes` with `NamespaceNotFound` (code 26). `liveIndexesOf()`
was written for exactly that and swallows it.

It never ran. The function was:

```js
function liveIndexesOf(collection) {
  try {
    return collection.getIndexes(); // <- tail return
  } catch (error) {
    /* code 26 -> [] */
  }
}
```

mongosh rewrites shell-API calls into awaited ones, **except in tail position**.
`return collection.getIndexes()` hands the promise back unawaited; it settles in
the _caller_, outside this `try`. The catch could not fire, and the rejection took
down the whole pre-upgrade hook — and with it the release.

Measured, not inferred, against mongosh in `mongo:7`:

| form inside `try`                             | awaited? | caught? |
| --------------------------------------------- | -------- | ------- |
| `const r = c.getIndexes(); return r;`         | yes      | **yes** |
| `h.dropIndex(n); print(...)` (bare statement) | yes      | **yes** |
| `h.dropIndex(n);` (last statement in try)     | yes      | **yes** |
| `return c.getIndexes();`                      | **no**   | **no**  |

Only the tail return leaks. `liveIndexesOf` was the sole instance in the runner.

`failed: 2/1` is correct and intended: `backoffLimit: 1`
(`values.yaml:658`) means one retry, so two pod attempts against a limit of one.
No change needed.

**Design question answered: create the collection, or skip it?**

**Create it.** `services/tenancy/src/tenancy.service.ts:63-95` states the contract
in its own comment — _"`autoIndex` is off in production, where indexes are applied
by the mongodb-index-migrations Helm hook before the pod rolls"_ — and then
refuses to finish booting unless its unique index is present. A job that skipped
absent collections would leave that pod fail-closed on a fresh install. Creating
is also the runner's existing behaviour for the sibling case (collection present,
index absent → `action: 'create'`), so the fix adds no new branch: an absent
collection now simply reads as an empty index list. `createIndex` creates the
collection implicitly, and services that build their own indexes at boot are
unaffected because an identical `createIndex` is a no-op.

**Why no gate caught it**

`tools/deploy/mongodb-index-migrations.test.mjs` already had _"a missing collection
is created rather than skipped in silence"_, and it passed — before and after. It
runs the shipped script under node's `vm`, where every call is synchronous and the
`try/catch` behaves the way the author expected. **The logic was always right; the
JavaScript was not, and only mongosh could tell the difference.**

**Permanent fix**

Commit `aab10500`. Bind the result to a local before returning, so the await lands
inside the `try`. Verified end to end against `mongo:7`: before, the exact
production error; after, first run creates the collection and both declared
indexes, second run writes nothing (`mongo-index-unchanged` ×2, `changes=0`).

**Regression test**

`tools/deploy/mongodb-index-migrations.test.mjs` — "no shell call is returned
straight out of a try, which mongosh would not catch". It reads the shipped script
bytes and rejects `return <shell handle>.<method>(...)` inside the runner for the
five handles the runner uses. Mutation-proven: restoring the old line fails it
while all seventeen behavioural tests still pass — which is the point.

---

## 10. `veyviz_prod_` database names on a staging cluster — investigated, cleared

**Symptom**

`MongoServerError: ns does not exist: veyviz_prod_alerts.notification_delivery_jobs`
— a **`veyviz_prod_`-prefixed database name on the `veyviz-staging` cluster.**

**Finding: this is a legacy naming convention used in every environment. It is
NOT staging pointing at production data, and it is NOT a tenant-isolation defect.**

Evidence:

- `deploy/helm/veyviz-hub/values.yaml:1079` — `alerts-mongodb-database: veyviz_prod_alerts`,
  the chart-wide default every environment inherits.
- `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml` — declares **no**
  `mongodb-database` override at all, so staging takes that default unchanged.
- `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:449` — production
  lists the identical name.
- `deploy/terraform/modules/tenant-cell/main.tf:48` — `database = "veyviz_prod_alerts"`,
  the same string in the provisioning module.

The databases live inside a per-project, per-cluster MongoDB StatefulSet reachable
only through the in-namespace `mongodb-ingress` NetworkPolicy. Two clusters in two
GCP projects holding two unrelated databases that happen to share a name is a
naming smell, not a data path. There is no cross-environment reachability to leak
through.

**Why no gate caught it**

Nothing is wrong to catch. `check-mongodb-no-shared-fallback.mjs` and the
tenant-isolation gates check that each service owns its own database and that no
service reads another's — all true here.

**Permanent fix**

**None applied, deliberately.** Renaming `veyviz_prod_*` to something
environment-neutral is a data-authority migration: it touches
`libs/data-authority`, the chart defaults, every values file, the Terraform
tenant-cell module and the Mongo user-reconcile list, and on any cluster that
already holds data it requires a dump/restore, not a rename. That is an owner
decision, not a deploy fix.

**Recommendation**: do it once, before the first customer tenant carries real
data, and rename to `veyviz_alerts` etc. — dropping the environment word entirely
rather than swapping `prod` for `staging`, since the cluster already establishes
the environment. Until then the name is misleading in logs and error strings, and
this section is the answer to the next person who reads one and assumes the worst.

**Regression test**

None, and none is meaningful for a naming convention. The isolation property that
_does_ matter — one database per service authority, no cross-database reads — is
already gated by `check:tenant-isolation:*` and
`tools/deploy/check-mongodb-no-shared-fallback.mjs`.

---

## What actually changed, in one place

| #   | Fix                                                           | Commit                             | Test                                       |
| --- | ------------------------------------------------------------- | ---------------------------------- | ------------------------------------------ |
| 1   | ownership annotations on five skeleton ConfigMaps             | `6d112b2a`                         | `helm-runtime-chart.test.mjs`              |
| 2   | `progressDeadlineSeconds: 4200` on 24 Deployments × 2 bundles | `b04a2e44`                         | `runtime-install-convergence.test.mjs`     |
| 3   | `tenancy-service` in the Mongo NetworkPolicy                  | `b04a2e44`                         | `runtime-install-convergence.test.mjs`     |
| 4   | `libs:typecheck` in `architecture:guardrails`                 | `b04a2e44` (defect: `723b6da3`)    | the gate itself, proven against the defect |
| 5   | missing-artifact error names the RunIds that have it          | `b04a2e44`                         | none — message only                        |
| 6   | resume refusal names both escape hatches                      | `b04a2e44`                         | none — message only                        |
| 7   | evidence uploads chained, not fanned out                      | `b04a2e44`                         | `release-evidence-export-config.test.mjs`  |
| 8   | cosign/Rekor 409→404                                          | none possible — third-party log    | none possible                              |
| 9   | mongosh tail-return in `liveIndexesOf`                        | `aab10500`                         | `mongodb-index-migrations.test.mjs`        |
| 10  | `veyviz_prod_` naming                                         | none — cleared, rename recommended | n/a                                        |

Gate state after all of the above: `deploy:config:test` **518/518**,
`deploy:readiness:static` exit **0** with its six known `todo` items,
`libs:typecheck` exit **0**.

## The lesson worth keeping

Six of these ten are install-only. Nothing in this repo installs the chart from
nothing — every gate renders it, lints it, validates it, or upgrades it. Until
something exercises a genuine first install end to end, the honest statement is
that the _upgrade_ path is well tested and the _install_ path is tested by
deploying it.
