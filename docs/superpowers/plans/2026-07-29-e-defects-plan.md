# Track E — defect remediation: implementation plan (2026-07-29)

Spec: `docs/superpowers/specs/2026-07-29-defect-remediation-design.md`.
Binding review: Review 5 in `docs/superpowers/plans/2026-07-29-spec-review-findings.md` — folded in below; where the spec and Review 5 disagree, Review 5 wins (every claim re-verified against source while writing this plan).
Guardrails (cite before touching any workload): `docs/web-simplification/guardrails/workload-inventory.md` (standing rule: cite the row + breaks-if-absent), `notification-delivery-matrix.md`, `external-client-contract-map.md`.

## Goal

End the two production lies (E1 sync webhooks configured-but-dead, E2 watchlist recipient edits saved-but-not-applied), delete confirmed dead code (E4), close the ClamAV cross-pack gate hazard (E5), remove the machine-ingress single point of failure (E6, machine-ingress half only), and correct the legal README plus record the alert-media scan finding (E9). Source and docs only — release verdict is `NOT_READY`; no deploy, no cloud mutation, no image push, no terraform apply, no kubectl.

## Constraints (all tasks)

- **No deploy of any kind.** All Kustomize/Helm/netpol/values edits are source-only tonight. E1's production delivery additionally requires webhook-egress + allowlist provisioning that is deployment-gated (see E1 sequencing) — E1 is NOT "delivered" when its code lands.
- **Dirty shared files — do not absorb or revert.** `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml` and `deploy/k8s/base/reports/clamav.yaml` carry another lane's uncommitted ClamAV CPU 250m→50m edit. When a task edits `veyviz-product-premium-shared-cost.yaml` (E6), stage only your own hunk with `git add -p`; never stage the ClamAV hunks, never revert them. Never edit `context/`, `AGENTS.md`, `CLAUDE.md`.
- **Contracts are strictly additive.** Every new `@MessagePattern` command ⇒ `pnpm run contracts:catalog` regen and `pnpm run contracts:check` green. This applies to E1 (two new device-identity commands) AND E2 (one new watchlist command) — the spec listed it only for E1; Review 5 finding 6 corrects that.
- **Focused tests only** (`pnpm --filter <pkg> test -- --runTestsByPath <file> --runInBand`, `node --test <file>`). If pnpm mismatches the lockfile, use `npx pnpm@9.12.3 <args>`.
- **Pre-commit facts, verified:** lint-staged (root `package.json:220-232`) runs eslint only on `*.{ts,tsx,js,jsx,cjs}`; `*.mjs` gets prettier only. The known ESLint parse failure on `tools/deploy/render-helm-runtime-bundle.mjs` therefore does NOT block committing `.mjs` edits (the adversarial-review claim that it does is refuted by the lint-staged config). No ESLint-config prerequisite is needed; just let prettier format staged `.mjs`.
- Commits: `type(scope): lowercase subject`, one revertable commit per defect area.
- Runtime-bundle rule: any change under `deploy/k8s/base/**` that the bundles carry ⇒ regenerate BOTH bundles (`pnpm run deploy:helm:render:default` and `pnpm run deploy:helm:render:cost-cell`) and enforce parity (`node tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce`, expect `byteDelta: 0, changedResources: []` relative intent — i.e. only your intended resource diffs).
- Do not update `context/CURRENT_TASK.md` from these tasks (file is dirty/shared); the orchestrating session records the log entry.

---

## Task 1 — E5: ClamAV gated on `reports OR watchlist`

**Guardrail citation:** workload-inventory row 9 (clamav — "report + watchlist uploads fail closed; hazard: gated by `reports` pack while watchlist depends on it"), rows 10 (reports-service) and 14 (watchlist-service) unaffected. Verified: `deploy/k8s/base/watchlist/watchlist-service/configmap.yaml:54` ships `CLAMAV_REQUIRED: 'true'` while all three clamav objects render inside `servicePackEnabled "reports"` gates in both bundles.

**Files**

- `tools/deploy/render-helm-runtime-bundle.mjs` — `helmConditionForRuntimeDocument()` (~line 1569). Copy the forensics-ServiceAccount special-case pattern at :1582-1586: add a named branch BEFORE the generic label lookup: if the document is one of the clamav objects (Deployment/Service named `clamav`, NetworkPolicy `clamav-upload-scan-ingress-boundary` — confirm exact names by grepping `name: clamav` in `deploy/k8s/base/reports/clamav.yaml` and the rendered bundles), emit:
  `{{- if or (eq (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "reports")) "true") (eq (include "veyviz-hub.servicePackEnabled" (dict "root" . "servicePack" "watchlist")) "true") }}`
- `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml` + `runtime-bundle-cost-cell.yaml` — regenerated, never hand-edited.
- `tools/deploy/helm-runtime-chart.test.mjs` — new test: render production values with the reports pack disabled and watchlist enabled (mirror how existing tests toggle tenant capabilities); assert the clamav Deployment/Service still render; assert they disappear only when BOTH packs are off.

