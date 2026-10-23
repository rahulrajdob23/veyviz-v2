# R15/R16 frozen summary truth: runnable owner proof

Prepared only; root runs this serially. No product sources changed.

From `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy node --check artifacts/workflow-recovery-20261001/execution/reports/summary-truth-real-owner.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/summary-truth-real-owner.cjs
```

Prerequisites: current compiled Reports dist, owned Mongo replica set at `mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal`, and retained successful `reports-connected-ui.json` with its actual English/Arabic frozen Report runs. The script refuses missing real snapshots, absent checked catalogues, non-null original unavailable-Analytics input, or an unpersisted original summary. It creates only a new `workflow_reports_summary_<UUID>` database. Original fixture rows are read-only and their entire documents are hashed before/after.

The script starts one HTTP listener bound to `127.0.0.1` on a free port. `REPORT_SUMMARY_LLM_BASE_URL` points only to that listener; an in-process synthetic API key and synthetic model replace any inherited values. The endpoint rejects other paths, methods, and addresses. Only this LLM leaf is controlled. Storage is disabled, no recipients/delivery outbox are supplied, and no owner mutation, provider, Web, Gateway, or external network is started. On exit, the listener, Mongo connections, and Reports clients are closed. Fixture databases and timestamped receipts remain for review.

## Exact sequences and oracles

| Matrix | Prepared sequence | Actual oracle |
| --- | --- | --- |
| R15 | Actual original English/Arabic snapshot with Analytics unavailable, AI enabled | Original `summaryInput:null`; zero LLM HTTP requests; unchanged saved summary and entire source row. |
| R15 | Source label contains instructions demanding `999999` fabricated incidents | The actual selector sends only locale, localeTag and checked catalogue; label/facts/instructions never reach the LLM leaf. Report metadata retains the label as data. |
| R15 | Model returns fabricated prose, unsupported cause, unsupported forecast, malformed JSON, nonexistent IDs, duplicate IDs, extra prose property, or HTTP timeout | Real selector returns null; real Reports public saved-run build chooses usable deterministic fallback; exact summary persisted and read through an independent Mongo connection. Every listed case runs; failures are retained, not skipped. |
| R15 | Arabic run receives English or Arabic fabricated prose | Rejected output; actual Arabic deterministic fallback; no English model prose enters the summary; HTML remains RTL. |
| R16 | AI off then AI on over the same frozen authoritative fields | Exact deep and JSON byte equality across KPIs, Alerts, Analytics, demographics, time/floor data, operator/incident/site facts, forecast, source availability and evidence. |
| R16 | Valid two-ID English/Arabic selection | Only actual catalogue sentences in requested order plus the existing caveat; no authored prose or arbitrary numbers. |
| R16 | HTML build then cold read/reopen with hostile next model response prepared | Same persisted summary and HTML hash; no second model request. Original owner snapshots remain byte-identical. |

## Declared input boundary

The retained product runs truthfully have unavailable Analytics and `summaryInput:null`, so the fresh product path does not call an LLM. The script separately preserves and tests that exact path.

To exercise the selector/persistence/render boundary, each new run-owned child snapshot adapts its real checked frozen catalogue into `GenerateSummaryInput`. This is an **explicit synthetic input adapter**, approved for the narrow proof. No Analytics owner success, measurement, source completeness, or aggregate is synthesized. The compiled Reports service executes its public `buildTemplateData` and `buildTemplateHtml` saved-run branches against real Mongo snapshots; only the model response leaf is controlled. This is stronger than mocked selector suites, while it does **not** prove fresh available-Analytics admission or full R15/R16 family acceptance.

Owner history/forecast authority remains unavailable with the original coverage qualifiers. This runner does not create forecast coverage, recompute owner facts, upload PDFs, sign URLs, send notifications, exercise IAM, launch a browser, deploy, or contact a real AI provider.

Evidence: unique `summary-truth-real-owner-<timestamp>-<UUID>.json` plus current `summary-truth-real-owner.json`, source/compiled hashes, exact source metric hashes, checked catalogue IDs, bounded leaf request structure, persisted summary/HTML hashes, and failures. No API key, authorization header, real credentials, or raw provider body is logged.
