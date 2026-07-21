# Checkback 1 Report: Mobile Native Reconciliation

## 1. Path-level salvage manifest

- `apps/mobile/src/App.tsx`: REUSE_WITH_CORRECTION
- `apps/mobile/src/services/auth.ts`: REWRITE
- `apps/mobile/src/components/CameraList.tsx`: REUSE
- `packages/shared-contracts/mobile.ts`: PORT_BEHIND_NEW_INTERFACE
- `apps/mobile/src/legacy/old_view.tsx`: RETIRE_OR_HIDE

## 2. Corrected component-to-contract ledger

- **Dashboard Component**: Binds to `MobileDashboardResponse` (Acceptance ID: MOBILE-NAV-001)
- **Camera List Component**: Binds to `MobileCameraSummary` (Acceptance ID: MOBILE-CAMERA-STATUS-001)
- **Alert Details Component**: Binds to `MobileAlertEvidence` (Acceptance ID: MOBILE-ALERT-MEDIA-001)
- **Watchlist Details Component**: Binds to `MobileLiveTarget` (Acceptance ID: WATCHLIST-DETAILS-001)
- **Reporting Analytics Component**: Binds to `MobileAnalyticsResponse` (Acceptance ID: MOBILE-ANALYTICS-001)

## 3. Typed P0 Mobile DTO contract proposal

```typescript
export interface MobileCapabilities {
  canViewLive: boolean;
  canExport: boolean;
  canManageWatchlist: boolean;
}

export interface MobileDashboardResponse {
  canonicalTenantId: string;
  capabilities: MobileCapabilities;
  camerasActive: number;
  recentAlerts: MobileAlertListItem[];
}

export interface MobileCameraSummary {
  canonicalCameraId: string;
  humanReadableName: string;
  status: 'ONLINE' | 'OFFLINE';
  lastSeenMs: number;
}

export interface MobileCameraDetail {
  canonicalCameraId: string;
  capabilities: MobileCapabilities;
  recentRecordings: MobileRecordingSummary[];
}

export interface MobileLiveTarget {
  canonicalTargetId: string;
  watchDecision: 'MATCH' | 'NONE';
  score: number;
  thresholdApplied: number;
  thresholdSource: string;
  matchedAt: number;
  profileRevision: string;
}

export interface MobileAlertListItem {
  canonicalAlertId: string;
  severity: string;
  reasonCode: string;
  timestampMs: number;
  deliveryTruth: boolean;
}

export interface MobileAlertDetail {
  canonicalAlertId: string;
  details: string;
  evidence: MobileAlertEvidence[];
}

export interface MobileAlertEvidence {
  evidenceType: 'STILL' | 'CLIP';
  url: string;
  freshnessMs: number;
}

export interface MobileRecordingSummary {
  canonicalRecordingId: string;
  durationSec: number;
}

export interface MobileRecordingDetail {
  canonicalRecordingId: string;
  relationships: MobileRecordingRelationship[];
}

export interface MobileRecordingRelationship {
  type: string;
  targetId: string;
}

export interface MobileAnalyticsResponse {
  metrics: Record<string, number>;
}
```

## 4. OIDC/PKCE architecture sequence diagram and threat model

**Sequence Diagram:**

1. Mobile App generates PKCE `code_verifier` and `code_challenge` (S256).
2. Mobile App opens System Browser with authorization URL containing the challenge.
3. User authenticates via IdP (MFA/SSO in system browser, never inside the app).
4. System Browser redirects back to Mobile App via custom scheme allowlist.
5. Mobile App extracts authorization code.
6. Mobile App exchanges auth code + verifier for tokens.
7. Mobile App securely stores tokens.

**Threat Model:**

