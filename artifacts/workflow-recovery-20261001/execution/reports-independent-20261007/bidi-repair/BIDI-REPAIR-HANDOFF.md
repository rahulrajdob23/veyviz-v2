Historical first-retest handoff, superseded by `BIDI-REPAIR-VERIFIED-HANDOFF.md`. Do not use the intermediate patch hashes or pending authorization state below for integration.

Reports bidi repair prepared in isolated native source copies. Primary1286freeze, ROOT integration, owner rows and original PDF artifacts were not edited.

Current review patch: `renderer-bidi.patch`, SHA256 `31cbd146c6720584e65c1d28f28a53e3200c0e5d029be78446c79129ecf837f7`. Base Reports sources are equivalent to `09efa595d80101aa2a90ea3be3b3f02696d3689c` (the retained exact source copies came from `3f0f04f6431854c04fd05ff0e4cc13d870e4cae1`; the earlier Reports-only object diff was empty).

| Product file | Base SHA256 | Patched SHA256 |
|---|---|---|
| services/reports/src/services/report-enterprise-html.renderer.ts | 053d267397bbbd03c46515e00a5dada29b1f50989358bafe676bf5fcbef1e29e | 0171c8140691d1e06df13b5af890d515ea5f82f60956f05a027c0ce5538355d3 |
| services/reports/src/services/report-forecast-renderer.ts | 292c48dbbaa91a54b91a1514757a7eb98c2f6d1f03034c965bcc6bf018c2784a | 4c4dda82cb484d462dcebd004187705af6e1f2ca72dec08d761f59a1e1a16f67 |

The fix uses escaped native LTR `bdi` elements for raw site/window/capture/data-through/evaluation/basis tokens and reporting-day/timezone values; a forecast calendar date has the same explicit isolation. Shared table cells, unchanged saved summary and evidence warnings use natural direction. Source reason/time-basis paragraphs use one natural paragraph direction so wrapped English sentences stay in order. Existing localized metrics, source meanings, original summary text, counts, tags, print rules and ratio isolation are retained.

Runnable check: `node --max-old-space-size=192 artifacts/workflow-recovery-20261001/execution/reports-independent-20261007/bidi-repair/check-bidi.cjs`. Latest receipt `check-bidi-receipt-paragraph-refined.json`: PASS, eight actual ISO tokens, exact English and Arabic HTML text/structure equality after direction wrappers/attributes are removed, escaping preserved, forecast date covered, no source data mutation. Free3726MiB, RSS120MiB, heap38MiB; zero browser/DB actions. The check leaves its evidence receipt immutable (exclusive creation).

One authorized actual corrected Arabic render completed before the paragraph refinement: `candidate-synthetic-ar-long-bidi-fixed.pdf`,751920bytes,SHA256 `846322ee396f79d8e8ed251430565839101134015bc3f9f5bc499b29346611a7`. First render source pins and exact renderer are preserved as `first-retest-source-pins.json`, `first-retest-enterprise-renderer.ts`, and `first-retest-renderer-bidi.patch`; its enterprise SHA is `b9c7c656ec721aead1185b638eeaf494f4632f7d30d7055f3f4d343668a1a67f`. This PDF does NOT prove the final paragraph refinement.

Actual affected/adjacent pages1,3,4,5,9 were viewed at200% fixed-PDF raster magnification. Source capture times now read `2026-10-05T03:41:26.185Z` on pages3/4 (and `.186Z` media times/page5 `.175Z` camera time), replacing the reproduced `05T03:41:26.185Z-10-2026` defect. The complete half-open scope window has correct internal ISO/punctuation order. The long name survives, metrics remain inventory١/confirmed matches١ and unknown/history caveats remain. Tables/paragraphs have no confirmed clipping or overlap. The source-scope capture timestamp wraps at its hyphen across two lines; that is line wrapping, with intact internal LTR order, rather than the reproduced bidi permutation.

Follow-up actual finding: two separately isolated English sentences can interleave when they wrap inside an RTL source paragraph. The final patch adds `dir="auto"` to that shared paragraph; the focused check passes. One additional actual Arabic PDF has been requested because ROOT's prior instruction limited this lane to one corrected-PDF retest. No further render is authorized yet. Do not count the first candidate as final-patch PDF proof.

Actual first-retetest parse: ten pages, `ar-EG`, marked structure,40 outlines,485 valid MCID references, zero invalid references, embedded/ToUnicode fonts, zero outside-page character boxes or replacement characters. Evidence English probe booleans in the reused parser are locale-inapplicable; visual Arabic metric labels/digits above are the proof. No screen-reader, phone/reflow, release-font, new saved Arabic owner or staging acceptance is claimed.

Page9 heading qualification: preserved original tight-glyph inspection places top glyph at838.7713623pt within842.8800049pt page height (~4.1086pt clearance). Clipping was not confirmed; no heading change was made.

Actual render admission3715MiB, minimum3414MiB, final3597MiB; Node peakRSS127MiB/heap48MiB. Inspection free floor3072MiB held, minimum3564MiB. Exact pinned Chromium PID inventory before/after was[] and native browser finally-close completed. No process was killed; ROOT observer/Runtime listeners were untouched. Sole local-heavy lease remains held until the pending extra-render decision/cleanup handoff.

Original synthetic Arabic PDF remains744764bytes,SHA256 `e01590f758ffc3dce978ed9f1f16171707db8cbb552e3ad6b990e80a5afad0bd`; saved summary and frozen snapshot hashes remain as recorded in source pins/check receipts. Prior Reports UI commit `f3cad655e821d6470b2246204b4d3c160d94fb62` stays separate and preserved. No family acceptance or deployment was performed.
