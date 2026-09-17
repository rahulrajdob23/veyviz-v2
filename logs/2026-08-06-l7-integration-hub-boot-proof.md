# L7 — `services/integration-hub` container-boot proof (pack 12 WI-1)

**First-merge evidence required by `delivery/04-lane-handoffs.md` ("L7 — Integration layer":
container-boot proof on first merge) and `delivery/03` ("images that build are not images that
run" — every new service gets a build-the-image-and-`require()`-its-entrypoint proof).**

Run 2026-08-06 on the L7 worktree (`E:/vw/l7-integration`, branch `mtp/l7-integration`),
Docker server 29.3.1, base `node@sha256:c610fcdf…` (Node v22.23.2 confirmed inside the
container, not assumed from the tag).

**Re-run 2026-08-06 after Codex review (P1-1 fixed):** the boot-proof client no longer prints
PASS while any step is unanswered. It now emits three distinct verdicts — PASS (every step
answered and correct), FAIL (a step answered something wrong), INCONCLUSIVE (a step never
answered), exiting 0 / 1 / 2. The cold-start run below, which the earlier transcript wrongly read
as PASS, now correctly reads INCONCLUSIVE. The readiness/deep probes also now do a bounded Mongo
ping (P2-4), so outage run A is caught by an unanswered ping, not only by `readyState`.

```
docker build -f services/integration-hub/Dockerfile -t veyviz/integration-hub:boot-proof .
  -> image sha256:b9ba693534dba0b71b17746c89b12e8281003825e4984f238e424634545f6fd2
  -> size 66,459,242 bytes (63.4 MiB)
```

## 0. Entrypoint requires inside the container

The delivery-03 rule verbatim: undeclared runtime deps are invisible to a green build and only
appear when something `require()`s the graph.

```
docker run --rm --entrypoint node veyviz/integration-hub:boot-proof \
  -e "require('/app/dist/integration-hub.module.js'); \
      require('/app/dist/health/integration-hub-health.controller.js'); \
      console.log('ENTRYPOINT_MODULES_REQUIRE_OK')"
-> ENTRYPOINT_MODULES_REQUIRE_OK
```

## 1. Healthy run — the container boots, listens and answers all four steps

```
docker run -d --name ih-mongo --network ih-boot-proof mongo:7
docker run -d --name ih-boot  --network ih-boot-proof -p 17016:7016 \
  -e INTERNAL_SERVICE_TOKEN=boot-proof-token \
  -e INTERNAL_SERVICE_TLS_ENABLED=false \
  -e INTEGRATION_HUB_MONGO_URI=mongodb://ih-mongo:27017/veyviz_integration_hub \
  veyviz/integration-hub:boot-proof

node services/integration-hub/scripts/boot-proof-client.mjs 127.0.0.1:17016 boot-proof-token healthy
```

```
CONNECTED 127.0.0.1:17016 mode=healthy
PASS 4 a money command that does not exist yet is refused, never answered empty
PASS 1 health.live answers pass without touching the authority
PASS 2 health.ready reports the Mongo authority connected
PASS 3 health.deep reports the Mongo authority connected
BOOT_PROOF_PASS mode=healthy steps=4
EXIT=0
```

Raw frames (abridged — `serviceId`, `status` and the pinned checks; the full frames are printed
by the script on every run):

- `health.live` → `status: pass`, `tenantSafety.probeMode: none`, one check
  `integration-hub.live / pass / required / integration-hub-process-running`.
- `health.ready` and `health.deep` → `status: pass`, `probeMode: metadata-only`, checks
  `integration-hub.{ready,deep}` plus
  `integration-hub.mongo-authority / pass / required / integration-hub-mongo-connected`. The
  `pass` here now means a `{ ping: 1 }` admin command round-tripped, not merely that
  `readyState === 1`.
- `integration-hub.ledger.list` →
  `{"status":"error","err":"There is no matching message handler defined in the remote service."}`

  That last frame is the point of step 4. WI-1 ships no ledger, so a money question must be
  **refused**. An empty array here would read as "this tenant has no payments" — RCA class 2 — and
  the boot proof fails on any successful response, empty or not.

**TLS note:** the proof runs with `INTERNAL_SERVICE_TLS_ENABLED=false` so the client can speak
plain Nest TCP. That is the ONLY thing this run says about TLS. The default-on behaviour and the
fail-closed-on-missing-assets behaviour are proven in
`src/bootstrap-microservice.spec.ts`, not here.

## 2. Outage run A — Mongo stopped under a running pod

The stronger of the two outage shapes: the process stays up, so it has to *say* something.

```
docker stop ih-mongo
node …/boot-proof-client.mjs 127.0.0.1:17016 boot-proof-token mongo-down
```

```
CONNECTED 127.0.0.1:17016 mode=mongo-down
PASS 4 a money command that does not exist yet is refused, never answered empty
PASS 1 health.live answers pass without touching the authority
PASS 2 health.ready reports the Mongo outage instead of smoothing it into a pass
PASS 3 health.deep reports the Mongo outage too, not just readiness
BOOT_PROOF_PASS mode=mongo-down steps=4
EXIT=0
```

All four steps **answered** — `health.ready` and `health.deep` both returned `status: fail` with
`integration-hub.mongo-authority / fail / integration-hub-mongo-not-connected`, while
`health.live` correctly stayed `pass` (the process IS running; that is the question liveness
asks). This is the RCA class-2 assertion doing real work: an unreachable authority surfaces as a
failure, not as a pass with a check quietly missing. This run legitimately earns PASS because the
service was up and answered every step truthfully.

## 3. Outage run B — cold start with Mongo already down → INCONCLUSIVE, not PASS

```
docker restart ih-boot          # with ih-mongo still stopped
node …/boot-proof-client.mjs 127.0.0.1:17016 boot-proof-token mongo-down
```

```
CONNECTED 127.0.0.1:17016 mode=mongo-down
SOCKET_CLOSED
NO_ANSWER 1 health.live answers pass without touching the authority
NO_ANSWER 2 health.ready reports the Mongo outage instead of smoothing it into a pass
NO_ANSWER 3 health.deep reports the Mongo outage too, not just readiness
NO_ANSWER 4 a money command that does not exist yet is refused, never answered empty
BOOT_PROOF_INCONCLUSIVE mode=mongo-down unanswered=4
EXIT=2
```

`MongooseModule.forRootAsync` awaits its connection before Nest starts listening, so with Mongo
absent at boot the app never opens the TCP listener; the published Docker port accepts and then
closes. **This is the run the first transcript wrongly reported as `BOOT_PROOF_PASS` (Codex
P1-1).** It now reads `BOOT_PROOF_INCONCLUSIVE` and exits 2: the proof could not be taken, which
is not the same as the proof passing. A run that answered nothing never earns PASS — that
conflation was delivery/03's capital offense sitting inside the artifact built to disprove it.

## Not proven by this run

- **No TLS handshake was exercised.** The flag was off. Deployed cells run TLS on.
- **Nothing about Kubernetes.** No kustomize base, no Helm render, no probe wiring exists yet —
  those are L0-owned surfaces requested in
  `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l7-1.md`.
- **No payment, webhook or notification behaviour exists to prove.** WI-1 is the scaffold.

## Teardown

```
docker rm -f ih-boot ih-mongo && docker network rm ih-boot-proof
```
