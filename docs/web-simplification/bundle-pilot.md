# Single-file bundle + distroless pilot — legal and policy-audit

Track D task D7. Source-only pilot; nothing here is deployed, pushed, or wired into Cloud
Build, Helm or Terraform. Release verdict stays `NOT_READY`.

Guardrail rows relied on: `docs/web-simplification/guardrails/workload-inventory.md`
row 18 (legal-service, `legalService.enabled`, 100m/256Mi) and row 19
(policy-audit-service, `policyAuditService.enabled`, 100m/256Mi). Both rows are
"breaks if absent" workloads (consent gate at login; 365-day audit trail), so the pilot
adds files beside the production images rather than changing them.

## Headline

**No-go for fleet rollout — of both levers, not just bundling.** The spec's 20–40% RSS
saving is disproven. Measured as a 2×2 (base image × bundling) against real datastores at
steady state, the production shape is the best or joint-best cell on RSS for both services;
every other cell is neutral or worse. The image-size win is real and large (-32%) but it is
a registry/pull-time saving, not the memory-request saving the fleet plan rested on.

The correction that matters most is to this document's own first revision, which measured
only one pilot cell and therefore **could not attribute** the RSS regression to bundling. It
guessed that distroless-without-bundling "should not carry the RSS penalty". It does:
+12.5% on legal, +7.0% on policy-audit. That guess is now replaced by a measurement.

## What was built

Per service, three additions, all additive:

| File                                                      | Purpose                                                                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `services/<svc>/package.json` → `build:bundle`            | esbuild `dist/main.js` → `dist-bundle/main.js`                                                                                       |
| `services/<svc>/package.json` → devDep `esbuild@^0.25.10` | the bundler; already resolved in the workspace via `@nestjs/cli`, so the lockfile change is peer-key churn plus two importer entries |
| `services/<svc>/Dockerfile.pilot`                         | three runner stages, one per non-production cell of the 2×2                                                                          |

`.gitignore` and `.dockerignore` both gained `**/dist-bundle`. The `.dockerignore` entry is
load-bearing: without it `COPY services/legal ./services/legal` would carry a host-built
bundle into the builder stage, and a failed in-container `build:bundle` would silently ship
the host artifact.

Production `Dockerfile`s for both services are untouched. `esbuild` is a devDependency, so
`pnpm deploy --prod` prunes it and no production runtime tree changes.

### The 2×2, and why the Dockerfile has three runner stages

Bundling and the distroless base are independent variables. Changing both at once, as the
first revision did, yields a number that cannot be attributed. `Dockerfile.pilot` therefore
carries one stage per non-production cell; production is the fourth cell.

| cell                                               | base                       | app payload           |
| -------------------------------------------------- | -------------------------- | --------------------- |
| production `Dockerfile` (built as tag `baseline`)  | `node:20` (digest-pinned)  | pruned `node_modules` |
| `--target bundle-node`                             | `node:20` (digest-pinned)  | one esbuild bundle    |
| `--target unbundled-distroless`                    | distroless (digest-pinned) | pruned `node_modules` |
| `--target bundle-distroless` (default, last stage) | distroless (digest-pinned) | one esbuild bundle    |

Both bases are digest-pinned. `gcr.io/distroless/nodejs20-debian12:nonroot` is a mutable
tag; leaving it floating would make every number below unreproducible. The
`unbundled-distroless` stage reuses the same `pnpm deploy --prod` + `prune-node-runtime`
sequence the production image runs, so that cell differs from production in base image only.

Known difference from production, accepted for a pilot: the distroless cells run as the base
image's `nonroot` uid 65532, production runs as uid 10001. Both are non-root; nothing in
either service reads uid.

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

### `--keep-names` — kept, but the first revision's reason for it was wrong

The first revision claimed Mongoose derives legal's **collection names** from the entity
class names, so an esbuild rename would silently repoint the service at another collection.
**That is false.** Both legal schemas pin the collection explicitly:
`services/legal/src/models/legal-document.model.ts:4` (`collection: 'legal_documents'`) and
`services/legal/src/models/legal-acceptance.model.ts:4` (`collection: 'legal_acceptances'`).
The 2026-07-30 run confirms it from the other end: a fresh Mongo came out of the legal runs
holding exactly `legal_acceptances` and `legal_documents`
(`bundle-pilot-raw.txt`, teardown section).

