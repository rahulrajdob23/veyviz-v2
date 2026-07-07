# ArgoCD Scaffold

This directory contains scaffold-only ArgoCD entrypoints for the Kubernetes
migration. It follows the GitOps hierarchy in
`docs/k8s-gitops-and-env-profiles.md` and points at the existing
`deploy/k8s/overlays` entrypoints plus committed `rendered/k8s` outputs.

Current scope:

- environment `AppProject` placeholders under `projects/`
- environment root `Application` placeholders under `root-apps/`
- cell and tenant `ApplicationSet` placeholders under `applicationsets/`

The manifests are intentionally generic. They do not define real cluster names,
cloud project IDs, repository credentials, Secret Manager values, or live
production sync policy. Replace the `https://git.example.invalid/veyviz/veyviz-hub.git`
repository placeholder during GitOps bootstrap.

Composition mapping:

| ArgoCD scaffold | Source path |
| --- | --- |
| `root-apps/dev.yaml` | `deploy/k8s/overlays/env/dev` + `rendered/k8s/dev` |
| `root-apps/stage.yaml` | `deploy/k8s/overlays/env/stage` + `rendered/k8s/stage` |
| `root-apps/prod.yaml` | `deploy/k8s/overlays/env/prod` + `rendered/k8s/prod` |
| `applicationsets/cells.yaml` | `deploy/k8s/overlays/cells/*` + `rendered/k8s/<env>/<cell>` |
| `applicationsets/tenants.yaml` | `deploy/k8s/overlays/tenants/*` + `rendered/k8s/<env>/<cell>/<tenant>` |

ArgoCD remains a reconciler for committed desired state. Tenant rendering,
capability validation, secret delivery, and cluster inventory binding stay
outside this scaffold.
