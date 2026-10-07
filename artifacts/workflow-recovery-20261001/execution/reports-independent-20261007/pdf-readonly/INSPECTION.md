# Retained W06 PDF — actual offline inspection, 2026-10-08

**One actual inspection completed. Historical PDFKit pages are legible, but lack PDF accessibility structure and have an orphaned heading. Candidate Chromium acceptance remains unqualified; no R18/P05/P06 closure.**

This supersedes the missing-bytes conclusion in `RESULT.md` and the earlier export holds. Those historical receipts remain intact. ROOT's `export-receipt-root-admitted.json` records the successful exact export and closed database client. This inspection performed zero database queries and zero runtime actions. Writes were limited to new inspection artifacts in this folder. No service, renderer, authentication, report generation, build or deployment was started.

## Custody and tools

| Input | Bytes | Independently checked SHA256 |
|---|---:|---|
| `retained-W06.pdf` | 4,837 | `db819e8a9d3cc9185302403fdfc1a12ea6b6e4189b2140f0a453f1e2b8a20768` |
| `frozen-snapshot.json` | 112,857 | `a05e734b10c0a76d74c99f3512217a03dd15c7ff410587bb81bc4f4bd6f5eedf` |

Report ID: `RPT-W06-c13e72f7-34e9-4d75-ac5e-7fd4ad26e906`; tenant `f06-8c48a3cf`; site `owned-site`; generation 1. PDF metadata independently identifies Producer and Creator as PDFKit. Owner metadata identifies renderer `enterprise-pdf-v1:pdfkit`. It is the retained historical artifact, not candidate Chromium output.

Used already-installed pypdf, pdfplumber and pypdfium2. Both A4 pages were extracted and rendered at 1.5 scale, then actually viewed. `inspect-retained.py` contains the runnable offline custody/render check. `inspection-receipt.json` records input custody, structural inspection, text geometry, image hashes and subsequent visual review. No dependency installation or index rebuild.

## Actual page and accessibility findings

- Two pages, 595.28 × 841.89 points each. English headings, report identity, paragraphs and appendix are readable. No observed clipping, overlapping text or missing glyphs. pdfplumber found zero character boxes outside either page, with a 0.5-point tolerance. These observations cover these two pages only.
- Page 1 ends with **Methodology & Caveats**; every line of its body starts on page 2. The heading is orphaned. Page 2's Evidence Appendix is readable and has substantial unused space below it.
- Catalog has no `/StructTreeRoot`, `/MarkInfo`, `/Lang` or `/Outlines`; outline count is zero. The historical PDF is untagged, declares no document language and has no bookmarks. Visual heading styling does not establish semantic headings or screen-reader reading order.
- Helvetica and Helvetica-Bold use WinAnsiEncoding; neither is embedded and neither has a `/ToUnicode` map. Both independent text extractors report zero U+FFFD replacement characters. The English glyphs rendered correctly; Arabic/RTL and candidate font coverage are untested.
- **System Uptime: —%** renders an em dash followed by a percent sign. Its actual character is U+2014; the earlier terminal replacement-looking output was a console display issue, not a missing PDF glyph. The summary correctly says historical uptime is unavailable, but the metric label should express that directly.
- Header window reads **00:00 - 00:00 (UTC)** and omits dates and seconds. The full half-open window appears in the summary's profile-change statement. Header alone does not identify the 16.470-second report interval.

## Frozen facts versus printed content

The extracted executive summary matches the frozen `template.summary.text` exactly after whitespace normalization. Report/site identity, generated time, one incident, one current tenant-wide Watchlist profile, capture timestamps, unavailable historical uptime, unavailable reporting-day entries/people estimate and partial-source caveats are preserved. The printed profile inventory is explicitly tenant-wide and does not claim selected-site attribution. Printed zero retained synchronization events/upserts/deletions retain the trimming/projection-gap warning; they are not presented as complete mutation history.

The frozen incident aggregate has total 1, category `suspicious`, type `watchlist_match`; the frozen Watchlist owner record has `confirmedMatchAlerts: 1` and partial retained-history completeness. The PDF prints **Alerts: 1** and **suspicious=1**, but no separate confirmed Watchlist match count or Watchlist decision classification. One generic incident is not equivalent to complete presentation of that owner fact.

Frozen operator facts are unavailable because `analytics_owner_facts_report_window_mismatch`. The PDF preserves unavailable people-count values and expressly says they were not replaced with zero; it does not print that specific owner reason. System health contains one unreported camera, zero confirmed offline cameras and no dated observation watermark. The summary preserves that limitation, while “camera availability was tracked ... during the report window” is less precise than the retained snapshot basis.

Evidence coverage matches the frozen values: supported 1, partial 1, unavailable 3. All five printed source IDs, labels, kinds, record counts and claim links match the frozen Evidence Appendix. The PDF omits individual claim status/text and the three explicit no-usable-source warnings. It therefore provides an aggregate appendix rather than the full frozen evidence/audit presentation.

## Exact remaining candidate contract

1. Retain an actual PDF from the intended Chromium renderer/version and its exact frozen snapshot, artifact generation and byte hash; establish custody through the native owner retrieval chain. Historical PDFKit bytes cannot qualify that renderer.
2. Inspect its actual multi-page output: scope/window and freshness, source warnings, relevant fact tables, missing-data reasons and evidence/audit meaning. Reconcile printed claims with that same snapshot, including tenant-wide profile inventory versus selected-window confirmed Watchlist matches and incomplete history.
3. Verify PDF document language, tags/semantic headings and reading order, bookmarks where required, usable page breaks and embedded/usable fonts. Inspect actual English and Arabic/RTL glyphs plus long-content pagination for clipping or lost data.
4. Complete R18's connected phone/RTL/long-name/real 200% zoom/keyboard/screen-reader journey, including readable download/send actions. Existing viewport checks and source controls do not prove real zoom or screen-reader task completion.
5. Complete P05's observed focus order/return, labels, error/status announcements and visible actions in each changed panel, plus the required automated accessibility scan. The focused mocked UI repair check is supporting evidence only.
6. Complete P06 with a connected stale-response oracle across rapid scope switches/multiple tabs, plus phone touch, RTL, real zoom, long content and consistent empty/loading/error/retry behavior. Earlier rapid switching did not exercise that oracle.

The UI patch already committed by ROOT is unchanged. No new acceptance family is closed. This bounded task ends here; no further database or runtime retry is needed for historical inspection.
