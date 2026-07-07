# Platform Core Image Readiness

Scope: `deploy/k8s/base/platform-core` workloads only.

No images were built or pushed while preparing this note. Registry names,
project IDs, and immutable tags below are placeholders that must be supplied by
the release system or operator.

## Readiness Verdict

| Workload | Current manifest image | Dockerfile | Build command found | Real image readiness |
| --- | --- | --- | --- | --- |
| `web` | `web:phase-1-scaffold` | `apps/web/Dockerfile` | `pnpm --filter @veyviz/web run build` | Source-ready, but the manifest still points at a scaffold tag. The Dockerfile builds a standalone Next.js runtime and accepts public `NEXT_PUBLIC_*` build args. |
| `api-gateway-core` | `api-gateway:phase-1-scaffold` | `services/api-gateway/Dockerfile` | `pnpm --filter @veyviz/api-gateway run build` | Source-ready, but the manifest still points at a scaffold tag. The workload name is `api-gateway-core`, but the image name to override is `api-gateway`. |
| `topology-service` | `topology-service:phase-1-scaffold` | `services/topology/Dockerfile` | `pnpm --filter @veyviz/topology run build` | Source-ready, but the manifest still points at a scaffold tag. The Dockerfile defaults `PNPM_INSTALL_OPTIONS=--no-frozen-lockfile`; CI should pass a frozen-lockfile build arg for release images. |
| `keycloak` | `quay.io/keycloak/keycloak:24.0.4` | n/a, upstream image | n/a, upstream image | Real upstream image tag is already present. No repo-local Keycloak Dockerfile exists, which is acceptable unless a custom theme, provider, or import image becomes required. |

## Docker Image Commands

These are the image build command shapes for the three repo-built workloads.
They intentionally use placeholder image coordinates.

```powershell
docker build -f apps/web/Dockerfile -t <registry>/<repo>/web:<immutable-tag> .
docker build -f services/api-gateway/Dockerfile -t <registry>/<repo>/api-gateway:<immutable-tag> .
docker build --build-arg PNPM_INSTALL_OPTIONS=--frozen-lockfile -f services/topology/Dockerfile -t <registry>/<repo>/topology-service:<immutable-tag> .
```

The `web` image may also need public build args, because `apps/web/Dockerfile`
declares `NEXT_PUBLIC_*` build-time args that are inlined into the Next.js client
bundle. Those values are public configuration only and must not include secrets.

Keycloak is not built from this repo. If an environment requires an internal
mirror, mirror the upstream image outside this repo and override
`quay.io/keycloak/keycloak` to a placeholder-safe registry coordinate in the
final overlay.

## Image Gaps

- `web`, `api-gateway-core`, and `topology-service` have usable Dockerfiles, but
  their base manifests still use `phase-1-scaffold` image tags.
- The `env/dev`, `env/stage`, `env/prod`, `cells/shared`, and
  `cells/premium-cell` platform-core overlays currently do not replace those
  scaffold tags with real image coordinates.
- No platform-core-specific root script was found in `package.json` for building
  and pushing the three real images as a release set.
- No repo-local Keycloak Dockerfile exists. This is not a current gap while the
  upstream `quay.io/keycloak/keycloak:24.0.4` image remains sufficient.

## Placeholder-Safe Override Strategy

Keep `deploy/k8s/base/platform-core` scaffold-safe. Do not replace base images
with real registry or project IDs. Add image overrides only in final env or cell
entrypoint overlays after real image publishing exists.

Use Kustomize `images` entries with placeholders until the release pipeline can
render real values:

```yaml
images:
  - name: web
    newName: <registry>/<repo>/web
    newTag: <immutable-tag>
  - name: api-gateway
    newName: <registry>/<repo>/api-gateway
    newTag: <immutable-tag>
  - name: topology-service
    newName: <registry>/<repo>/topology-service
    newTag: <immutable-tag>
  - name: quay.io/keycloak/keycloak
    newName: <registry>/<repo>/keycloak
    newTag: 24.0.4
```

Guidance:

- Use immutable tags or digests from the image publisher, not `latest`.
- Override `api-gateway`, not `api-gateway-core`, because that is the manifest
  image name.
- Omit the Keycloak override if the cluster may pull
  `quay.io/keycloak/keycloak:24.0.4` directly.
- Keep `deploy/k8s/overlays/platform-core/local-smoke` pinned to the current
  `agnhost` fake image strategy; it is a render/smoke scaffold, not a real image
  deployment target.
- For env and cell overlays, pick one final entrypoint layer to own image
  replacement for each rendered target so later Kustomize image transforms do
  not silently override earlier ones.

## Validation Notes

This note is based on:

- `docs/k8s-image-build-inventory.md`
- `deploy/k8s/base/platform-core/**`
- `apps/web/Dockerfile`
- `services/api-gateway/Dockerfile`
- `services/topology/Dockerfile`
- root `package.json`
- `pnpm-workspace.yaml`
