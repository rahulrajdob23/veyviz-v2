# Phase 8JK-Z-R DNS/TLS E2E Execution

## Executive Verdict

8JK-Z-R is partially complete. DNS and TLS are converged on public resolvers, public HTTPS web and Keycloak are reachable, tenant A/B storage states were generated locally, 8J passed, 8K passed, and 8L executed but failed before the 300-second soak completed.

productionReady=false

DNS_ACTION_REQUIRED:
A app.veyviz.com -> 8.233.159.30

The DNS action is now satisfied on public resolvers `8.8.8.8` and `1.1.1.1`. The local ISP resolver observed during the run still returned stale `34.100.173.12`, so any workstation using that resolver may need cache/provider convergence before direct local DNS checks agree.

## Checks

| Check | Result |
| --- | --- |
| `nslookup app.veyviz.com 8.8.8.8` | passed: `8.233.159.30` |
| `nslookup app.veyviz.com 1.1.1.1` | passed: `8.233.159.30` |
| local default `nslookup app.veyviz.com` | warning: stale `34.100.173.12` |
| `kubectl -n veyviz-qa get ingress app-veyviz-com -o wide` | captured: address `8.233.159.30` |
| `kubectl -n veyviz-qa describe managedcertificate app-veyviz-com` | passed: `Active`, domain `Active` |
| `kubectl -n veyviz-qa rollout status deployment/web --timeout=300s` | passed |
| `kubectl -n veyviz-qa rollout status deployment/keycloak --timeout=300s` | passed |
| `curl -I https://app.veyviz.com/en/login` | passed: HTTP 200 |
| `curl https://app.veyviz.com/api/auth/providers` | passed: Keycloak provider returned |
| `curl -I https://app.veyviz.com/keycloak` | passed: HTTP 303 to `/keycloak/` |
| `curl https://app.veyviz.com/keycloak/realms/qa-tenant-a/.well-known/openid-configuration` | passed |

## Storage States

Tenant A and tenant B read-only Playwright storage states were generated under `.tmp-phase-8jk-z-auth`.

No storage-state files were committed. No cookies, tokens, credentials, secret values, or raw tenant payloads were committed.

## 8J/8K/8L Execution

8J and 8K passed; 8L executed and failed.

| Suite | Result | Summary |
| --- | --- | --- |
| 8J product-wide non-mutating E2E readiness | pass | 14 passed |
| 8K tenant-negative/auth regression | pass | 14 passed |
| 8L load/soak baseline | fail | Chromium closed during the soak loop before the 300-second baseline completed |

The 8L retry used lower bounded concurrency and failed the same way during browser context creation/closure. This records a real load/soak execution failure, not an auth blocker.

## What Was Not Changed

- No auth bypass was added.
- Auth was not disabled.
- No tenant middleware shortcut was added.
- No business DB fixture seeding was performed.
- No customer onboarding was performed.
- No production readiness claim was made.

## Required Remediation

Fix or harden the 8L load/soak harness and rerun the 300-second non-mutating baseline against `https://app.veyviz.com`. Public DNS/TLS/auth no longer block 8J and 8K.

## Rollback

No new live mutation was performed in this retry phase. Rollback remains the 8JK-Z bootstrap rollback if the public bootstrap must be removed:

```powershell
kubectl -n veyviz-qa delete ingress/app-veyviz-com managedcertificate/app-veyviz-com frontendconfig/app-veyviz-com backendconfig/keycloak --ignore-not-found
kubectl -n veyviz-qa delete deployment/keycloak service/keycloak secret/keycloak-auth-bootstrap-secrets --ignore-not-found
kubectl -n veyviz-qa set env deployment/web NEXTAUTH_URL=http://127.0.0.1:18080 NEXT_PUBLIC_APP_URL=http://127.0.0.1:18080 APP_BASE_URL=http://127.0.0.1:18080 KEYCLOAK_PUBLIC_BASE_URL=http://127.0.0.1:18080/keycloak AUTH_REDIS_URL- KEYCLOAK_ALLOWED_TENANTS- NEXT_PUBLIC_ALLOWED_TENANTS-
gcloud compute addresses delete app-veyviz-com-ip --global --project veyviz-qa
```

Operator handles DNS records.

## Audit Criteria

This phase is acceptable only if it records DNS/TLS honestly, records 8J/8K/8L execution truthfully, keeps `productionReady=false`, and does not commit secrets or storage states.
