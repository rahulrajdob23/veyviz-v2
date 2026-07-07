# Tenant Catalog Premium-Shared Implementation Plan

> **For Rahul:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan.

## Goal

Make premium-shared multi-tenant behavior come from one Helm-owned `tenantCatalog`, so per-tenant identity, visible modules, report branding, Keycloak realms, and backend gates cannot drift.

## Design

- Add `tenantCatalog` to Helm values as the structured source of truth.
- Generate `KEYCLOAK_ALLOWED_TENANTS`, `VV_TENANT_MENU_CONFIG_JSON`, `REPORT_TENANT_CATALOG_JSON`, and `OPERATIONS_LEDGER_TENANT_CONFIG_JSON` from that catalog.
- Keep legacy `runtimePlaceholders.*` values as fallback for isolated/single-tenant installs.
- Add Keycloak realm display-name env support and render per-realm names.
- Add report-service tenant catalog lookup with safe fallback to legacy envs.
- Add API Gateway and analytics Operations Ledger disablement from the same tenant menu/config path.
- Add validations/tests proving catalog-generated menu, service gates, Keycloak bootstrap, and report identity stay aligned.

## Implementation Steps

1. Add Helm values and helper templates for tenant catalog JSON, allowed tenants, menu config, report config, and Operations Ledger tenant config.
2. Update base Kustomize ConfigMaps with placeholders for generated tenant config envs.
3. Update the Helm runtime-bundle render script so new placeholders render from helpers, not ad hoc runtime values.
4. Update Keycloak bootstrap to accept `KEYCLOAK_REALM_DISPLAY_NAME` and render primary/extra realm display names.
5. Add `REPORT_TENANT_CATALOG_JSON` parsing and tenant-specific report identity resolution in reports-service.
6. Extend API Gateway tenant-menu config schema with Operations Ledger and add early route gating.
7. Add analytics bootstrap support for per-tenant Operations Ledger config.
8. Regenerate runtime bundles and add focused tests/validators.
9. Run focused verification and request review before claiming done.

## Verification

- Helm render validates for default and cost-cell profiles.
- Unit tests pass for reports tenant identity, API Gateway tenant module gate, analytics Operations Ledger per-tenant bootstrap, and menu config parsing.
- `git diff --check` passes.
