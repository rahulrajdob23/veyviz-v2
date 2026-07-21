## Analysis of baseline-001 conflict

- **Failing test path:** apps/mobile/tests/render/settings-screen.render.test.tsx
- **Current source path:** apps/mobile/src/native/screens/SettingsScreen.tsx
- **Expected text:** "Notification category controls are unavailable. In-app notification history remains complete and is not hidden by a device-only preference."
- **Current rendered behavior:** The `SettingsScreen` UI renders nothing (null) for the notification category controls block when `notificationCategoryControlsAvailable` is false, instead of showing the required explicit unavailability notice.
- **Governing requirement:** v3 prompt requires hiding unsupported/developer-facing controls and replacing them with explicit, truthful unavailability notices so the operator is not misled about missing functionality.
- **Whether the test is stale:** The test is NOT stale. It is correctly asserting the governing v3 requirement that missing controls should render a clear explanation for why they are missing.
- **Whether the UI is wrong:** The UI is wrong. It fails to implement the required fallback `CapabilityNotice` inside `NotificationSettings` when the category controls are unavailable.
- **Proposed resolution:** Document the conflict and defer resolution to Checkback 2 Track 5
- **Track owner:** Track 5
- **Implementation deferred to:** Checkback 2
