# Mobile V1 Risk Register

Status: open risks force `NO_GO`.

| ID | Severity | Risk | Current control | Closure evidence |
| --- | --- | --- | --- | --- |
| R1 | Critical | Locally tested mobile BFF/adapters weaken or mis-map canonical authorization/contracts when deployed | No distribution; focused local permission/tenant contracts; additive-scope verifier | Two-tenant live denial, audit, and canonical contract proof |
| R2 | Critical | Local BFF/WHEP/ack/export implementation is mistaken for live or release proof | Capability matrix and explicit evidence classes | Default-off rollout, device/live proof, and same-window release evidence |
| R3 | Critical | Tenant/resource/auth data leaks through WebView, logs, deep links, or media handoffs | Local redaction/path tests only | Proxy, device-storage, denial, and audit assessment |
| R4 | High | Galaxy F22 usability, compatibility, accessibility, and stability beyond debug install/launch remain unknown | Exact APK/device hash, cold-launch, and crash-scan partial evidence | Complete redacted signed-candidate Galaxy F22 evidence bundle |
| R5 | High | iOS behavior, signing, privacy, and store compliance are unknown | Release held | macOS/Xcode/device/TestFlight/App Store evidence |
| R6 | High | Accessibility excludes users or blocks operations | Release held | TalkBack/VoiceOver/font/focus/contrast/input signoff |
| R7 | High | Performance fails at device or tenant volume | Release held | Device metrics and pilot backend load report |
| R8 | High | UAT, canary, and rollback have never been executed | Release held | Signed UAT, monitored canary, rollback rehearsal |
| R9 | High | Historical documents or test counts are mistaken for current proof | Canonical reconciliation supersedes legacy claims | Same-window rerun with exact command/artifact linkage |
| R10 | Critical | Push is treated as evidence-pending even though device/token authority, FCM/APNs fanout, retry, and revoke behavior are not implemented end to end | Push remains disabled and excluded from release claims | Approved implementation, security review, Android/iOS provider proof, denial, retry, tap, and revoke evidence |

No risk is accepted by this documentation change.
