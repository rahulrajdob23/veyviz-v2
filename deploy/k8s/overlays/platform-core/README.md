# Platform Core Overlay Entrypoints

These Kustomize entrypoints render only the `platform-core` migration slice
with its foundation, security, connectivity, and ingress placeholders.

Entrypoints:

- `local-smoke`
- `env/dev`
- `env/stage`
- `env/prod`
- `cells/shared`
- `cells/premium-cell`

Guardrails:

- Placeholder-only cloud identity and Secret Manager references.
- No real project IDs, hosts, bucket names, or secret values.
- No live Workload Identity service account annotations beyond placeholder
  templates inherited from the security scaffold.
- `PlatformCoreOverlayProfile.spec.deployBindingRefs` lists the config maps,
  service accounts, secret placeholders, WIF profile, and DB endpoint refs that
  later env/cell overlays must fill.
- Connectivity and ingress remain intent placeholders; no cloud bootstrap is
  implemented here.
- `local-smoke` is the only non-cloud startup path. It renders Kubernetes-native
  resources with pinned HTTP smoke containers and no Secret Manager CSI,
  External Secrets, Workload Identity, real project IDs, or custom scaffold CRs.
