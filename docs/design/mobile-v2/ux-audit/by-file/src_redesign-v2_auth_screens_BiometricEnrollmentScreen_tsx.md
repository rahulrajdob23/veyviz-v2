# UX findings for src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 1

## [major] The fingerprint offer screen is a fixed centred column with no scroll — it clips at large system font sizes

- area: auth lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx:2, 47-54, 61-90
- what the owner experiences: At Android's larger font settings the three-line body grows and the card outgrows the screen. Because the column is centred and cannot scroll, 'Not now' — and eventually 'Enable fingerprint' — clip off the bottom, leaving the owner on a screen with a question and no visible way to answer it.
- suggested fix: Same shape as the fix for FingerprintUnlockScreen: `<ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: theme.spacing.md, gap: theme.spacing.lg }}>`.

## [major] On the fingerprint offer, the explanation and the two benefits are four indistinguishable grey lines

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx:31-35, 82-89
- what the owner experiences: The owner reads a four-line grey paragraph and cannot see that two of those lines are promises about their security. The reassurance the screen exists to deliver disappears into the copy, and the Enable button looks like a fifth line of it.
- suggested fix: Wrap each benefit in a bordered row with a check icon (`theme.color.healthy`), and move the two buttons outside the card with a `flex: 1` spacer above them so the card is copy and the buttons are actions.

## [major] The one question the enrolment screen asks is only 2pt larger than the body text around it

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx:72-81
- what the owner experiences: On a screen whose entire job is to ask one yes/no question, the question does not look like the headline. It reads as another sentence in the paragraph.
- suggested fix: Use `theme.fontSize.title` (22) on line 75, matching the other full-screen headings in this flow (AccountDiscoveryScreen.tsx:87 and FingerprintUnlockScreen.tsx:118 both use `fontSize.title`).

## [minor] The enrolment screen sets its heading 2px above its body and gives all four body lines one identical style

- area: auth lens: legibility
- where: apps/mobile/src/redesign-v2/auth/screens/BiometricEnrollmentScreen.tsx:31-35, :72-87
- what the owner experiences: The screen that asks permission to use your fingerprint arrives as one block of grey text. The two reasons to say yes look like more of the same sentence, so nothing stands out to read.
- suggested fix: Heading (line 75) → `theme.fontSize.title`. Benefit lines (86-87) → their own style at `theme.fontSize.label` + `theme.fontFamily.medium`, each in a row with the `check` shape from design-system/icons.ts:146 tinted `theme.color.healthy`, so a reason is separable from the paragraph by size, weight and a mark.
