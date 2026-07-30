# Single-file bundle + distroless pilot — legal and policy-audit

Track D task D7. Source-only pilot; nothing here is deployed, pushed, or wired into Cloud
Build, Helm or Terraform. Release verdict stays `NOT_READY`.

Guardrail rows relied on: `docs/web-simplification/guardrails/workload-inventory.md`
row 18 (legal-service, `legalService.enabled`, 100m/256Mi) and row 19
(policy-audit-service, `policyAuditService.enabled`, 100m/256Mi). Both rows are
"breaks if absent" workloads (consent gate at login; 365-day audit trail), so the pilot
adds files beside the production images rather than changing them.

## Headline

**No-go for fleet rollout of single-file bundling.** The spec's 20–40% RSS saving is not
merely unproven — it is measured in the wrong direction. Bundling raised resident memory
on both pilot services. The image-size win is real (-33%) but it is a registry/pull-time
saving, not the memory-request saving the fleet plan was resting on.

## What was built

Per service, three additions, all additive:

| File                                                      | Purpose                                                                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `services/<svc>/package.json` → `build:bundle`            | esbuild `dist/main.js` → `dist-bundle/main.js`                                                                                       |
| `services/<svc>/package.json` → devDep `esbuild@^0.25.10` | the bundler; already resolved in the workspace via `@nestjs/cli`, so the lockfile change is peer-key churn plus two importer entries |
| `services/<svc>/Dockerfile.pilot`                         | distroless runtime stage carrying only the bundle                                                                                    |

`.gitignore` and `.dockerignore` both gained `**/dist-bundle`. The `.dockerignore` entry is
load-bearing: without it `COPY services/legal ./services/legal` would carry a host-built
bundle into the builder stage, and a failed in-container `build:bundle` would silently ship
the host artifact.

Production `Dockerfile`s for both services are untouched.

### Tooling deviation from the spec

The spec said SWC. SWC is a transpiler; its bundler (`spack`) is experimental and
unmaintained for this shape. **esbuild** was used instead. `tsc`/`nest build` still own
typecheck and emit — esbuild only bundles the already-compiled `dist/main.js`, so decorator
metadata is produced by TypeScript exactly as today and the bundler never sees TS.

### The `--external` list, entry by entry

All eleven entries are packages reached only through NestJS's `loadPackage` /
`optionalRequire` try-catch escape hatches for transports neither service uses. `grep` over
`services/legal/src` and `services/policy-audit/src` finds zero references to any of them.

