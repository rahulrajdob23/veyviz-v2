# Mobile V1 Capability Matrix

Authority: `docs/mobile-v1/immutable-backend-reconciliation.md`.

Status: `NO_GO`. Source or local contract evidence is not deployment, live, device-acceptance, or store evidence.

| Capability | Current implementation evidence | Missing acceptance evidence | Release status |
| --- | --- | --- | --- |
| Stitch host/navigation | 47 hash-bound bundled screens and local navigation contracts | Full authenticated/offline/accessibility device matrix | `LOCAL_CONTRACT_PASS`; blocked |
| Native OIDC/PKCE | Native PKCE/SecureStore client plus additive auth route and signed token-response validation | Live Keycloak posture; disabled/revoked/cross-tenant proof; secure-device inspection | `LOCAL_CONTRACT_PASS`; blocked |
| Mobile composition | Disabled-by-default `mobile-experience` source owner exists | One-hop Gateway integration, deployment, load, and two-tenant proof | `SOURCE_PRESENT`; blocked |
| Dashboard/sites/cameras | Bounded mobile DTOs/adapters and focused tests | Credentialed KGF/Pukalakkatt read and denial matrix | `LOCAL_CONTRACT_PASS`; blocked |
| Alerts read/detail/acknowledge | Typed owner commands, permission checks, actor-bound replay behavior | Data-backed audit readback and role/tenant/device UAT | `LOCAL_CONTRACT_PASS`; blocked |
| WHEP live playback | Default-off token/proxy source, HTTPS/query-free/bounded request controls, native adapter contracts | Real Galaxy F22/iOS SD playback, expiry/wrong-camera denial, cleanup | `LOCAL_CONTRACT_PASS`; blocked |
| Recordings playback | Authenticated mobile handoff contracts | Real private playback on Galaxy F22/iOS | `LOCAL_CONTRACT_PASS`; blocked |
| Recording exports | Typed owner lifecycle, private-object worker source, authenticated Gateway byte stream, and native download/share runtime | Live storage/ffmpeg canary, native file/share/watermark proof | `LOCAL_CONTRACT_PASS`; blocked |
| LPR | Bounded/masked client and route contracts | Full two-tenant denial, live decision, and audit proof | `LOCAL_CONTRACT_PASS`; blocked |
| Notifications/devices/push | Client registration/tap contracts and additive route candidates | FCM/APNs fanout, provider secrets, delivery/tap/revoke on Android and iOS | `LOCAL_CONTRACT_PASS`; blocked |
| Offline behavior | Local metadata/cache/fail-closed contracts | Galaxy F22/iOS poor-network acceptance | `LOCAL_CONTRACT_PASS`; blocked |
| Android | Samsung SM-E225F / Android 13 debug APK installed and launched | Credentialed auth/live/export, accessibility, security, performance, production signing | `DEVICE_DEBUG_PASS`; blocked |
| iOS/store | Configuration/source candidates | macOS/Xcode, iPhone, VoiceOver, signed candidates, TestFlight/App Store and Play Console acceptance | `BLOCKED` |
| Canary/rollback | Default-off design and plans | Rendered bootstrap, deployment, observability, allowlisted canary, rollback rehearsal | `BLOCKED` |

## Promotion Rule

Every release-scope row must reach its required local, device, live, security, UAT, performance, canary, rollback, privacy/legal, signing, and store gates in the same controlled window. Any blocked row keeps the decision at `NO_GO`.
