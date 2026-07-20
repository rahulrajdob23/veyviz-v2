# Track E Recordings owner RCA

Date: 2026-07-21
Branch: `codex/mobile-closure-media-recordings-v1`
Verdict: source fix proven locally; production remains unchanged.

## Read-only production evidence

The approved production context showed repeated `GET /api/mobile/v1/recordings` failures at 2026-07-20 18:53Z and 19:07Z. API Gateway recorded HTTP 500 with the stable internal reason `mobile_owner_tenant_mismatch`; Mobile Experience recorded the corresponding owner failure as 502. Recordings owner logs showed no database or media exception for those requests.

No credentials, bearer material, signed URLs, raw media references, or user identities were retained in this evidence.

## Root cause

`RecordingsService.list()` and `getById()` both project persistence rows through `toListItem()`. The stored row has mandatory `tenantId`, but `toListItem()` omitted it. Mobile Experience intentionally calls `assertOwnerTenant()` before composing Mobile responses. An owner row without tenant identity is ambiguous and therefore rejected fail-closed as `mobile_owner_tenant_mismatch`.

The 500 was not caused by MongoDB, the recording query filters, GCS, thumbnail generation, range streaming, or the Mobile route.

## Bounded correction

`toListItem()` now includes the row's persisted `tenantId`. This is an additive, backward-compatible owner response field. It changes neither query semantics nor the versioned Mobile DTO. Cross-tenant rows continue to fail closed in Mobile Experience.

## Query and media fixture audit

Focused proof covers:

- tenant + authorized camera list query composition and paging;
- recording detail with exact tenant and camera scope;
- tenant-scoped owner list/detail projection;
- recording Range streaming through the authenticated Mobile BFF;
- protected recording thumbnail and clip routes;
- private recording/export cache partitioning by tenant and principal;
- wrong-owner, permission-denied, insecure-origin and unsafe-identifier failures;
- alert evidence preview, clip, download/share, timeout and cache purge behavior.

## Shared-contract decision

No shared DTO change is requested. `tenantId` is owner-boundary provenance used by Mobile Experience validation and is intentionally not exposed in `MobileRecordingSummary` or `MobileRecordingDetail`. If Lane 0 later chooses to formalize all owner envelopes, that should be a separate owner-envelope contract, not a change to customer Mobile recording DTOs.

## Deployment state

No image build, deployment, data mutation, Secret Manager access, Terraform action, Helm action, or Kubernetes mutation was performed.