What the class name actually feeds is the Nest DI token —
`LegalDocumentEntity.name` at `services/legal/src/legal.module.ts:14-15` and the matching
`@InjectModel(LegalDocumentEntity.name)` at `services/legal/src/legal.service.ts:102,104`.
Both sides read `.name` off the same binding, so a rename is self-consistent and the token
still matches. No `--minify` is passed, so esbuild renames only on collision, and only by
prefixing (observed: Nest's logger context read `_InstanceLoader` until the flag was added).

So `--keep-names` is **defensive here, not proven load-bearing**. Keep it on any fleet
rollout anyway: it costs nothing, it keeps logger contexts and `.name`-derived diagnostics
readable, and it removes a whole class of hazard for services that might not pin collections.
A scan of every `*.model.ts` under `services/*/src` found exactly one file with `@Schema`
blocks lacking `collection:` — `services/reports/src/models/report-settings.model.ts:4,20,37`
— and all three are `_id: false` sub-document schemas that are never collections. Every
top-level schema in the fleet pins its collection name.

### No require-stub was needed

The plan allowed for one. Neither service needs it: `@nestjs/platform-express`, which
`NestFactory.create` loads dynamically, resolves from `@nestjs/core`'s virtual store
directory and is bundled (43 references in the policy-audit bundle). Both bundles start
under `node dist-bundle/main.js` with no `MODULE_NOT_FOUND`.

## Measurements

Run 2026-07-30, 05:11–11:00 UTC. Host: Windows 11 / Docker Desktop 29.3.1 (WSL2 backend),
7.569 GiB container memory limit. Harness: `bundle-pilot-measure.sh` (committed beside this
file byte-for-byte as it ran, so its internal usage line still shows the scratch name
`d7-measure.sh`). Its raw output, including
per-image config digests, every sample and the container log tails, is `bundle-pilot-raw.txt`
(named `.txt` because `.gitignore:43` excludes `*.log`).

Protocol, identical for all eight images:

- Real datastore attached on a shared Docker network — `mongo:7` for legal,
  `postgres:15-alpine` for policy-audit — so every cell reaches a **started** state rather
  than a connect-retry loop. Verified per cell from the container log tail: legal reaches
  `Nest microservice successfully started`, policy-audit reaches
  `Nest application successfully started` with all four routes mapped.
- policy-audit additionally runs with internal TLS **enabled** and a cert/key pair mounted at
  `/run/internal-http-pki`, matching its production posture.
- Single sampling window for every cell: settle 60 s, then five `docker stats --no-stream`
  samples at 2 s spacing. Figures below are the median.
- Container state and restart count recorded per cell; all eight read `running restarts=0`.

Read the ceilings before quoting these numbers:

- `MEM USAGE` is the cgroup working set, an **RSS proxy**, not `ps` RSS. The absolute value
  is Docker's; the claim is the delta between cells measured the same way.
- **One container run per cell.** Within-run spread was tiny (policy-audit identical to two
  decimals across all five samples; legal ≤1%), but run-to-run variance was not measured.
  Treat sub-1 MiB differences as noise.
- Idle. No request load was applied to either service.

### Resident memory, median of five samples (MiB)

| cell                 | legal     | Δ vs prod      | policy-audit | Δ vs prod      |
| -------------------- | --------- | -------------- | ------------ | -------------- |
| production shape     | **38.53** | —              | **32.14**    | —              |
| bundle-node          | 45.17     | +6.64 (+17.2%) | 31.48        | −0.66 (−2.1%)  |
| unbundled-distroless | 43.33     | +4.80 (+12.5%) | 34.39        | +2.25 (+7.0%)  |
| bundle-distroless    | 50.87     | +12.34 (+32%)  | 36.12        | +3.98 (+12.4%) |

Reading the 2×2:

- **Distroless costs RSS on both services** (+4.80 / +2.25 MiB) — consistently, and this is
  the finding that overturns the first revision's untested "distroless should be free" claim.
- **Bundling is not uniformly bad**: it costs 6.64 MiB on legal but is a 0.66 MiB wash on
  policy-audit. So "bundling raises RSS" is too strong. The honest statement is that on the
  two shapes tested bundling ranges from a 2% improvement inside the noise floor to 17%
  worse — never a win worth taking, and never the 20–40% the spec assumed.
- The two effects stack roughly additively in the combined cell on both services.
- Nothing anywhere near 20–40% better exists in this matrix. The best cell for legal is the
  production shape; for policy-audit it is bundle-node, by an amount inside the noise floor.

Working hypothesis for the bundling regression on legal, **not verified and not worth
verifying** unless someone reopens the go/no-go: a 3.4–6.8 MB single script is parsed as one
unit and its source string stays resident, whereas `require()` reads many small files that V8
can lazily compile and release. The distroless delta has no hypothesis offered — it was not
investigated, only measured.

Neither service is anywhere near the 256Mi requests in guardrail rows 18/19; the worst cell
measured is 50.87 MiB. So no cell of this matrix would move a memory request either way.
Re-sizing those requests against measured idle RSS is a real and separate lever, and this
pilot is not it.

### Image size (`docker images` reported size, uncompressed local)

| cell                 | legal      | Δ vs prod    | policy-audit | Δ vs prod    |
| -------------------- | ---------- | ------------ | ------------ | ------------ |
| production shape     | 265 MB     | —            | 258 MB       | —            |
| bundle-node          | 201 MB     | −64 (−24%)   | 197 MB       | −61 (−24%)   |
| unbundled-distroless | 250 MB     | −15 (−5.7%)  | 240 MB       | −18 (−7.0%)  |
| bundle-distroless    | **178 MB** | −87 (−32.8%) | **175 MB**   | −83 (−32.2%) |

This also corrects the first revision, which attributed −31.3 MB to the distroless base from
`docker history` arithmetic. Measured directly, swapping the base alone is worth −15 MB on
legal and −18 MB on policy-audit — half the claimed figure. Roughly three-quarters of the
combined size win comes from bundling, not from the base image.

## Recommendation

1. **Do not roll single-file bundling across the fleet.** Best case it is a wash; on legal it
   costs 17% RSS. The 20–40% RSS estimate in the program spec should be struck as disproven,
   not re-labelled "unproven".
2. **Do not roll the distroless base for a memory reason either.** It was measured this time
   and it costs 7–12.5% RSS on both services. It remains defensible on _other_ grounds —
   no shell, no package manager, smaller attack surface, −15 to −18 MB per image — and those
   grounds are a security decision, not a cost one. Nothing in this pilot supports or blocks
   it on that basis.
3. **If image size is the goal, bundle-node is the efficient cell**: −24% size at ≤17% RSS
   cost on one of two services and no cost on the other, without changing the runtime base or
   the uid. Still not recommended tonight — it buys registry bytes and pull time, neither of
   which is on the cost-fit critical path.
4. Keep these two pilots on the branch as evidence. Rolling back is deleting
   `Dockerfile.pilot` ×2, the `build:bundle` scripts, the two `esbuild` devDependencies and
   these three doc files. Production images, Helm values and Terraform never referenced any
   of it.

## Reproducing

Local only. None of these tags may ever be pushed.

```bash
# bundles
npx pnpm@9.12.3 --filter @veyviz/legal build && npx pnpm@9.12.3 --filter @veyviz/legal build:bundle
npx pnpm@9.12.3 --filter @veyviz/policy-audit build && npx pnpm@9.12.3 --filter @veyviz/policy-audit build:bundle

# boot past module resolution, no container
INTERNAL_SERVICE_TOKEN=stub node services/legal/dist-bundle/main.js
POLICY_AUDIT_SERVICE_TLS_ENABLED=false node services/policy-audit/dist-bundle/main.js

# the four cells, per service
for svc in legal policy-audit; do
  docker build -f services/$svc/Dockerfile -t veyviz-d7/$svc:baseline .
  for cell in bundle-node unbundled-distroless bundle-distroless; do
    docker build -f services/$svc/Dockerfile.pilot --target $cell -t veyviz-d7/$svc:$cell .
  done
done

# measure: setup starts the datastores and records image identity, then one mode per service
LOG=/tmp/d7-raw.log
PKI=<windows path to a dir holding policy-audit-service.crt and .key>
bash docs/web-simplification/bundle-pilot-measure.sh "$LOG" "$PKI" setup
bash docs/web-simplification/bundle-pilot-measure.sh "$LOG" "$PKI" legal
bash docs/web-simplification/bundle-pilot-measure.sh "$LOG" "$PKI" policy-audit
bash docs/web-simplification/bundle-pilot-measure.sh "$LOG" "$PKI" teardown

# cleanup
docker image rm $(docker images 'veyviz-d7/*' -q)
```

## Verification run for this pilot

- `npx pnpm@9.12.3 --filter @veyviz/legal test` — 9 pass, 0 fail
- `npx pnpm@9.12.3 --filter @veyviz/policy-audit test -- --runInBand` — 6 suites, 21 pass, 0 fail
- all eight images build clean; eight config digests recorded in `bundle-pilot-raw.txt`
- all eight containers reach a started state against a real datastore, `restarts=0`
- the runs created `legal_acceptances` + `legal_documents` in Mongo and `policy_audit_entries`
  in Postgres, so both services did real datastore work at the moment they were sampled
