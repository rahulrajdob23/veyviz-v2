# Phase 9I Public OIDC API Audience Alignment

## Phase

9I

## Objective

Align public Keycloak tokens from `app.veyviz.com/keycloak` with API Gateway OIDC validation for the `veyviz-api` audience.

## Execution Status

Completed with live mutation in namespace `veyviz-qa`.

`productionReady=false`.

## Live Changes

Keycloak `hub-web` tokens now include the API audience:

| Realm         | Client    | Mapper                | Audience     |
| ------------- | --------- | --------------------- | ------------ |
| `qa-tenant-a` | `hub-web` | `veyviz-api-audience` | `veyviz-api` |
| `qa-tenant-b` | `hub-web` | `veyviz-api-audience` | `veyviz-api` |

API Gateway was rolled out with public issuer validation and internal JWKS lookup:

| Setting                    | Value                                                                            |
| -------------------------- | -------------------------------------------------------------------------------- |
| `KEYCLOAK_ISSUER`          | `https://app.veyviz.com/keycloak/realms/qa-tenant-a`                             |
| `KEYCLOAK_JWKS_URL`        | `http://keycloak:8080/keycloak/realms/qa-tenant-a/protocol/openid-connect/certs` |
| `KEYCLOAK_BASE_URL`        | `http://keycloak:8080/keycloak`                                                  |
| `KEYCLOAK_CLIENT_ID_API`   | `veyviz-api`                                                                     |
| `KEYCLOAK_ALLOWED_TENANTS` | `qa-tenant-a,qa-tenant-b`                                                        |
| `TOPOLOGY_HOST`            | `topology-service`                                                               |
| `TOPOLOGY_PORT`            | `7001`                                                                           |

`TOPOLOGY_HOST` and `TOPOLOGY_PORT` were set explicitly because the Kubernetes-generated service environment exposed `TOPOLOGY_SERVICE_PORT` as a non-numeric TCP URL. That caused revocation checks to fail after OIDC validation.

## Live Checks

| Check                                 | Result                  |
| ------------------------------------- | ----------------------- |
| Tenant A OIDC discovery               | issuer reachable        |
| Tenant B OIDC discovery               | issuer reachable        |
| Tenant A token audience               | includes `veyviz-api`   |
| Tenant B token audience               | includes `veyviz-api`   |
| Tenant A `GET /api/alert-types`       | typed API Gateway `428` |
| Tenant B `GET /api/alert-types`       | typed API Gateway `428` |
| OIDC mismatch after change            | false                   |
| Revocation check failure after change | false                   |

The authenticated `GET /api/alert-types` request no longer fails with the previous OIDC/JWKS/audience `401`. It now reaches API Gateway as an authenticated request and is stopped by the legal-acceptance precondition with typed problem JSON.

## Safety

No auth bypass, tenant shortcut, source auth weakening, storage-state commit, token/cookie print, secret value print, public URL change, DNS change, TLS change, or production readiness claim was performed.

## Rollback

Rollback API Gateway:

```powershell
kubectl rollout undo deployment/api-gateway -n veyviz-qa
kubectl rollout status deployment/api-gateway -n veyviz-qa --timeout=300s
```

If the Keycloak audience mapper must be reverted, remove the recorded mapper ids through `kcadm.sh` from the Keycloak pod. Do not print admin credentials.

## Validation

```powershell
node --test tools/architecture/check-phase-9i-public-oidc-api-audience-alignment.test.mjs
node tools/architecture/check-phase-9i-public-oidc-api-audience-alignment.mjs
pnpm --filter @veyviz/api-gateway run build
pnpm run contracts:check
pnpm run contracts:test
pnpm run contracts:guardrails
node tools/security/secret-hygiene-check.mjs
node tools/security/docker-build-context-check.mjs
git diff --check
git diff --cached --check
```

## Next Step

Run Phase 9G-R2 and Phase 11G-R2. They should now classify any remaining failures as legal-precondition or authorization issues, not OIDC mismatch.
