# Actual staging Reports web observations — 2026-10-07

R18, P05 and P06 remain open. This lane measured the deployed Reports page with the approved Gated Community account and genuine OIDC session. The candidate release was not qualified by this lane; deployed commit mapping is unestablished.

Primary receipt: `actual-2026-10-07T16-12-08-714Z.json`. Browser/context closed. Business writes prevented; no report generation, sending, terms acceptance, fixture or identity/grant changes. Three non-GET requests were blocked; their paths were not captured, so no claim about their intent is made. All 15 captured requests were GET/200. Credentials/cookies remained in memory; raw screenshots, text, accessibility trees and axe results are stored under the private directory referenced by the receipt.

Measured Reports observations:

- English 320/375/768/1280/1366/1536 CSS px and Arabic RTL at 375 CSS px all remained on `/en/reports` or `/ar/reports`, with document width matching viewport and no measured horizontal clipping of Reports controls.
- Keyboard tab journey reached Report window, Site, Send email, Run report, Load summary, Open report preview, Start a new report and Support details. Enter opened and closed Support details. No generation/send action was activated intentionally.
- Two genuine tabs remained on Reports. This establishes two-page loading only, not independent scope/race correctness.
- Axe found one critical `button-name` violation in every Reports observation: site selector target `.md\\:w-\\[220px\\]`. Visible All sites text has no accessible combobox name. Actual ARIA tree confirms `combobox: All sites`; the language combobox has a name. Existing candidate `apps/web/components/layout/top-bar.tsx:301` already adds the missing `aria-label`; no product edits were made here.
- The site-selector keyboard probe timed out; no rapid scope switching or stale-response oracle was completed. This is an obstructed probe, not a proven selector product defect.
- The device-metrics zoom probe retained `innerWidth=1280`; it does not prove browser 200% zoom or successful reflow.

Remaining criteria: genuine screen-reader task completion and focus/error/status announcements; actual browser 200% zoom; long-name/content behavior; rapid cross-scope and multi-tab stale-response isolation; every changed confirmation/settings/detail panel; actual native phone touch/accessibility; scope/freshness/warnings/tables and existing multipage PDF headings/page breaks/glyphs/download usability. Partial checks do not close any family.

Earlier evidence preserved: `actual-2026-10-07T16-09-31-891Z.json` contains a valid initial Reports observation then a keyboard probe timeout. In `actual-2026-10-07T16-10-54-127Z.json`, initial Reports and second-tab observations are valid, but width/zoom observations recorded `/en` after a focus-setup click triggered Dashboard navigation; those are Dashboard-only and excluded from Reports results. The final run replaced that click with focus on the Reports input. No further harness retries were performed.
