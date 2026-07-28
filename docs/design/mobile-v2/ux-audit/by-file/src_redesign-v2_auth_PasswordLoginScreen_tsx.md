# UX findings for src/redesign-v2/auth/PasswordLoginScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 1

## [major] On the password screen the business name is the headline and the actual instruction is the subhead

- area: auth lens: legibility
- where: apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx:75-84 and :97-105
- what the owner experiences: You land on the screen and the biggest thing on it is the name of the business, not what you are being asked to do. The instruction reads like a caption under a title.
- suggested fix: Swap the two tokens: `fontSize.title` on "Enter your password" (line 100) and `fontSize.section` on `{tenantLabel}` (line 78), and drop `fontWeight.bold` to `fontWeight.semibold` + `fontFamily.semibold` on the workspace line so the two are separable by weight as well as size.

## [minor] On the password screen the business name out-shouts the instruction — the hierarchy is inverted against the design

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx:75-85, 97-106
- what the owner experiences: The largest thing on the screen is a label the owner already chose one tap ago, and the one line telling them what to do now is smaller. At a glance the screen looks like it is about the business rather than about signing in.
- suggested fix: Swap the two: `theme.fontSize.section` on `{tenantLabel}` (:78) and `theme.fontSize.title` on "Enter your password" (:100).
