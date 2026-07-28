# UX findings for src/redesign-v2/auth/AuthNavigator.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] "Switch account" on the lock screen is really an unconfirmed sign-out, sitting 16px under the button the owner reaches for when the fingerprint fails

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/AuthNavigator.tsx:85, apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:192-196
- what the owner experiences: A failed fingerprint puts two look-alike grey buttons under the owner's thumb, 16px apart. One recovers them with a password; the one directly below it wipes their sign-in and their fingerprint with no question asked. The app's own account sheet already treats this as dangerous enough to confirm twice.
- suggested fix: Give "Switch account" the same confirmation step used in RedesignV2App.tsx:224-244, and separate the two buttons — put the recovery action as a full-weight PrimaryButton and demote "Switch account" to a plain text link below a larger gap, as the design does (Veyviz Mobile v2.dc.html:197-199 draws "Use password instead" in primary bold and "Switch account" in muted text2).
