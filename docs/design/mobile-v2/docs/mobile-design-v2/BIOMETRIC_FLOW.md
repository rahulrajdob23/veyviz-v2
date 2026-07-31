# Veyviz Mobile v2 — Biometric Login & Unlock Flow

Fingerprint is an **optional local secure unlock**, not a replacement for server authentication.
Password is never stored. Fingerprint data never leaves the device. Uses
`expo-local-authentication` + `expo-secure-store`; Android strong biometric where available.

## First-run authentication

1. **Account discovery** — user enters username/email → discover available business workspaces.
2. **Password login** — password + show/hide → server authenticates.
3. **Fingerprint enrollment prompt** (only if hardware present + enrolled):
   > Use fingerprint next time? Unlock Veyviz faster on this device. Your password is not stored.
   > Actions: **Enable fingerprint** / **Not now**. On enable, store only the protected session
   > authority needed for later unlock.

## Returning unlock (lock screen)

Shows account name, selected business/property, fingerprint icon, `Unlock Veyviz`,
`Use password instead`, `Switch account`, and a subtle security note. On launch the system
biometric prompt appears automatically when enabled; manual retry allowed; success plays a
check animation then enters the app.

## Password fallback appears after

cancellation · lockout · missing enrollment · failure. If biometric enrollment changed and the
protected key is unreadable → require username/password login again.

## Settings

`Fingerprint unlock  On/Off` · `Require unlock after  Immediately / 1 min / 5 min / 15 min`.
Turning fingerprint **off** requires biometric confirmation or password re-auth.

## Edge cases (all designed)

no hardware · not enrolled · lockout · user cancel · enrollment changed · device passcode
fallback · session expired · logout · account switch · device offline.

## Feature-definition contract — Access & biometric group

| Feature                      | Screen / component           | UX inputs                   | UX outputs                                   | Constraints              | Edge cases                                       | Visibility                     | Success criterion                                   |
| ---------------------------- | ---------------------------- | --------------------------- | -------------------------------------------- | ------------------------ | ------------------------------------------------ | ------------------------------ | --------------------------------------------------- |
| Secure bootstrap             | Splash                       | stored session, network     | route to Unlock / Discovery / offline notice | no login flash           | loading·offline·expired·signed-out·authenticated | Always                         | Correct destination with no false login flash       |
| Account discovery            | AccountDiscovery             | email text                  | discovered workspaces → continue to password | 44px targets, thumb zone | empty·invalid·not-found·offline·error            | Always                         | User continues with the right workspace in one step |
| Password login               | PasswordLogin                | password, show/hide, submit | authenticated → enrollment; or clear error   | no metrics/promo clutter | wrong pw·locked·offline·expired                  | Always                         | Signs in confidently; errors are human              |
| Fingerprint enrollment       | BiometricPromptCard          | choice Enable/Not now       | stores session authority or skips            | never store password     | no hardware·not enrolled                         | Visible when capability exists | User understands it's optional & password-safe      |
| Fingerprint unlock           | FingerprintUnlock            | system biometric result     | success check → app; or fallback             | password never stored    | cancel·lockout·changed·offline                   | Visible when enabled           | Unlocks in one touch, always has a way in           |
| Password fallback            | FingerprintUnlock (fallback) | password                    | authenticated → app                          | reachable one-handed     | after cancel/lockout/failure                     | Visible after biometric fails  | User is never locked out of their own portfolio     |
| Account / workspace switcher | AccountSwitcher (sheet)      | tap account/add/sign-out    | active workspace set / sign out              | human names only         | single·multiple accounts                         | Always                         | Switches scope without confusion or IDs             |
