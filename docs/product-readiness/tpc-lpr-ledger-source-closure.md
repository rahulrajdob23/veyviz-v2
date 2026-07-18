# TPC LPR and Operations Ledger Source Closure

Date: 2026-07-11

## Scope

This source-only lane covers `services/lpr/**`, `services/operations-ledger/**`, their directly
owned tests, and this closure record. It does not change Analytics source, deployment manifests,
infrastructure, runtime configuration, or live evidence.

## Authority Result

### Native LPR

- Native LPR remains the write authority. Existing owner mutations, recognition materialization,
  visit-session updates, and the LPR-to-Ledger decision flow are preserved.
- Existing command-request outbox rows remain in place; no business event flow was removed.
- A successful native owner mutation now appends a second tenant-scoped
  `lpr.analytics-summary-fact.v1` outbox record.
- The fact envelope is explicit and versioned: `schemaVersion=1`, `sourceService=lpr-service`,
  `consumerService=analytics-service`, deterministic `factId`, aggregate identity, causation event,
  and tenant-qualified idempotency key.
- Summary facts are emitted only after the owner mutation/materialization succeeds. Retries reuse the
  deterministic idempotency key and the existing unique tenant/idempotency outbox index.
- Token-like fields are scrubbed and aggregate identities are hashed before owner results are
  persisted in summary facts. Raw plates, visitor contacts, snapshots, and recording URLs are not
  copied into the Analytics fact.
- `LprAnalyticsSummaryDispatcher` claims only due summary-fact rows, delivers them to Analytics over
  the authenticated internal service channel, and marks them `published`, `pending` with backoff, or
  terminal `dead` after the bounded attempt limit.
- Analytics stores only the compact summary read model in `lpr_analytics_summary_facts`, with a
  tenant/idempotency unique index. It does not regain LPR command or raw visit-session authority.
- `analytics.lpr_summary_facts.status` provides tenant-scoped count/latest-time readback without
  returning fact payloads.

### Operations Ledger

- Operations Ledger remains the only Ledger domain writer and private-database owner.
- The existing `operations.ledger.analytics_events.publish` command now accepts strict versioned
  envelopes through `auditEvents`. Each envelope is normalized against the shared schema-v1 audit
  contract before it enters the owner outbox.
- The existing `events` field remains supported as a compatibility adapter, preserving current
  Analytics business data flow while converting legacy facts into the versioned owner envelope.
- The authenticated command tenant must match every normalized event tenant. Malformed and
  cross-tenant events fail closed into durable dead letters instead of being silently dropped.
- Valid events retain the existing tenant/idempotency unique outbox insert, replay state machine,
  ingestion checkpoints, retry scheduling, and permanent-error dead-letter transition.
- Dead-letter writes now use a tenant-qualified deterministic idempotency key and upsert, preventing
  duplicate dead-letter rows during ingress retries or replay.

## Source Contract Matrix

| Flow                    | Authority         | Source contract                                | Durable boundary                                         | Result |
| ----------------------- | ----------------- | ---------------------------------------------- | -------------------------------------------------------- | ------ |
| LPR command write       | LPR               | Existing native RPC commands                   | `lpr_outbox_events` request row plus owner collections   | Closed |
| LPR summary publication | LPR               | `lpr.analytics-summary-fact.v1`, schema 1      | LPR outbox -> authenticated Analytics summary read model | Closed |
| Ledger audit ingress    | Operations Ledger | Shared Operations Ledger envelope, schema 1    | `operations_ledger_outbox_events`                        | Closed |
| Ledger replay           | Operations Ledger | Pending/failed and explicit dead-letter replay | Tenant-scoped outbox state transitions                   | Closed |
| Ledger deduplication    | Operations Ledger | Tenant plus idempotency key                    | Unique outbox/checkpoint/dead-letter indexes             | Closed |
| Ledger terminal failure | Operations Ledger | Redacted dead-letter payload                   | `operations_dead_letters`                                | Closed |

## Verification

- `pnpm --filter @veyviz/lpr exec jest src/contracts/lpr-analytics-summary-facts.spec.ts src/domains/lpr-write.controller.spec.ts src/domains/lpr-outbox.service.spec.ts src/domains/lpr-analytics-summary.dispatcher.spec.ts --runInBand`
  - 17 tests passed.
- `pnpm --filter @veyviz/lpr build`
  - Passed.
- `pnpm --filter @veyviz/analytics exec jest domains/lpr/lpr-summary-fact.service.spec.ts --runInBand`
  - 3 tests passed.
- `pnpm --filter @veyviz/analytics build`
  - Passed.
- `pnpm --filter @veyviz/operations-ledger test`
  - 12 tests passed.
- `pnpm --filter @veyviz/operations-ledger build`
  - Passed.
- `git diff --check`
  - Passed before commit.

## Exact Live Cutover And Restart Proof

1. Cloud Build `lpr-service`, `analytics-service`, and `operations-ledger-service` from the integrated
   commit; capture immutable digests.
2. Pin those three digests in the approved production Helm values. Keep
   `lpr-service-authority-enabled=true`,
   `lpr-service-authority-fallback-to-analytics=false`, and
   `operations-ledger-authority-enabled=true`.
3. Render/lint the chart, then perform the approved Helm rollout. This image change is also the
   affected-service restart rehearsal; do not use `kubectl rollout restart`.
4. Submit one fresh, idempotent recognition and one visit decision in each approved tenant through
   the existing Product API/service-client path.
5. Read back the recognition/session through native LPR, query
   `analytics.lpr_summary_facts.status` for each tenant, and read the decision from Operations
   Ledger. Cross-tenant reads must remain denied.
6. Invoke the existing tenant-scoped `operations.ledger.outbox.replay` proof and restart the three
   services once more through a Helm digest/revision rollout. Confirm no duplicate Ledger decision,
   pending LPR summary rows are delivered, and Analytics fact counts do not double on replay.
7. Rollback is a Helm rollback to the previous digest set. Do not enable Analytics fallback in
   production; fallback is an emergency compatibility path only and remains false in approved
   values.

## Remaining Live Blocker

Source closure is complete. Live authority/replay/restart proof remains blocked only until the parent
rollout builds these commits, pins their digests, deploys them through Helm, and runs steps 4-6. This
lane performed no production mutation.
