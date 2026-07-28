# UX findings for src/redesign-v2/auth/AccountDiscoveryScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 2

## [major] Found businesses render below the Continue button, behind a keyboard that is never dismissed

- area: auth lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:42-62, 114-122, 136
- what the owner experiences: Owner types their email, taps Continue, and the keyboard stays up. The businesses that were just found appear _underneath_ the button they pressed, in the strip the keyboard is covering. At a glance nothing happened — the screen looks identical except for content they cannot see.
- suggested fix: Call `Keyboard.dismiss()` at the top of `discover()`, and move the results block (lines 124-174) to sit directly under the TextField at line 112, above the Continue button, as the design has it.

## [major] A failed lookup blames the owner's email address even when the phone simply could not reach the server

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:20, 45-60
- what the owner experiences: On a weak connection the owner is told their email address is wrong. They retype it, try a different address, and conclude their account is gone — when in fact the phone never reached the server. The screen offers no retry either; the only way forward is to guess at the address again.
- suggested fix: Render `result.message` when the failure carries one, and keep DISCOVERY_FAILURE only for the `ok` response that returns zero usable tenants (:56-60). Add a "Try again" action beside the message so the dead end has an exit that is not "retype your email".

## [major] "Tenant" is printed on screen in three places

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:132
- what the owner experiences: The first screen of the app tells the owner to enter their email to find their "businesses", and then reports back how many "tenants" it found. Tenant is a multi-tenancy engineering word. The rendered design says "workspaces"; the app's own voice everywhere else says "businesses".
- suggested fix: AccountDiscoveryScreen.tsx:132 → `"${n} business${n === 1 ? '' : 'es'} found for this login"`. WorkspaceSwitcherSheet.tsx:99 → "Switch business"; :102 → "Each business has its own login." Pick one word and use it on both screens.

## [minor] The sign-in screen's bottom spacer is dead code — a `flex: 1` child inside a ScrollView with no flexGrow

- area: auth lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:69-71, 176
- what the owner experiences: The design pins the primary action and the reassurance line to the bottom of the screen, in the thumb zone. In the build they float wherever the content happens to end — on a tall phone the whole sign-in form clusters in the top half and 'Protected by end-to-end encryption' sits marooned mid-screen with a lot of empty space under it.
- suggested fix: Add `flexGrow: 1` to both `contentContainerStyle` objects (AccountDiscoveryScreen.tsx:70 and PasswordLoginScreen.tsx:51). The existing spacer at line 176 then does its job; add an equivalent one above the Sign in button in PasswordLoginScreen.

## [minor] The sign-in results are separate floating cards instead of the design's single bordered list

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:124-174
- what the owner experiences: Three businesses read as three unrelated buttons scattered down the page rather than one list of choices. The heading "3 businesses found" does not visually belong to the rows underneath it.
- suggested fix: Wrap the caption and the rows in one `View` with `borderWidth: 1, borderColor: theme.color.border, borderRadius: theme.radius.lg, overflow: 'hidden'`, drop the per-row border and radius, and separate rows with `borderBottomWidth: 1` — the same construction MoreHubScreen.tsx:133-158 already uses for its row group.
