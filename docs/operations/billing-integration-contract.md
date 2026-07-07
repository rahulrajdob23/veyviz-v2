# Billing Integration Contract

## Purpose

Define the minimum integration contract between this repository and the external billing engine for release readiness.

## Required Release Configuration

The following environment variables are required in release mode:

1. `BILLING_INTEGRATION_ENABLED=true`
2. `BILLING_API_BASE_URL`
3. `BILLING_API_KEY`
4. `BILLING_USAGE_EXPORT_ENDPOINT`
5. `BILLING_HEALTH_ENDPOINT` (optional if health is served at `${BILLING_API_BASE_URL}/healthz`)

## Health Contract

1. `GET BILLING_HEALTH_ENDPOINT`
2. Success criteria:
   - HTTP `200`
   - Billing API is reachable with provided credentials.

## Usage Reconciliation Export Contract

1. `GET BILLING_USAGE_EXPORT_ENDPOINT`
2. Authentication:
   - `Authorization: Bearer <BILLING_API_KEY>`
   - `x-api-key: <BILLING_API_KEY>`
3. Expected JSON shape:

```json
{
  "generatedAt": "2026-03-05T12:00:00.000Z",
  "tenants": [
    {
      "tenantId": "demo",
      "periodStart": "2026-03-01T00:00:00.000Z",
      "periodEnd": "2026-03-31T23:59:59.999Z",
      "metrics": {
        "alerts": 120,
        "recordings": 42,
        "activeDevices": 18
      }
    }
  ]
}
```

4. Required per-tenant fields:
   - `tenantId`
   - `periodStart`
   - `periodEnd`
   - `metrics` object

## Release Gate

`pnpm run check:billing-integration -- --mode=release` must pass.
