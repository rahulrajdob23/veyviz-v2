# Handoff: reports-service is no longer a singleton

The service-side change is done and tested. Everything in this file is outside my lease
(`deploy/**`, `tools/deploy/**`, `tools/gke/**`) and belongs to whoever owns the chart.

## What changed in the service

`services/reports/src/services/reports.service.ts` no longer de-duplicates the scheduling
tick in a per-process `Map`. Each firing — one `(tenantId, cron|timezone|local minute)` —
is now claimed with an atomic `findOneAndUpdate(..., { upsert: true })` against a new
collection `report_scheduled_ticks`, whose unique index
`report_scheduled_tick_tenant_key_unique` on `{ tenantId: 1, tickKey: 1 }` is what makes the
loser of the race fail with a duplicate key error instead of running a second report. The
claim carries `claimExpiresAt` (5 minutes), so a pod killed mid-tick has its minute retaken
rather than swallowed; the row is TTL'd after 7 days by `report_scheduled_tick_expires_ttl`.

Second line of defence: the scheduled run id is now derived from the firing
(`RPT-<tenant>-<minute>-000`) instead of `Date.now()`, so two runs of one firing produce the
same delivery job natural key and collapse into one job under the existing
`delivery_job_tenant_idempotency_unique` index.

Delivery was already replica-safe (`claimToken` / `claimExpiresAt` on
`notification_delivery_jobs`). Only the tick was unprotected. It no longer is.

No new dependency, no Redis, no external lock service, no new env var. Nothing to configure.

## Direction chosen for the contradiction

`tools/deploy/render-helm-runtime-bundle.mjs:179` already lists `reports-service` as
HPA-managed while `deploy/k8s/base/reports/` pins `replicas: 1` and annotates the pod as a
singleton. **Resolve it in favour of scaling: the pin and the singleton claims come out.**
The reason they existed — "scheduled report generation has no distributed lock" — is now
false, and leaving a file that says it invites the next person to re-derive a wrong
conclusion.

Running two replicas in production is still a _cost_ decision (this pod polls every minute
and measured ~180m CPU). Keeping production at one replica for money is fine. Keeping it at
one replica because the code cannot be trusted is no longer true, and that is the sentence
that must go.

## Exactly what to change

Do not hand-edit the rendered Helm bundles — re-render them with
`tools/deploy/render-helm-runtime-bundle.mjs` after the `deploy/k8s/base` edits.

1. `deploy/k8s/base/reports/reports-service/deployment.yaml`
   - `:6` `replicas: 1` — drop the pin (or leave the number and delete the _reason_; see
     the cost note above).
   - `:36-37` delete `reports.veyviz.com/singleton: 'true'` and
     `reports.veyviz.com/singleton-reason: scheduled-report-generation-has-no-distributed-lock`.
2. `deploy/k8s/base/reports/README.md:29-33` — the "Singleton caution" block. Replace with:
   the scheduling tick is leased in `report_scheduled_ticks`; delivery is claimed in
   `notification_delivery_jobs`; both are tenant-scoped unique indexes.
3. `deploy/k8s/base/reports/service-pack.yaml` — `:36` `replicas: 1`,
   `:168` `singleton-replica-count-until-distributed-lock`,
   `:178` `replicasMustRemainOneUntilDistributedLock: true`.
4. `deploy/k8s/base/reports/scaffold-binding.yaml` — `:140` `replicas: 1`,
   `:141` `singletonRequiredUntil: distributed-lock-or-idempotent-durable-job-runner`.
5. `deploy/k8s/base/reports/capability-pack.yaml:81` —
   `reports-singleton-until-distributed-lock`.
6. `deploy/k8s/base/reports/config-secret-bindings.yaml` — `:60` "singleton scheduling
   policy", `:67` "replicas greater than one without distributed lock evidence",
   `:291` `singleton:`, `:310` `replicasGreaterThanOneRequireDistributedLock: true`.
7. Re-rendered outputs that carry the annotation:
   `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:9196-9197` and
   `deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml:9290-9291`.
8. `tools/deploy/veyviz-product-hpa-right-sizing.test.mjs:44` — the assertion reads
   "scheduled reports must remain singleton until distributed locking exists, so it declares
   no HPA". The premise is now satisfied. Either give reports an HPA and assert its bounds,
   or keep it HPA-less and change the stated reason to cost. Do not leave the old reason.
9. Prose repeating the same claim: `tools/gke/generate-data-plane-commands.mjs:208`,
   `tools/gke/generate-wif-secret-manager-commands.mjs:129`.

## Deploy-time note

`report_scheduled_ticks` is a new collection. Nothing to migrate and nothing to backfill:
the service awaits `createIndexes()` on that model before its first claim, so a tick cannot
run on a collection whose unique index does not exist yet. That is deliberate — the index
_is_ the lock, and a fresh deployment where two replicas ticked before the build finished
would have had nothing stopping them. It is proven by test: remove the await and the
two-replica test fails with two runs.

The reports Mongo user must therefore be able to create indexes on its own database. It
already is — `TenantIndexMaintenanceService` creates indexes on `agents` and `live_states`
at boot today.
