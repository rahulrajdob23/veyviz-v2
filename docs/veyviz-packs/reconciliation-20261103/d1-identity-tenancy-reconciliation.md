# D1 Device Identity and Tenancy source reconciliation

Base: `967fc5ca9e1842dd6cddb990a4c83bc33781498f`. Final D1 reference: `ff0d4ec2877be4a14e657f00453ef4f6aaa482b3`, interpreted as its D1 delta against Device Identity `b275164d7d41117ce8c6681eca31cb682ec16dee` and Tenancy `a9f41a1c13364ad78d1f964fee1425b720839197`. Source consolidation only; no product acceptance is claimed.

The current branch already contained most of the 28 Device Identity and 23 Tenancy reference paths. This reconciliation applied the remaining 19 files below. Within the Device Identity store and authority services, only the D1 method blocks/imports were transplanted; the existing topology/watchlist sync methods, webhook handlers, Forensics validator registration, certificates, and unrelated storage behavior remain. The existing Device Identity and Tenancy Dockerfiles retain their later patch-copy and pinned library changes. The native migration runner and verifier add 004 without discarding their existing options. The tenant purge test adds the Analytics, Device Identity and Topology receipt cases while preserving the existing Alerts and Ledger cases.

- `services/device-identity/src/domain/ai-worker-authority.service.ts`
- `services/device-identity/src/domain/device-identity-authority.service.ts`
- `services/device-identity/src/domain/device-identity.controller.spec.ts`
- `services/device-identity/src/domain/measurement-work-claims.spec.ts`
- `services/device-identity/src/domain/measurement-work-lifecycle-boundary.spec.ts`
- `services/device-identity/src/domain/runtime-projection-outbox.measurement-work.spec.ts`
- `services/device-identity/src/domain/runtime-projection-outbox.worker.ts`
- `services/device-identity/src/migration/apply-device-identity-schema.ts`
- `services/device-identity/src/migration/device-identity-schema.spec.ts`
- `services/device-identity/src/migration/device-identity-schema.ts`
- `services/device-identity/src/persistence/device-identity-measurement-plan-fence.pg.spec.ts`
- `services/device-identity/src/persistence/device-identity-measurement-work.pg.spec.ts`
- `services/device-identity/src/persistence/device-identity.store.ts`
- `services/tenancy/src/entitlements/measurement-ai-plan.service.spec.ts`
- `services/tenancy/src/entitlements/measurement-ai-plan.service.ts`
- `services/tenancy/src/entitlements/measurement-plan-intent.mongo.spec.ts`
- `services/tenancy/src/entitlements/measurement-plan-intent.service.spec.ts`
- `services/tenancy/src/entitlements/measurement-plan-intent.service.ts`
- `services/tenancy/src/tenant-purge.spec.ts`

The update includes action-bound work authority, owner-locked commercial plan decision and legacy proof, safe withdrawal/release sequencing, retained-work readiness checks, and independent certificate/ACL processing when measurement outbox debt is parked. Existing 003/004 SQL already matched the reference semantically and was not replaced. Existing controller/module/auth files already carried the required D1 handlers; other existing source and tests were not removed.

Static validation: `git diff --check` passed for these owned paths; the D1 method blocks were compared against the reference and current unrelated sync/Forensics entry points remain present. This is not a compile or behavioral test. No build, test, Cloud request, runtime change, staging, or Git commit was performed in this reconciliation. The new V2 shared contracts, generated command catalog, Gateway/Topology owner composition, producer example and original end-to-end D1/actor/recovery oracles remain separate integration and qualification work.

## Follow-up static reconciliation audit

The preserved Device Identity authority-service spec required the newly returned `legacyEligibleRegistryIds`, `currentMeasurementCommercialAuthority`, and `getAuthorizedMeasurementWork` in its test doubles; these were added without removing existing cases, with an explicit managed-camera false assertion. Tenancy purge receipt fixtures were updated to the current additive Alerts and Analytics keys; a static source comparison found all five covered fixture arrays exactly match the current shared contract.

The current generated command catalog still lacks `analytics.measurement-frame.submit-assigned.v1`, although the Analytics handler exists; final actual-source regeneration is owned separately. Source inspection is not compilation or a test pass. No tests, Cloud or runtime actions were performed.
