# Runtime Config Controller Image Readiness

Scope: `services/runtime-config-controller` production image readiness for the
GKE Day 2 handover.

No image was pushed, no registry value was introduced, and the Kubernetes
manifest image remains `runtime-config-controller:phase-1-scaffold`.

## Build Command

Run from the repository root:

```powershell
docker build -f services/runtime-config-controller/Dockerfile -t runtime-config-controller:phase-1-scaffold .
```

The Dockerfile uses the repository workspace as the build context because the
controller depends on `libs/runtime-config`.

## Image Shape

- Base image: `node:20-alpine`.
- Build stage installs with `pnpm --frozen-lockfile`.
- Build stage compiles `@veyviz/runtime-config` and
  `@veyviz/runtime-config-controller`.
- Runtime stage receives `pnpm deploy --prod --no-optional` output only.
- Runtime user is UID/GID `10001`, matching the Kubernetes deployment security
  context.
- Runtime command is `node dist/main.js`.
- Health port is `4012`, matching `RUNTIME_CONFIG_CONTROLLER_HTTP_PORT` and the
  deployment probes.

## Production Safety Notes

- The controller image does not include `dockerode`.
- The controller image does not mount or require `docker.sock`.
- The controller image does not rely on Docker Compose labels, service names, or
  restart orchestration.
- Runtime configuration convergence is Kubernetes-native through the controller
  code path described in
  `docs/adr/ADR-003-runtime-config-controller-replacement.md`.
- Registry naming and digest pinning remain future release work; do not replace
  the scaffold image tag until the GKE image registry convention is chosen.

## Local Checks

Cheap local validation:

```powershell
pnpm --filter @veyviz/runtime-config-controller run test
node tools/k8s/validate-image-inventory.mjs
git diff --check
```

Optional image build validation, if Docker is available:

```powershell
docker build -f services/runtime-config-controller/Dockerfile -t runtime-config-controller:phase-1-scaffold .
```
