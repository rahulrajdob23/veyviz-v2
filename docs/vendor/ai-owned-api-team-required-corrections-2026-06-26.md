# AI-Owned API Team Required Corrections

Review date: 2026-06-26
Input reviewed: `C:\Users\rahul\Downloads\ai-owned-api-team-calls.md`
Decision: rejected for production activation until this correction packet is returned

This correction packet is an instruction artifact. It is not a completed vendor return and must not be treated as activation evidence.

## Plain Summary

The AI-owned API team response is not production-safe for the current KGF Studio Veyviz tenant cell because it uses older rejected KGF naming and callback hosts.

The current Veyviz deployment does not use the short tenant alias or rejected old KGF host for this integration. Production activation must use tenant-scoped identity and the current app and ingest edges.

## What Must Change

| Item                           | Rejected AI-team value                                                               | Required value                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Tenant ID                      | Rejected: `kgf`                                                                      | `kgf-studio`                                                                  |
| Browser/bootstrap host         | Rejected: `https://kgf.veyviz.com`                                                   | `https://app.veyviz.com`                                                      |
| Ingest/callback host           | Rejected: `https://kgf.veyviz.com`                                                   | `https://ingest.veyviz.com`                                                   |
| Forensics callback URL         | Rejected: `https://kgf.veyviz.com/ingest-api/api/forensics/callbacks/search-results` | `https://ingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results` |
| Tenant header/body value       | Rejected: `kgf`                                                                      | `X-Veyviz-Tenant-Id: kgf-studio` and `"tenantId": "kgf-studio"`               |
| Service-client certificate SAN | Rejected: not supplied                                                               | `urn:veyviz:service-client:kgf-studio:<clientId>`                             |
| Topology delivery decision     | Rejected: not supplied                                                               | exact topology webhook URL, or written no-push snapshot/delta decision        |

Do not send or configure `kgf` as the tenant ID for this deployment. Do not use `https://kgf.veyviz.com` for this deployment.

## Values That Are Accepted

These values from the returned document are acceptable, but they still need live canary evidence before activation:

| Item                      | Accepted value                                           |
| ------------------------- | -------------------------------------------------------- |
| AI service base URL       | `https://kgfaiservices.veyviz.com`                       |
| Watchlist webhook URL     | `https://kgfaiservices.veyviz.com/api/watchlist/webhook` |
| Forensics health path     | `GET /api/forensics/health`                              |
| Forensics capability path | `GET /api/forensics/capabilities`                        |
| Forensics submit path     | `POST /api/forensics/searches`                           |

## Required Corrected Return

Return a corrected checklist containing all of the following.

```text
Tenant ID: kgf-studio
Browser/bootstrap host: https://app.veyviz.com
Ingest/callback host: https://ingest.veyviz.com
AI service base URL: https://kgfaiservices.veyviz.com
Watchlist webhook URL: https://kgfaiservices.veyviz.com/api/watchlist/webhook
Forensics callback URL: https://ingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results
Tenant header: X-Veyviz-Tenant-Id: kgf-studio
Tenant body value: "tenantId": "kgf-studio"
Service-client certificate SAN: urn:veyviz:service-client:kgf-studio:<clientId>
```

Also return exactly one topology choice. Choose exactly one topology delivery option and delete the unused option before returning the corrected checklist. Do not return both topology choices.

Option A, topology webhook push:

```text
Topology webhook URL: https://kgfaiservices.veyviz.com/api/topology/webhook
```

Option B, no topology webhook push:

```text
Topology mode: no-push. Vendor confirms topology push is not required and snapshot/delta pull will be used.
```

Plain English: Veyviz needs either a real URL to call when topology changes, or a written decision that the vendor will not receive topology push events and will instead use Veyviz snapshot/delta pull APIs.

## Required Live Evidence Before Activation

The corrected checklist is not enough by itself. Production activation also needs evidence references for:

- vendor confirmation that `kgf-studio`, `https://app.veyviz.com`, and `https://ingest.veyviz.com` are the active contract values;
- service-client bootstrap success with the tenant-scoped SAN;
- wrong-tenant request denied with `401` or `403`;
- signed watchlist webhook receipt;
- signed topology webhook receipt when topology push is used;
- written no-push decision when topology push is not used;
- alert email delivery reference;
- alert WhatsApp delivery reference;
- report email delivery reference;
- forensics processor task/callback reference, if processor-backed forensics is enabled.

Evidence must be ticket IDs, log URLs, message IDs, or callback references. Do not send tokens, private keys, SMTP credentials, Twilio auth tokens, raw payloads, or full certificate PEMs. The Veyviz evidence gate rejects obvious credential, PEM, bearer header, raw JSON payload, and oversized evidence strings.

Use these exact evidence variable names and JSON keys when preparing the final strict-readiness evidence:

```text
VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE -> liveCanaryEvidence.vendorKgfContract
VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE -> liveCanaryEvidence.serviceClientBootstrap
VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE -> liveCanaryEvidence.wrongTenantDenied
```

## Veyviz Acceptance Command

Veyviz will run this command on the corrected return file:

```powershell
pnpm run check:vendor-return-checklist -- "C:\path\to\corrected-ai-owned-api-team-calls.md"
```

The returned checklist must pass before Veyviz records the vendor contract as accepted.

If Veyviz returns:

```text
VERDICT: ACCEPTED
```

that accepts only the corrected contract values. Live canary evidence is still required before production activation.

After real canaries are run, Veyviz will record the evidence in:

```text
artifacts/vendor-live-canary-evidence-YYYYMMDD.json
```

Veyviz can validate that evidence file alone with:

```powershell
pnpm run check:vendor-integration:live-canary -- `
  --evidence-file artifacts/vendor-live-canary-evidence-YYYYMMDD.json
```

The preferred final production activation flow is the generated evidence-pack workflow:

```powershell
pnpm run check:vendor-integration:prepare-evidence-pack -- `
  --out artifacts/vendor-integration `
  --run-id YYYYMMDD `
  --vendor-return "C:\path\to\corrected-ai-owned-api-team-calls.md"

$env:VEYVIZ_VENDOR_EVIDENCE_PACK_DIR = "artifacts/vendor-integration/vendor-integration-YYYYMMDD"
pnpm run check:vendor-integration:strict-readiness
```

In that generated pack, fill:

```text
veyviz-vendor-corrected-return-template-v1.md
```

Folder-level strict readiness uses that file as the corrected vendor return.

Equivalent explicit evidence-pack form:

```powershell
pnpm run check:vendor-integration:strict-readiness -- `
  --evidence-pack artifacts/vendor-integration/vendor-integration-YYYYMMDD
```

File-by-file fallback:

```powershell
$env:VEYVIZ_VENDOR_RETURN_FILE = "C:\path\to\corrected-ai-owned-api-team-calls.md"
$env:VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE = "artifacts/vendor-live-canary-evidence-YYYYMMDD.json"
pnpm run check:vendor-integration:strict-readiness
```

Equivalent explicit form:

```powershell
pnpm run check:vendor-integration:strict-readiness -- `
  --vendor-return "C:\path\to\corrected-ai-owned-api-team-calls.md" `
  --evidence-file artifacts/vendor-live-canary-evidence-YYYYMMDD.json
```

Plain English: `live-canary` proves only the evidence file. `strict-readiness --evidence-pack` proves the pack structure, corrected vendor return, and live evidence together. Production activation must use `strict-readiness`.

## Activation Boundary

Until the corrected return passes and live canary evidence exists, Veyviz should treat the vendor integration as configured on the Veyviz side but not production-active end to end.
