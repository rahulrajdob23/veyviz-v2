# Native Login Invalid Scope RCA

## Impact

The Android app could not open the KGF Keycloak login form. The exact Stitch A02 screen accepted taps, but native PKCE returned to the session-expired fallback before credentials were evaluated.

## Root Cause

The native app correctly requested `offline_access` so it could receive a refresh token. The production `hub-mobile` Keycloak client did not have the realm's `offline_access` client scope assigned as optional. Keycloak therefore returned `invalid_scope` before showing the login form.

The bootstrap representation described client scopes only at client creation. Its update path deliberately removed scope arrays and never reconciled assignments for an existing client, so later Helm upgrades could not repair the drift.

## Contributing Factors

- The installed development bundle initially lacked the public Expo OIDC variables, which hid the live Keycloak error behind a local validation failure.
- Mobile authentication errors were mapped to exact fallback screens without a safe development-only diagnostic.
- A direct authorization check covered `openid`, but no live preflight checked the required `offline_access` scope.

## Repair

- Assign `offline_access` as an optional scope for `hub-mobile` in both production and UAT bootstrap representations.
- Reconcile optional client scopes for existing clients through Keycloak's admin API.
- Align the native default scopes with the public mobile auth contract: `openid profile email offline_access`.
- Emit only the safe auth error code and description in development logs. Tokens, authorization codes, verifiers, passwords, and cookies remain excluded.

## Recurrence Prevention

- Helm contract tests require the mobile optional scope and existing-client reconciliation path.
- Mobile contracts require the exact PKCE scope set and system-browser S256 flow.
- Release UAT must prove browser login, callback, refresh, logout, and tenant denial on the signed candidate for every supported tenant/role row.

## Verification

- `pnpm --filter @veyviz/mobile test`
- `node --test tools/deploy/helm-runtime-chart.test.mjs`
- `pnpm exec helm lint deploy/helm/veyviz-hub`
- Live authorization preflight must stop returning `invalid_scope` for `hub-mobile` with `offline_access` before credentialed UAT resumes.
