# Phase 8JK-Z App Veyviz Auth Bootstrap

## Executive Verdict

Live mutation was performed only in `veyviz-qa`. The public load balancer, static IP, web route, and real Keycloak route are now present for `app.veyviz.com`, and Keycloak can issue tokens internally for `tenant-a-read-only-user` and `tenant-b-read-only-user`.

`readyFor8J8K8LExecution=false`.

Exact blocker: DNS for `app.veyviz.com` still resolves to `34.100.173.12` instead of reserved IP `8.233.159.30`, and `ManagedCertificate/app-veyviz-com` is still `Provisioning`. Public HTTPS auth on `https://app.veyviz.com` is therefore not valid yet.

DNS_ACTION_REQUIRED:
A app.veyviz.com -> 8.233.159.30

## Live Mutations

- Reserved global static external IPv4 address `app-veyviz-com-ip=8.233.159.30` in project `veyviz-qa`.
- Created `Secret/keycloak-auth-bootstrap-secrets` without committing literal secret values.
- Created `Deployment/keycloak` and `Service/keycloak` using real Keycloak `quay.io/keycloak/keycloak:25.0.6`.
- Created `ManagedCertificate/app-veyviz-com`, `FrontendConfig/app-veyviz-com`, `Ingress/app-veyviz-com`, and `BackendConfig/keycloak`.
- Patched `Deployment/web` runtime env for `NEXTAUTH_URL=https://app.veyviz.com`, `KEYCLOAK_PUBLIC_BASE_URL=https://app.veyviz.com/keycloak`, `AUTH_REDIS_URL`, and QA allowed tenants.
- Created or updated Keycloak realms `qa-tenant-a` and `qa-tenant-b`, `hub-web` clients, read-only roles, and the two requested read-only users through `kcadm.sh`.

## Live Checks

- `kubectl get deploy,svc,ingress -n veyviz-qa -o wide`: captured; `web` and `keycloak` are `1/1`; ingress address is `8.233.159.30`.
- `kubectl -n veyviz-qa rollout status deployment/web --timeout=120s`: passed.
- `kubectl -n veyviz-qa rollout status deployment/keycloak --timeout=120s`: passed.
- `kubectl describe ingress app-veyviz-com -n veyviz-qa`: captured; web and keycloak backends reported healthy.
- `kubectl describe managedcertificate app-veyviz-com -n veyviz-qa`: blocked on `Provisioning`.
- `nslookup app.veyviz.com`: blocked; observed `34.100.173.12`.
- `curl -I` checks with `--resolve`: HTTP reaches the new load balancer and redirects to HTTPS; HTTPS handshake is not ready while the certificate is provisioning.

## 8J/8K/8L Status

8J/8K/8L were not executed. No storage states were generated under `.tmp-phase-8jk-z-auth`, and no cookies or tokens were committed.

Reason: do not fake Phase 8J/8K/8L before DNS and public HTTPS auth work.

## Rollback

```powershell
kubectl -n veyviz-qa delete ingress/app-veyviz-com managedcertificate/app-veyviz-com frontendconfig/app-veyviz-com backendconfig/keycloak
kubectl -n veyviz-qa delete deployment/keycloak service/keycloak secret/keycloak-auth-bootstrap-secrets
kubectl -n veyviz-qa set env deployment/web NEXTAUTH_URL=http://127.0.0.1:18080 NEXT_PUBLIC_APP_URL=http://127.0.0.1:18080 APP_BASE_URL=http://127.0.0.1:18080 KEYCLOAK_PUBLIC_BASE_URL=http://127.0.0.1:18080/keycloak AUTH_REDIS_URL- KEYCLOAK_ALLOWED_TENANTS- NEXT_PUBLIC_ALLOWED_TENANTS-
gcloud compute addresses delete app-veyviz-com-ip --global --project veyviz-qa
```

## Validation Commands

- `node --test tools/architecture/check-phase-8jk-z-app-veyviz-auth-bootstrap.test.mjs`
- `node tools/architecture/check-phase-8jk-z-app-veyviz-auth-bootstrap.mjs`
- `git diff --check`
- `git diff --cached --check`
- `node tools/security/secret-hygiene-check.mjs`
