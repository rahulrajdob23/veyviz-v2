# Validation And Business Rules

This document maps the Veyviz Enterprise request-validation and business-rule controls to the concrete schema modules and guardrails enforced in the codebase.

## Input structure validation

| Area | Rule | Enforcement |
| --- | --- | --- |
| Device certificate requests | `deviceId` must be present and CSRs must be PEM-encoded. | `DeviceCsrSchema` rejects malformed CSR payloads before service execution. |
| Internal audit ingestion | Audit records must contain bounded tenant, actor, action, and decision fields. | `InternalAuditSchema` validates request shape at the controller boundary. |
| Alert taxonomy mutations | Alert categories are limited to `operational` and `suspicious`, while alert type keys remain tenant-configurable. | Alert-type and taxonomy bootstrap schemas reject unknown categories and validate explicit mode/category inputs before any write. |
| WebSocket ticket issuance | Only known ticket scopes are accepted and optional TTL must be positive. | `WsTicketRequestSchema` validates and normalizes the ticket request body. |
| Reports APIs | Report execution, upload, and recipient updates only accept the fields declared in their controller schemas. | `RunReportSchema`, `UploadSchema`, and `ReportRecipientsSchema` validate those inputs before use. |
| Query pagination | `page` and `limit` are coerced to integers and bounded. | `PaginationQuerySchema` sets defaults and maximum limits. |

## Cross-field and contextual consistency rules

| Rule | Enforcement |
| --- | --- |
| Time ranges must not invert (`from <= to`). | `withTimeRangeRefinement` adds a schema-level error when `from > to`. |
| Alert thresholds must remain ordered (`low <= medium <= high`). | `AlertThresholdsSchema` rejects invalid threshold combinations. |
| Permission identifiers must either be canonical or compose into a canonical known tuple. | `PermissionUpsertSchema` validates `service/resource/action` combinations and rejects unknown permission tuples. |
| Alert taxonomy bootstrap is explicit. | `load-defaults` inserts only missing starter templates; it does not overwrite existing category choices or mutate history implicitly. |

## Business limits and operational guardrails

| Limit | Scope | Enforcement |
| --- | --- | --- |
| API request rate limit | Per caller, gateway-wide | `@nestjs/throttler` default policy on the API gateway. |
| WebSocket ticket rate limit | Per caller, per endpoint | Controller-level throttle on `/api/ws/ticket`. |
| Query result page size | Per request | Pagination schemas bound `limit` to a maximum of `200`. |
| Downstream IAM dependency budget | Per request | Internal fetch timeout and retry limits bound external dependency cost. |
| Alert taxonomy backfill | Per tenant and per batch | Backfill is an explicit operator action with dry-run/apply separation and tenant-scoped writes only. |

## Not applicable business flows

- The product does not implement theater-seat, appointment-slot, or similar limited-quantity reservation workflows. Controls that require locking for scarce-booking workflows are therefore not applicable to the current product scope.
