/**
 * Arabic keys that were ALREADY missing when `check-arabic-locales.mjs` started comparing every
 * catalog and every message module the app loads (2026-08-06). They are exempted so the gate can
 * go red on a NEW gap without demanding that one lane rewrite every other area's copy.
 *
 * Rules this list lives by, each of which is enforced by a test:
 *
 *  - **Named keys, never a count.** A count rule passes when one gap is fixed and a different one
 *    is introduced.
 *  - **A key that stops being missing is an error.** Fixing the copy forces the entry out, so an
 *    exemption cannot outlive the defect and start covering a regression of the same key.
 *  - **The set is pinned.** `apps/web/i18n/arabic-locale-gate.spec.ts` asserts this manifest
 *    equals an approved list written out in the test. Adding a seventh entry fails until someone
 *    approves it in that test too — an allowlist one commit can quietly grow is not an allowlist.
 *
 * Every key below renders as a raw machine label to an Arabic-speaking user right now. They are
 * real defects owned by the IAM and settings copy owners; `apps/web/i18n/messages/{en,ar}.json`
 * and `iam.ts` are not this lane's files.
 *
 * `base` is the `en.json` / `ar.json` pair; every other property is a message module named as
 * `request.ts` imports it.
 */
export const GRANDFATHERED_MISSING_ARABIC_KEYS = {
  base: [
    'settings.serviceClients.toasts.newRequest',
    'settings.serviceClients.toasts.reloadStatus',
    'settings.serviceClients.toasts.reportReference',
    'settings.serviceClients.toasts.requestId',
  ],
  iam: [
    'iam.assignRole.alreadyAssigned',
    'iam.assignRole.cameraMultiSelectHelp',
    'iam.assignRole.noCamerasInScope',
    'iam.assignRole.useSpecificCamerasForPartialZone',
    'iam.assignRole.zoneScopeIncludes',
  ],
  settings: ['settings.alertTypes.manager.categoryFallbackWarning'],
};
