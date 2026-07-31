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
steady state, across three independent container starts per cell, the production shape is the
best or joint-best cell on RSS for both services; every other cell is neutral or worse. The
image-size win is real and large (−32%) but it is a registry/pull-time saving, not the
memory-request saving the fleet plan rested on.

Two earlier revisions of this document are corrected here:

- Revision 1 measured **one pilot cell** and therefore could not attribute the RSS regression
  to bundling. It guessed that distroless-without-bundling "should not carry the RSS penalty".
  It does, on both services.
- Revision 2 built the 2×2 but took **one container start per cell** and five samples of that
  one process, which measures short-window jitter, not run-to-run variance. It also let the
  esbuild bundle leak into the `unbundled-distroless` control through `pnpm deploy --prod`,
  inflating that cell's image size by the bundle it never runs. Both are fixed; the numbers
  below are a fresh run of all eight images, and they move enough to justify the rework —
  legal's distroless RSS penalty reads +5.5% here where revision 2 reported +12.5%, and
  `unbundled-distroless` is 8 MB smaller now that it carries no bundle.

## Archived harness inventory

The measured no-go cleanup removed the two package-level `build:bundle` scripts and direct
`esbuild` devDependencies. The evidence and the experiment harness remain:

| File                                                | Purpose                                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `services/<svc>/Dockerfile.pilot`                   | archived three-stage harness; fetches `esbuild@0.25.10` from the registry for each non-production cell of the 2×2  |
| `docs/web-simplification/bundle-pilot.md`           | method, results, verdict and reproduction instructions                                                             |
| `docs/web-simplification/bundle-pilot-measure.sh`   | measurement harness                                                                                                |
| `docs/web-simplification/bundle-pilot-raw.txt`      | raw image identities, samples, service logs and datastore evidence                                                 |
| `.gitignore` and `.dockerignore` → `**/dist-bundle` | keep local outputs untracked and prevent a host-built bundle contaminating the isolated builder/control experiment |

`.gitignore` and `.dockerignore` both retain `**/dist-bundle`. The `.dockerignore` entry is
load-bearing: without it `COPY services/legal ./services/legal` would carry a host-built
bundle into the builder stage, and a failed in-container bundle invocation could silently
ship the host artifact.

Production `Dockerfile`s for both services are untouched. The normal package build path has
no bundling script or direct `esbuild` dependency; only the archived pilot Dockerfiles invoke
a bundler.

**The retained harness is not lockfile-pinned and has not been rebuilt.** With the `esbuild`
devDependency gone, both `Dockerfile.pilot` files and the reproduction commands below fetch
`esbuild@0.25.10` from the public npm registry at build time. The version is exact; the bytes
are not integrity-pinned by `pnpm-lock.yaml`, the fetch needs network, and no image has been
built from this form — the Docker engine was unavailable when it was written, and every
number in this document was produced by the lockfile-installed bundler it replaced. Treat the
harness as a re-runnable protocol, not as a reproducible build: anyone reopening the go/no-go
rebuilds all eight images and re-measures before quoting a new figure.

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

**The bundle is built in a separate `bundler` stage, not in `builder`.** This is
load-bearing, not tidiness. `deploy` is `FROM builder`, and `pnpm deploy --prod /out` copies
the package directory — including `dist-bundle/main.js` — into `/out`; `prune-node-runtime`
does not remove it. Built in `builder`, the bundle therefore shipped inside
`unbundled-distroless`, the one cell whose entire job is to isolate the base-image variable,
and inflated its image size by 6.7 MB (legal) and 3.6 MB (policy-audit). `bundler` sits off
the deploy path so `deploy` never sees a bundle. The setup step of the harness now asserts
`dist-bundle=ABSENT` in both distroless-unbundled images before any cell is sampled
(`bundle-pilot-raw.txt`, "unbundled-distroless must not carry a bundle").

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

Run 2026-07-30, 11:37–14:00 UTC, all eight images rebuilt for it. Host: Windows 11 / Docker
Desktop 29.3.1 (WSL2 backend), 7.569 GiB container memory limit. Harness:
`bundle-pilot-measure.sh`, committed beside this file byte-for-byte as it ran. Its raw output —
per-image config digests, every sample, per-run medians and the container log tails — is
`bundle-pilot-raw.txt` (named `.txt` because `.gitignore:43` excludes `*.log`).

