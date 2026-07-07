# API Readiness Notes

1. Global API throttling is enforced in `api-gateway` via `@nestjs/throttler`.
2. Gateway controllers are tagged for OpenAPI generation (`/docs` when `API_DOCS_ENABLED=true`).
3. Legacy permission aliases remain supported through existing alias resolver tests.
4. Webhook retry behavior is **N/A in this repository** because no webhook delivery module exists in current scope.
5. External webhook retry contracts must be enforced by the downstream integration service and validated in deployment checklists.
