# Phase 12H Policy Audit Service Extraction

## phase

Phase 12H policy-audit owner boundary.

## objective

Create the `policy-audit-service` source package, private DB ownership, private runtime deployment, and topology traffic switch for the platform private DB execution track.

## result

Policy Audit service source package created.

Policy Audit owner boundary created.

Policy Audit TCP handlers implemented for native and compatibility commands.

Policy Audit Postgres persistence scaffold implemented.

Topology `PolicyAuditService` now has a switch adapter. When `POLICY_AUDIT_TRAFFIC_SWITCHED=true`, existing topology audit methods forward to `policy-audit-service`; when the flag is absent, existing topology Mongo persistence remains the rollback-safe path.

Policy Audit private DB target defined as `veyviz_policy_audit`.

Policy Audit app user target defined as `veyviz_policy_audit_app`.

Policy Audit private DB and least-privilege user were created.

Policy Audit service is deployed as private ClusterIP.

Topology policy-audit traffic is switched to `policy-audit-service`.

Policy Audit health is pass/pass/pass.

Synthetic topology audit write/list smoke passed.

Native policy-audit commands are documented:

- `policy-audit.record`
- `policy-audit.list`
- `policy-audit.list-by-action`
- `policy-audit.list-by-actions`

Topology IAM audit compatibility commands are preserved:

- `iam.audit.record`
- `iam.audit.list`

Hash-chain audit ownership is documented for `entryHash`, `prevHash`, `expiresAt`, and `writeSource`.

## current blocker

This phase no longer blocks on policy-audit private DB, deployment, or topology traffic switch.

Historical policy-audit data migration was not required in this pre-onboarding phase because no active client/customer policy-audit payload was present for migration. Production readiness is still blocked by other architecture tracks.

`productionReady=false`.

## safety

Live mutation was limited to namespace `veyviz-qa`, GCP Secret Manager metadata/value writes for policy-audit DB references, private Cloud SQL database/user/grants, private ClusterIP deployment/service, and topology-service rollout.

No auth bypass was added.

No tenant shortcut was added.

No secret values were printed or committed.

No raw tenant payloads were committed.

## rollback

Rollback commands:

- `kubectl -n veyviz-qa rollout undo deployment/topology-service`
- `kubectl -n veyviz-qa rollout undo deployment/policy-audit-service`
- `kubectl -n veyviz-qa delete service/policy-audit-service deployment/policy-audit-service --ignore-not-found`
- `kubectl -n veyviz-qa delete secret policy-audit-private-db --ignore-not-found`
- `gcloud sql users delete veyviz_policy_audit_app --instance veyviz-qa-legal-postgres --project veyviz-qa`
- `gcloud sql databases delete veyviz_policy_audit --instance veyviz-qa-legal-postgres --project veyviz-qa`

## audit criteria

Approve this phase only if the `@veyviz/policy-audit` package builds and tests, the artifact records private DB/user creation, private ClusterIP deployment, pass/pass/pass health, topology traffic switch, synthetic topology audit smoke, topology compatibility preservation, production readiness remains false, and the checker rejects stale or unsafe evidence.
