# Phase 12F-X Legal Private DB Execution

## Executive Verdict

Phase 12F-X executed the legal-service private DB ownership step for the pre-onboarding production-candidate environment.

The private DB `veyviz_legal`, least-privilege user `veyviz_legal_app`, Kubernetes secret metadata, and `legal-service` env refs are in place. `legal-service` remains private and health is `live=pass`, `ready=warn`, `deep=warn`.

`productionReady=false`.

## Live Mutations

- Created Private Service Access range for `veyviz-qa-vpc`.
- Connected Service Networking peering.
- Created private-IP-only Cloud SQL PostgreSQL instance `veyviz-qa-legal-postgres`.
- Created database `veyviz_legal`.
- Created user `veyviz_legal_app`.
- Created Secret Manager secret versions for legal DB references without printing values.
- Created Kubernetes secret `legal-private-db`.
- Applied explicit least-privilege grants.
- Patched `deployment/legal-service` with private DB env refs.
- Deleted temporary Kubernetes admin secret `legal-private-db-admin-temp`.

## Health

| Check | Result |
| --- | --- |
| Legal health live | pass |
| Legal health ready | warn |
| Legal health deep | warn |
| Topology traffic switched | false |
| Topology compatibility preserved | true |
| Legal data migration performed | false |
| API Gateway route switched | false |

Ready and deep remain warnings because legal runtime traffic is not switched and legal data migration is intentionally not performed in this phase.

## What Was Not Changed

- No topology traffic switch.
- No legal data migration.
- No policy-audit behavior change.
- No API Gateway route switch.
- No secret values printed or committed.
- No raw tenant payloads committed.
- No production readiness claim.

## Rollback

```powershell
kubectl -n veyviz-qa rollout undo deployment/legal-service
kubectl -n veyviz-qa delete secret legal-private-db --ignore-not-found
gcloud sql users delete veyviz_legal_app --instance veyviz-qa-legal-postgres --project veyviz-qa
gcloud sql databases delete veyviz_legal --instance veyviz-qa-legal-postgres --project veyviz-qa
```

The private Cloud SQL instance and Service Networking peering should be removed only with explicit approval because other future private DB ownership phases may reuse the private service path.

## Audit Criteria

Accept only if the legal private DB/user exists, `legal-service` points at private DB env refs, legal health is captured, topology compatibility is preserved, no secret values are committed, and `productionReady=false`.
