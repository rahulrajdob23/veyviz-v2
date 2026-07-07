# AI-Owned API Team Return Review - 2026-06-26

Reviewed file:

```text
C:\Users\rahul\Downloads\ai-owned-api-team-calls.md
```

Command run:

```powershell
pnpm run check:vendor-return-correction-report -- "C:\Users\rahul\Downloads\ai-owned-api-team-calls.md"
```

## Verdict

REJECTED.

This return cannot be used for production activation.

## Plain-English Reason

The vendor response still describes the old KGF-only shape. The current production deployment is multi-tenant and uses:

- tenant id `kgf-studio`
- app host `https://app.veyviz.com`
- ingest/callback host `https://ingest.veyviz.com`
- tenant-scoped service-client certificates

The returned file still uses stale values like `kgf` and `https://kgf.veyviz.com`, so accepting it would risk wiring the vendor against the wrong tenant and wrong edge.

## Failed Items

1. Tenant id must be `kgf-studio`, not `kgf`.
2. Browser/bootstrap host must be `https://app.veyviz.com`, not `https://kgf.veyviz.com`.
3. Ingest/callback host must be `https://ingest.veyviz.com`.
4. The stale host `https://kgf.veyviz.com` must be removed.
5. Topology delivery choice is missing. Vendor must choose exactly one:
   - topology push webhook URL; or
   - written no-push decision that snapshot/delta pull will be used.
6. Forensics callback must use:
   `https://ingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`
7. Evidence must show tenant value `kgf-studio` in either:
   - `X-Veyviz-Tenant-Id: kgf-studio`; or
   - body `"tenantId": "kgf-studio"`.
8. Evidence must show a tenant-scoped service-client certificate SAN:
   `urn:veyviz:service-client:kgf-studio:<clientId>`.

## Required Send-Back Values

```text
Tenant ID: kgf-studio
Browser/bootstrap host: https://app.veyviz.com
Ingest/callback host: https://ingest.veyviz.com
AI service base URL: https://kgfaiservices.veyviz.com
Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook
Forensics callback URL: https://ingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
X-Veyviz-Tenant-Id: kgf-studio
Certificate SAN: urn:veyviz:service-client:kgf-studio:<clientId>
```

## Topology Choice Required

The vendor must return exactly one of the following and delete the unused option.

Option A:

```text
Topology webhook URL: https://kgfaiservices.veyviz.com/api/topology/webhook
```

Option B:

```text
Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.
```

## Evidence Still Required After Correction

- Corrected checklist that passes `pnpm run check:vendor-return-checklist`.
- Watchlist webhook receipt evidence.
- Topology webhook receipt evidence, unless `no-push` is selected.
- Alert email delivery evidence.
- Alert WhatsApp delivery evidence.
- Report email delivery evidence.
- Forensics processor callback evidence when forensics processor is enabled.
