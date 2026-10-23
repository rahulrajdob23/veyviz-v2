# R13 recipient authority preparation

## Actual execution and repair, 2026-10-02

Baseline revoked-queued receipt `recipient-authority-real-owner-2026-10-02T11-29-36.320Z-708b8d32-ad8b-4f15-a797-bfed0f0c1039.json` reproduces one old-address SMTP effect after withdrawal. Shared native sender repair now rechecks current settings/enabled destination every attempt from stored job tenant, with optional payload tenant mismatch refusal; direct fallback uses the same guard. Focused5suites120/runtime build pass. Actual `--case=all` receipt `recipient-authority-real-owner-2026-10-02T11-46-16.108Z-c99714bd-2726-495b-89f3-81c786317127.json` passes8 runnable cases; ninth wrong-site is blocked_contract pending supported policy, not counted as pass. Capped loopback SMTP3 submissions/1 accepted/2 rejected, failures0. Frozen original PDF/routing preserved, no external sends. Earlier preparation below is retained history, not current status.

Prepared 2026-10-02. Only these two new artifacts were written. Product source, R12 runners and R14 work remain untouched. Syntax check passed; no runtime, tests, build or external sends were launched. This is preparation, not R13 acceptance.

Frozen `recipient-authority-real-owner.cjs` SHA256:
`bdb609eea80a1ea8d2729a147ecc247d3f45438e70fcec1490d1d123b333b6c6`.

Parent serial baseline command from `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/recipient-authority-real-owner.cjs --case=revoked-queued
```

This first uses actual internally authenticated settings/run owners to generate and enqueue a real PDF, withdraws the recipient through the same supported settings owner, independently proves a fresh request with that explicit address is denied403, recreates the dispatcher and connection, then dispatches the retained job through the actual Reports SMTP adapter. The capped loopback SMTP receiver checks the submitted attachment against the committed ReportRun PDF SHA and records any actual fixture effect before returning SMTP250. Expected current authority: no submission to the withdrawn address, no redirect to a replacement, unchanged generated history. Actual source currently appears to submit the queued destination without rechecking the allowlist; only real execution can establish the failure.

