# R1A human acceptance procedure — NOT_RUN

R1A is not deployed by this task. The internal contracts and ledger cannot yet be exercised through the customer screens. Do not mark any row below passed merely because a unit test, image or existing staging page looks right.

## Readiness required before asking a person to verify the repair

The release steward must first record a frozen source SHA, pushed build source, digest-pinned staging rollout, healthy post-rollout checks and the exact fixture tenant/site/cameras. Complete the site-policy and paired Analytics/report readers, approve generated screen images and all element/action maps, then compare running screenshots. Prove isolated notification recipients or dry-run before any fixture that could trigger an alert. Supply an actual viewer account with a camera excluded from its scope. No passwords, cookies or real contacts belong in this record.

The following names and numbers are **acceptance-fixture specifications**, not data already loaded into staging:

- `R1A verification site`: site policy `Asia/Kolkata`, business day `07:00`; explicit fixture-only administrator confirmation.
- `Food Court`: direct area observation 87 people.
- `Main Door`: approved complete exterior set and opening balance 0; cumulative day input 1245 entries / 1015 exits, with final delta +3/+1; expected estimate 230. This is separate from the replay fixture below.
- `Replay Door`: original 1000-delivery source fixture, 950 unique crossing events, 600 entries / 350 exits; a second full replay changes none of these values.
- A second fixture site has policy UTC, and one camera is excluded from the viewer. Missing-baseline and unconfigured-policy cases must be separately named, so deleting a real configuration is unnecessary.

## Steps a person must perform

Record actual values and a screenshot for each case; `BLOCKED` is a valid result when a prerequisite is missing.

| Step | Human action in staging | Expected result | Source cases |
|---|---|---|---|
| 1 | Open `https://staging.veyviz.com/en/login`, sign in privately, choose the recorded fixture tenant. Open `/en/analytics`. | Correct tenant name and permitted fixture site. No sign-in loop or forbidden-camera count. | D01/D04 access obligations |
| 2 | Select Food Court and inspect the current count and its detail/readback. | 87 **people**, direct area count, Food Court scope, actual observation time. It is not labelled mall occupancy or crossings. | D01-V01 |
| 3 | Select Main Door and inspect entry, exit and mall estimate for the same reporting day. | Latest deltas are 3 entries and 1 exit; day totals 1245/1015; mall estimate 230 people with entry/exit method and approved exterior scope. No count of 4 labelled occupancy. | D01-V02/V03 |
| 4 | Open the separately prepared missing-baseline/exterior-coverage case, then the real-zero case. | Missing configuration shows unavailable with a reason; a genuinely observed zero remains 0. Never silently use every line or sum arbitrary areas. | D01-V04/V05 |
| 5 | Open the unconfigured-time-policy case. Then inspect the site-admin policy control on the configured fixture site. | Unconfigured values are unavailable where a reporting window is required. Stored site zone/day-start and version are shown; browser zone is a suggestion. Saving requires the existing permitted site-admin action. | D02 / DEC-18 |
| 6 | With the steward's controlled clock fixture at 06:59, note current area87 and carried estimate230; advance that fixture through 07:00 without advancing real server clocks. Refresh and inspect day labels. | New reporting day begins without zeroing the current area or estimate. Then add fixture +3/+1: new day crossings3/1; carried estimate232. Observation freshness is not renewed by a reset. | D02 rollover/quiet-state cases |
| 7 | View the same observation with a UTC browser display zone, then a Kolkata display zone; compare the two fixture sites. | Viewer display changes do not rewrite site schedules. Each site's totals, peak, trend and report use its own identical half-open business interval. | D02 second-zone / D04/D05 paired cases |
| 8 | Open Replay Door after the steward loads the original fixture. Inspect the matching interval in totals, trend and the existing report reader. Ask the steward to replay the identical fixture, then refresh. | Every migrated reader retains 950 unique events, 600 entries and350 exits. A replay adds nothing. A sampled legacy interval is labelled with its limitation, never relabelled exact. | D03-V01/V02/V03 and paired readers |
| 9 | Open the same pages after a controlled stale-input case. | Stale observation retains its original value/time with a clear caveat; missing evidence is unavailable, not a fresh zero or complete history. | D01/D02/E07 |
| 10 | Sign out; sign in as the recorded viewer. Open Analytics and directly paste links to the excluded camera/site and any export/detail page. | UI, API results and totals exclude unauthorized scope; denied resources reveal no counts or evidence. Viewer cannot save time/boundary/baseline configuration. | E11 paired access negatives |
| 11 | Repeat steps2–4,6 and10 in a mobile browser/PWA. Exercise each changed mapped control, including validation/error states. | Readable layout, no clipped values/actions, all mapped controls work, no stale cached private response after sign-out. Native application is a separate build and is not certified by this step. | D04/PWA gate |
| 12 | Change to Arabic through the existing language control and repeat the changed flows. | RTL layout, translated labels/errors, correct numbers/units and unchanged site policy; no untranslated new key. | Source UI/i18n gate |

If an expected control or reader does not exist, record **BLOCKED_IMPLEMENTATION**. Do not improvise a passing substitute. Review every changed screen's full element map in addition to this journey.

## Human record

Tester name: **not recorded**

UTC time: **not recorded**

Frozen/deployed SHA and Helm revision: **not recorded**

Tenant/site/camera IDs: **not recorded**

Desktop browser / mobile-PWA / Arabic versions: **not recorded**

Per-step actual result and screenshot links: **not recorded**

Overall human result: **NOT_RUN**

A named person must fill this record after performing the steps. An agent must not sign it for them.
