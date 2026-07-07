# File Upload Policy

## Supported upload features

### Reports PDF upload
- Endpoint: `POST /api/reports/upload`
- Schema: [services/api-gateway/src/api/reports/reports.controller.ts:19](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/services/api-gateway/src/api/reports/reports.controller.ts:19)
- Accepted transport format: Base64 data URL carried in `pdfBase64`
- Intended content type: `application/pdf`
- Stored extension: `.pdf`
- Maximum request size: gateway body limit `20mb`

### Watchlist face image upload
- Endpoint family: watchlist create/update payloads with `faces[*].dataUrl`
- Schema: [services/watchlist/src/dto/watchlist.dto.ts:4](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/services/watchlist/src/dto/watchlist.dto.ts:4)
- Accepted transport format: Base64 data URL only
- Intended content types: image data URLs handled by storage inference (`image/jpeg`, `image/png`, `image/webp`)
- Stored extensions: `.jpg`, `.png`, `.webp`
- Maximum request size: gateway body limit `20mb`

## Unsupported upload types
- Compressed archives such as `.zip`, `.gz`, `.docx`, `.odt`, and multi-file bundles are not accepted by any application upload flow.
- The product does not implement archive unpacking or server-side decompression in deployable services.

## Storage and download safety
- Object keys are sanitized before persistence to prevent unsafe path characters or traversal-like segments.
- Uploaded files are stored as private objects and delivered through signed URLs unless an explicit public-read configuration is enabled.
- Downloads therefore preserve the generated object key path and do not expose arbitrary filesystem paths from the application host.

## Content validation
- Upload acceptance is allowlist-only. Reports accept `application/pdf`; watchlist faces accept `image/jpeg`, `image/png`, and `image/webp`.
- The upload services decode the base64 payload, validate the declared MIME type, inspect the file signature (magic bytes), and reject uploads whose bytes do not match the claimed type.
- If a filename is provided, its extension must match the validated content type (`.pdf`, `.jpg/.jpeg`, `.png`, `.webp`) before the file is stored.
- Unsupported types are rejected; the services no longer fall back to permissive `.bin` persistence for accepted business upload flows.

## Malware scanning
- Untrusted uploads are scanned with ClamAV over the internal Docker network before persistence to object storage.
- `watchlist-service` and `reports-service` run with `CLAMAV_REQUIRED=true`; if the scanner is unavailable or returns a positive match, the upload is rejected fail-closed.
- ClamAV is deployed as an internal-only service (`clamav`) in [docker-compose.vm.yml](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docker-compose.vm.yml) and is not exposed at the edge.

## Residual scope
- No archive extraction pipeline exists, so archive bombs and nested compressed payloads remain out of scope because the application does not accept archive uploads in any supported workflow.
