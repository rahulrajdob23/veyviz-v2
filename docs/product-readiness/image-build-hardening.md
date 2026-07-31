# Image build hardening — what is settled

Written 2026-07-31 so the next person does not re-run experiments this repo has
already run. Everything below is a conclusion with its evidence named, not an
opinion.

## The posture we hold

Every first-party image is multi-stage, runs as a non-root user, and installs
production dependencies only. Twenty-two Node services and `apps/web` build on
a digest-pinned Alpine `node` base; `cloud-processor` and `live-transcoder`
build on `cgr.dev/chainguard/python`, which is already a hardened minimal image
and needs nothing further.

No Dockerfile in this repo uses a broad `COPY . .`. Every one copies named
paths. `tools/security/docker-build-context-check.mjs` enforces that for
`apps/web` and `services/signaling`; the rest hold it by convention, and it is
worth re-checking with a grep before assuming a new image is safe.

## No package manager in a production runtime

Twenty-two of the twenty-three Node runner stages — everything except
`runtime-config-refresher`, which is a documented exception below — call one
helper, `docker/strip-package-managers.sh`. It removes `npm`, `npx`, `corepack`,
`pnpm`, `pnpx`, `yarn` and `yarnpkg`, then **fails the build if any of them is
still on `PATH`**. Nothing starts through a package manager — every `CMD` is
`node <entrypoint>` directly, and no Kubernetes probe or lifecycle hook shells
out to one — so removing them changes no behaviour and deletes attack surface.

The helper exists instead of a `rm -f` list pasted into each Dockerfile because
`rm -f` on a path the base image has moved **succeeds silently and ships an
image with npm still in it**. That is fail-open, and it had already happened:
the earlier per-file lists named only npm, npx and corepack, while the official
Node images also ship Yarn (`/opt/yarn-v*` with `yarn`/`yarnpkg` shims in
`/usr/local/bin`), and `corepack enable` adds more shims still. The
`command -v` postcondition is the part that matters — it does not care where a
future base puts these, only that none of them answers afterwards.

It is mounted rather than copied:

```
RUN --mount=type=bind,source=docker/strip-package-managers.sh,target=/strip-package-managers.sh \
  sh /strip-package-managers.sh
```

so the script itself never becomes a layer. This needs BuildKit, which every one
of these Dockerfiles already requires for its `--mount=type=cache` install step.

**This does not shrink the image.** A `RUN rm` in a derived layer writes
whiteouts over bytes the base layers still carry, so the pulled image is
marginally _larger_, not smaller. The value here is runtime attack surface: a
process that gets a shell in a running container cannot install and execute
arbitrary packages. Anyone who wants the bytes back needs a
package-manager-free runtime base that never introduces them, and would have to
measure it.

Two exceptions, both intentional:

- `services/runtime-config-refresher` — local Compose only, runs as root by
  documented design because it writes into host bind mounts and talks to the
  Docker socket.
- `tools/redis`, `tools/mock-camera-publisher` — one-shot local job and dev
  tool, not shipped services.

## Distroless is a measured no-go, not an open question

`docs/web-simplification/bundle-pilot.md` ran the 2×2 of base image against
bundling, three container starts per cell, against real datastores. Distroless
**cost** 5.5% resident memory on `legal` and 9.4% on `policy-audit`, and saved
23 MB of image size. Bundling cost up to 15.5% RSS. The current production
shape — Alpine `node` base, unbundled, pruned `node_modules` — was the best
cell of the four.

On a single-node cost target, memory is the constraint and registry bytes are
not. Trading resident memory for image size is the wrong direction here.

Beyond that, three images could not adopt it even if the numbers favoured it:
`reports` installs Alpine Chromium to print the enterprise PDF, `recordings`
installs `ffmpeg`, and `apps/web` needs the native `canvas` runtime
dependencies. Keep both `Dockerfile.pilot` harnesses — they are archived, build
nothing, and are the reproduction path named at `bundle-pilot.md:284`. Deleting
them makes the decision above unreproducible and invites someone to re-argue it
from scratch.

## Two things that were on the open-items list and are not real

- **coturn running as root.** Closed in commits `2cffe7c2` and `d8961c89`.
  `deploy/k8s/base/live-video/turn/workload.yaml` reads `runAsNonRoot: true`,
  `runAsUser: 65534`, `allowPrivilegeEscalation: false`, read-only root
  filesystem, all capabilities dropped. The uid is not arbitrary — 65534 is the
  coturn image's own identity, and a wrong uid makes coturn silently drop its
  TLS listeners while the readiness probe stays green. Do not "tidy" it.
- **`docker/internal-tls-proxy` running as root.** It was dead, not unhardened.
  Local Compose runs stock `caddy` and mounts only the `Caddyfile` from that
  directory; no Cloud Build step and no Compose `build:` ever referenced the
  socat Dockerfile. The Dockerfile and its entrypoint are deleted; the
  `Caddyfile` stays because Compose uses it.

## Keep `.dockerignore` and `.gcloudignore` in sync

They sit next to each other, they are near-identical, and they have already
drifted apart once — `.gcloudignore` excluded downloaded Terraform providers,
backup and rendered output while `.dockerignore` did not, so every image build
uploaded them. When you add an exclusion to one, add it to the other in the
same change, or write down why it belongs in only one.

Measured with `du` over this worktree, the build context drops from **602 MB to
roughly 32 MB**. (`du` matches by basename where `.dockerignore` matches by path
pattern, so treat the second figure as close rather than exact.) The bulk of it
was `.archex` 258 MB, downloaded Terraform providers 174 MB, `.tokensave`
94 MB, `apps/mobile` 35 MB and `docs` 23 MB — none of which any image reads.

**This changes no shipped image and does not move the bill.** It is Cloud Build
upload time and worker I/O only. Do not present it as a cost saving. The two
Chainguard python services build from narrow contexts of their own and will not
move at all.

## Left open

- **Two Node base digests are in use.** `fb4cd12c…` on 21 images and
  `16e22a55…` on `api-gateway` and `signaling`. Every node pulls two base images
  instead of one, and one of them is necessarily the less-patched. Consolidating
  needs someone to pull both and establish which is newer; guessing would pin
  the estate to the older one.
- **The image size-budget gate has every baseline null**
  (`tools/quality/size-budget-baseline.json`), so it cannot catch a regression
  yet. Record the first baseline from a build that already includes the
  package-manager strip, so the small whiteout overhead it adds is inside the
  baseline rather than showing up later as a regression.
- **Nothing in this document was built.** The Docker engine was not running when
  this work was done. The package-manager strip is asserted from the
  Dockerfiles; the `command -v` postcondition in the helper is what proves it at
  build time, and the first real build is what proves the helper.
- **Three inventories still list the deleted TLS-proxy Dockerfile** —
  `artifacts/architecture/qa-image-build-tagging-plan.json:136`,
  `docs/architecture/qa-image-build-tagging-plan.md:50` and
  `docs/web-simplification/container-hardening-audit.md:260`, plus the generated
  `docs/handover/GENERATED_ARCHITECTURE.md`. No gate catches this:
  `tools/architecture/check-qa-image-build-tagging-plan.mjs:285` checks four
  hard-coded Dockerfile paths, not every recorded one. Those files are outside
  this lane's write lease and were deliberately not edited here.
