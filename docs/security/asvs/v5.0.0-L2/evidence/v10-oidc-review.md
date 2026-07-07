# V10 OAuth and OIDC Review

This review records concrete repository evidence for OWASP ASVS v5 L2 Chapter V10 controls in the Veyviz Hub stack.

## Runtime model

- Browser login and RP session orchestration: `apps/web/pages/api/auth/[...nextauth].ts`
- BFF token forwarding boundary: `apps/web/app/web-api/[...path]/route.ts`
- Resource server verification and authorization context extraction: `services/api-gateway/src/auth/oidc.guard.ts`
- Permission enforcement from token/binding claims: `services/api-gateway/src/auth/permissions.guard.ts`
- IdP and client configuration baseline: `keycloak/realm-demo.json`

## Control-oriented conclusions

Closed in this review cycle:

- V10.2.2: N/A for multi-authorization-server mix-up in this deployment model (single enterprise IdP deployment pattern).
- V10.3.2: PASS; resource server authorization decisions are derived from verified token claims and bound permission resolution.
- V10.4.3: PASS; authorization code lifespan is explicitly configured to 60 seconds.
- V10.4.2: PASS; a repository proof script captures an authorization code from the live Keycloak authorization flow and demonstrates that the first token exchange succeeds while the second exchange is rejected with `invalid_grant`.
- V10.4.6: PASS; client flow requires PKCE + state + nonce and browser direct-password grant is disabled for `hub-web`.
- V10.4.9: PASS; authorized-user token/session revocation is available through Keycloak account-console UI paths that are exposed via edge `/keycloak*` routing, with refresh-token rotation enabled in realm policy and no reference-token issuance in this stack.
- V10.5.4: PASS; RP callback rejects fresh authentication when ID token audience does not include the configured client ID.
- V10.7.1: N/A for third-party delegated-consent semantics in current first-party enterprise deployment.
- V10.7.2: N/A for same reason as V10.7.1.
- V10.7.3: N/A for same reason as V10.7.1.

Still open after this review:

- No remaining V10 FAIL controls in current review scope.

## Executable checks run

Executed on 2026-03-24:

```bash
pnpm --filter @veyviz/api-gateway test -- auth/oidc.guard.spec.ts security/jwt-assertion-verifier.service.spec.ts
pnpm --filter @veyviz/web test -- pages/api/auth/nextauth.spec.ts lib/auth/session-store.spec.ts
node tools/security/asvs/v10-auth-code-reuse-proof.mjs --json
```

Observed result:

- `api-gateway`: 2 suites passed, 13 tests passed.
- `web`: 2 suites passed, 5 tests passed.
- `v10-auth-code-reuse-proof`: first token exchange `200`, second exchange `400 invalid_grant`.

## Primary evidence references

- `apps/web/pages/api/auth/[...nextauth].ts`
- `services/api-gateway/src/auth/oidc.guard.ts`
- `services/api-gateway/src/auth/permissions.guard.ts`
- `services/api-gateway/src/security/jwt-assertion-verifier.service.ts`
- `services/api-gateway/src/security/jwt-assertion-verifier.service.spec.ts`
- `services/api-gateway/src/auth/oidc.guard.spec.ts`
- `services/api-gateway/src/api/iam/iam.service.spec.ts`
- `tools/security/asvs/v10-auth-code-reuse-proof.mjs`
- `docs/security/asvs/v5.0.0-L2/evidence/v10-auth-code-reuse-proof.json`
- `keycloak/realm-demo.json`
- `docker/caddy/Caddyfile`
- `docs/oidc-keycloak.md`
