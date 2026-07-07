# Phase 12G Direct Legal Traffic Switch

## Executive Verdict

Phase 12G directly switched legal runtime traffic from topology-owned handling to `legal-service` in the pre-onboarding production-candidate environment.

`legal-service` now owns the legal command handlers, uses the `veyviz_legal` private DB, exposes only private ClusterIP service ports, and returns public legal route traffic through API Gateway at `https://app.veyviz.com/api/legal/public/current`.

`statusClass=runtime-proof-migration-rollback-blocked`.

| Drift field               | Result                      |
| ------------------------- | --------------------------- |
| Terraform backed          | false                       |
| Helm backed               | false                       |
| Manual drift remaining    | true                        |
| Durable backport required | true                        |
| Live mutation type        | diagnostic-convergence-step |

`productionReady=false`.

## Live Mutations

- Built and pushed `legal-service` with legal command handlers and HTTP health.
- Patched `service/legal-service` to expose private ClusterIP ports `3000` and `7001`.
- Patched `deployment/legal-service` with private DB runtime env, existing internal-token secret mount, and legal traffic switch metadata.
- Built and pushed `api-gateway` with legal client routing to `legal-service`.
- Patched `deployment/api-gateway` legal routing env to `legal-service:7001`.
- Rolled out `deployment/legal-service`.
- Rolled out `deployment/api-gateway`.

## Live Evidence

| Check                                   | Result                              |
| --------------------------------------- | ----------------------------------- |
| Legal traffic switched                  | true                                |
| Legal service target used               | true                                |
| Legal private DB used                   | true                                |
| Topology compatibility preserved        | true                                |
| Topology legal code deleted             | false                               |
| Legal schema migration performed        | true                                |
| Default legal documents seeded          | true                                |
| Legal customer-data migration performed | false                               |
| Legal data migration status             | not-proven-no-customer-data-assumed |
| Legal rollback rehearsed                | false                               |
| Legal data recovery rehearsed           | false                               |
| Policy audit behavior preserved         | true                                |
| Tenant auth preserved                   | true                                |
| Public legal route smoke                | pass                                |
| Legal health live                       | pass                                |
| Legal health ready                      | pass                                |
| Legal health deep                       | pass                                |
| Topology rollout ready                  | true                                |

Public smoke:

```text
curl -i https://app.veyviz.com/api/legal/public/current
result: HTTP 200 JSON response from legal-service-backed route
```

Health:

```text
legal live=pass
legal ready=pass
legal deep=pass
```

## Migration Boundary

`legal-service` created private legal tables and seeded default legal documents in `veyviz_legal`. No customer legal acceptance payload migration was required or claimed because this is still pre-onboarding and no customer data was present.

Customer-data migration, rollback rehearsal, and data recovery proof remain unproven unless a future pre-onboarding execution either runs the safe harness against an approved non-customer dataset or records an explicit no-customer-data waiver. The rollback owner for this evidence lane is `Stream B legal data owner`.

## Safety Boundary

- No topology legal code was deleted.
- No topology legal data was deleted.
- No policy-audit behavior was changed.
- No auth bypass was added.
- No tenant shortcut was added.
- No secret values were printed or committed.
- No raw tenant payloads were committed.
- No production readiness claim was made.

## Rollback

```powershell
kubectl rollout undo deployment/legal-service -n veyviz-qa
kubectl rollout undo deployment/topology-service -n veyviz-qa
kubectl rollout undo deployment/api-gateway -n veyviz-qa
```

If service-port rollback is needed, restore `service/legal-service` to the previous HTTP-only port set after rolling back the deployment.

## Audit Criteria

Accept only if legal traffic reaches `legal-service`, private DB use is proven, topology compatibility is preserved, legal health is live `pass/pass/pass`, public legal smoke passes, no secrets are exposed, and `productionReady=false`.
