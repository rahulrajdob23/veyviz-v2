# UX audit — auth

Confirmed findings only. Each survived an adversarial verifier that was told to refute it.
Severity counts: blocker 3, major 13, minor 7

## [blocker] The lock screen shows a password field on a screen that cannot scroll and has no keyboard avoidance

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:3, 89-97, 173-185
- what the owner experiences: After a fingerprint fails or is cancelled, the owner has to type their password. The keyboard opens, the window shrinks by roughly a third, and because the column is centred and cannot scroll, the bottom of it — 'Switch account', the 'Your fingerprint stays on this device' line, and on a smaller phone or a larger system font the 'Sign in' button itself — is pushed off the bottom of the display with no way to drag it back. This is the one screen where a locked-out owner is already stuck.
- fix: Wrap the column in `<KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{flex:1}}><ScrollView contentContainerStyle={{flexGrow:1, justifyContent:'center', padding: theme.spacing.md, gap: theme.spacing.md}} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">…` — the same shape PasswordLoginScreen.tsx:46-53 already uses, plus the `flexGrow:1` that screen is missing.

## [blocker] The tenant slug is printed on the first two screens of the app, as the largest text on one of them

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/useAuthController.ts:265-275 (source), apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:171, apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx:75-85
- what the owner experiences: The very first list the owner ever sees offers them a business called "kgf-studio", and the password screen then shouts that same machine name at them in 22px bold above the box they have to type into. The guard that was added to keep this off Home and More was never applied to the screens that show it first.
- fix: Apply the same guard on the way out of discovery: map each tenant through `humanWorkspaceLabel(tenantId, displayLabel)` before returning, and where it yields null substitute a human stand-in (the email's domain, or "Your business") rather than the slug. Then PasswordLoginScreen and FingerprintUnlockScreen inherit the clean label with no further change.

## [blocker] The password box on the lock screen cannot scroll, so the keyboard covers it

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:3, 89-97, 173-185
- what the owner experiences: When the fingerprint fails — which is the whole reason the password box appears — the owner taps the field, the keyboard slides up, and the field and the Sign in button are pushed off the bottom of a screen that will not scroll. They are locked out of their own security app with the only way back in hidden behind the keyboard.
- fix: Wrap the root View in `KeyboardAvoidingView` + `ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', ... }}` exactly as PasswordLoginScreen.tsx:47-54 already does.

## [major] Every message on the lock screen re-centres the column, so the owner's name and avatar jump

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:89-97, 149-185
- what the owner experiences: The moment a fingerprint read fails, the logo, the avatar, the name and the email all slide up the screen while a password box appears. Type a wrong password and they slide again. Nothing stays put, so the screen reads as unstable at exactly the moment the owner is being asked to trust it with a password.
- fix: Anchor the identity block: make the container `justifyContent: 'flex-start'` with a top pad, put the fingerprint/password area in a `flex: 1` middle region, and let the buttons sit at the bottom — matching the design's fixed top block plus `<div style="flex:1">` spacer.

## [major] Found businesses render below the Continue button, behind a keyboard that is never dismissed

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:42-62, 114-122, 136
- what the owner experiences: Owner types their email, taps Continue, and the keyboard stays up. The businesses that were just found appear _underneath_ the button they pressed, in the strip the keyboard is covering. At a glance nothing happened — the screen looks identical except for content they cannot see.
- fix: Call `Keyboard.dismiss()` at the top of `discover()`, and move the results block (lines 124-174) to sit directly under the TextField at line 112, above the Continue button, as the design has it.

## [major] The fingerprint offer screen is a fixed centred column with no scroll — it clips at large system font sizes

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx:2, 47-54, 61-90
- what the owner experiences: At Android's larger font settings the three-line body grows and the card outgrows the screen. Because the column is centred and cannot scroll, 'Not now' — and eventually 'Enable fingerprint' — clip off the bottom, leaving the owner on a screen with a question and no visible way to answer it.
- fix: Same shape as the fix for FingerprintUnlockScreen: `<ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: theme.spacing.md, gap: theme.spacing.lg }}>`.

## [major] The disabled Continue / Sign in label sits at ~2.25:1 — and that is the resting state of both sign-in screens

- lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/PrimaryButton.tsx:38 (entered from AccountDiscoveryScreen.tsx:116 and PasswordLoginScreen.tsx:148)
- what the owner experiences: On the very first screen, the button you are working toward is a pale smear. Outdoors you cannot read what it says, so you cannot tell whether it is "Continue" you are aiming for or something else.
- fix: Stop using group opacity for the disabled state. In PrimaryButton.tsx:31-51, when `inert` is true set `backgroundColor: theme.color.surface2` and the label `color: theme.color.text3` — a pair tokens.contract.test.mjs already asserts at ≥4.5:1 — and keep `opacity` only for the pressed state.

## [major] On the password screen the business name is the headline and the actual instruction is the subhead

- lens: legibility
- where: apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx:75-84 and :97-105
- what the owner experiences: You land on the screen and the biggest thing on it is the name of the business, not what you are being asked to do. The instruction reads like a caption under a title.
- fix: Swap the two tokens: `fontSize.title` on "Enter your password" (line 100) and `fontSize.section` on `{tenantLabel}` (line 78), and drop `fontWeight.bold` to `fontWeight.semibold` + `fontFamily.semibold` on the workspace line so the two are separable by weight as well as size.

## [major] "Switch account" on the lock screen is really an unconfirmed sign-out, sitting 16px under the button the owner reaches for when the fingerprint fails

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/AuthNavigator.tsx:85, apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:192-196
- what the owner experiences: A failed fingerprint puts two look-alike grey buttons under the owner's thumb, 16px apart. One recovers them with a password; the one directly below it wipes their sign-in and their fingerprint with no question asked. The app's own account sheet already treats this as dangerous enough to confirm twice.
- fix: Give "Switch account" the same confirmation step used in RedesignV2App.tsx:224-244, and separate the two buttons — put the recovery action as a full-weight PrimaryButton and demote "Switch account" to a plain text link below a larger gap, as the design does (Veyviz Mobile v2.dc.html:197-199 draws "Use password instead" in primary bold and "Switch account" in muted text2).

## [major] A failed lookup blames the owner's email address even when the phone simply could not reach the server

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:20, 45-60
- what the owner experiences: On a weak connection the owner is told their email address is wrong. They retype it, try a different address, and conclude their account is gone — when in fact the phone never reached the server. The screen offers no retry either; the only way forward is to guess at the address again.
- fix: Render `result.message` when the failure carries one, and keep DISCOVERY_FAILURE only for the `ok` response that returns zero usable tenants (:56-60). Add a "Try again" action beside the message so the dead end has an exit that is not "retype your email".

## [major] The lock screen's identity block is a dead branch: it always leads with the business label and the design's supporting line never renders

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:114-137, apps/mobile/src/redesign-v2/auth/AuthNavigator.tsx:79-82, apps/mobile/src/redesign-v2/auth/useAuthController.ts:465-470
- what the owner experiences: The design greets the returning owner with "Rajan Mehta" over "Mehta Group · 5 businesses". What actually renders is the business label in 22px bold with the login address underneath it — two lines that both name the account and no line that names the person. Combined with the slug finding above, the biggest words on the lock screen are a machine name and an email address.
- fix: Pass `displayName={account.displayName}` from AuthNavigator.tsx:79-82 and add `displayName?: string` to `selectAccount`'s input so the name the app already has after bootstrap (RedesignV2App.tsx:385-386 computes exactly this, with the @-guard) is persisted into the stored account for next launch. Until a name exists, at least render the business line and the email as two visibly different weights instead of two identical 15px greys (:130-131 vs :141-142).

## [major] Every element on the lock screen sits exactly 16px from the next, so nothing groups

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:89-97
- what the owner experiences: The lock screen reads as one evenly-spaced column of unrelated items rather than "who you are" / "what to do" / "other options". The eye has nothing to land on first.
- fix: Group with nested Views: avatar+name+business at `spacing.xxs` (4), the identity group separated from the unlock target by `spacing.xl` (32), and the footer controls pushed down with a `flex: 1` spacer, matching the design's flex:1 layout.

## [major] In the account switcher you cannot see which business you are currently in

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:112-138
- what the owner experiences: Three businesses stack up as one grey wall of avatar-plus-name lines, and the owner has to hunt to the right edge of the screen for a small tick to answer the sheet's own question — which one am I in? On a security app, opening the wrong business is a real mistake.
- fix: Give every row `borderRadius: theme.radius.lg`, `borderWidth: 1.5`, `padding: theme.spacing.sm`, and switch `backgroundColor`/`borderColor` to `primarySoft`/`primary` for the active tenant. Add a `gap` between rows so each is a separate card.

## [major] In the switcher, "Add another account" reads as a fourth business and red "Sign out" sits 12px below it with no confirmation

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142-192
- what the owner experiences: Four rows that look the same: three businesses, then a fourth that is actually an action. Twelve pixels below that, a red word that ends the session and deletes the fingerprint setup, with nothing asked. The same app confirms this twice elsewhere; here it does not.
- fix: Move "Add another account" out of the ScrollView and render it as a full-width `surface2` button, then separate "Sign out" with `spacing.lg` and route it through the same confirmation state used in RedesignV2App.tsx:224-244.

## [major] On the fingerprint offer, the explanation and the two benefits are four indistinguishable grey lines

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx:31-35, 82-89
- what the owner experiences: The owner reads a four-line grey paragraph and cannot see that two of those lines are promises about their security. The reassurance the screen exists to deliver disappears into the copy, and the Enable button looks like a fifth line of it.
- fix: Wrap each benefit in a bordered row with a check icon (`theme.color.healthy`), and move the two buttons outside the card with a `flex: 1` spacer above them so the card is copy and the buttons are actions.

## [major] The one question the enrolment screen asks is only 2pt larger than the body text around it

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx:72-81
- what the owner experiences: On a screen whose entire job is to ask one yes/no question, the question does not look like the headline. It reads as another sentence in the paragraph.
- fix: Use `theme.fontSize.title` (22) on line 75, matching the other full-screen headings in this flow (AccountDiscoveryScreen.tsx:87 and FingerprintUnlockScreen.tsx:118 both use `fontSize.title`).

## [minor] The sign-in screen's bottom spacer is dead code — a `flex: 1` child inside a ScrollView with no flexGrow

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:69-71, 176
- what the owner experiences: The design pins the primary action and the reassurance line to the bottom of the screen, in the thumb zone. In the build they float wherever the content happens to end — on a tall phone the whole sign-in form clusters in the top half and 'Protected by end-to-end encryption' sits marooned mid-screen with a lot of empty space under it.
- fix: Add `flexGrow: 1` to both `contentContainerStyle` objects (AccountDiscoveryScreen.tsx:70 and PasswordLoginScreen.tsx:51). The existing spacer at line 176 then does its job; add an equivalent one above the Sign in button in PasswordLoginScreen.

## [minor] Reduce-motion is wired at the root and read by nothing; both sheets hard-code a slide animation

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/state/ReduceMotionContext.tsx:30; apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:74; apps/mobile/src/redesign-v2/RedesignV2App.tsx:138
- what the owner experiences: An owner who has turned off animations in their phone's accessibility settings still gets the sheet sliding up the screen. The provider is in place and the test passes, but the setting has no effect anywhere in the app.
- fix: In both sheets: `const reduceMotion = useReduceMotion();` then `animationType={reduceMotion ? 'none' : 'slide'}`.

## [minor] The enrolment screen sets its heading 2px above its body and gives all four body lines one identical style

- lens: legibility
- where: apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx:31-35, :72-87
- what the owner experiences: The screen that asks permission to use your fingerprint arrives as one block of grey text. The two reasons to say yes look like more of the same sentence, so nothing stands out to read.
- fix: Heading (line 75) → `theme.fontSize.title`. Benefit lines (86-87) → their own style at `theme.fontSize.label` + `theme.fontFamily.medium`, each in a row with the `check` shape from design-system/icons.ts:146 tinted `theme.color.healthy`, so a reason is separable from the paragraph by size, weight and a mark.

## [minor] Three lines in the account sheet carry a token size but no fontFamily, so they render in Roboto beside Inter

- lens: legibility
- where: apps/mobile/src/redesign-v2/RedesignV2App.tsx:178, :188, :226
- what the owner experiences: Open the account sheet and the name is in one typeface while the business under it, the 'Switch business' label and the sign-out warning are in another. It looks like two apps stitched together at the moment you are deciding whether to sign out.
- fix: Add `fontFamily: theme.fontFamily.regular` to lines 178 and 226, and `fontFamily: theme.fontFamily.semibold` to line 188 (it is a group label, not body). Then extend tools/checkV2Tokens.mjs to fail any style object that sets `fontSize:` without a sibling `fontFamily:`, so this class of defect cannot come back.

## [minor] The workspace switcher's only explanatory line has no fontFamily and is set two sizes above the design

- lens: legibility
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:101-103
- what the owner experiences: The sentence that explains why each business needs its own login is drawn in a different typeface from the heading right above it, and it is large enough to compete with the list of businesses underneath instead of supporting it.
- fix: `style={{ color: theme.color.text2, fontSize: theme.fontSize.label, fontFamily: theme.fontFamily.medium, lineHeight: theme.lineHeight.label }}`.

## [minor] On the password screen the business name out-shouts the instruction — the hierarchy is inverted against the design

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx:75-85, 97-106
- what the owner experiences: The largest thing on the screen is a label the owner already chose one tap ago, and the one line telling them what to do now is smaller. At a glance the screen looks like it is about the business rather than about signing in.
- fix: Swap the two: `theme.fontSize.section` on `{tenantLabel}` (:78) and `theme.fontSize.title` on "Enter your password" (:100).

## [minor] The lock screen has two competing fingerprint affordances, and the one that looks tappable is inert

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:104-109, 188-191
- what the owner experiences: The owner sees a big blue fingerprint and presses it, because that is what a fingerprint on a lock screen means. Nothing happens. The instruction "Touch to unlock" sits on a different object further down the screen.
- fix: Wrap the glyph in the Pressable and render "Touch to unlock" as a caption beneath it — drop the rectangular PrimaryButton. Also guard the press when `state.phase === 'unlocked'`: today the button still reads as pressable and re-fires `onRetry` after a successful unlock.
