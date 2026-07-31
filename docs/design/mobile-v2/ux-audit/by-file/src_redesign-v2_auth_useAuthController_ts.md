# UX findings for src/redesign-v2/auth/useAuthController.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 1, major 0, minor 0

## [blocker] The tenant slug is printed on the first two screens of the app, as the largest text on one of them

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/useAuthController.ts:265-275 (source), apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:171, apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx:75-85
- what the owner experiences: The very first list the owner ever sees offers them a business called "kgf-studio", and the password screen then shouts that same machine name at them in 22px bold above the box they have to type into. The guard that was added to keep this off Home and More was never applied to the screens that show it first.
- suggested fix: Apply the same guard on the way out of discovery: map each tenant through `humanWorkspaceLabel(tenantId, displayLabel)` before returning, and where it yields null substitute a human stand-in (the email's domain, or "Your business") rather than the slug. Then PasswordLoginScreen and FingerprintUnlockScreen inherit the clean label with no further change.
