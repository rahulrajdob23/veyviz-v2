# Existing native LPR owner in local recovery

Source trace and configuration-only checkpoint, 2026-10-02. No suite, build, container start, fixture write, deployment, or message send was launched by this lane.

## Exact runtime source

- `services/lpr/Dockerfile` already builds/deploys contracts, shared, and the LPR package, then executes `node dist/main.js` as UID1000. No new image implementation or service source is introduced.
- `services/lpr/src/main.ts:31` registers the actual `LprModule`, plaintext TCP on `LPR_HOST`/`LPR_PORT` (defaults 0.0.0.0:7001), and HTTP on HOST/PORT (defaults 0.0.0.0:3000). It has no server TLS option. Local consumers explicitly use `LPR_SERVICE_TLS_ENABLED=false`, preserving this actual wire; a certificate alone would not add server TLS.
- `services/lpr/src/config/lpr-mongo.module.ts:15` uses existing `resolveServiceMongoAuthority` with prefix LPR. The recovery profile explicitly supplies its isolated `workflow_recovery_lpr` database on Mongo's TLS rs0, CA path, and clears a historical file authority. No generic URI fallback or historical identity migration is used.
- `services/lpr/src/lpr.module.ts:39` registers native `lnpr_events`, `lpr_visit_sessions`, `lpr_vehicle_policies`, `lpr_purpose_catalog`, workflow outbox/read model, and event outbox models. Native recognition materialization, read/write controllers, policy/decision authority, tenant purge, and actual Analytics summary dispatcher are all registered. Existing Mongoose schema/index registration owns their startup; this owner defines no SQL migration.
- Native outbound dependencies are existing Topology camera resolution, Alerts/Recordings media reads, Alerts visit escalation, and Analytics summary delivery (`lpr-read.service.ts:48`, `:53`, `:60`; `lpr-authority.service.ts:65`; `lpr-analytics-summary.dispatcher.ts:31`). Recovery sets their actual internal DNS/ports and current TLS. They already exist in the active profile. LPR waits for those owners and the TLS Mongo initializer; Gateway/mobile/Reports wait for LPR's real listener.
- `OPERATIONS_LEDGER_SERVICE_HOST` appears in the existing Helm LPR config, but an exact source search across `services/lpr/src` found no runtime read/client reference. No operations-ledger owner is added on metadata alone.

## Native data versus Analytics data

The HTTP surface is native: `LprAuthorityRoutingService` documents and implements all public `/api/lpr` operations against `lpr-service` (`lpr-authority-routing.service.ts:59`, `:83`). The older Analytics HTTP aliases also call that same native router (`analytics.controller.ts:364`, `:384`, `:407`, `:424`, `:444`); the shipped authority/fallback flags are read nowhere in that router and do not change ownership.

`LprWriteController.ingestRecognition` enqueues a native event, calls the registered native materializer, and appends a summary fact (`lpr-write.controller.ts:195`). `LprRecognitionMaterializer` writes native event and session collections in the LPR database (`lpr-recognition-materializer.service.ts:114`). Vehicle policies/purposes/visitor logs/decisions similarly apply through the registered native authority before the summary fact is appended. No routed mock or direct database fixture is introduced in this profile.

The actual registered dispatcher (`lpr-analytics-summary.dispatcher.ts:16`, `:102`) sends `analytics.lpr_summary_facts.ingest` with the inherited platform token over TLS. Analytics registers `LprModule` in its actual aggregate module (`services/analytics/src/modules/analytics.module.ts:7`); that module registers the summary controller/service/model. The receiver validates tenant and fact contract, and only upserts `lpr_analytics_summary_facts` (`domains/lpr/lpr-summary-fact.service.ts:26`, `models/lpr-analytics-summary-fact.model.ts:3`). It does not copy native events, visits, policies, or purposes into Analytics legacy collections. The existing Analytics compatibility TCP methods still read their own old stores (`domains/lpr/lpr.controller.ts:42`, `domains/analytics/analytics.service.ts:544`). A summary fact count is therefore delivery evidence, not evidence of native rows or equivalence of old Analytics data.

Mobile owner clients call native LPR with plaintext default (`mobile-experience/src/internal-tcp-client.ts:51`). Reports' new site facts read `lpr.report_summary` from the native owner (`report-site-facts.ts:159`), with the per-owner TCP/TLS flag honored (`reports.service.ts:325`). Both are explicitly pointed at the present native owner in the overlay. Existing LPR synthetic/workflow proof flags are all false and the proof tenant is blank; no synthetic health pass substitutes for a real workflow.

Native recognition/policy workflows do not establish canonical Drawing `lpr_policy_outcome` evidence or worker correlation. Adding this owner does not relax the existing unsupported canonical incident predicate refusal; no legacy-to-V2 approximation or new wire contract is introduced.

## Root serial commands and remaining proof

From the retained parent PowerShell7 process, the prepared wrapper now serial-builds 23 active build services, including native LPR, and calls the canonical verifier with all safe overlays. Root controls execution; it has not been run by this lane:

```powershell
. ./artifacts/workflow-recovery-20261001/execution/baseline/local-compose-recovery-verify.ps1 -Build
```

For only a focused native image build after other images were built, then the same canonical runtime verifier, retain the already dot-sourced environment/passwords:

```powershell
rtk proxy docker compose @recoveryComposeArgs build lpr-service
if ($LASTEXITCODE -ne 0) { throw 'Native LPR image build failed' }
. ./artifacts/workflow-recovery-20261001/execution/baseline/local-compose-recovery-verify.ps1
```

After actual startup, root's workflow proof must use its isolated supported camera/site owner fixture: native policy/purpose write and cold read, machine-authorized recognition, native event/session read with camera scope, visitor annotation/decision and cold read, supported escalation into the actual disabled-sender Alerts owner, mobile/Reports native reads, and eventual actual summary-fact delivery. Native and Analytics receipts must be checked independently. Successful config or an open port proves none of those writes/readbacks. No customer fixture, historical data copy, Analytics mirroring, or real external sender is authorized by this artifact.

The sanitized updated `local-compose-recovery-proof.json` checks native wire/token matching, own Mongo authority, current outbound TLS, and disabled synthetic proof flags, alongside existing sender/internal-network/original-service/bind checks. It remains configuration-only evidence.
