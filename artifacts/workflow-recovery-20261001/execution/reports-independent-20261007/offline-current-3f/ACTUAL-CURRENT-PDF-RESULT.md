# Actual current Chromium PDF — one render, 2026-10-08

**Exact saved-summary export and one real native Chromium render completed. All ten PDF pages inspected. Tags, language, bookmarks, embedded English fonts and printed owner facts are present. Supplemental reading-order analysis stopped at admission; no automatic retry or acceptance-family closure.**

ROOT explicitly granted this lane the sole local-heavy lease while retaining ownership of remote Runtime96791/observer27344. Neither was touched. No competing local-heavy workflow, database write, auth, delivery, deployment, index, integration or context edit. Only obsolete admission labels and the Reports-owned summary adapter changed; product renderer sources remain pinned and unchanged.

## Exact inputs and actual execution

- Same native report row, tenant `f06-8c48a3cf`, report `RPT-W06-c13e72f7-34e9-4d75-ac5e-7fd4ad26e906`. One bounded point query, pool1/direct connection, awaited client close. Saved summary950 UTF-8 bytes; SHA256 `14342f91fe5168b64698ef0103acfb753048e88e9afb7a9485c2d6073672c55f`. This is actual `row.summary`, and equals the frozen template text. No invented fallback.
- Original frozen snapshot SHA `a05e734b10c0a76d74c99f3512217a03dd15c7ff410587bb81bc4f4bd6f5eedf` retained. Adapter replaces only summary text; deep comparison verifies every other template metric/context fact unchanged. Original W06 PDF/generation remains untouched.
- Exact native source closure from3f is identical to current09 Reports source. Playwright1.59.1, installed Chromium1217/147.0.7727.15. Real `renderReportPdf`, no mock or service bootstrap. New local output `candidate-current-09.pdf`: **705,811 bytes**, SHA256 `929d455e2adc5c3e21ea15c390112f376ca6559c44d30bbd68cfa608858adba1`. Producer independently reads **Skia/PDF m147**. This output was not committed as a new owner artifact.
- Native browser `finally` close resolved. Exact matching installed Chromium path process inventories were `[]` before and after the run; no process kill/cleanup mutation. Runtime/observer processes remained ROOT-owned.

## Memory qualification

Saved-summary read held its3072MiB floor: minimum3559MiB, SDK/client RSS delta21.00MiB, process peak58.54MiB, heap13.65MiB, payload950bytes; existing50/128/2MiB limits held.

Chromium prelaunch admission passed at3402MiB. Native Node peak125MiB RSS/57MiB heap, CLI heap cap192MiB retained. **Host free RAM fell to2030MiB during rendering**, then recovered3713MiB after browser close. The3072MiB admission floor was not maintained as a runtime reserve. No lower gate or retry was used; future scheduling must account for this measured trough.

Primary offline PDF inspection checked3072MiB at each page boundary, minimum3173MiB. Supplemental `inspect-tag-order.py` exited1 at line14 before traversal: `AssertionError` on `GlobalMemoryStatusEx(...) and memory.free >= 3072 * 1048576`. Combined assertion did not emit API return/free value; exact failing operand is unqualified. Stop receipt preserves this limitation. No retry.

## Actual PDF findings

- Ten A4 pages. `/Lang=en-US`, `/Marked=true`, real `/StructTreeRoot`,40 outline entries. Structure contains H1/H2/H3/H4,12 tables,73 rows,29 header cells and139 data cells. All411 inspected logical content references map to defined marked page content. These establish actual semantic structure, not observed screen-reader task completion.
- Five actual SegoeUI/Consolas font subsets are embedded and have ToUnicode maps. Zero extracted replacement characters; zero characters outside page bounds across all10pages. All page images were actually viewed. No observed clipping, overlapping text or missing English glyphs. Arabic/RTL and release-image Linux font coverage remain untested.
- Methodology heading and body share page9; historical orphan is absent. Cross-page tables repeat headers. Evidence columns wrap tightly; measured E-004 kind/count boxes have a22.54-point gap, so compressed image appearance is not actual overlap. Page7 is sparse; evidence warning/footer spill onto sparse page10. These are residual pagination/readability limits.
- Page4 prints profile inventory1 and confirmed matches1 separately, with partial history and tenant-wide attribution caveats. Page8 prints Watchlist Match1. Full ISO window appears in summary/source facts; compact header still rounds to minutes. Missing watermarks, unavailable owner data, unreported camera1 and evidence warnings remain explicit. Historical uptime shows a dash with an unavailable explanation, not a fabricated percentage.

## Supported requirements and remaining work

R18 gains genuine **English multi-page PDF** facts, scope/freshness/warnings, semantic headings/tables, usable observed page breaks and glyph evidence. P05 gains PDF structural navigation evidence only; P06 gains long-report pagination evidence only. None completes phone/RTL/real200% zoom/touch/multiple-tab stale-response or observed screen-reader task requirements. Supplemental ordered text/bookmark traversal remains stopped. The Web UI patchf3cad remains a separate integration/build/release dependency. Windows offline rendering does not prove the released image's fonts or native owner download/delivery chain.

No R18/P05/P06 closure. Local client/browser work ended and cleanup qualified. ROOT retains scheduling ownership; further heavy execution needs a fresh lease/admission, with no automatic retry from this result.
