# R12 retained-proof closure audit (read-only)

Audit time: 2026-10-03 UTC. No scheduler owner, browser, build, or external provider was started. The two immutable source receipt hashes are recorded in `R12-retained-cold-audit-2026-10-03T07-42-00.661Z.json`.

## Literal matrix and coverage

R12 is still **Not run / In progress** in `coverage-ledger.json`. Its literal sequence is “Concurrent scheduler claims, manual/scheduled same period, restart after claim/send”; its oracle is “Defined idempotency key per logical run; one artifact/effect per intended run; dead claims recover without duplication.”

The retained six-case receipt passes its stated cases: competing-owner claim, distinct manual-versus-scheduled identity, recovery after claim, recovery after generation, idempotent provider acknowledgement loss, and non-idempotent uncertain send without resend. The cold raw Mongo audit matched receipt counts and saved summaries for the four cases with retained `facts`; both crash cases had no retained `facts` summary, but their original run IDs were present, each cold snapshot held exactly one run/artifact/object/tick/job/attempt/effect/event, and object bytes matched declared hashes. The separately assigned-site receipt’s two cases both matched their retained full summaries/counts: post-commit settings-reader outage recovered the same committed run and delivered once after owner reconstruction; terminal wrong-site retained one run/artifact and zero jobs/attempts/effects.

Raw Mongo documents decoded BSON date fields as JavaScript `Date` objects across all eight cases, including frozen/claim/expiry/scheduled/completed timestamps and delivery accepted/retry/attempt timestamps where present. Object byte hashes matched the stored artifact hashes in all eight cases. The full cold identities and per-field BSON Date path counts are in the audit JSON.

Limits remain those of the receipts: controlled fixture clock and owner reconstruction rather than physical process kill; local immutable object/provider leaves rather than public GCS/inbox; no complete R12 family acceptance. The audit does not change ledger state.

## Loaded source pair qualification

The six-case receipt retained 14 source/dist entries. Eight differ from current: Reports `reports.service.ts`, `delivery-outbox.service.ts`, Reports domain `reports.service.ts`, Alerts `app.service.ts`, and their four recorded dist outputs. An exact retained before-byte copy was not found for the older six-case Reports service/domain/outbox source hashes; the Alerts `adee9e4…` source is preserved at `execution/analytics/O1-grouped-infrastructure-source-before/services__alerts__src__app.service.ts` and its journal reader is unchanged. Therefore the older six-case run is useful behavioral evidence but is not source-current-qualified from retained bytes.

The assigned-site receipt retained 28 source/dist pairs. Six differ from current, covering three files and their compiled outputs: Reports `reports.service.ts`, Alerts `app.service.ts`, and Topology `cameras.service.ts`. Matching source before copies are preserved at `execution/reports/R07-before-observation-reports.service.ts`, `execution/analytics/O1-grouped-infrastructure-source-before/services__alerts__src__app.service.ts`, and `execution/reports/R04-camera-before-topology-src-services-cameras.service.ts`. The exact retained/current digests are in the JSON audit and original receipt. This audit verifies cold persistence, not behavioral equivalence across these later edits; use the retained source analysis for any disposition.

## Artifacts

- Cold Mongo/date audit: `R12-retained-cold-audit-2026-10-03T07-42-00.661Z.json`
- Original six-case receipt: `scheduler-recovery-real-mongo-2026-10-02T11-59-25.731Z-5de9bfad-a830-48aa-875a-92208cebb3ae.json`
- Assigned-site receipt: `scheduler-recipient-scope-real-owner-2026-10-02T14-55-01.667Z-254e29e8-300c-4864-ad47-7c5eac516e9b.json`
