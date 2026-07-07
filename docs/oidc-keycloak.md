# OIDC + Keycloak Multi-Tenancy Security Baseline

## Stage 1: Web login + tenant resolution

- Login page at `/login` resolves tenant and redirects to Keycloak for interactive sign-in.
- Tenant is resolved automatically, stored in cookie `vv_tenant`, and used to resolve the Keycloak realm.
- The browser does not post passwords to the app; credentials are entered only on the Keycloak-hosted login page.
- NextAuth route builds issuer as `{KEYCLOAK_BASE_URL}/realms/{tenant}`.
- Middleware enforces authentication for all routes except `/login`, `/api/auth`, and `/reports/template` (headless reporting).

## Stage 2: API JWT validation + tenant scoping

- API Gateway validates Keycloak JWTs via JWKS and enforces issuer, audience, and algorithm constraints.
- Tenant is derived from trusted claims/issuer and authorization decisions are enforced in backend guards.
- Browser-to-API calls use `/web-api/*`; the BFF injects bearer tokens server-side.

## Stage 3: Admin-only enforcement

- IAM and high-risk routes require both role and permission checks.

## Authentication controls (ASVS V6 evidence)

### Password policy

`keycloak/realm-demo.json` now defines explicit password controls:

- `length(15)` minimum length.
- `maxLength(128)` allowing passwords of at least 64 characters.
- `notUsername(undefined)` to block username-based weak credentials.
- No uppercase/lowercase/number/special-character composition requirements are configured.

### Context-specific password words

The password policy documentation includes project-specific weak terms that must not be used as standalone or dominant password content:

- Organization and product words: `veyviz`, `hub`, `hub-dashboard`
- Tenant/demo environment words: `demo`, `localtest`, `local`
- Privileged role words: `admin`, `security-officer`, `viewer`

These terms are tracked as a denylist baseline for identity-policy governance in this release.

### Brute-force and anti-automation

`keycloak/realm-demo.json` now defines realm-level anti-automation controls:

- `bruteForceProtected: true`
- `failureFactor: 10`
- `quickLoginCheckMilliSeconds: 1000`
- `minimumQuickLoginWaitSeconds: 60`
- `waitIncrementSeconds: 60`
- `maxFailureWaitSeconds: 900`
- `maxDeltaTimeSeconds: 43200`
- `permanentLockout: false` (prevents malicious permanent lockout abuse)

### MFA/TOTP policy

`keycloak/realm-demo.json` enforces TOTP configuration and explicit TOTP policy:

- Required action `CONFIGURE_TOTP` is enabled and default.
- `otpPolicyType: totp`
- `otpPolicyDigits: 6` (minimum entropy target met for code length)
- `otpPolicyPeriod: 30` seconds
- `otpPolicyLookAheadWindow: 1`
- `otpPolicyCodeReusable: false` in the deployed realm

Runtime proof:

- `node tools/security/asvs/v6-totp-replay-proof.mjs --json` creates a temporary OTP-backed user, performs one successful password plus TOTP grant through `hub-e2e`, and proves the same TOTP code is rejected on replay with `invalid_grant` in the same 30-second time window.

### Authentication pathways and strength consistency

Documented pathways:

- Human interactive sign-in: Authorization Code flow through `hub-web` with `pkce`, `state`, and `nonce`.
- Machine-to-machine service authentication: confidential service-account clients (`ai-service`, `hub-bridge`) using client credentials.
- Local/demo seeded-user bootstrap path: disabled in baseline realm export (`users: []`) and controlled via explicit bootstrap flags outside production defaults.

Strength consistency decisions:

- Browser-facing password grants are disabled (`directAccessGrantsEnabled: false`) for `hub-web`.
- Local helper client `hub-e2e` also has direct grants disabled in checked-in baseline to avoid weaker alternate pathways in standard deployment configuration.
- MFA onboarding is mandatory via default `CONFIGURE_TOTP` required action.

### Default account posture

- No default realm users are shipped in the checked-in realm export (`users: []`).
- Any demo users are considered environment bootstrap artifacts and are outside production baseline; they require explicit operator opt-in and external secret injection.

## OAuth/OIDC controls (ASVS V10 evidence)

- NextAuth Keycloak provider requires `pkce`, `state`, and `nonce`.
- `hub-web` is configured as confidential (`publicClient: false`, `client-secret` auth).
- `hub-web` has direct access grants disabled.
- Refresh token rotation is enabled (`revokeRefreshToken: true`).
- Authorization code lifetime is explicit and short (`accessCodeLifespan: 60` seconds).
- Repository proof script `tools/security/asvs/v10-auth-code-reuse-proof.mjs` captures a fresh authorization code before RP callback handling, exchanges it successfully once, and proves the same code is rejected on second use with `invalid_grant`.
- RP callback logic enforces explicit ID token audience matching against configured client ID before accepting fresh authentication.

### Authorization server UI revocation paths (V10.4.9 evidence)

- Edge routing exposes Keycloak AS UI paths through `handle /keycloak*` reverse proxy forwarding.
- Account-console entrypoint for realm users is available at `/keycloak/realms/{tenant}/account`.
- Account-console security pages provide active-session and authorized-application management flows used for user-driven revocation.
- This deployment does not issue reference access tokens; access tokens are self-contained JWTs. The reference-token clause is therefore not applicable in this stack, while refresh-token revocation is handled through account-console session/application revocation and realm refresh-token rotation (`revokeRefreshToken: true`).

Auditor verification procedure:

1. Authenticate as a standard realm user and open `/keycloak/realms/{tenant}/account`.
2. In account-console `Signing in`, review active sessions/devices and trigger global sign-out for active sessions.
3. In account-console `Applications`, revoke the `hub-web` grant/session entry.
4. Capture the account-console action result and the resulting failed token reuse/refresh response as evidence artifacts for ASVS V10.4.9 review.

## Machine-to-machine access (AI service)

Use a confidential client + service account for `/api/alerts`.

- Client ID: `ai-service`
- Client type: `OpenID Connect`
- Client authentication: ON
- Service accounts: ON
- Standard flow / Direct access grants: OFF

## Executable evidence checks

Run these from repo root:

```bash
pnpm --filter @veyviz/api-gateway test -- auth/oidc.guard.spec.ts security/jwt-assertion-verifier.service.spec.ts
pnpm --filter @veyviz/web test -- pages/api/auth/nextauth.spec.ts lib/auth/session-store.spec.ts
```

Expected: all listed test suites pass.

## Scope and known boundaries

- This product uses a single enterprise IdP pattern (Keycloak realms under one deployment), not user-consent-driven third-party delegated authorization flows.
- Controls requiring breached-password feeds, cryptographic proof of OTP one-time storage semantics, and lost-factor identity-proofing remain separate tracked gaps until dedicated implementation evidence is added.
- V7.5.2 remains open in this repository because explicit step-up re-authentication proof for end-user session list-and-terminate is not yet captured as executable runtime evidence.

### V6/V7 boundary notes for manual evidence

- Password capture, credential reset UX, and MFA seed/secret lifecycle are handled by Keycloak-hosted identity screens and server-side IdP internals, not by repository-owned password-processing code paths.
- This repository owns relying-party session handling and admin session-control endpoints; those are evidenced in `apps/web` and `services/api-gateway`.
- Remaining open controls in this release are tracked where runtime evidence or explicit implementation is still missing (for example end-user re-authenticated session management).
