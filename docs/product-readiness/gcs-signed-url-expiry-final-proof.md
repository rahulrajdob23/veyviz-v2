# GCS Signed URL Expiry Final Proof

Generated: 2026-07-05T08:36:56Z

## Result

Final status: `PASSED`

The Pukalakkatt service-client mTLS path issued a tenant-scoped, short-lived
alert media upload URL. The fresh upload succeeded, then the same signed URL was
rejected after the expiry window.

No signed URL, certificate key, bootstrap token, or credential URL was printed
or committed.

## Live Proof

- Tenant: `pukalakkatt-builders`
- Service-client: `pukalakkattil-test`
- Endpoint:
  `https://ingest.veyviz.com/ingest-api/api/media/alerts/upload-url`
- Bucket: `vevyiz-tenants-alerts`
- Object key:
  `tenants/pukalakkatt-builders/alerts/gcs-expiry-canary-1783240500/snapshot-expiry-canary.png`
- Requested TTL: `60` seconds
- Fresh upload status: `200`
- Expiry wait: `75` seconds
- Expired retry status: `400`
- Expired retry error code: `ExpiredToken`

The signed upload URL itself stayed only in `.tmp` and is not in this artifact.

## Browser Read Protection

- Human browser recording signed-read route is disabled with HTTP `410`.
- Alerts media preview/download use app-owned media proxy routes.
- Recording playback uses app-owned media proxy routes.
- Export helpers strip direct GCS signed-read URLs.
- Audit redaction strips signed query parameters such as `X-Goog-Signature`,
  `GoogleAccessId`, `Signature`, and `Expires`.

Focused verification:

```text
node tools/security/private-media-proxy-source-check.mjs
pnpm --filter @veyviz/web test -- media-proxy-url route.spec alerts-export
pnpm --filter @veyviz/api-gateway test -- media.service recordings.controller audit-redaction alerts.service
pnpm --filter @veyviz/recordings test -- recordings.service
```

Results:

- Private media proxy source check: `passed`
- Web media/export tests: `22` suites, `60` tests passed
- API Gateway media/redaction tests: `4` suites, `27` tests passed
- Recordings tenant-safety tests: `1` suite, `11` tests passed
