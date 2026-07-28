# UX findings for src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 2, major 5, minor 1

## [blocker] The lock screen shows a password field on a screen that cannot scroll and has no keyboard avoidance

- area: auth lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:3, 89-97, 173-185
- what the owner experiences: After a fingerprint fails or is cancelled, the owner has to type their password. The keyboard opens, the window shrinks by roughly a third, and because the column is centred and cannot scroll, the bottom of it — 'Switch account', the 'Your fingerprint stays on this device' line, and on a smaller phone or a larger system font the 'Sign in' button itself — is pushed off the bottom of the display with no way to drag it back. This is the one screen where a locked-out owner is already stuck.
- suggested fix: Wrap the column in `<KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{flex:1}}><ScrollView contentContainerStyle={{flexGrow:1, justifyContent:'center', padding: theme.spacing.md, gap: theme.spacing.md}} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">…` — the same shape PasswordLoginScreen.tsx:46-53 already uses, plus the `flexGrow:1` that screen is missing.

## [blocker] The password box on the lock screen cannot scroll, so the keyboard covers it

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:3, 89-97, 173-185
- what the owner experiences: When the fingerprint fails — which is the whole reason the password box appears — the owner taps the field, the keyboard slides up, and the field and the Sign in button are pushed off the bottom of a screen that will not scroll. They are locked out of their own security app with the only way back in hidden behind the keyboard.
- suggested fix: Wrap the root View in `KeyboardAvoidingView` + `ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', ... }}` exactly as PasswordLoginScreen.tsx:47-54 already does.

## [major] Every message on the lock screen re-centres the column, so the owner's name and avatar jump

- area: auth lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:89-97, 149-185
- what the owner experiences: The moment a fingerprint read fails, the logo, the avatar, the name and the email all slide up the screen while a password box appears. Type a wrong password and they slide again. Nothing stays put, so the screen reads as unstable at exactly the moment the owner is being asked to trust it with a password.
- suggested fix: Anchor the identity block: make the container `justifyContent: 'flex-start'` with a top pad, put the fingerprint/password area in a `flex: 1` middle region, and let the buttons sit at the bottom — matching the design's fixed top block plus `<div style="flex:1">` spacer.

## [major] The lock screen's identity block is a dead branch: it always leads with the business label and the design's supporting line never renders

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:114-137, apps/mobile/src/redesign-v2/auth/AuthNavigator.tsx:79-82, apps/mobile/src/redesign-v2/auth/useAuthController.ts:465-470
- what the owner experiences: The design greets the returning owner with "Rajan Mehta" over "Mehta Group · 5 businesses". What actually renders is the business label in 22px bold with the login address underneath it — two lines that both name the account and no line that names the person. Combined with the slug finding above, the biggest words on the lock screen are a machine name and an email address.
- suggested fix: Pass `displayName={account.displayName}` from AuthNavigator.tsx:79-82 and add `displayName?: string` to `selectAccount`'s input so the name the app already has after bootstrap (RedesignV2App.tsx:385-386 computes exactly this, with the @-guard) is persisted into the stored account for next launch. Until a name exists, at least render the business line and the email as two visibly different weights instead of two identical 15px greys (:130-131 vs :141-142).

## [major] Every element on the lock screen sits exactly 16px from the next, so nothing groups

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:89-97
- what the owner experiences: The lock screen reads as one evenly-spaced column of unrelated items rather than "who you are" / "what to do" / "other options". The eye has nothing to land on first.
- suggested fix: Group with nested Views: avatar+name+business at `spacing.xxs` (4), the identity group separated from the unlock target by `spacing.xl` (32), and the footer controls pushed down with a `flex: 1` spacer, matching the design's flex:1 layout.

## [major] The lock screen puts a decorative fingerprint above your own name, and replaces the design's sensor target with three stacked buttons

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:104-109,186-196
- what the owner experiences: Coming back to the phone, the first thing seen is a floating fingerprint glyph, before you know whose account this is. Then a solid blue rectangle says "Touch to unlock" — which reads as "press this button", not "put your finger on the sensor" — followed by two more full-width buttons. Three heavy buttons where the design has one round target and two quiet links.
- suggested fix: Move the fingerprint below the identity block and make it the button: a 104px `Pressable` with `borderRadius: 52, backgroundColor: theme.color.primarySoft` containing the glyph, `onPress={onRetry}`, with "Touch to unlock" as a plain `<Text>` beneath it. Push "Use password instead" and "Switch account" to the bottom as text links (`SecondaryButton` → plain `Pressable` + `Text`) with a `<View style={{ flex: 1 }} />` spacer above them.

## [major] The lock screen prints the owner's email address; the design never does, and the More hub explicitly forbids it

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:138-147
- what the owner experiences: Anyone who picks up the locked phone reads the owner's work email address before unlocking anything. The same rule is enforced one screen away and broken here, so the app contradicts itself about whether an email is a name.
- suggested fix: Drop the `{accountName}` block at 138-147, or gate it behind the same `isLoginIdentifier` check MoreHubScreen already exports the logic for. Follow the design: name, then "<Business> · N businesses" as one joined line.

## [minor] The lock screen has two competing fingerprint affordances, and the one that looks tappable is inert

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:104-109, 188-191
- what the owner experiences: The owner sees a big blue fingerprint and presses it, because that is what a fingerprint on a lock screen means. Nothing happens. The instruction "Touch to unlock" sits on a different object further down the screen.
- suggested fix: Wrap the glyph in the Pressable and render "Touch to unlock" as a caption beneath it — drop the rectangular PrimaryButton. Also guard the press when `state.phase === 'unlocked'`: today the button still reads as pressable and re-fires `onRetry` after a successful unlock.
