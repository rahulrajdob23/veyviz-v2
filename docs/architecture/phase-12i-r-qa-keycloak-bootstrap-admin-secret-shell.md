# Phase 12I-R QA Keycloak Bootstrap Admin Secret Shell

`statusClass=blocked`

Phase 12I-R records the current durable admin secret delivery truth. All 12 QA Keycloak runtime Secret Manager metadata shells now exist, all 12 rendered refs now have enabled versions without printing values, the QA Helm release `veyviz-qa` is deployed at revision 67, and Phase 12O proves product super-admin RBAC and admin audit readback. QA Helm release veyviz-qa is deployed at revision 67. Durable Keycloak bootstrap recovery is still blocked until Terraform backend/import/plan is complete and the admin bootstrap/recovery path is re-proven end-to-end from Terraform/Helm after the earlier live admin/RBAC repair.

All 12 rendered Secret Manager refs now have enabled versions without printing values. No secret value was decoded to output, printed, or committed.

Current metadata-only probes show the Helm-managed path is live: `serviceaccount/keycloak`, `SecretProviderClass/keycloak-runtime-secret-provider`, `SecretSync/keycloak-runtime-secrets`, and the synced `keycloak-runtime-secrets` Kubernetes Secret exist. `helm list -n veyviz-qa` reports release `veyviz-qa` revision 67 as deployed. The remaining blocker is no longer Helm absence or SecretSync provider failure; it is Terraform backend/import/plan plus recovery proof from source-backed desired state.

## Live Evidence

- `stream=A`
- `streamBranch=codex/stream-b-admin-secret-recovery`
- `qaProjectId=veyviz-qa`
- `qaSecretName=veyviz-qa-premium-cell-keycloak-bootstrap-admin-password`
- `qaSecretMetadataPresent=true`
- `qaSecretEnabledVersionPresent=true`
- `secretValueAdded=true`
- `secretValuesPrinted=false`
- `secretValuesDecoded=false`
- `productAdminRbacProofPassed=true`
- `adminAuditProofPassed=true`
- `qaRenderedKeycloakRuntimeSecretRefsTotal=12`
- `qaRenderedKeycloakRuntimeSecretRefsWithSecretPresent=12`
- `qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion=12`
- `qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersionLiveCount=0`
- `qaRenderedKeycloakRuntimeSecretRefsExistingRuntimeSourceDiscovered=true`
- `qaRuntimeBootstrapSecretContainsAllNineMissingRefs=false`
- `qaWebAuthBootstrapSecretContainsAllNineMissingRefs=false`
- `qaSecretSyncLiveProbeResult=create-succeeded`
- `qaSecretSyncConditionObserved=Create=True:CreateSucceeded; Update=True:UpdateNoValueChangeSucceeded`
- `qaHelmListProbeResult=release-present-revision-67`
- `keycloakServiceAccountLiveProbeResult=present`
- `liveKeycloakDeploymentSecretSource=keycloak-runtime-secrets`
- `liveKeycloakUsesHelmSecretSync=true`
- `liveKeycloakServiceAccountPresent=true`
- `keycloakRuntimeSecretProviderApplied=true`
- `keycloakRuntimeSecretSyncApplied=true`
- `keycloakRuntimeSyncedSecretPresent=true`

Observed metadata resource:

`projects/283484529137/secrets/veyviz-qa-premium-cell-keycloak-bootstrap-admin-password`

Observed labels:

- `managed-by=codex`
- `phase=12i-r`
- `environment=qa`
- `purpose=keycloak-bootstrap-admin`

## Still Blocked

- All 12 QA Keycloak runtime Secret Manager metadata shells exist and have enabled versions without printing values.
- QA Helm release `veyviz-qa` is deployed at revision 67.
- QA Helm-rendered `keycloak-runtime-secrets` SecretSync reports `CreateSucceeded` and created the synced runtime secret.
- QA live Keycloak uses the Helm-rendered `keycloak` service account and `keycloak-runtime-secrets` path.
- QA Terraform backend/apply remains blocked, so the metadata-only Secret Manager refs are live drift until imported or reconciled.
- Durable admin bootstrap/recovery still needs Terraform import/plan and Helm hook/recovery proof after the earlier live admin/RBAC repair.
- Public service-client mTLS ingress and external AI ingest proof remain blocked.

`productionReady=false`

## Rollback

```powershell
gcloud secrets delete <metadata-only-keycloak-runtime-secret-shell> --project=veyviz-qa
```
