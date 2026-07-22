# Sparemate / Indian Oil dependency audit

This is a sanitized, read-only audit. It contains no credentials, secret payloads,
database records, or customer media. No production resource was changed or deleted.

## Runtime facts observed before the Sparemate rollout

- GCP project: `veyviz-product`.
- GKE context: `veyviz-product-gke-asia-south1` in `asia-south1`.
- Helm release: `veyviz-product`, namespace `veyviz-product`, revision `99`, deployed.
- The deployed tenant catalogue and Mobile allowlist include `indian-oil-corp` and do not include `sparemate`.
- Indian Oil has one explicit discovery identity in the deployed catalogue.
- Indian Oil has Operations Ledger and Forensics disabled in the deployed catalogue.
- The public OIDC metadata endpoint for `indian-oil-corp` returns HTTP `200`; the endpoint for `sparemate` returns HTTP `404` before rollout.
- The deployed Keycloak bootstrap catalogue contains three Indian Oil bootstrap identity roles. Identity names and credentials are intentionally omitted here.
- No GCP Secret Manager secret name and no Kubernetes Secret object name contains `indian`, `indian-oil-corp`, or `sparemate`. This does not prove absence of data in shared/operator-managed secrets.
- Runtime workloads and databases are shared services. Kubernetes object names do not provide a safe basis for deleting tenant data.

## Dependencies requiring quarantine

1. The live Indian Oil Keycloak realm exists and may contain users, sessions, roles, and clients beyond the bootstrap declarations.
2. Shared service databases may contain Indian Oil rows/documents. They were not read or mutated during this audit.
3. Shared object storage may contain Indian Oil media or reports. It was not enumerated or mutated during this audit.
4. Previously issued Indian Oil access or refresh tokens may remain valid until the realm/client is disabled or token lifetime expires.
5. Historical deployment inputs and documentation still mention Indian Oil. Historical evidence must not be rewritten or treated as an active production allowlist.

Therefore Indian Oil must be removed from discovery and active allowlists first, while its realm and data remain quarantined. Permanent realm/data/media deletion requires a separate, explicit approval after a count-only dependency inventory, retention review, token revocation plan, and tested rollback.

## Release invariants

- `sparemate` is a new tenant ID, never an alias of `indian-oil-corp`.
- Active tenant catalogue, Mobile allowlist, and Keycloak runtime allowlist contain the same tenant set.
- Indian Oil is absent from active discovery, allowlists, and future bootstrap jobs.
- Sparemate discovery is limited to explicitly provisioned identities; no domain-wide discovery is enabled during pre-onboarding.
- Sparemate Operations Ledger and Forensics are false in the tenant catalogue and are rejected by their API boundaries, not merely hidden in navigation.
- Existing tenant-scoped storage and authorization paths retain wrong-tenant denial.

Focused source gate:

```text
node tools/security/check-sparemate-tenant-isolation.mjs
node --test tools/security/check-sparemate-tenant-isolation.test.mjs
```
