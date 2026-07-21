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

## Customer Release Authentication & Direct Grant Exception Decision (2026-07-21)

- **Customer Release Flow:** The canonical authentication mechanism for the customer release is **system-browser OIDC Authorization Code Flow with PKCE S256**. The customer build will use this OIDC PKCE flow exclusively.
- **Legacy Credential Broker:** The direct username/password broker is an **internal-only transitional fallback** that is **default-off** and **explicitly excluded from customer builds**.
- **Exception Context:** This internal-only fallback is restricted to compatibility restoration for internal studios, not for customer release distribution, and is not ASVS L2 compliant.
- **Credential Safety:** Credentials used in the legacy broker must never be persisted, logged, or placed in URLs.
- **Client Security:** Mobile client has no client secret. Keycloak client secrets are held exclusively on the API Gateway by CSI file mounts. The public PKCE client remains direct-grant-disabled.
- **Activation Scope:** Active only under explicit override controls (`mobileApi.nativeCredentialLoginEnabled=true`) and restricted to studio testing scopes (`kgf-studio` and `pukalakkatt-builders`).
- **Emergency Kill Switch:** Set `mobileApi.nativeCredentialLoginEnabled=false` or disable the direct grant confidential Keycloak client.

## AUTH-001 - Release Authentication Architecture

- **Status:** Approved for OIDC PKCE integration. Legacy direct-grant broker is restricted to dev/internal-only builds and is default-off.
- **Flow Definition:** Customer mobile application redirects to system browser for OIDC PKCE login, receiving secure access/refresh tokens. Legacy username/password direct-grant endpoint is stripped/compiled out of the production customer bundle.
- **Proof Required:** Proof of OIDC state/PKCE verification; encrypted secure-storage token persistence; token rotation; local logout token revocation. Dev/internal builds utilizing the direct-grant fallback must prove fail-closed behaviors on tenant mismatch, correct rate-limiting, and activation controls.
- **Conflict Resolution:** The customer release uses OIDC PKCE as the authoritative flow. Direct-grant credential brokering is completely disabled in all standard customer distribution tracks.

## BASELINE-001 Reassessment - Unsupported Mobile Controls (2026-07-21)

- **Context:** Unsupported features on the mobile client (specifically live snapshots, audio toggle, and video export options) need a clear, consistent UX pattern.
- **Options compared:**
  - **Option A (Hide Controls):** Completely hide the UI elements from screens and video surfaces when the underlying capabilities are unsupported.
  - **Option B (Capability Notices):** Retain the UI elements on screen but show a dialog, warning, or toast stating that the feature is not supported in this version.
- **Selected Choice:** **Option A (Hide Controls)**.
- **Rationale:** Hiding unsupported controls provides a premium feel, prevents clutter, avoids customer frustration of dead controls, and is the standard for high-fidelity native apps. Showing capability notices would distract the user with features they cannot use, cluttering the mobile workspace.
- **Implementation:** Set the target state of the affected controls (`LIVE-FULLSCREEN-SNAPSHOT`, `LIVE-FULLSCREEN-AUDIO`, `LIVE-FULLSCREEN-MORE`, `RECORDING-EXPORT`, `RECORDING-DETAIL-EXPORT`, `EVIDENCE-SAVE-SNAPSHOT`, `EVIDENCE-DOWNLOAD-CLIP`, `EXPORT-START`, `EXPORT-SHARE`) to `hidden` in the component contract ledger. The mobile client will conditionally render these UI elements based on the capabilities object returned from the API Gateway.
