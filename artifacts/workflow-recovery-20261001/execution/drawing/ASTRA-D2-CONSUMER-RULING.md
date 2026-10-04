# D2 consumer ruling — Astra medium

Read-only judgment by `/root/notification_judgment`, 2026-10-02. Original-source review of `D2-CONSUMER-REVIEW-PACKET.md`; no implementation or runtime proof supplied by evaluator.

Proceed with the transactional full-set writer and preserve exact legacy execution. Full V2 activation requires a real Analytics evaluator integration. Refusal is an interim capability boundary, not completion of D2/D3.

Three source-backed differences prevent a zero-duration shortcut:

- Analytics generates outcomes on each matching observation; identity includes rule ID and threshold type. Queue depth and crowd remain separate outcomes.
- V2 defines canonical episodes and independent current/history controls. Zero clear/cooldown/grace does not prove equivalence with per-observation alerts.
- Absent V2 alert type means measure-only; legacy Analytics falls back to threshold type and creates alerts.

Publication uses one existing Mongo transaction for reviewed-token CAS, calibration, immutable geometries, binding/rule replacement, omitted-rule withdrawal, complete projection/outbox, compatible legacy topology changes, and immutable receipt. Validate before mutation and against transaction reads. Never activate only representable members of an unsupported set. Tenant-gated projection omission must refuse handoff; empty sets still produce withdrawal.

Preserve legacy dual-threshold rules without conversion into one V2 any-rule or automatically splitting their stable identity. Canonical sibling derivatives retain each rule ID plus binding/rule/geometry correlation. Explicit incoming identity, active derivative, hash/revision, calibration, tenant/camera and cursor must validate. Relax the primary-rule-only guard only for proven canonical derivatives, never by geometry fan-out.

Implement the existing full-set projection command's local Analytics consumer and canonical evaluation, reusing owner ingress and alert creation. No mandatory new observation ID. Individual dwell requires qualifying subject evidence; aggregate dwell cannot prove it. External-worker snapshot application, shared-geometry siblings, withdrawal, rejection recovery and machine-authorized ingress remain independent proof obligations.

Approved extra Drawing ownership: `drawing-revisions.service.ts`/spec, `ai-rule-criteria.service.ts`/spec, Topology module only if necessary, Drawing revision model only if necessary, criteria model for absent derivative correlation. Existing calibration leases remain. Analytics packet owns core controller/module and minimal projection/evaluator owner/tests, coordinating `analytics.service.ts`; new persistent collections must also join tenant purge and data-authority registrations.

Required checks: real Mongo complete publication/receipt/concurrency/rollback/withdrawal/disabled capability; two explicit sibling inputs do not trigger each other; legacy dual-threshold identities and replay dedupe preserved; stale/cross-tenant/legacy derivative edits rejected; measure-only and independent analytics flags; episode repeated true/clear/cooldown/missing/restart/replay/zero durations; individual-dwell aggregate counterexample.
