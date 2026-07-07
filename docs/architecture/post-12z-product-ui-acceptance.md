# Post-12Z Product UI Acceptance

Status: `pass`

Target: `https://app.veyviz.com`

## Result

The live post-12Z product UI acceptance run passed.

- Passed: 6
- Skipped: 2
- Failed: 0
- Duration: 3.1 minutes

Skipped personas were the limited-role tenant A/B users because those credentials are not currently configured in the operator secret source. Admin and read-only coverage passed for product super-admin, tenant A, and tenant B.

## Coverage

The acceptance harness exercised dashboard, alerts, recordings, analytics, LPR/LNPR, operations-ledger, drawing/calibration, access/IAM, topology, settings, watchlist, forensics, reports, report templates, live video, legal acceptance, admin screens, and tenant isolation.

## Fixes Proven

- Web BFF now preserves forwarded headers for API Gateway.
- API Gateway rate limiting reads the correct forwarded client hop.
- Recordings, watchlist, and alert-types RPC clients use short-lived bounded connections.
- Watchlist alert-policy reads tolerate unavailable legacy enrichment/taxonomy reads without a product-visible 500.
- Forensics missing-search reads return a null read model instead of a product-visible 500.
- Read-only personas receive only safe tenant-scoped empty list responses where the product exposes list reads.

## Validation

```powershell
pnpm --filter @veyviz/web run test -- --runTestsByPath "app/web-api/[...path]/route.spec.ts" "lib/server/rate-limit.spec.ts" --runInBand
pnpm --filter @veyviz/api-gateway run test -- watchlist.service.spec.ts alert-types.service.contract.spec.ts recordings.service.spec.ts rate-limit.middleware.spec.ts forensics.service.spec.ts --runInBand
pnpm --filter @veyviz/forensics run test -- forensics.service.spec.ts --runInBand
pnpm --filter @veyviz/web exec playwright test tests/e2e/product-acceptance/post-12z-product-ui-acceptance.spec.ts --project=chromium
```

No secrets, private keys, tokens, cookies, storage states, or raw tenant payloads were printed or committed.
