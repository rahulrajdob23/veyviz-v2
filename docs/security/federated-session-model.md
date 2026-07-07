# Federated Session Model

## Identity systems in scope

- Identity Provider: Keycloak realm configuration in `keycloak/realm-demo.json`
- Relying Party session layer: NextAuth in `apps/web/pages/api/auth/[...nextauth].ts`
- Server-side token/session handle store: Redis-backed session handles in `apps/web/lib/auth/session-store.ts`
- Resource-server validation: API gateway OIDC verification in `services/api-gateway/src/auth/oidc.guard.ts`

## Authentication pathways in scope

- Human browser sessions: OIDC authorization-code login through `hub-web`.
- Service sessions: confidential service-account clients (non-browser, machine identities).
- No baseline default users are embedded in realm export (`users: []`), preventing implicit default account access paths in the checked-in IdP baseline.

## Session lifetime baseline

- Keycloak access token lifespan: `900` seconds
- Keycloak SSO session idle timeout: `28800` seconds (8 hours)
- Keycloak SSO session max lifespan: `43200` seconds (12 hours)
- Keycloak client session idle timeout: `28800` seconds
- Keycloak client session max lifespan: `43200` seconds
- NextAuth RP session max age: `8 hours`
- NextAuth RP session reissue interval: `5 minutes`
- Redis session-handle TTL: minimum 8-hour default, extended to cover token expiry + 5-minute buffer

## Session issuance and rotation

- RP session handles are generated from `randomBytes(32)` and stored as opaque references.
- On fresh authentication, the RP rotates to a new session handle and deletes the previous handle.
- Sign-out deletes the current RP session handle.

## Current termination behavior

Implemented today:

- Logout and expiration prevent reuse of invalidated RP session handles.
- API requests with revoked `sid`/`jti` are denied.
- Realtime websocket sessions are closed when revocation events match session `sid` or `jti`.
- IAM admin controls can enumerate user sessions and trigger both user-level and realm-wide Keycloak logout operations.

Not implemented today (open controls):

- Automatic termination of all active sessions when a user account is disabled/deleted.
- Automatic "terminate all other sessions" after password/MFA factor change.
- End-user self-service list-and-terminate for active sessions with explicit re-authentication.

## Concurrent session behavior

- No hard cap on parallel sessions is enforced in this release.
- Current policy is explicit documentation plus revocation controls, not parallel-session quotas.

## User interaction requirement

- Production session creation is initiated by explicit user action on the sign-in flow.
- Browser session creation is not performed silently without user interaction.

## Evidence checks

Run from repo root:

```bash
pnpm --filter @veyviz/web test -- pages/api/auth/nextauth.spec.ts lib/auth/session-store.spec.ts
pnpm --filter @veyviz/api-gateway test -- auth/oidc.guard.spec.ts
```

Expected: all suites pass; session rotation and token/revocation guard behavior remain enforced.
