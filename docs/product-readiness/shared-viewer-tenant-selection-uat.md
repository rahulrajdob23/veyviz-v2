# Shared Viewer Tenant Selection UAT

Generated: 2026-07-04T20:09:59.894Z

## Result

PARTIAL. Live workspace discovery and tenant choice are proven for the shared viewer: the live discovery API returned both approved tenants and the Playwright selection test passed against `https://app.veyviz.com`.

## Remaining Blocker

The passworded tenant session bootstrap is not proven. The earlier full run timed out on Keycloak after submit, and the final rerun did not have a non-chat secret source for the password. This blocks full shared-viewer UAT closure.

## Source

`apps/web/tests/e2e/live-shared-viewer-tenant-selection.spec.ts` now uses explicit live navigation and keystroke entry so the browser posts discovery after hydration.