Protocol, identical for all eight images:

- Real datastore attached on a shared Docker network — `mongo:7` for legal,
  `postgres:15-alpine` for policy-audit — so every cell reaches a **started** state rather
  than a connect-retry loop. Verified per run from the container log tail: legal reaches
  `Nest microservice successfully started`, policy-audit reaches
  `Nest application successfully started`. All 24 runs did.
- policy-audit additionally runs with internal TLS **enabled** and a cert/key pair mounted at
  `/run/internal-http-pki`, matching its production posture.
- **Three independent container starts per cell.** Each start settles 60 s, then three
  `docker stats --no-stream` samples at 2 s spacing; the run figure is the median of those
  three, the cell figure is the median of the three runs. Sampling one long-lived process
  repeatedly measures its own jitter, which cannot support a claim that one cell differs from
  another — so the spread across independent starts is reported beside every cell and is the
  only noise floor quoted below.
- Container state and restart count recorded per run; all 24 read `running restarts=0`.

Read the ceilings before quoting these numbers:

- `MEM USAGE` is the cgroup working set, an **RSS proxy**, not `ps` RSS. The absolute value
  is Docker's; the claim is the delta between cells measured the same way.
- n=3 per cell on one host in one sitting. It is enough to separate effects larger than the
  observed spread and not enough for a confidence interval. Compare across measurement
  sessions with care: this session's legal baseline reads 39.66 MiB against the previous
  session's 38.53, and its `unbundled-distroless` 41.85 against 43.33.
- Idle. No request load was applied to either service.

### Resident memory (MiB), median of 3 independent runs

| cell                 | legal     | per-run range | Δ vs prod       | policy-audit | per-run range | Δ vs prod      |
| -------------------- | --------- | ------------- | --------------- | ------------ | ------------- | -------------- |
| production shape     | **39.66** | 38.55 – 40.02 | —               | **29.84**    | 29.34 – 32.26 | —              |
| bundle-node          | 45.79     | 45.65 – 45.84 | +6.13 (+15.5%)  | 31.44        | 31.35 – 31.57 | +1.60 (+5.4%)  |
| unbundled-distroless | 41.85     | 41.62 – 42.30 | +2.19 (+5.5%)   | 32.65        | 32.43 – 34.33 | +2.81 (+9.4%)  |
| bundle-distroless    | 51.03     | 50.54 – 51.51 | +11.37 (+28.7%) | 35.12        | 34.88 – 35.23 | +5.28 (+17.7%) |

Reading the 2×2 against the per-run ranges, not against the medians alone:

- **Distroless costs RSS on both services**, +2.19 / +2.81 MiB. On legal the two ranges are
  cleanly separated (40.02 < 41.62). On policy-audit they clear each other by 0.17 MiB
  (32.26 < 32.43), which is directionally consistent across all three starts but is a thin
  margin against a baseline whose own spread is 2.92 MiB. Call it a real cost on legal and a
  likely-but-not-established cost on policy-audit.
- **Bundling is not uniformly bad.** On legal it costs 6.13 MiB with no range overlap at all.
  On policy-audit the whole `bundle-node` range (31.35 – 31.57) sits **inside** the baseline
  range (29.34 – 32.26), so that +1.60 MiB median difference is not distinguishable from run
  variance. The honest statement is that on the two shapes tested bundling ranges from
  indistinguishable to 15.5% worse — never a win, and never the 20–40% the spec assumed.
- The two effects stack roughly additively in the combined cell on both services, and that
  combined cell is the worst on both.
- Nothing anywhere near 20–40% better exists in this matrix. The best cell for legal is the
  production shape by a clear margin; for policy-audit the production shape and `bundle-node`
  are indistinguishable.

Working hypothesis for the bundling regression on legal, **not verified and not worth
verifying** unless someone reopens the go/no-go: a 3.6–6.7 MB single script is parsed as one
unit and its source string stays resident, whereas `require()` reads many small files that V8
can lazily compile and release. The distroless delta has no hypothesis offered — it was not
investigated, only measured.

Neither service is anywhere near the 256Mi requests in guardrail rows 18/19; the worst cell
measured is 51.03 MiB. So no cell of this matrix would move a memory request either way.
Re-sizing those requests against measured idle RSS is a real and separate lever, and this
pilot is not it.

