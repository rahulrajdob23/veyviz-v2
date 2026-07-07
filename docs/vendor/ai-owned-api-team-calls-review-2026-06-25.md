# AI-Owned API Team Calls Review

Review date: 2026-06-25  
Input reviewed: `ai-owned-api-team-calls.md`  
Status: not accepted as-is for production activation

## Summary

The AI service response is useful, but it contains deployment-specific values that do not match the current Veyviz production cell.

The biggest issues are:

- AI response uses tenant ID `kgf`; current Veyviz tenant ID is `kgf-studio`.
- AI response uses product URL `https://kgf.veyviz.com`; current Veyviz runtime uses `https://app.veyviz.com` for browser/bootstrap and `https://ingest.veyviz.com` for ingest/callback traffic.
- AI response provides a watchlist webhook endpoint, but does not provide a topology webhook endpoint.
- AI response requires `X-Veyviz-Tenant-Id` on forensics processor calls; Veyviz source now sends this header using the Veyviz tenant ID.

Plain English: the returned response is close, but it cannot be pasted into production configuration until these tenant and host values are corrected.

## Accepted From AI Response

These items align with the Veyviz contract:

| Area                            | Accepted value                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| AI service base URL             | `https://kgfaiservices.veyviz.com`                                                          |
| Forensics health endpoint       | `GET /api/forensics/health`                                                                 |
| Forensics capabilities endpoint | `GET /api/forensics/capabilities`                                                           |
| Forensics task endpoint         | `POST /api/forensics/searches`                                                              |
| Forensics auth method           | Bearer token plus tenant header                                                             |
| Watchlist webhook endpoint      | `POST https://kgfaiservices.veyviz.com/api/watchlist/webhook`, subject to live canary proof |
| Watchlist webhook signing       | HMAC-SHA256 over event id, timestamp, and raw body                                          |

## Corrections Required Before Activation

### 1. Tenant ID

AI supplied:

```text
kgf
```

Current Veyviz tenant ID:

```text
kgf-studio
```

Required correction:

```text
Use kgf-studio in headers, body payloads, durable vendor records, logs, queues, and ACL checks.
```

Veyviz will not silently map `kgf` to `kgf-studio` because that would create a tenant-alias boundary that must be designed, tested, and audited across all services.

### 2. Product And Callback URL

AI supplied:

```text
https://kgf.veyviz.com/ingest-api/api/forensics/callbacks/search-results
```

Current Veyviz callback URL:

```text
https://ingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
```

Required correction:

```text
AI must allow and call the ingest.veyviz.com callback URL for this deployment.
```

Plain English: `app.veyviz.com` is for the browser product. `ingest.veyviz.com` is the mTLS machine/service edge. Forensics callbacks belong on ingest.

### 3. Forensics Processor Tenant Header

AI requires:

```text
X-Veyviz-Tenant-Id: <tenantId>
```

Veyviz behavior after this fix:

```text
X-Veyviz-Tenant-Id: kgf-studio
```

The request body also carries:

```json
{
  "tenantId": "kgf-studio"
}
```

### 4. Topology Webhook Endpoint Missing

AI supplied a watchlist webhook endpoint:

```text
https://kgfaiservices.veyviz.com/api/watchlist/webhook
```

AI did not supply a topology webhook endpoint.

Required response from AI:

```text
Exact topology webhook URL, or written confirmation that topology push delivery is not required and AI will use snapshot/changes pull APIs instead.
```

### 5. Forensics Token And Activation

Before Veyviz can enable processor-backed forensics, Veyviz operations still needs:

```text
FORENSICS_PROCESSOR_BEARER_TOKEN
```

This must be loaded through Terraform/Secret Manager and mounted through Helm. It must not be committed to Git or pasted into documents.

## Correct Current KGF Configuration

Use this for the current environment:

| Field                    | Correct value                                                                 |
| ------------------------ | ----------------------------------------------------------------------------- |
| Tenant ID                | `kgf-studio`                                                                  |
| Browser/base product URL | `https://app.veyviz.com`                                                      |
| Machine ingest URL       | `https://ingest.veyviz.com`                                                   |
| AI base URL              | `https://kgfaiservices.veyviz.com`                                            |
| Forensics submit URL     | `https://kgfaiservices.veyviz.com/api/forensics/searches`                     |
| Forensics callback URL   | `https://ingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results` |
| Watchlist webhook URL    | `https://kgfaiservices.veyviz.com/api/watchlist/webhook`                      |
| Topology webhook URL     | pending AI response                                                           |

## Required AI Team Reply

Ask AI team to return:

1. Confirmation they will use `kgf-studio`, not `kgf`.
2. Confirmation they will allow callbacks from `https://ingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`.
3. Exact topology webhook URL, or confirmation topology push is not required.
4. Forensics bearer token delivery through an approved secret handoff path.
5. Live canary log evidence for:
   - signed watchlist webhook receipt,
   - signed topology webhook receipt if enabled,
   - forensics task receipt,
   - callback delivery back to Veyviz.

## Activation Decision

Do not activate processor-backed forensics or claim vendor production readiness until:

- Veyviz has deployed the corrected tenant header behavior.
- AI confirms the corrected tenant ID and callback host.
- Veyviz Secret Manager contains the processor bearer token.
- Helm renders the real processor base URL, allowlist, callback base URL, and enabled flag.
- Live canary proof passes.
