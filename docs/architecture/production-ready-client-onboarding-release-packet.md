# Production-Ready Client Onboarding Release Packet

Canonical architecture gate: `pass`

Working acceptance branch: `codex/post12z-client-onboarding-acceptance`

Release tag: `veyviz-production-ready-preonboarding-20260613`

## Gate

- 12Z: pass
- 12M: pass
- `productionReady=true`
- `productArchitectureReworkFullyComplete=true`
- `productionPromotionApproved=true`

## Runtime State

- Helm release: `veyviz-qa`
- Namespace: `veyviz-qa`
- Helm status: `deployed`
- Helm revision: `94`
- Terraform backend: `gs://veyviz-tfstate-veyviz-qa/preonboarding/premium-cell`
- Terraform plan: no changes, 0 create / 0 update / 0 destroy / 0 replace

## Public Smoke

- `https://app.veyviz.com/en/login`: pass
- `https://app.veyviz.com/keycloak`: pass
- `https://ingest.veyviz.com/ingest-api/api/topology/ai-rule-measurements` without client cert: rejected by the mTLS edge

## UI Acceptance

Post-12Z product UI acceptance passed against `https://app.veyviz.com`.

- Passed: 6
- Skipped: 2
- Failed: 0

Skipped personas were the limited-role tenant A/B accounts because those credentials are not configured in the operator secret source.

## Rollback

```powershell
helm rollback veyviz-qa <previous-revision> -n veyviz-qa
kubectl rollout undo deployment/api-gateway-core -n veyviz-qa
kubectl rollout undo deployment/api-gateway-alerts -n veyviz-qa
kubectl rollout undo deployment/web -n veyviz-qa
kubectl rollout undo deployment/forensics-service -n veyviz-qa
```

## Safety

No secrets, private keys, tokens, cookies, storage states, or raw tenant payloads were printed or committed.
