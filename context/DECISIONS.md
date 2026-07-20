# Decisions

## Current Defaults

- Root `AGENTS.md` is the canonical shared rules file consumed by Codex.
- `AGENTS.human.md` is the human-edited source of truth for stable shared guidance.
- `CLAUDE.md` and `GEMINI.md` stay thin wrappers that import `AGENTS.md`.
- Changing task state lives in `context/`, not in `AGENTS.md`.

## V1 Handoff Scope

- The initial handoff pack is intentionally minimal:
  - `context/PROJECT.md`
  - `context/CURRENT_TASK.md`
  - `context/RUNBOOK.md`
  - `context/DECISIONS.md`
- `PLANS.md`, `SESSION.json`, and helper handoff shell scripts are out of scope for v1.

## Caveman Decisions

- Caveman stays external to the repo for compression.
- The repo commits Caveman session hooks and repo-local Codex auto-start config.
- Caveman auto-start is part of the default repo behavior and can make Codex responses more terse.
- On Windows, this may still require manual `$caveman` activation because Caveman documents Codex hooks as currently disabled there.

## Deployment Defaults To Preserve

- Active greenfield production project: `veyviz-product`
- Production cluster: `veyviz-product-gke-asia-south1`
- Production namespace: `veyviz-product`
- `vevyiz-tenants` is the previous environment and is not a rollout target for
  the current greenfield deployment.
- Production mutations use Cloud Build, Terraform, and Helm only.
- Docker Compose and the historical GCP VM profile are local/legacy mirrors, not production authority.
- `surveillance-demo-490508` and `veyviz-phase-3` are not approved production targets.

## Transitional Native Authentication Decision (2026-07-18)

- Product owner explicitly selected browser-free in-app username/password authentication now and parked passkeys/MFA/ASVS-L2 attestation as a future task.
- This is a bounded compatibility restoration, not a claim that password grant is the long-term target or that the product is currently ASVS L2 compliant.
- Credentials may exist only in the native input state and the single TLS request to API Gateway. They must never be persisted, logged, placed in URLs, sent through ADB/shell automation, or exposed to WebView/browser code.
- The phone is not an OAuth confidential client. Only API Gateway holds the dedicated Keycloak client secret through a CSI file mount. The existing public `hub-mobile` PKCE client remains secretless and direct-grant-disabled.
- The native broker is default-off, tenant-allowlisted, rate-limited across independent dimensions, audited without account/password data, and token-bound to the expected issuer, tenant, audience, client, algorithm, session, device, and principal.
- Production activation is limited to `kgf-studio` and `pukalakkatt-builders` and must be staged: infrastructure/secret with both controls off, Keycloak client on while Gateway stays off, then Gateway on only after client proof.
- Immediate kill switch: `mobileApi.nativeCredentialLoginEnabled=false`. Secondary shutdown: `mobileApi.nativeCredentialClientEnabled=false` to disable direct grants on the confidential client.
- Product Security owns the follow-on replacement and review. Target review date: 2026-10-31, or sooner if Keycloak removes/deprecates the required capability or the threat model changes.
- Exit criteria for retiring this exception:
  - passkey authentication works fully in-app on supported Android and iOS releases;
  - MFA enrollment, recovery, step-up, and account lifecycle controls are proven;
  - credential broker endpoints and direct grants are disabled and removed;
  - logout/revocation and device-bound session tests pass;
  - the ASVS L2 matrix is independently evidenced with no exception concealed as a pass.

## AUTH-001 - Transitional Native Credential Release Architecture

- **Status:** conditionally approved for stabilization; release remains `NOT_READY` until the controls below are proven.
- **Decision owner basis:** the Product Owner decision dated 2026-07-18 explicitly selected browser-free in-app username/password authentication and parked passkeys/MFA/ASVS-L2 attestation. This is one architecture, not simultaneous compliance with system-browser OIDC Authorization Code + PKCE.
- **Boundary:** Native submits credentials once over TLS to the allowlisted API Gateway broker. Native is a public client and holds no client secret. Only API Gateway may hold the dedicated Keycloak confidential-client secret through its CSI-mounted file. Credentials must not be persisted, logged, placed in URLs, passed through ADB/shell, or exposed to WebView/browser code.
- **Release proof required:** tenant binding; approved MFA behavior or an explicit Security-owned release rejection/limitation; encrypted OS-backed token storage; refresh-token rotation and replay rejection; session restoration; logout revocation and local purge; denied/offline/wrong-tenant fail-closed behavior; no embedded secret; audited tenant allowlist and rate limits; immediate kill-switch proof.
- **Conflict resolution:** the earlier system-browser PKCE directive is not claimed as the active stabilization flow. If Identity/Security rejects this bounded exception or any required control fails, authentication becomes a P0 rework and the verdict remains `NOT_READY`.
- **Expiration:** Product Security review by 2026-10-31 or sooner on threat-model/Keycloak change. Long-term exit is in-app passkeys plus proven MFA and removal of the credential broker/direct grant.