Full preparation command:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/recipient-authority-real-owner.cjs --case=all
```

| Case | Actual path and cold oracle |
| --- | --- |
| `no-recipient` | Requested email with empty allowlist must return400 before any report/job/effect write. Separate email-disabled request creates one actual immutable PDF and reports `not_requested`, with zero delivery jobs/effects. |
| `revoked-before-generation` | A timing barrier pauses the actual Reports run after the actual domain resolves recipients. Supported owner settings withdrawal completes before generation resumes. The native run/dispatcher/SMTP code then executes unchanged; it must not submit to the withdrawn destination. |
| `changed-before-generation` | Same barrier, replacing the allowlist. Original request cannot deliver to the old destination or silently redirect to the replacement. |
| `revoked-queued` | Actual generated history/job committed before withdrawal, followed by fresh403 denial and cold dispatch. Snapshot and artifact must stay unchanged. |
| `changed-queued` | Same retained job after replacement. The actual original job recipient/provider are preserved for audit; neither destination may receive a stale-request effect. |
| `provider-retry` | Actual SMTP receives the actual PDF but rejects451 before acceptance; the real owner persists `retry_scheduled`/`rejected`. A cold owner retries after the persisted due time while the original recipient remains allowed. Exactly one local accepted effect, two owner attempts, same job/provider/recipient/run/PDF; later locale changes cannot rewrite history. |
| `revoked-retry` | Same first rejected attempt, then supported withdrawal before cold retry. No second SMTP destination submission or effect; original frozen report unchanged. |
| `cross-tenant` | Two genuine UUID tenant allowlists. Each tenant's request for the other tenant's address returns403 with zero generation/delivery/effect writes. This proves recipient membership isolation, not Gateway human authorization. |
| `wrong-site` | Explicit `blocked_contract`: the actual owner schema has one tenant allowlist and no recipient-to-site assignment. The runner records runtime schema paths and the missing supported assignment prerequisite. No invented site policy, assignment row, command or denial. |

`--case=<name>` runs a single case. Every invocation owns a new UUID database and each case a new UUID tenant; all fixtures remain retained. Receipts use timestamp+UUID filenames without overwriting old evidence. Case deadline is60 seconds. SMTP is bound only to `127.0.0.1`, permits only `@fixture.invalid`, and caps16 DATA submissions,24 connections,4 concurrent sockets and512KiB per message. Disposable SMTP credentials are generated and held only in process memory, never logged. The runner does not use human credentials as machine identity.

The automatic outbox timer pump is paused solely to place generation/withdrawal/retry barriers. Actual enqueue, claim, attempts, provider submission, receipt writes and lifecycle persistence execute. SMTP sender is the actual Reports adapter and nodemailer; no mocked product response or success is supplied. One deliberate SMTP451 is a controlled provider fault before any accepted local effect. The leaf does not perform recipient authorization itself, so it cannot conceal an owner trust gap. A zero effect count alone is insufficient for a pass: the owner must retain an explicit recipient-authority refusal, rather than merely suffer a provider/network failure.

The owner timing barrier forwards the native `run()` result unchanged. It does not overwrite report bodies, scope, source facts or authorization outcomes. Fresh UUID scopes have genuinely empty local input models and an actual authenticated Alerts journal reader; scope/Analytics/history availability remains partial or unavailable. The actual Reports template, source audit, frozen summary, PDFKit render, artifact CAS, original delivery job and independent cold readback are authoritative for this proof.

## Source trace and likely gap

- `services/reports/src/domains/reports/reports.service.ts:282` resolves recipients once before the report run; `:522` compares explicit recipients to current tenant settings.
- `services/reports/src/services/report-settings.service.ts:167` is the supported settings mutation. `models/report-settings.model.ts` has a unique tenant key and no site assignment.
- `services/reports/src/services/delivery-outbox.service.ts:205`, `:516`, `:644`, `:676` persist the selected payload and dispatch it without a settings-owner dependency or current recipient lookup.
- `services/reports/src/services/reports.service.ts:2897` supplies the actual SMTP adapter. Its current send path uses the retained destination and verifies provider configuration, with no recipient allowlist recheck observed in the source.
- `services/reports/src/domains/reports/reports.service.ts:445` exposes the existing tenant-scoped delivery retry, which delegates to retained jobs. The fixture uses actual automatic due retry after the persisted timestamp, not directly seeded completed rows.

Root's R13 oracle requires withdrawal before effect to prevent unintended destination submission. Retained recipient/provider routing data remains an audit snapshot; it does not authorize a withdrawn address indefinitely. Source changes remain deferred until this runner records an actual failure. A potential narrow future repair is a current tenant allowlist check immediately before the actual send adapter, preserving original destination/provider and refusing rather than redirecting; that is not implemented by this artifact.

## Dependencies and limits

- Existing Mongo replica set `mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal`; installed PDFKit/nodemailer and current compiled Reports/Alerts owners. Parent rebuilds and runs serially. No container, service or browser is started during preparation.
- Actual setup helpers were copied from the frozen R12 actual-owner runner, with its runtime source hash recorded; no existing helper or completed rows were modified/copied.
- Every receipt captures current source/dist/harness hashes, run IDs, immutable snapshot/PDF hashes, current settings, actual owner statuses, queued destination, provider/recipient snapshot, attempts, local SMTP submissions and cold effect counts. Source and dist hashes are separate provenance, not proof they correspond to a new build.
- Owner functions/auth validators run in process. Gateway human grants, live identity, certificate admission and native/UI journeys are outside this artifact.
- Storage/signing is a conditional local Mongo object leaf holding actual PDF bytes. Loopback artifact URLs are unserved labels; GCS/signing/download availability is outside this proof. PDFKit is the actual reduced-fidelity renderer; Chromium design fidelity is separate.
- The SMTP leaf proves real protocol submission and local fixture acceptance; final mailbox delivery and real external provider behavior remain unproven. No email/WhatsApp reaches an external recipient.
- `reproduced_gap`, `failed` and `blocked_contract` are retained separately. Full `--case=all` exits1 while any remains. Even all runnable owner cases passing does not remove the missing wrong-site contract or promote full R13.
