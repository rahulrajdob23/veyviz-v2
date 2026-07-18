# Tenant Discovery And Workspace Name RCA

Date: 2026-07-12

## Failure

Known tenant users could remain on the workspace discovery page, shared users
were not offered their tenant choices, and the dashboard displayed the generic
name `Veyviz` instead of the tenant workspace name.

## Root Cause

Two independent runtime contracts were incomplete:

1. IAM had the Keycloak realm lookup implementation, but its production pod did
   not mount the operator-owned Keycloak admin credentials. After the mount was
   added, Keycloak still rejected the network path because IAM egress was
   allowed while Keycloak ingress from IAM on TCP 8080 was not.
2. Analytics already resolved dashboard workspace names from
   `TENANT_WORKSPACE_CATALOG_JSON`, but Helm supplied that catalog only to Web
   and Topology. Analytics therefore used its generic fallback.

## Repair

- IAM reads the existing Keycloak admin username and password from CSI-mounted
  files. Terraform grants IAM read access to those two operator-owned secrets;
  Terraform does not generate or replace their values.
- Helm permits the exact IAM-to-Keycloak TCP 8080 path in both directions and
  rolls IAM when the discovery secret contract changes.
- Analytics receives the same Helm-managed workspace catalog as Web and rolls
  when the catalog changes.
- A deployment guard test requires the credential mount, IAM secret grants,
  Keycloak network path, and Analytics catalog wiring.

## Live Proof

Helm revision 357 is deployed. Public discovery returns the KGF workspace for a
KGF-only user, the Pukalakkatt workspace for a Pukalakkatt-only user, and both
workspaces for a shared user. Chromium displayed both workspace buttons. The
authenticated KGF dashboard heading displayed `Full Screen Cinemas`.

Evidence: `artifacts/product-readiness/tenant-discovery-workspace-name-live-proof.json`.

## Recurrence Prevention

The focused deployment test fails if either half of the isolated network path
is absent. IAM tests prove mounted-file credential resolution. Dashboard
telemetry tests prove the workspace catalog remains the source of the displayed
tenant name.
