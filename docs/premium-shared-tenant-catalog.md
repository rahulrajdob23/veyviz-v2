# Premium Shared Tenant Catalog

The Helm `tenantCatalog` is the source of truth for premium shared tenants. Do not set tenant-specific names like `REPORT_SITE_NAME=Full Screen Cinemas` globally in a shared cell. Put them under the tenant entry instead.

Example:

```yaml
tenantCatalog:
  tenants:
    - realm: lulu-mall
      displayName: Lulu Mall
      report:
        siteName: Lulu Mall
        siteLocation: Kochi, India
        preparedFor: Lulu Mall Operations
      modules:
        operationsLedger: false

    - realm: oberon-mall
      displayName: Oberon Mall
      report:
        siteName: Oberon Mall
        siteLocation: Kochi, India
        preparedFor: Oberon Mall Operations
      modules:
        operationsLedger: false

    - realm: full-screen-cinemas
      displayName: Full Screen Cinemas
      report:
        siteName: Full Screen Cinemas
        siteLocation: Mumbai, India
        preparedFor: Full Screen Cinemas Operations
      modules:
        operationsLedger: false
```

What Helm derives from this:

- `KEYCLOAK_ALLOWED_TENANTS`: which realms/users can log in.
- Keycloak bootstrap jobs: one realm per tenant, with each realm display name.
- `VV_TENANT_MENU_CONFIG_JSON`: which tabs are visible per tenant.
- `REPORT_TENANT_CATALOG_JSON`: which tenant name/location/prepared-for appears in reports.
- `OPERATIONS_LEDGER_TENANT_CONFIG_JSON`: backend gate that disables Operations Ledger per tenant.
- `capabilities.yaml`: effective cell capabilities after aggregating tenant module settings.
- `API_GATEWAY_ROUTE_GROUPS`: the API route bundles needed by enabled modules.

Operations Ledger is not a separate Kubernetes Deployment. It is code inside analytics, API Gateway, and web. Setting `modules.operationsLedger: false` now hides the tab and makes direct Operations Ledger API calls return forbidden for that tenant. It also bootstraps analytics settings with `enabled: false`, so stale previously-enabled settings do not silently re-enable it.

For services that are real standalone workloads, Helm omits service-pack resources only when every tenant in the cell disables that module. If one tenant still needs the module, the shared workload stays up and tenant gates enforce access. Analytics stays up when any of `analytics`, `lnpr`, or `operationsLedger` remains enabled because those functions share the analytics service pack.