| External                                                                                                 | Why                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@nestjs/websockets/socket-module`                                                                       | not installed; `nest-microservice.js` optional-requires it. Hard esbuild error without this.                                                                                    |
| `kafkajs`                                                                                                | not installed; `kafka-reply-partition-assigner.js` + `server-kafka.js`. Hard error.                                                                                             |
| `amqplib`, `amqp-connection-manager`                                                                     | not installed; `server-rmq.js`. Hard error.                                                                                                                                     |
| `ioredis`, `mqtt`, `nats`, `@grpc/grpc-js`, `@grpc/proto-loader`, `class-validator`, `class-transformer` | **resolvable** in the pnpm virtual store, so esbuild would bundle them — dead weight only. Removing them cut the legal bundle 9.4 MB → 6.6 MB and policy-audit 5.9 MB → 3.3 MB. |

Leaving the first four external is what makes the pattern safe: at runtime the require
throws `MODULE_NOT_FOUND` inside Nest's own try-catch, which is precisely the "transport not
installed" path Nest already handles.

### `--keep-names` is not optional here

esbuild renames symbols when bundling. `services/legal/src/legal.module.ts` registers
Mongoose models by `LegalDocumentEntity.name` / `LegalAcceptanceEntity.name`, and Mongoose
derives the **collection name** from that string. A rename collision would silently point
the service at a different collection. `--keep-names` removes the hazard; the visible proof
is that Nest's own logger context went back from `_InstanceLoader` to `InstanceLoader` once
the flag was added. Any fleet rollout must keep this flag.

### No require-stub was needed

The plan allowed for one. Neither service needs it: `@nestjs/platform-express`, which
`NestFactory.create` loads dynamically, resolves from `@nestjs/core`'s virtual store
directory and is bundled (43 references in the policy-audit bundle). Both bundles start
under `node dist-bundle/main.js` with no `MODULE_NOT_FOUND`.

## Measurements

Host: Windows 11 / Docker Desktop 29.3.1 (WSL2 backend), 7.569 GiB container memory limit.
Memory figure is `docker stats --no-stream` MEM USAGE — the cgroup working set, an RSS proxy,
not `ps` RSS. Three samples per image. Both sides of each comparison ran the identical
protocol, so the delta is meaningful even though the absolute number is Docker's.

### Resident memory

| Service      | Image    | Samples                 | Settled        |
| ------------ | -------- | ----------------------- | -------------- |
| legal        | baseline | 37.86, 37.86, 38.05 MiB | **~37.9 MiB**  |
| legal        | pilot    | 63.04, 63.29, 52.18 MiB | **~52–63 MiB** |
| policy-audit | baseline | 27.35, 27.35, 27.35 MiB | **27.35 MiB**  |
| policy-audit | pilot    | 35.25, 35.25, 35.25 MiB | **35.25 MiB**  |

legal **+37% to +67%**. policy-audit **+29%**. Both worse.

Sampling windows differ by service and this is deliberate. policy-audit reaches a fully
started state (HTTP routes mapped, microservice listening) and was sampled at T+60 s.
legal's `MongooseModule.forRootAsync` throws and takes the process down once server
selection times out, so legal was sampled at T+18 s — inside the connect-retry window,
after all modules are loaded. Same window on both legal images.

Working hypothesis for the regression, **not verified**: a 3.4–6.8 MB single script is
parsed as one unit and its source string stays resident, whereas `require()` reads many
small files and V8 can lazily compile and release more of them. Verifying this is not worth
doing unless someone wants to reopen the go/no-go.

### Image size

| Service      | Baseline | Pilot  | Δ                 |
| ------------ | -------- | ------ | ----------------- |
| legal        | 265 MB   | 178 MB | **-87 MB (-33%)** |
| policy-audit | 258 MB   | 175 MB | **-83 MB (-32%)** |

Attribution from `docker history`, legal:

- app layers 61.9 MB (`/out` node_modules) + 0.5 MB (`dist`) → 6.69 MB (bundle): **-55.7 MB, from bundling**
- base `node:20` ~202.6 MB → `gcr.io/distroless/nodejs20-debian12:nonroot` ~171.3 MB: **-31.3 MB, from distroless**

policy-audit is the same shape: 57 MB + 0.365 MB → 3.62 MB.

## Recommendation

1. **Do not roll single-file bundling across the fleet.** It costs RSS on both shapes
   tested, and RSS is what the 256Mi requests in guardrail rows 18/19 are sized against.
   The 20–40% estimate in the program spec should be struck, not re-labelled "unproven".
2. **Distroless without bundling is a separable lever and was not disproven.** It accounts
   for ~31 MB of the image saving on its own, drops the shell and package manager from the
   runtime, and does not touch module loading — so it should not carry the RSS penalty.
   It needs its own pilot before anyone claims a number; this one did not build that variant.
3. Keep these two pilots on the branch as evidence. Rolling back is deleting
   `Dockerfile.pilot` ×2, the `build:bundle` scripts, the two `esbuild` devDependencies and
   this document. Production images, Helm values and Terraform never referenced any of it.

## Reproducing

```bash
# bundles
npx pnpm@9.12.3 --filter @veyviz/legal build && npx pnpm@9.12.3 --filter @veyviz/legal build:bundle
npx pnpm@9.12.3 --filter @veyviz/policy-audit build && npx pnpm@9.12.3 --filter @veyviz/policy-audit build:bundle

# boot past module resolution (both stop at their datastore, which is the pass condition)
INTERNAL_SERVICE_TOKEN=stub node services/legal/dist-bundle/main.js
POLICY_AUDIT_SERVICE_TLS_ENABLED=false node services/policy-audit/dist-bundle/main.js

# images (local only — never push these tags)
docker build -f services/legal/Dockerfile        -t veyviz-d7/legal:baseline .
docker build -f services/legal/Dockerfile.pilot  -t veyviz-d7/legal:pilot .
docker build -f services/policy-audit/Dockerfile       -t veyviz-d7/policy-audit:baseline .
docker build -f services/policy-audit/Dockerfile.pilot -t veyviz-d7/policy-audit:pilot .
docker image ls | grep veyviz-d7

# memory, per image: start, settle, three samples
docker run -d --name probe -e INTERNAL_SERVICE_TOKEN=stub \
  -e LEGAL_MONGO_URI=mongodb://127.0.0.1:27017/veyviz_legal veyviz-d7/legal:baseline
sleep 18 && docker stats --no-stream --format '{{.MemUsage}}' probe
docker rm -f probe

# cleanup
docker image rm veyviz-d7/legal:baseline veyviz-d7/legal:pilot \
  veyviz-d7/policy-audit:baseline veyviz-d7/policy-audit:pilot
```

## Verification run for this pilot

- `npx pnpm@9.12.3 --filter @veyviz/legal test` — 9 pass, 0 fail
- `npx pnpm@9.12.3 --filter @veyviz/policy-audit test -- --runInBand` — 6 suites, 21 pass, 0 fail
- both bundles boot: legal reaches `MongooseModule dependencies initialized`, policy-audit
  reaches `Nest application successfully started` with all four routes mapped
- all four images build clean; sizes and memory as tabled above
