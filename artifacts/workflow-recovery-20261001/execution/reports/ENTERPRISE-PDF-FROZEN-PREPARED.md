# Frozen native enterprise PDF baseline

Prepared only; no owner, browser, renderer, extractor or test was launched by this worker.

Run from the repository root, serialized by root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-frozen-owner.cjs
```

Required retained source: `summary-admission-real-analytics-2026-10-02T11-11-32.936Z-464a76fb-9c0b-44bf-9b4c-88434e1bdef3.json`, completed. The runner selects exactly its English and Arabic `accepted` context IDs. It uses only that receipt's native database and owned UUID tenant, with every business read scoped by tenant and run. Mongo replica set must remain reachable at `127.0.0.1:51469`; no collection creation, index creation, business writes, cleanup or other-tenant inspection is enabled.

Fresh compiled ReportsService, snapshots, enterprise HTML, charts and native PDF renderer are required. The host's actual `html_playwright` Chromium probe already passed in `enterprise-renderer-host-probe.log`; this runner calls the unchanged renderer again, with no PDFKit fallback. Any explicit executable environment must refer to the installed host Chromium. No dependency installs or external downloads are allowed.

Independent extraction uses the existing bundled Python executable at `C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe`, with installed pypdf, pdfplumber and pypdfium2. Each original PDF gets all-page A4 bounds/glyph measurements, font embedding/ToUnicode evidence, text extraction and every-page PNG previews. Arabic extraction checks glyph codepoints, replacements and embedded Unicode fonts, rather than assuming logical heading order survives PDF bidi extraction. Native clipping/bounds failures remain failures; outputs are not edited to conceal them.

Both rows must have their already-saved string summary and `summaryValidation: fact-id-v1`. Actual `ReportSnapshotsService.readRun` and `ReportsService.renderFrozenSnapshot` are used; missing summary fails instead of calling an LLM. All frozen metric values must deep-equal the original values and receipt metric hashes; the actual frozen current-people reading remains 7 despite the later owner count27. Original artifact receipts, summary, source availability and forecast coverage qualifiers remain unchanged. A second independent Mongo connection proves exact before/after row equality.

Outputs use a fresh UUID/time prefix under this Reports execution directory. New PDFs, extracted text, extraction JSON and every-page PNGs are retained; no earlier receipt or committed object is overwritten. The runner does not call public run, upload, signer, scheduler or delivery APIs. It records this as a render-only baseline, separate from full R18, artifact/public access, staging or layout-family acceptance. Machine checks cannot establish Arabic shaping or absence of all overlap: root must inspect every-page PNGs before any visual acceptance claim.

PDF skill tooling note: its authoring workflow names `container_tools/mark_artifact_operation_started.mjs`. That helper was not found in this repository, the installed PDF plugin or bundled dependency root/bin. Root reviewed the exact skill and applies its read-only inspection guidance here: this requested native product-runtime regression renders unchanged saved owner data as diagnostic evidence, rather than authoring or editing a standalone document. No authoring-marker shim, install or permission request is needed. No ReportLab substitution is used.
