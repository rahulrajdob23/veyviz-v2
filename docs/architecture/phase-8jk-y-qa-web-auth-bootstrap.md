# Phase 8JK-Y QA Web Auth Bootstrap

## Status

Partially bootstrapped. `readyFor8J8K8LExecution=false`.

The QA web target is now available as an internal-only `ClusterIP` service in `veyviz-qa`, backed by a pushed `apps/web/Dockerfile` image. Auth execution remains blocked because there is no real Keycloak Deployment/Service/admin path in `veyviz-qa`, and tenant A/B read-only principals do not exist.

## Live Mutations

- Built and pushed `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/web:phase-8jk-y-98f10e3395b8-20260609102451`.
- Deployed `Deployment/web` in namespace `veyviz-qa`.
- Deployed `Service/web` in namespace `veyviz-qa` with `type: ClusterIP`.
- Created or updated the QA-only Kubernetes secret resource `web-auth-bootstrap-secrets` without printing values.

No public ingress, DNS, TLS, API Gateway/auth middleware, tenant middleware, auth bypass, production customer data, or business fixture data was changed.

## Web Evidence

| Field | Value |
| --- | --- |
| Project | `veyviz-qa` |
| Cluster | `veyviz-qa-gke-asia-south1` |
| Namespace | `veyviz-qa` |
| Web image digest | `sha256:c0b5212bc52f2be7264f9917ad30df39f795fe35db44a3acb7972eed84420b07` |
| Web Deployment | `Available=True` |
| Web Service | `ClusterIP` |
| Port-forward login check | `http://127.0.0.1:18080/en/login` returned `200` |
| NextAuth providers | `keycloak` observed |

## Auth Blocker

The NextAuth provider endpoint advertises Keycloak, but sign-in redirects back with `error=keycloak`.

`kubectl -n veyviz-qa get svc keycloak` returned `NotFound`.

GCP Secret Manager was checked with `gcloud` in project `veyviz-qa` using active account `quadbridgeltd@gmail.com`.

- Matching secret metadata included `veyviz-qa-keycloak-admin-bootstrap`.
- Listing versions for `veyviz-qa-keycloak-admin-bootstrap` returned no rows.
- Accessing `latest` was observed to fail with `NOT_FOUND` because the secret has no version.
- No secret payload was printed.
- Keycloak admin password is unavailable from GCP secrets.

The repo has a production Keycloak manifest, but it requires Cloud SQL, runtime secrets, service account wiring, and secret delivery that are absent from `veyviz-qa`. The local-smoke Keycloak patch is a fake HTTP responder, not a real IdP suitable for tenant A/B users. Therefore no Keycloak realm, user, password, client, or session was created.

## Storage States

No Playwright storage-state files were generated or committed.

Target directory reserved for a future valid run: `.tmp-phase-8jk-y-auth`.

## Execution Decision

Do not run Phase 8J, 8K, or 8L yet. The web shell is reachable, but authenticated tenant A/B execution is not valid until a real QA auth provider and read-only principals exist.

## Rollback

Narrow QA rollback:

```text
kubectl --context gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 -n veyviz-qa delete deployment/web service/web secret/web-auth-bootstrap-secrets
```

The pushed image can remain in Artifact Registry as immutable evidence, or be removed later by a QA registry cleanup task.

## Validation Commands

- `node --test tools/architecture/check-phase-8jk-y-qa-web-auth-bootstrap.test.mjs`
- `node tools/architecture/check-phase-8jk-y-qa-web-auth-bootstrap.mjs`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `pnpm run contracts:guardrails`
- `node tools/security/secret-hygiene-check.mjs`
- `node tools/security/docker-build-context-check.mjs`
- `git diff --check`
- `git diff --cached --check`
