# GKE Operator Input Contract

This Lane 3 contract is planning and validation only.

No cloud commands are run by this lane.
No images are pushed by this lane.
No real project IDs, registry hosts, service account emails, bucket names, DNS names, secret values, private keys, or credentials belong in Git.

Operator-owned values must be supplied outside Git before any real image push, GKE bootstrap, WIF binding, Secret Manager binding, database wiring, DNS/certificate setup, or deployment action.

## Purpose

Lane 3 defines the required operator input file and the preflight validator that later execution lanes must call before they produce any command plan or perform any cloud action.

The placeholder example is:

```text
examples/gke/operator-inputs.placeholder.yaml
```

The validator is:

```powershell
node tools/gke/validate-operator-inputs.mjs <operator-inputs.yaml> --mode plan
node tools/gke/validate-operator-inputs.mjs <operator-inputs.yaml> --mode execute --confirm-production --confirm-cloud-mutation
```

`plan` mode may use placeholders. `execute` mode blocks placeholders and requires explicit confirmation flags when `environment.environmentName` is `prod` or `production`.

## Required Input Groups

| Group | Required fields | Why it is required before execution |
| --- | --- | --- |
| Environment | `environment.environmentName`, `environment.tenantProfile` | Selects dev, stage, or production posture and tenant/cell profile. |
| GCP | `gcp.projectId`, `gcp.region` | Scopes all future GKE, Artifact Registry, Secret Manager, database, Redis, and GCS commands. |
| GKE | `gke.clusterName` | Identifies the target cluster for future bootstrap and validation commands. |
| Artifact Registry | `artifactRegistry.location`, `artifactRegistry.repository` | Required before image tag, publish, scan, signing, and digest capture lanes. |
| Image release | `imageRelease.tagPolicy`, `imageRelease.signingMode`, `imageRelease.sbomMode`, `imageRelease.provenanceMode` | Required before build artifacts can be accepted for registry publish or production pinning. |
| DNS | `dns.managedZone`, `dns.appHostname`, `dns.idpHostname`, `dns.machineIngressHostname` | Separates browser, IdP, and machine ingress host ownership before ingress work. |
| Secret Manager | `secretManager.secretPathConvention` | Names secret resources without committing values. |
| Workload Identity | `wif.gsaNamingConvention` | Defines how KSAs map to operator-owned GSAs without service-account JSON keys. |
| Cloud SQL | `dataPlane.cloudSql.keycloakInstance`, `dataPlane.cloudSql.forensicsInstance` | Required for Keycloak and forensics PostgreSQL authority. |
| Mongo | `dataPlane.mongo.provider`, `dataPlane.mongo.uriSource` | Required for topology, alerts, analytics, watchlist, recordings, reports, and dashboard metadata authority. |
| Redis | `dataPlane.redis.instance` | Required for transient cache, coordination, streams, and pubsub only. |
| GCS | `dataPlane.gcs.alertsBucket`, `dataPlane.gcs.watchlistBucket`, `dataPlane.gcs.recordingsBucket`, `dataPlane.gcs.reportsBucket`, `dataPlane.gcs.forensicsBucket`, `dataPlane.gcs.veleroBucket` | Required for object payload and cluster-object recovery scope. |
| Ingress | `ingress.certManagerIssuerMode`, `ingress.gatewayMode` | Required before certificate and public/private Gateway decisions. |
| Media | `media.turnEdgeMode` | Required because TURN edge addressing is separate from public HTTPS. |

## Validator Rules

The validator must:

- Accept only an explicit YAML path.
- Require `--mode plan` or `--mode execute`.
- Fail if any required field is missing.
- Pass placeholder values only in `plan` mode.
- Fail if placeholder values remain in `execute` mode.
- Fail if private key material is embedded.
- Fail if service account JSON key content is embedded.
- Fail if secret-like values are embedded under sensitive keys.
- Fail if credential-bearing URIs are embedded.
- Fail if production execute mode is requested without `--confirm-production`.
- Fail if production execute mode is requested without `--confirm-cloud-mutation`.
- Print checked, skipped, and blocked counts for every run.

The validator is a local preflight gate only. It does not run `gcloud`, `kubectl`, Docker, registry, DNS, IAM, Secret Manager, database, bucket, or deployment commands.

## Required Validation

Run:

```powershell
node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode execute
git diff --check
```

Expected:

- `plan` mode passes for the placeholder example.
- `execute` mode fails because placeholders remain.
- `git diff --check` has no output.

Then scan changed files for real project IDs, registry hosts, service-account keys, service account emails, private keys, credential-bearing URIs, DNS names, bucket names, and secret values. Detector strings inside the validator are not credentials; actual values remain forbidden.

## Blocked Until Operator Inputs Exist

The following remain blocked until an operator provides reviewed values outside Git:

- Image push and Artifact Registry publish.
- SBOM, signing, provenance, scan evidence, and digest capture against real images.
- GKE bootstrap.
- WIF and Secret Manager IAM binding.
- Cloud SQL, Mongo, Redis, and GCS provisioning or wiring.
- DNS, certificate, Gateway, mTLS, TURN, and ingress changes.
- Platform-core live deployment.
- Media live proof.
- Production cutover or enterprise readiness claims.