### Image size (`docker images` reported size, uncompressed local)

| cell                 | legal      | Δ vs prod    | policy-audit | Δ vs prod    |
| -------------------- | ---------- | ------------ | ------------ | ------------ |
| production shape     | 265 MB     | —            | 258 MB       | —            |
| bundle-node          | 201 MB     | −64 (−24%)   | 197 MB       | −61 (−23.6%) |
| unbundled-distroless | 242 MB     | −23 (−8.7%)  | 235 MB       | −23 (−8.9%)  |
| bundle-distroless    | **178 MB** | −87 (−32.8%) | **175 MB**   | −83 (−32.2%) |

The `unbundled-distroless` row is the one that moved: 250 → 242 MB on legal and 240 → 235 MB
on policy-audit, once the leaked bundle was removed from that stage. Revision 1 attributed
−31.3 MB to the distroless base from `docker history` arithmetic; measured directly on a
clean control it is −23 MB on both services. Bundling still supplies roughly three-quarters
of the combined win (−64 of −87 on legal, −61 of −83 on policy-audit).

## Recommendation

1. **Do not roll single-file bundling across the fleet.** Best case it is indistinguishable
   from doing nothing; on legal it costs 15.5% RSS with no overlap between the two cells'
   run ranges. The 20–40% RSS estimate in the program spec should be struck as disproven, not
   re-labelled "unproven".
2. **Do not roll the distroless base for a memory reason either.** It costs 5.5% RSS on legal
   (clearly separated) and 9.4% on policy-audit (directionally consistent across three starts
   but only 0.17 MiB clear of a noisy baseline). Either way there is no memory saving to bank.
   It remains defensible on _other_ grounds — no shell, no package manager, smaller attack
   surface, −23 MB per image — and those grounds are a security decision, not a cost one.
   Nothing in this pilot supports or blocks it on that basis.
3. **If image size is the goal, bundle-node is the efficient cell**: −24% size at 15.5% RSS
   cost on one of two services and no measurable cost on the other, without changing the
   runtime base or the uid. Still not recommended tonight — it buys registry bytes and pull
   time, neither of which is on the cost-fit critical path.
4. The abandoned normal build path was removed: both `build:bundle` scripts and direct
   `esbuild` devDependencies are gone. The two clearly labelled `Dockerfile.pilot` harnesses
   and three evidence files remain so a different bundler or follow-up hypothesis can be
   measured against the same protocol — they now fetch the bundler from the registry rather
   than the lockfile, and have not been rebuilt in that form. Production images, Helm values
   and Terraform never referenced any of it.

## Reproducing

Local only. None of these tags may ever be pushed.

```bash
# bundles
npx pnpm@9.12.3 --filter @veyviz/legal build
(cd services/legal && npx --yes esbuild@0.25.10 dist/main.js --bundle --platform=node --target=node20 --keep-names --external:@nestjs/websockets/socket-module --external:kafkajs --external:amqplib --external:amqp-connection-manager --external:ioredis --external:mqtt --external:nats --external:@grpc/grpc-js --external:@grpc/proto-loader --external:class-validator --external:class-transformer --outfile=dist-bundle/main.js)
npx pnpm@9.12.3 --filter @veyviz/policy-audit build
(cd services/policy-audit && npx --yes esbuild@0.25.10 dist/main.js --bundle --platform=node --target=node20 --keep-names --external:@nestjs/websockets/socket-module --external:kafkajs --external:amqplib --external:amqp-connection-manager --external:ioredis --external:mqtt --external:nats --external:@grpc/grpc-js --external:@grpc/proto-loader --external:class-validator --external:class-transformer --outfile=dist-bundle/main.js)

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

# measure: setup starts the datastores, records image identity and asserts the
# unbundled-distroless control carries no bundle; then one mode per service.
# RUNS (default 3) is independent container starts per cell; SETTLE (default 60) their warmup.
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
- all eight images rebuilt clean; eight config digests recorded in `bundle-pilot-raw.txt`
- `dist-bundle=ABSENT` asserted in both `unbundled-distroless` images before sampling
- all 24 container starts reach a started state against a real datastore, `restarts=0`
- the runs created `legal_acceptances` + `legal_documents` in Mongo and `policy_audit_entries`
  in Postgres, so both services did real datastore work at the moment they were sampled