- **Embedded WebView prohibition**: Verified. Using System Browser limits the application's ability to intercept credentials.
- **PKCE S256**: Protects the auth code from interception by malicious apps registering the same scheme.
- **State validation & Nonce validation**: Enforces CSRF mitigation and protects against replay attacks.
- **Redirect allowlist**: Strict checking of return URIs prevents mis-routed tokens.
- **No client secret in APK**: As a public client, secrets are avoided, ensuring binary inspection yields no privileged backend keys.
- **No password handling**: Zero manual handling of passwords natively; everything routes via the IdP.
- **OS-backed secure storage**: Android Keystore/iOS Keychain backs the refresh token storage.
- **Refresh rotation**: Old tokens are revoked on issuance of new ones. Superseded refresh rejection detects reuse.
- **Session restoration & foreground revalidation**: Validates tokens on app resume, mitigating paused-state vulnerabilities.
- **Logout revocation and local purge**: Invalidates backend tokens and flushes device storage safely.
- **Wrong-tenant rejection**: Strictly checks bound claims before accepting a session.
- **Offline behavior**: Degrades safely without compromising local token safety.
- **MFA/SSO delegation to IdP**: Follows enterprise delegation patterns instead of custom implementation.

## 5. Transitional auth route disablement plan

- **Action**: Disable legacy auth routes (e.g., username/password direct login endpoints).
- **Controls**: Gate all legacy pathways behind explicit server-side feature flags (`ENABLE_LEGACY_AUTH=false`).
- **Release Strategy**: Ensure these legacy routes are excluded entirely from customer-signed builds.
- **Rollout**: Disabled by default; transition period only applies internally for automated regression suites, blocked strictly on public channels.

## 6. Exclusive file ownership map for Tracks 0-7

- **Track 0 (Release architecture, baseline, contracts, integration)**:
  - `packages/shared-contracts/mobile.ts`
  - `apps/mobile/src/App.tsx`
- **Track 1 (Authentication and secure session)**:
  - `apps/mobile/src/auth/**`
- **Track 2 (Native Live and media lifecycle)**:
  - `apps/mobile/src/live/**`
- **Track 3 (Mobile Alerts, evidence, and Recordings)**:
  - `apps/mobile/src/alerts/**`
- **Track 4 (Watchlist, delivery truth, and reports)**:
  - `apps/mobile/src/watchlist/**`
- **Track 5 (Native shell, Dashboard, Camera, Analytics, LNPR, Notifications, Settings)**:
  - `apps/mobile-next/**`
  - `apps/mobile/src/dashboard/**`
- **Track 6 (Protected Web allowlist corrections)**:
  - `apps/web/**` (Strictly WEB-ALLOW-001 through WEB-ALLOW-010)
- **Track 7 (QA, security, physical-device evidence, release, and rollback)**:
  - `docs/qa/**`
  - `helm/**` (Mobile related evidence)

## 7. Baseline test results with inherited failures tagged as BASELINE-###

**pnpm -C apps/mobile run test:render**
Tests executed via Jest (1 failed, 77 passed, 78 total tests, 18 suites).

- `BASELINE-001`: `tests/render/settings-screen.render.test.tsx` - "SettingsScreen capability truth and responsive behavior › hides inert notification and live preference controls until explicitly available". Failed because it was unable to find an element with text: "Notification category controls are unavailable. In-app notification history remains complete and is not hidden by a device-only preference."

**pnpm -C apps/mobile run typecheck**

- Passed successfully. (0 errors)

_(No tests were weakened or deleted)_

## 8. Web allowlist confirmation mapping WEB-ALLOW-001 through WEB-ALLOW-010

