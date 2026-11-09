# REC-34 authority and storage boundary review

Date: 2026-11-08. Scope: source review of human manual deletion, current IAM/default provenance, future-only retention, tenant-purge authorization, exact native object disposition, upload/export writer drain, and restart recovery. This is not an archive completion, deployed acceptance, or provider qualification receipt.

## Review result

Four consequential source defects were found and repaired in this isolated branch. Application checks for these repairs are **NOT_RUN** pending Cloud Build. Source whitespace preparation passed. No local application process, compiler, dependency installation, provider/device call, staging action, or other Codex chat contact was used.

| Finding and trigger | Repair | Source commit |
| --- | --- | --- |
| A legacy/unversioned source was physically deleted, its required current HEAD failed, and a retry skipped an already persisted terminal object marker. Metadata could disappear while a replacement still existed. | Keep disposition pending until both exact pinned disposition and required head absence are known; recheck old terminal markers; preserve original and observed replacement references, and block replacement deletion. | `e12143d` |
| A role status/rename mutation could use old authority; default role refresh could reactivate a previously inactive sensitive role; explicit permission readers did not recheck the actual role. | All `iam.roles.write` and binding-grant requests use fresh IAM without admin/token/read-cache bypass. Default refresh preserves inactive status, omitted manual status preserves existing status, explicit-only mappings require a known active custom role. | `e12143d` |
| Export failure or SDK abort/rejection was treated as a settled native writer. Expiry/purge could accept a HEAD404 before a late native commit. | Persist `nativeWriteState`; omitted state is unknown. Unknown retains original lease hashes and forbids drain, retry, reclaim and disposal even if an old cleanup marker says complete. Explicit known-settled receipts may acknowledge only their original claim. | `f52eb0e05` |
| Consuming an upload grant did not revoke its native create-only URL. Deleting the object while that URL remained usable could let replay recreate it; URL expiry alone cannot settle an accepted in-flight PUT. | Source cleanup checks exact tenant/camera/recording/site/provider/binding/revision/native-version grant identity before any destructive boundary. Live legacy site capabilities hold cleanup too. Consumed verified native uploads may proceed only with a genuine matching terminal single-use receipt. Legacy or ambiguous grant-backed writes remain pending after expiry; source metadata and native references remain. | `71d21031f` |

## Traced authority chain

- Gateway `auth/permissions.guard.ts` requires current IAM for explicit-only actions, role writes, and binding grants. Sensitive token permissions and admin bypass do not admit these requests. `auth/permissions-resolver.service.ts` bypasses read caching for explicit permission scopes and strips sensitive permissions from ordinary cached or stale read snapshots. UI/profile permission state is not owner deletion authority.
- IAM `domain/iam.service.ts::loadPermissionsByRole` is shared by permission resolution, checking and allowed-camera resolution. Explicit-only mappings need explicit provenance, canonical permission semantics, a non-built-in role identity, and a present active custom role. A known legacy custom role without a status remains active for compatibility; a missing or inactive role grants no explicit-only action. Ordinary permission status semantics were intentionally left unchanged in this narrow repair.
- `upsertRole` preserves inactive state under default refresh, preserves status on a manual rename with omitted status, and permits intentional explicit activation only behind the fresh role-write guard. This preserves assignable catalog materialization while default roles remain unable to synthesize delete/purge authority.
- Gateway signs a short-lived RS256 `recording_manual_action` proof using its existing trusted signing key. The owner `RecordingHumanActionVerifier` verifies the configured public key (or configured HTTPS JWKS), exact issuer/audience/kind, human subject, tenant, purpose, resource, sorted principal IDs, source IP, idempotency key, and the same expiry. The proof is never persisted in an intent. An internal mesh token by itself cannot mint human authority.
- `RecordingCleanupAuthorizer::assertAllowed` verifies that proof and asks current IAM allowed-camera authority on every irreversible attempt. Expired human proof requires a fresh public request; no indefinite background replay of a human action exists. Current request camera scope and the persisted row remain checked separately.
- `TenancyService::authorizeOwnerPurge` reads the actual persisted purge operation, running owner step and current lease; matches target slug to the tenant aggregate in PURGING; verifies confirmation hash, approval realm/action/human identity/reason, approval ordering, and the separate requesting operator. It resolves the stored approving operator's current purge permission, then rereads operation/phase/lease before returning a bounded deadline. Missing, legacy unproven, expired, wrong-phase, completed-owner or revoked cases deny. The owner rechecks this attestation before destructive work.

## Retention, disposition and recovery

`RecordingRetentionPolicyService` creates immutable revisions with server-owned effective time and optimistic revision matching. It changes no existing footage or hold. `bindNewCapture` only binds eligible trusted capture intervals at or after that effective time. Automatic cleanup verifies the persisted revision, capture/binding clocks, exact retain-until arithmetic and due time; unknown, not-due and held rows remain. Manual deletion may precede TTL, but still requires current human authority, storage support and actual hold clearance. Export/download ticket expiry is independent of original footage retention.

`RecordingCleanupService` persists exact object references before deletion, rechecks current row identity and authority at every irreversible boundary, checks provider holds/capabilities, and retains pending/blocked recovery on error. A timed-out provider call may still finish later; its reference survives. CAS and owner leases prevent concurrent takeover from silently repinning another native version. Dormant authorized takeover keeps prior pinned references. Missing-source recovery rechecks required head proofs and the source-writer gate before completing an intent. The observed replacement is never the deletion target.