**Steps**

1. Edit the renderer branch. Do NOT touch `deploy/k8s/base/reports/clamav.yaml` (dirty file; and the gate lives in the renderer, not the base).
2. Regenerate both bundles; run parity. Expected diff: exactly the clamav gate lines in both bundle templates.
3. Add the chart test; `helm lint` the chart with production values.

**Verify**

```
pnpm run deploy:helm:render:default && pnpm run deploy:helm:render:cost-cell
node tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce
node --test tools/deploy/helm-runtime-chart.test.mjs
```

**Rollback:** revert the single commit; regenerate bundles from the reverted renderer.

**Commit:** `fix(deploy): gate clamav on reports or watchlist service pack`

---

## Task 2 — E1a: device-identity RPC surface (config authority side)

**Guardrail citations:** workload-inventory row 20 (device-identity-service — breaks-if-absent: edge enrollment, all external-client auth; we only ADD read/report commands, hot path untouched) and row 22 (integration-dispatcher — the consumer). external-client-contract-map "DEFECT (E1)" section is the receipt; notification-delivery-matrix "Sync webhooks" row.

**Files**

- `services/device-identity/src/persistence/integration-subscription.store.ts` — add `listEnabled(domains: string[])`: `select tenant_id, document from device_identity_integration_subscriptions where enabled = true and domain = any($1)`; add `updateDeliveryState(tenantId, clientId, domain, patch)` implemented as get → merge delivery fields only → upsert preserving `enabled` and all config fields.
- `services/device-identity/src/domain/integration-subscriptions.service.ts` —
  - `listEnabledForDispatch(domains)`: **pin domains server-side to the intersection with `['watchlist','topology']`** regardless of input (Review 5 finding 5: the dispatcher's `processSubscription` routes every non-topology domain into the watchlist branch; a forensics row would be misdelivered). Return rows `{tenantId, clientId, domain, enabled, webhookUrl, signingSecretRef, subscribedEvents, replayWindowSeconds, updatedAt}`.
  - `reportDeliveryState(tenantId, clientId, domain, state)`: accepts `{lastAckedCursor, lastDeliveredAt, lastError, deadLetteredAt, consecutiveFailures, nextRetryAt}` and merges via the store. This is the chosen **join transport** for admin visibility: the dispatcher writes back over the same RPC channel it already needs, so `toPublicConfig` (:164-183) keeps serving `lastAckedCursor/lastDeliveredAt/lastError/deadLetteredAt` as LIVE fields — nothing is stripped, no new HTTP surface, no cross-DB read. (Rejected alternatives: dispatcher status HTTP endpoint = new ingress netpol + a second client; device-identity reading dispatcher Mongo = cross-DB denial.)
  - `normalizeSigningSecretRef` (:141-158): **reject-at-save, not honor** (Review 5: the dispatcher resolves refs only from its own pod env, `lib.mjs:88-101`; honoring per-client refs needs secret plumbing that is not tonight-sized). For `watchlist|topology`, if the caller supplies `signingSecretRef`/`signingSecret` different from `env:DISPATCHER_SIGNING_SECRET`, throw `BadRequestException('per-client signing secrets are not supported for watchlist/topology sync; the platform signing secret is used')`. Forensics path unchanged — it already honors per-client refs.
  - **KEEP `ForensicsProcessorEventSchema` / `FORENSICS_EVENTS`** (:17) — spec default "remove" is refuted: it validates the live external forensics-processor config API (`services/api-gateway/src/dto/service-client.dto.ts:203,222`). Add a one-line comment saying the events have no dispatcher producer by design.
- `services/device-identity/src/domain/device-identity.controller.ts` — two handlers next to `integration.subscription.active` (:335-340):
  - `@MessagePattern({ cmd: 'integration.subscriptions.list-enabled' })` — **cross-tenant, internal-token-only**: use `checkedCall` (NOT the per-tenant `checked`) so `requireDeviceIdentityInternalToken` still guards it; there is deliberately no tenant scoping because the dispatcher cannot know the tenant list first.
  - `@MessagePattern({ cmd: 'integration.subscriptions.report-delivery-state' })` — per-tenant: use `checked(payload, ...)` like every sibling.
- `libs/contracts/src/generated/internal-command-catalog.ts` — regenerated; both commands appear with `gatewaySenders: []`.
- Tests: `services/device-identity/src/domain/integration-subscriptions.service.spec.ts` (list-enabled pins domains — a forensics row is never returned; reject-at-save message; report-delivery-state never flips `enabled` and never overwrites `webhookUrl`); plus a new `node --test` guard `tools/contracts/integration-dispatch-command-isolation.test.mjs` asserting (a) the catalog entry for `integration.subscriptions.list-enabled` has empty `gatewaySenders`, and (b) a recursive grep of `services/api-gateway/src` finds zero occurrences of the command string — a cross-tenant config-dump command must never become gateway-reachable (tenant-isolation posture).

**Dead-letter recovery rule (contract):** `updatedAt` returned per row is the config revision signal; the dispatcher (Task 3) clears failure/dead-letter state whenever config `updatedAt` > its stored `deadLetteredAt`. Document this in the handler JSDoc so the two halves cannot drift.

**Verify**

```
pnpm --filter @veyviz/device-identity test -- --runTestsByPath src/domain/integration-subscriptions.service.spec.ts --runInBand
pnpm --filter @veyviz/device-identity build
pnpm run contracts:catalog && pnpm run contracts:check
node --test tools/contracts/integration-dispatch-command-isolation.test.mjs
```

**Rollback:** revert commit; regen catalog (commands disappear; catalog returns to 280).

**Commit:** `feat(device-identity): dispatcher config rpc, delivery-state write-back, reject per-client sync signing refs`

---

## Task 3 — E1b: dispatcher reads config via RPC, owns delivery state, pulls topology via `topology.sync.changes`

**Guardrail citations:** workload-inventory row 22 (integration-dispatcher — "outbound customer sync webhooks (once repaired)"), row 20 (device-identity), row 5 (topology-service — new read path only; its outbox authority is unchanged). external-client-contract-map sync-domains table: **the topology row's "push via integration-dispatcher" glosses over the second split-brain** — the dispatcher reads `topology_sync_events` in ITS OWN DB `veyviz_prod_integrations` (`main.mjs` connects with `INTEGRATIONS_MONGO_DB`, `values.yaml:840`; `lib.mjs:245-250`), while topology-service writes its outbox into `veyviz_prod_topology` (`values.yaml:818`; `topology-sync-event.model.ts:21`), and cross-DB access is denied. Fixing only the watchlist half ships the same lie for topology. Correct the guardrail doc row in this task (one line: "push: dispatcher pulls via `topology.sync.changes` RPC").

**Files**

- `services/integration-dispatcher/src/rpc-client.mjs` (new) — minimal Nest-TCP client, no new deps (image builds from this package only, `Dockerfile:10-16`; deps are mongoose+ioredis only). Mirror `@nestjs/microservices` `JsonSocket` framing exactly — read `node_modules/@nestjs/microservices/helpers/json-socket.js` first and copy its length+`#`+json semantics (string length, not byte length) — envelope `{ id, pattern: { cmd }, data }`, response packets `{ id, response, err, isDisposed }`. One socket per call (call rate is ~2/min config + per-event topology pulls — pooling is YAGNI; `// ponytail: socket per call, pool if pull rate ever matters`). **TLS support is required, not optional**: production runs topology RPC with TLS (`topology-service-tls-enabled: 'true'`, prod values :684). Mirror `services/forensics/src/common/internal-tcp-client.ts` semantics: per-target `*_TLS_ENABLED` env (default on), CA from `INTERNAL_SERVICE_CA_CERT_FILE` (default `/run/internal-http-pki/internal-http-ca.crt`), `rejectUnauthorized: true`. Per-request timeout (5 s default).
- `services/integration-dispatcher/src/lib.mjs` —
  - New `integration_delivery_state` collection (dispatcher-owned), keyed `{tenantId, clientId, domain}` unique index, fields: `lastAckedCursor, consecutiveFailures, firstFailureAt, nextRetryAt, deadLetteredAt, lastDeliveredAt, lastError, lastReportAt, updatedAt`. Repoint `markSuccess`/`markFailure` at it (replace `subscriptionUpdateIdentity`'s `_id` requirement with the natural key upsert). Config is never mutated by the dispatcher.
  - `nextTopologyEvent` → RPC pull: `topology.sync.changes` with `{tenantId, after: state.lastAckedCursor, limit: 1, internalToken: <platform token>}` (handler verified: `topology.service.ts:366-371`, guarded by `requireInternalServiceToken`). Delete the dead local `topology_sync_events` read.
  - `processSubscription` (:312-318): replace the two-way ternary with an explicit switch — `'topology'` → RPC pull, `'watchlist'` → existing Redis xrange, **anything else → skip and count** (belt-and-braces under the Task 2 server-side pin).
  - **First-enable cursor policy** (decision): watchlist = **start-at-tail** — on missing delivery-state row, initialize `lastAckedCursor` from `XREVRANGE <stream> + - COUNT 1`; replaying the full retained stream (up to ~20,000 entries, xrange from `'-'` at :280-286) at a customer endpoint on first enable is a blast, and the pull snapshot API is the sanctioned backfill. Topology = **replay-from-seq-0** — durable outbox, per-tenant monotonic seq, deterministic, and it lets a fresh push consumer build full state; matches existing semantics.
  - **Dead-letter reset:** when the config row's `updatedAt` > state `deadLetteredAt`, clear `deadLetteredAt/consecutiveFailures/firstFailureAt/nextRetryAt/lastError` before processing. Without this, dead-letter is permanent while the admin UI shows enabled — the fix would recreate the lie it ends.
  - **Write-back:** after markSuccess/markFailure, call `integration.subscriptions.report-delivery-state` when the failure/dead-letter state CHANGED, or when >60 s since `lastReportAt` (cursor-only progress). Write-back failure is logged, never blocks delivery.
- `services/integration-dispatcher/src/main.mjs` — replace the per-poll Mongo config read (:79-97) with a cached RPC fetch: call `integration.subscriptions.list-enabled` (device-identity host/port + dedicated token envs below) at most every `INTEGRATION_DISPATCHER_CONFIG_TTL_MS` (default 30000). On RPC failure keep the last-good config and mark `status` unhealthy-reason without dropping deliveries (fail open on config staleness). **Stated consequence:** a disabled subscription can keep delivering for up to ~30 s. Retry/dead-letter timing filters (`nextRetryAt`, `deadLetteredAt`) move from the config query into the per-subscription delivery-state check.
  - Env contract (read here, delivered by Task 4): `DEVICE_IDENTITY_SERVICE_HOST/PORT/TLS_ENABLED`, `TOPOLOGY_SERVICE_HOST/PORT/TLS_ENABLED`, `DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN(_FILE)` (device-identity validates its OWN token — `internal-auth.ts:13-32`), `INTERNAL_SERVICE_TOKEN(_FILE)` (topology validates the platform token).
- `services/integration-dispatcher/src/lib.test.mjs` + new `rpc-client.test.mjs` — tests: framing round-trip against a stub `net` server (plain + TLS-disabled paths); forensics-domain row never dispatched; dead-letter reset on newer config `updatedAt`; watchlist first-enable starts at tail (stub redis: xrange never called from `'-'`); topology pull advances cursor via stubbed RPC; markSuccess/markFailure write only `integration_delivery_state`; write-back throttle (state change → immediate, cursor-only → ≤1/60 s).
- `docs/web-simplification/guardrails/external-client-contract-map.md` — the one-line topology-row correction plus a line in the DEFECT (E1) section noting the DB-split detail and the fix shape.

**End-to-end proof (per DOMAIN, not just watchlist):** in `lib.test.mjs`, one test per domain driving `processSubscription` with a stub fetch: watchlist event from a stub stream → signed delivery + cursor advance + dead-letter on persistent 500; topology event from a stub RPC → same assertions. The spec's watchlist-only proof is insufficient (it would pass while topology stays dead).

**Verify**

```
pnpm --filter @veyviz/integration-dispatcher test
```

(Verify this resolves to `node --test src/**/*.test.mjs` per the package script; on Windows glob trouble run `node --test services/integration-dispatcher/src/lib.test.mjs services/integration-dispatcher/src/rpc-client.test.mjs` from repo root.)

**Rollback:** revert commit. The old Mongo-config path returns (still dead in production, as today); no data migration to unwind — `integration_delivery_state` is additive.

**Commit:** `fix(integrations): dispatcher reads config via device-identity rpc and pulls topology outbox via rpc`

---

## Task 4 — E1c: dispatcher deployment surface (netpol, tokens, configmap, bundles)

**Guardrail citations:** workload-inventory rows 22 (integration-dispatcher), 20 (device-identity — adding an ingress allowlist entry does not narrow its hot path), 5 (topology-service — same). All edits are source + regenerated templates; **nothing is applied**.

Without this task, Tasks 2-3 pass all tests while production delivery stays dead one layer up (Review 5 finding 3, verified): the dispatcher egress netpol allows only DNS/Mongo/Redis/webhook-egress-443; the platform-core ingress boundary does not admit integration-dispatcher; the pod mounts no internal tokens and no internal CA.

**Files & edits**

- `deploy/k8s/base/integrations/network-policy.yaml` — add two egress rules to `integrations-dispatcher-egress-boundary`: podSelector `app.kubernetes.io/name: device-identity-service` port 7012/TCP; podSelector `app.kubernetes.io/name: topology-service` port 7001/TCP.
- `deploy/k8s/base/platform-core/network-policy.yaml` (`platform-core-ingress-boundary`) — add one `from` entry: podSelector `app.kubernetes.io/name: integration-dispatcher`, ports 7001 + 7012 (matches the file's existing per-caller granularity, e.g. the topology-service entry at :142-148). Note two existing entries carry a `app.kubernetes.io\name` backslash typo (:102, :145) — pre-existing; do not "fix" in this commit, flag it in the task report.
- `deploy/k8s/base/integrations/integration-dispatcher/configmap.yaml` — delete the unread `INTEGRATION_SUBSCRIPTIONS_COLLECTION` / `TOPOLOGY_SYNC_EVENTS_COLLECTION` (:22-23; code hardcodes both names); add `DEVICE_IDENTITY_SERVICE_HOST: device-identity-service`, `DEVICE_IDENTITY_SERVICE_PORT: '7012'`, `TOPOLOGY_SERVICE_HOST: topology-service`, `TOPOLOGY_SERVICE_PORT: '7001'`, `TOPOLOGY_SERVICE_TLS_ENABLED: <topology-service-tls-enabled>` (existing overlay placeholder, prod = 'true'), `DEVICE_IDENTITY_SERVICE_TLS_ENABLED` (check how existing 7012 callers resolve TLS — grep the rendered bundles for the api-gateway/facade device-identity config and mirror it; add an overlay placeholder if one exists, else default explicitly), `INTEGRATION_DISPATCHER_CONFIG_TTL_MS: '30000'`.
- `deploy/k8s/base/integrations/config-secret-bindings.yaml` — drop the two collection keys from `mongoAuthority` (:77-78); change the mongodb endpoint `collections` list (:131-133) to `integration_delivery_state`; add `requiredKeys` entries for `INTERNAL_SERVICE_TOKEN` and `DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN` (copy the analytics binding shape, `deploy/k8s/base/analytics/config-secret-bindings.yaml:163-165`).
- `deploy/k8s/base/integrations/external-secret-placeholders.yaml` — add the two token `data` entries mirroring the existing three.
- `deploy/k8s/base/integrations/integration-dispatcher/deployment.yaml` — add `INTERNAL_SERVICE_TOKEN` + `DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN` env from `integration-dispatcher-runtime-secrets` (same shape as `DISPATCHER_SIGNING_SECRET`, :64-68); add the internal CA volume/mount copied from `deploy/k8s/base/forensics/forensics-service/deployment.yaml:113-124` (`internal-http-pki` → `/run/internal-http-pki`).
- Regenerate BOTH bundles; parity; chart tests; `pnpm run deploy:config:test` (deploy gates assert bindings profiles — expect new assertions may need updating in the corresponding `tools/deploy/*.test.mjs`; update them with the change, never loosen unrelated ones).

**Sequencing honesty (must appear in the commit body / task report):** even with all of Tasks 2-4 merged, production push delivery remains OFF until a separately authorized deployment provisions: (1) the `approved-webhook-egress` workload (nothing in the repo deploys it; the label exists only inside NetworkPolicies), (2) non-empty `integration-dispatcher-webhook-egress-cidrs` (prod values currently `''`), (3) filled `*_ALLOWED_WEBHOOK_BASE_URLS` overlay values (`buildWebhookRequest` fails closed on an empty allowlist, `lib.mjs:126-128`), (4) the two new Secret Manager secrets + a rollout of the new image and netpols. E1 is done-in-source tonight, delivered only after that gated step.

**Verify**

```
pnpm run deploy:helm:render:default && pnpm run deploy:helm:render:cost-cell
node tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce
node --test tools/deploy/helm-runtime-chart.test.mjs
pnpm run deploy:config:test
```

**Rollback:** revert commit, regenerate bundles.

**Commit:** `fix(deploy): route integration-dispatcher to device-identity and topology rpc with internal tokens`

---

## Task 5 — E2: watchlist projection truth (desired vs applied)

**Guardrail citations:** workload-inventory row 14 (watchlist-service — "recipient changes reaching the sender; highest silent-failure risk") and row 4 (alerts-service — projection target; untouched here). notification-delivery-matrix "The projection loop" section is the receipt.

**Design decisions (Review 5 findings 6-7, binding):**

- **No new HTTP listener.** Watchlist is a pure TCP microservice (`src/main.ts` → `bootstrapMicroservice`). The health surface is a new RPC command `watchlist.projection.health` surfaced through the api-gateway **deep** health endpoint (`/healthz` deep path) as an `optional`-criticality check — the deep endpoint is the chart's designated place for downstream checks (see the reports placeholder at `gateway-health.controller.ts:37-48`). Never wire it into `ready` (gateway readiness must not couple to watchlist).
- **`failed` is DERIVED.** The store has statuses `pending|projecting|projected` only, and `markPolicyProjectionRetry` resets to `pending` with infinite 5 s retries (`watchlist.store.ts:922-942`) — there is no terminal failure. API contract: `status = 'applied'` when `projectionStatus === 'projected' && projectedRevision === revision`; `'failed'` when not applied AND pending age > `WATCHLIST_PROJECTION_FAILED_AFTER_MS` (default 60000, matching the spec's ">60 s renders Error"); else `'pending'`. Pending age needs a real anchor: `updatedAt` is bumped by every retry, so add `projectionRequestedAt`.

**Files**

- `services/watchlist/src/models/watchlist-policy.model.ts` — add optional `@Prop() projectionRequestedAt?: Date`.
- `services/watchlist/src/services/watchlist.store.ts` — `persistPolicyAuthority` (:1348-1381): add `projectionRequestedAt: new Date()` to the `$set`. New `getPolicyProjectionState(tenantId)` (lean read of `revision, projectedRevision, projectionStatus, projectionAttemptCount, projectionLastError, projectionRequestedAt`). New `getOldestPendingProjection()` — min `projectionRequestedAt` + count over rows where `projectionStatus !== 'projected'` OR `projectedRevision < revision` (no tenant data in the result: age seconds + count only).
- `services/watchlist/src/services/watchlist-alert-policy.service.ts` — `get()` and `update()` responses gain an additive sibling `projection: { status, revision, appliedRevision, attemptCount, requestedAt, lastError? }` built from the store state (rows without a Mongo policy row — pure-Redis mode — report `status: 'applied'` with a `reason: 'no-mongo-authority'` metadata rather than lying either way). `update()` reads the state AFTER `dispatchForTenant`, so the common healthy case reports `applied` immediately.
- `services/watchlist/src/domains/watchlist/watchlist.service.ts` + `watchlist.controller.ts` — new command `watchlist.projection.health` (internal-token via `requireInternalServiceToken`, no tenant payload, returns `{ oldestPendingAgeSeconds: number|null, pendingCount: number }`).
- `services/api-gateway/src/api/watchlist/watchlist.service.ts` — return types for `getAlertPolicy/updateAlertPolicy` gain the optional `projection` field (runtime already passes it through; this is typing).
- `services/api-gateway/src/health/gateway-health.controller.ts` — in `deep()` only, when the watchlist route group is active, per-call TCP client (copy the gateway watchlist client construction), 1500 ms timeout: check `api-gateway.downstream.watchlist-projection`, `criticality: 'optional'`; `pass` when age ≤ 60 s or no pending, `warn` with `reasonCode: 'watchlist-projection-stalled'` when older, `warn` `'watchlist-projection-unreachable'` on RPC failure. `deep()` becomes async.
- Tests — `services/watchlist/src/services/watchlist-alert-policy.service.spec.ts`: kill the alerts RPC (sendAlerts throws), edit a policy, assert the response reports `projection.status: 'pending'` with the revision gap (the spec's exact scenario: API stops lying); assert derived `failed` once `projectionRequestedAt` is older than the threshold. `services/api-gateway/src/health/gateway-health.controller.spec.ts`: three new cases (pass/stalled/unreachable). Store changes covered through the service spec's store mock plus, if a store spec exists, extend it.
- `pnpm run contracts:catalog` regen (new command; its gateway sender is the health controller) + `contracts:check`.
- **Out of tonight:** the watchlist-workspace UI badge (AI-HD pattern) and any alert rule — UI rides a later web lane; note in commit body.

**Verify**

```
pnpm --filter @veyviz/watchlist test -- --runTestsByPath src/services/watchlist-alert-policy.service.spec.ts --runInBand
pnpm --filter @veyviz/watchlist build
pnpm --filter @veyviz/api-gateway test -- --runTestsByPath src/health/gateway-health.controller.spec.ts --runInBand
pnpm --filter @veyviz/api-gateway build
pnpm run contracts:catalog && pnpm run contracts:check
```

**Rollback:** revert commit; regen catalog. `projectionRequestedAt` is an additive optional field — old documents simply lack it (age derivation must treat missing as "unknown", reporting `pending` not `failed`).

**Commit:** `feat(watchlist): surface projection status in alert-policy api and projection health rpc`

---

## Task 6 — E4 + E9: dead notification model, legal README, alert-media scan finding

**Guardrail citations:** workload-inventory row 17 (operations-ledger-service — deleting an injected-but-never-used model changes no behavior; breaks-if-absent untouched), row 18 (legal-service — README-only; the inventory row itself already records "README stale"). notification-delivery-matrix "Known decoys" bullet 2 is E4's receipt.

**E4 files (one commit)**

- `services/operations-ledger/src/domain/operations-ledger-domain.service.ts` — remove the injection (:367-368), the import (:45), and `void this.notificationAttemptModel;` (:1894).
- `services/operations-ledger/src/models/index.ts` — remove the export (:53-54) and registration (:86).
- Delete `services/operations-ledger/src/models/operations-notification-attempt.model.ts`.
- `libs/shared/src/domain/operations-ledger.ts` — delete the equally dead Zod sibling `OperationsNotificationAttemptSchema` (:585-597) and `OperationsNotificationAttempt` (:661) in the SAME commit (verified zero consumers outside these two files); accept the workspace rebuild of `@veyviz/shared` dependents.

**E9 files (second commit)**

- `services/legal/README.md` — rewrite the false claims: line 3 ("does not receive runtime traffic"), "Runtime traffic switched: false" (:7), "It does not register legal RPC handlers" (:29), the Commands section's "intentionally does not add @MessagePattern handlers" (:40), and the guardrail bullet "No legal RPC @MessagePattern handlers" (:61). Truth (verified): `legal-command.controller.ts` declares all four live commands (:23, :29, :43, :61) that the gateway calls on every consent gate; the service deploys in production (`legalService.enabled: true` in prod values). Keep a short "history" note that the Phase 12D text described a pre-extraction state.
- Alert-media ClamAV finding — **report only, no code change**: `services/alerts/src` contains zero clamav references (verified), so external-AI alert snapshot uploads are NOT virus-scanned while reports and watchlist uploads are. Present in the task report / commit body as the risk decision the spec asks the Product Owner to make (mitigation context: the upload path is mTLS-scoped to registered clients, two-step signed PUT, tenant prefix from cert). Do not silently wire ClamAV in.
- `/api/forensics/webhook` inbound-alias: already documented in `external-client-contract-map.md` ("a misnamed inbound alias"); grep `docs/` for vendor-facing forensics docs (`rg -il 'forensics.*webhook' docs/`) and add the one-line alias note only where a vendor doc lacks it.

**Verify**

```
pnpm --filter @veyviz/shared build
pnpm --filter @veyviz/operations-ledger build
pnpm --filter @veyviz/operations-ledger test
```

(If the operations-ledger suite is large, run the domain-service spec by path with `--runInBand`.)

**Rollback:** revert either commit independently.

**Commits:** `refactor(operations-ledger): delete dead notification-attempt model and shared schema` · `docs(legal): correct readme to reflect live rpc traffic`

---

## Task 7 — E6 (machine-ingress half) + relay-usage telemetry

**Guardrail citations:** workload-inventory row 30 (machine-ingress-tcp-gateway — "only ingress for edge cameras; breaks if absent: all camera ingest"; this task removes its replicas:1). Row 29 (turn) is explicitly NOT touched — see Task 8. Telemetry touches no workload.

**Machine-ingress facts (Review 5 finding 9, verified):** there is NO Kustomize base — the workload is Helm-native (`deploy/helm/veyviz-hub/templates/machine-ingress-tailscale.yaml`, own namespace, not part of the runtime bundles, no parity run needed). The Deployment already defaults to 2 (`{{ $gateway.replicas | default 2 }}`, :82); production pins 1 at `veyviz-product-premium-shared-cost.yaml:1010`. HAProxy TCP passthrough is per-connection stateless — cameras reconnect; 2 replicas is protocol-safe.

**Files**

- `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:1010` — `replicas: 1` → `replicas: 2`. **This file is dirty with another lane's ClamAV hunk — stage ONLY this hunk (`git add -p`).**
- `deploy/helm/veyviz-hub/templates/machine-ingress-tailscale.yaml` — (a) add `podAntiAffinity` (`preferredDuringSchedulingIgnoredDuringExecution` on `app.kubernetes.io/name: machine-ingress-tcp-gateway`, `topologyKey: kubernetes.io/hostname`) to the Deployment pod spec — _preferred_, not required, because the program's end-state is a single-node cluster where a required rule would leave one replica Pending forever; on today's two nodes preferred spreads them. State plainly: this protects against pod death, not node death. (b) Append a `PodDisruptionBudget` document (`minAvailable: 1`, same selector, namespace `{{ $namespace }}`) — safe only because replicas is now ≥2 (a PDB at 1 replica blocks every voluntary drain).
- `tools/deploy/helm-runtime-chart.test.mjs` — assertions: production values render the machine-ingress Deployment with `replicas: 2`, the PDB exists with `minAvailable: 1`, anti-affinity present.
- `libs/mobile-runtime/src/mobileWhepSessionRuntime.ts` — do NOT lift `__DEV__` on the console.warn (:262-263) — device logcat reaches no production monitoring. Instead widen the hook additively: `onTelemetry?: (event: MobileWhepTelemetryEvent, detail?: string) => void` (:75) and emit `this.options.onTelemetry?.('whep_answer_received', summarizeIceCandidates(answer))` at :261. Additive optional param — both shells' existing callbacks (including the frozen `apps/mobile`, MOBILE-001) keep compiling; `nativeLiveGridPlaybackPool.ts:57,198` may thread `detail` through its trace, or ignore it.
- Extend `libs/mobile-runtime/src/live/liveTelemetry.contract.test.mjs` (or nearest telemetry contract test) to assert the candidate summary reaches the hook.

**Verify**

```
helm lint deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml
node --test tools/deploy/helm-runtime-chart.test.mjs
pnpm --filter @veyviz/mobile-runtime typecheck && pnpm --filter @veyviz/mobile-runtime test
pnpm --filter @veyviz/mobile-next typecheck
```

**Rollback:** revert commit; chart default 2 means only the values pin and PDB/anti-affinity disappear. No production effect until a separately authorized Helm rollout.

**Commit:** `fix(deploy): run machine-ingress with 2 replicas, pdb and anti-affinity; surface whep candidate summary via telemetry`

---

## Task 9 — E3: Settings becomes the recipient authority; watchlists select from it (ready, high)

**Product Owner decision (2026-07-30):** _"make Settings the authority, watchlists pick from
it."_ This closes the `notification_routing` decoy by making it real, not by relabelling it.

**What is true today (verified).** The Settings recipient list is read by exactly one function,
`resolveRecipientLabels` (`services/alerts/src/notification.service.ts:275-292`), whose only job
is to attach a friendly label to a message already being sent. The actual send list arrives on
the alert itself — `alert.notifications?.whatsapp` / `.email` (`:341`, `:358`) — populated from
the alert-type/watchlist chain. So a recipient added in Settings receives nothing today.

**Target shape.** One tenant-scoped address book in Settings owns `{channel, contact, label}`.
Watchlist and alert-type recipient configuration **select entries from that book** instead of
free-typing a contact. The alert still carries resolved contacts on the wire (no change to
`notify()`'s input shape), so the sender is untouched — what changes is where the contacts came
from and that there is now exactly one place to edit them.

**Scope.**

1. Address-book CRUD as the authority: tenant-scoped, channel-validated (an email that is not an
   email, or a WhatsApp number that is not E.164, is rejected at write time, not silently dropped
   at send time as `looksLikeEmail` does at `:358`).
2. Watchlist/alert-type recipient config selects book entries by id. A selected entry that is
   later deleted from the book must surface as a broken reference on the watchlist screen — not
   vanish silently. This is the same desired-vs-applied discipline as Task 5 (E2); reuse it.
3. Migration for existing free-typed contacts: import them into the book on first read so no
   tenant loses routing. (Note: the Product Owner has chosen a clean start for the new account,
   so this matters only for any environment carrying existing config.)
4. Web UI: the Settings screen becomes the editor; the watchlist screen becomes a picker.
   `check:i18n` and `check-hardcoded-ui-strings` are pre-commit gates.

**Guardrail rows:** inventory row 4 `alerts-service` (notification fan-out), the watchlist row
for the projection path, `notification-delivery-matrix.md` for channel truth.

**Verify.** Focused jest in alerts + watchlist, `contracts:check` green, web lint + i18n.

---

## Task 8 — Decisions recorded 2026-07-30: E6 accepted, E8 scoped, E7 stays Track C

Nothing here is implementation work; recorded so refuted instructions are not re-planned and
so closed decisions are not reopened.

- **E6 TURN half — CLOSED, accepted as-is.** Product Owner: _"accept it while you're on one
  node."_ This matches the two independently verified engineering grounds for not doing it.
  (a) Protocol: TURN allocations are per-pod state behind ONE shared static LB IP with a per-pod
  relay port range (`deploy/k8s/base/live-video/turn/workload.yaml:17-19`); at 2 replicas roughly
  half of peer-leg flows land on the pod that never allocated the port, turning "single point of
  failure but working" into "intermittently broken" for 100% of live video. Real HA means per-pod
  LB IPs and its own design. (b) The specced base edit would have been a silent no-op regardless:
  `turn` is in `HPA_MANAGED_DEPLOYMENTS` (`render-helm-runtime-bundle.mjs:182`) and the renderer
  strips `spec.replicas` for those names (`:731-733`). (c) Never add a TURN PodDisruptionBudget
  while replicas is 1 — it blocks every voluntary drain. Revisit only when the cluster has more
  than one node.
- **E8 provider go-live — scoped, still credential-gated (train 6).** Corrected 2026-07-30: the
  providers are **AiSensy** (WhatsApp) and **Brevo** (email), both already implemented — no
  adapter work is needed and the earlier Twilio framing was wrong. WhatsApp is selected by
  `ALERTS_WHATSAPP_PROVIDER=aisensy` (`notification.service.ts:305-316`) and configured by the
  `AISENSY_*` contract in `.env.example:23-35`, including per-severity campaign templates
  (`AISENSY_CRITICAL_ALERT_CAMPAIGN`, `_HIGH_`, `_DEFAULT_`). **`AISENSY_DRY_RUN` defaults to
  `true`** — it must be explicitly set false or nothing is delivered while every log line looks
  healthy. Email is nodemailer/SMTP, satisfied by Brevo SMTP credentials
  (`SMTP_HOST/PORT/USER/PASS/FROM`, `ALERTS_EMAIL_ENABLED=true`). The Meta-approved WhatsApp
  Business sender exists. Still outstanding: the secrets themselves via Secret Manager, callback
  enablement (never enable providers without callbacks — jobs freeze at `submitted`), and the
  separate push stack (Expo project + FCM + APNs).
- **E7 (5 KB MongoDB backups):** unchanged, owned by Track C0. Root cause source-diagnosed there
  (BACKUP_URI `/admin` path scoping mongodump; the fix mirrors the pathname-strip at
  `mongodb-logical-backup.yaml:188` into the nightly job). Still requires a restore proof from an
  actual GCS artifact. **Note:** the clean-start decision means this is no longer on the critical
  path for the account move, but it remains a live durability hole in whatever account runs.

---

## Suggested landing order

1 (E5) → 2 → 3 → 4 (E1 chain) → 5 (E2) → 6 (E4/E9) → 7 (machine-ingress + relay telemetry) → 9 (E3, after 5 so it can reuse the desired-vs-applied pattern) — each its own revertable commit; 2→3→4 are order-dependent (contract → consumer → wiring), everything else is independent.