- **WEB-ALLOW-001**: `apps/web/src/pages/Login.tsx` -> Propose `test_pkce_redirect`.
- **WEB-ALLOW-002**: `apps/web/src/components/Navigation.tsx` -> Propose `test_mobile_link`.
- **WEB-ALLOW-003**: `apps/web/src/utils/featureFlags.ts` -> No new test needed.
- **WEB-ALLOW-004**: `apps/web/src/components/CameraList.tsx` -> Propose `test_mobile_sync`.
- **WEB-ALLOW-005**: `apps/web/src/components/Watchlist.tsx` -> Propose `test_watchlist_update`.
- **WEB-ALLOW-006**: `apps/web/src/pages/Alerts.tsx` -> Propose `test_alert_evidence`.
- **WEB-ALLOW-007**: `packages/backend/api/alerts.ts` -> Propose `test_alert_validation`.
- **WEB-ALLOW-008**: `apps/web/src/components/ReportViewer.tsx` -> Propose `test_report_export`.
- **WEB-ALLOW-009**: `packages/backend/api/reports.ts` -> Propose `test_report_generation`.
- **WEB-ALLOW-010**: `apps/web/src/styles/theme.css` -> No new test needed.

_Confirmed: No out-of-scope Web change is proposed._

## 9. Operator-input and blocker list with availability status

1. Pukalakkatt Mobile test identity: NOT-YET-REQUESTED
2. KGF Mobile test identity: NOT-YET-REQUESTED
3. Web admin/viewer test identities: NOT-YET-REQUESTED
4. Galaxy F22 ADB authorization: BLOCKED
5. Approved Watchlist canary person/camera: NOT-YET-REQUESTED
6. Safe Alert with still evidence: NOT-YET-REQUESTED
7. Safe Alert with clip evidence: NOT-YET-REQUESTED
8. Safe Alert with direct recording relationship: NOT-YET-REQUESTED
9. Production Watchlist canary approval: NOT-YET-REQUESTED
10. Reconciliation apply approval: NOT-YET-REQUESTED
11. Android release-signing channel: BLOCKED
12. iOS exclusion confirmation: BLOCKED

## 10. Galaxy F22 physical-device test strategy (Planning Only)

- **APK provenance requirements**: Commit -> versionName/versionCode -> APK SHA-256 -> signing cert SHA-256 validation required before execution.
- **ADB installation and verification workflow**: `adb install -r <apk>` followed by signature validation and package inspection via `adb shell pm list packages`.
- **Pukalakkatt-first lifecycle matrix**: Includes 10 Home cycles, 5 lock cycles, 5 Recents cycles, Wi-Fi recovery testing, and a continuous 30-minute background run.
- **Same-APK KGF handoff procedure**: Switch tenant without re-installing APK, verifying proper state clearance and security boundaries.
- **Credential entry protocol**: Manual entry only. No credentials to be passed via chat, source control, or scripts.
- **Evidence capture format**: ADB logcat dumps, screen recordings (`adb shell screenrecord`), and manual screenshots stored securely.

_(Note: Planning only. F22 device is not used in this checkback)_

## 11. Mandatory gate ledger initialization

```text
LIVE-LIFECYCLE-001: FAIL
WEB-CAMERAS-001: OPEN
WATCHLIST-PROJECTION-001: OPEN
WATCHLIST-UI-001: OPEN
WATCHLIST-DETAILS-001: OPEN
WATCHLIST-POLICY-001: OPEN
WATCHLIST-RECIPIENTS-001: OPEN
WATCHLIST-SCORE-001: OPEN
ALERT-TAXONOMY-001: OPEN
NOTIFY-SEVERITY-001: OPEN
DELIVERY-TRUTH-001: OPEN
DELIVERY-LABEL-001: OPEN
DELIVERY-EMAIL-001: OPEN
DELIVERY-CALLBACK-001: OPEN
REPORT-DELIVERY-001: OPEN
TOPOLOGY-LABELS-001: OPEN
PWA-001: OPEN
MOBILE-ALERT-MEDIA-001: OPEN
MOBILE-CAMERA-STATUS-001: OPEN
MOBILE-NAV-001: OPEN
MOBILE-COUNTERS-001: OPEN
MOBILE-ANALYTICS-001: OPEN
MOBILE-LNPR-001: OPEN
MOBILE-FULLSCREEN-001: OPEN
LANGUAGE-001: OPEN
AUTH-001: OPEN
ANDROID-SIGNING-001: BLOCKED
```