`RecordingExportJobsService` records not_started for an owner-created queued job and unknown when granting its worker lease. Complete requires an explicit confirmed native receipt. Unknown fail reports can arrive after expiry only with the original claim-token and worker hashes; they do not extend the lease or transfer scope. Known late acknowledgements can release those hashes. Legacy missing state stays unknown. A provider HEAD404, expired lease, ordinary failure code, or old writerDrainedAt/cleanup-completed marker cannot erase unknown native writer recovery.

Tenant purge keeps the local write fence, closes historical resources, settles export output dispositions, cleans original recording bytes, then drains upload grants and finishes barriers. Each owner reports actual counts; any pending owner prevents overall success. Upload grant native absence or one deleted orphan version does not prove all requests have settled. Active historical readers and uncertain export writers retain their recovery records.

The modern positive source-delete path uses the owner's `hasSettledRecordingNativeWrite` check: verified consumed grant, unique owner-generated source key, strict native descriptor and completion receipt, recomputed canonical binding hash, matching protocol/session hash/version/size/type/MD5, and a valid server settlement clock. Exact source owner/provider/binding/revision/native-version scope is checked separately. Once that grant is terminal, unrelated site reservations cannot recreate its distinct key. A bare consumed status, caller metadata, expired URL, partial upload or receipt for another session never enables deletion. The native SDK and provider qualification remain separate required evidence.

The typed owner purge catch now maps known `RecordingSourceDeletePendingError` to `recordings_upload_disposition_pending` and preserves the fence. Unknown provider failures retain the safe generic unavailable result; raw provider errors are not returned (`afa00b8d4`).

## Required Cloud qualification

Run against the final immutable source, with the established Cloud Mongo replica-set fixture and `OPERATOR_FIRST_TEST_MONGO_URI`. A job that skips the Mongo suites or executes zero expected tests does not qualify them.

- `services/iam/src/domain/iam.explicit-permissions.spec.ts`
- `services/api-gateway/src/auth/permissions.guard.spec.ts`
- `services/api-gateway/src/auth/permissions-resolver.explicit-fresh.spec.ts`
- `services/api-gateway/src/services/rtsp-auth.recording-actions.spec.ts`
- `services/recordings/src/retention/recording-human-action-verifier.service.spec.ts`
- `services/recordings/src/retention/recording-cleanup-authorizer.service.spec.ts`
- `services/recordings/src/retention/recording-retention-policy.service.spec.ts`
- `services/recordings/src/retention/recording-cleanup.service.spec.ts`
- `services/recordings/src/retention/recording-cleanup.mongo.spec.ts`
- `services/recordings/src/services/recording-site-write-barrier.service.spec.ts` and its Mongo suite
- `services/recordings/src/services/recording-export-jobs.service.spec.ts`
- `services/recordings/src/services/recording-export-writer-state.mongo.spec.ts`
- `services/recordings/src/uploads/recording-upload-grant.service.spec.ts`
- `services/recordings/src/uploads/recording-upload-grant.mongo.spec.ts`
- `services/recordings/src/uploads/recording-upload-source-delete.spec.ts`
- `services/recordings/src/uploads/recording-upload-source-delete.mongo.spec.ts`
- `services/recordings/src/domains/recordings/recordings.service.spec.ts`
- `services/tenancy/src/tenant-purge-owner-authorization.spec.ts`
- `tools/migrations/20261108-recording-export-recovery-ttl.test.mjs`

The dedicated source-delete Mongo suite exercises manual and automatic cleanup through actual consumed native grant rows, hold checks and the pinned native version; provider and IAM calls remain explicit test doubles. The upload Mongo suite verifies installation and use of the additive `recording_upload_source_reference` index. The export Mongo suite uses actual persisted owner rows for restart/claim/late-ack/CAS behavior while mocking provider calls; it does not prove native provider settlement.

## Remaining acceptance limits

1. Modern single-use GCS resumable/S3 multipart receipt support is being integrated at the owner/SDK boundary. The source-delete gate and regression sources consume the strict persisted terminal proof; actual Cloud/provider qualification is still required before acceptance. Direct legacy PUTs, missing native proof, orphans and ambiguous writes remain pending even after expiry. Expiry, successful ingest, SDK cancellation and isolated HEAD absence are not substituted as proof. Legacy site capability coverage is bounded by its persisted reservation; historical untracked capabilities cannot be retroactively proven absent from source review.
2. Existing export jobs missing native writer state remain conservatively unresolved. No fabricated migration marks them drained. Any recovery needs actual native disposition/settlement evidence.
3. GCS/S3 hold inspection and exact-version operations have source implementations. Physical provider tests, real native interruption/late-commit tests, retention-lock cases and installed device behavior remain unproved here. B2 hold inspection and NAS/SSD immutable manual deletion are unsupported/unknown and must stay disabled or blocked. Catalog actions use pure capability checks without provider browse probes; real availability remains unknown until the action.
4. Removing the export schema TTL does not remove an existing Mongo index. The explicit Cloud migration must verify and drop only the exact old `recording_export_purge_ttl` index before activation; pending recovery bindings must not be TTL-deleted. No migration was run from this worker.
5. New app checks, staging user journeys, deployment convergence and device/provider acceptance remain with the preserved qualification/release authority. These repairs do not award full REC/E1/archive completion.

One bounded Jev advisory assessed the head-disposition finding from supplied source and counterevidence (source-path choice 0.60, confidence 0.40). The source trace and regression cases drove the repair; this advisory provides no test, runtime or completion waiver.
