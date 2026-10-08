# Saved Reports native path — current source, bounded execution

**No product files changed. Existing corrections are present in current `09efa595d80101aa2a90ea3be3b3f02696d3689c`. Real native HTML check passed; actual saved-summary and Chromium PDF remain unexecuted.** ROOT integration checkout, source, index, context, shared auth and permissions were not modified. Existing `f3cad655` and all prior packets remain intact.

Executed object-only `git diff 3f0f04f..09efa595 -- services/reports`: no differences. Reused exact lane-owned native source copies; no new checkout, fixture, dependency or source-preparation packet. No product edits were warranted.

Current service path, verified from `09efa595:services/reports/src/services/reports.service.ts`:

1. Saved `buildTemplateData` returns `renderFrozenSnapshot` (1716–1719). It clones frozen template and uses actual `row.summary` (2104–2121); absent summary would call the summary provider and save it. That owner path was not invoked. Export still lacks actual `row.summary`; no text was invented.
2. Generation inspects immutable artifact first (1471–1490). Existing artifact returns verified committed bytes. Only an absent artifact calls `renderBrandedPdf` → native `renderReportPdf` (2719–2728). Artifact download likewise reads committed bytes, without renderer invocation (2089–2101).
3. W06 retained `enterprise-pdf-v1:pdfkit` bytes therefore do not become Chromium bytes after a source upgrade. Preserve original generation/hash; do not overwrite historical output to manufacture acceptance.

Existing corrections:

- `1369dcfeab3d063053f39ce3081308d7a949a656`: native Chromium `tagged:true` and `outline:true`; confirmed ancestor of current release.
- `c658e307c783570ce3171026dc72d33a3fa8cf8a`: source fact tables include confirmed Watchlist metrics; print CSS keeps headings with following content and repeats table headers. HTML already declares resolved language/direction; no new source-language fix needed. Actual PDF language/layout still requires Chromium inspection.
- UI patch `f3cad655e821d6470b2246204b4d3c160d94fb62` is not an ancestor of current `09efa595`; its Web integration/build/release remains a separate future dependency. Do not alter frozen Runtime96791 lineage.

Executed one `current-native-html-check-20261008.cjs`, using actual native renderer/charts/i18n on unchanged retained snapshot: **PASS**. Output 28,257 bytes, SHA256 `9ac74f61309127c2c1dc1cac6d385b2abc834d439b9dfcb0b4065cf6c6235ae4`. Asserted language, confirmed matches1, inventory1, exact window end, missing watermark, evidence warning and print-break rule. Original input remained unchanged. Floor3072MiB held; observed minimum3582MiB, peak RSS112MiB. No mocked renderer, database queries, Chromium launches, owner writes, auth or deliveries. Receipt `current-native-html-check-20261008.actual.json`; no acceptance family closed.

Remaining dependency: Runtime96791 terminal plus fresh3072MiB and ROOT exclusive lease. Historical root98995 command flag grants no overlapping lease. ROOT must export exact saved summary, then authorize summary-only native input adaptation with every frozen metric unchanged; actual Chromium run follows cleanup/lease admission. PDF tags/language/reading order/page breaks/glyphs and connected phone/RTL/real zoom/screen-reader/stale-response checks remain open for R18/P05/P06.
