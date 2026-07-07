# Phase 9H Public API Ingress Routing

## Phase

9H

## Objective

Route public `app.veyviz.com` API traffic to `api-gateway` while preserving web, NextAuth, and Keycloak paths.

## Execution Status

Completed with live mutation in namespace `veyviz-qa`.

`productionReady=false`.

## Live Change

Ingress `app-veyviz-com` was patched to use this path set:

| Path        | Target             |
| ----------- | ------------------ |
| `/keycloak` | `keycloak:8080`    |
| `/auth`     | `keycloak:8080`    |
| `/api/auth` | `web:3000`         |
| `/api`      | `api-gateway:3001` |
| `/`         | `web:3000`         |

The previous path set was:

| Path        | Target          |
| ----------- | --------------- |
| `/keycloak` | `keycloak:8080` |
| `/auth`     | `keycloak:8080` |
| `/`         | `web:3000`      |

## Live Checks

| Check                                       | Result                           |
| ------------------------------------------- | -------------------------------- |
| `https://app.veyviz.com/en/login`           | `200`, web preserved             |
| `https://app.veyviz.com/api/auth/providers` | `200`, NextAuth preserved on web |
| `https://app.veyviz.com/keycloak`           | `303`, Keycloak preserved        |
| `https://app.veyviz.com/api/alert-types`    | `401`, API Gateway problem JSON  |
| API Gateway ingress backend                 | `HEALTHY`                        |

`/api/alert-types` no longer returns the web app HTML 404/redirect path. It reaches API Gateway and returns the expected unauthenticated boundary.

## Safety

No auth bypass, tenant shortcut, secret printing, storage-state commit, DNS change, TLS certificate change, API Gateway source change, auth middleware change, tenant middleware change, or customer onboarding was performed.

## Rollback

If web/auth breaks, revert the ingress to the previous path set recorded above.

Rollback inspection command:

```powershell
kubectl -n veyviz-qa describe ingress app-veyviz-com
```

Rollback action:

```powershell
kubectl -n veyviz-qa patch ingress app-veyviz-com --type=json --patch-file <previous-path-set-json>
```

## Validation

```powershell
node --test tools/architecture/check-phase-9h-public-api-ingress-routing.test.mjs
node tools/architecture/check-phase-9h-public-api-ingress-routing.mjs
pnpm run contracts:check
pnpm run contracts:test
node tools/security/secret-hygiene-check.mjs
git diff --check
git diff --cached --check
```

## Next Step

Run Phase 9G-R authenticated API Gateway RPC soak against `GET /api/alert-types`.
