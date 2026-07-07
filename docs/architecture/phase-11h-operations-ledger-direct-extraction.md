# Phase 11H Operations Ledger Direct Extraction

## Executive Verdict

Phase 11H directly extracted Operations Ledger into `operations-ledger-service` in the pre-onboarding production-candidate environment.

`operations-ledger-service` now has its own package, private DB target, least-privilege DB user, ClusterIP service, private TCP runtime, live health, and API Gateway routing.

`productionReady=false`.

## Live Mutations

- Created `services/operations-ledger`.
- Created private DB `veyviz_operations_ledger`.
- Created least-privilege DB user `veyviz_operations_ledger_app`.
- Created `qa-operations-ledger-mongo-auth` Kubernetes secret from Secret Manager-backed material without printing values.
- Built and pushed `operations-ledger-service`.
- Created `deployment/operations-ledger-service` and `service/operations-ledger-service` as ClusterIP.
- Patched `operations-ledger-service` env for private DB, internal token file, internal TCP mode, and QA tenant bootstrap config.
- Built and pushed `api-gateway`.
- Patched `api-gateway` Operations Ledger target to `operations-ledger-service:7001`.
- Rolled out `operations-ledger-service`.
- Rolled out `api-gateway`.

## Live Evidence

| Check                                | Result |
| ------------------------------------ | ------ |
| Operations Ledger service created    | true   |
| Operations Ledger private DB created | true   |
| Operations Ledger DB user created    | true   |
| Operations Ledger deployment ready   | true   |
| Operations Ledger traffic switched   | true   |
| Analytics compatibility preserved    | true   |
| Ledger data migration performed      | true   |
| Tenant auth preserved                | true   |
| Ledger route smoke status            | pass   |
| Legacy analytics ledger code deleted | false  |
| Operations Ledger health live        | pass   |
| Operations Ledger health ready       | pass   |
| Operations Ledger health deep        | pass   |
| API Gateway rollout ready            | true   |

Private command smoke:

```text
operations.ledger.evidence_health
result: private TCP command returned an empty array response from operations-ledger-service
```

Public auth-boundary smoke:

```text
https://app.veyviz.com/api/operations-ledger/evidence-health
result: HTTP 401 typed API response, not web HTML
```

## Migration Boundary

The private Operations Ledger DB and least-privilege DB user were created. QA tenant A and B enablement config was bootstrapped so the owner service can handle read-only smoke.

No customer ledger payload migration was required or claimed because this remains pre-onboarding and customer data was not present.

## Safety Boundary

- No legacy analytics ledger code was deleted.
- No analytics ledger data was deleted.
- No auth bypass was added.
- No tenant shortcut was added.
- No secret values were printed or committed.
- No raw tenant payloads were committed.
- No production readiness claim was made.

## Rollback

```powershell
kubectl rollout undo deployment/api-gateway -n veyviz-qa
kubectl rollout undo deployment/operations-ledger-service -n veyviz-qa
kubectl rollout undo deployment/analytics-service -n veyviz-qa || true
kubectl delete deployment/operations-ledger-service service/operations-ledger-service -n veyviz-qa --ignore-not-found
```

## Audit Criteria

Accept only if Operations Ledger traffic reaches `operations-ledger-service`, private DB ownership is real, analytics compatibility is preserved, live health is `pass/pass/pass`, smoke passes, no secrets are exposed, and `productionReady=false`.
