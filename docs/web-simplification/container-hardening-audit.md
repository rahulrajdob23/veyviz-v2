# Container hardening posture audit (Track D item 8)

Date: 2026-07-30. Scope: the 33 production workloads in
`docs/web-simplification/guardrails/workload-inventory.md` (binding; rows cited inline).

Mandate audited: `docs/superpowers/specs/2026-07-29-cost-fit-program-design.md:124-126` —
multi-stage Dockerfiles ordered for layer cache, distroless or hardened runtime stage,
non-root, read-only rootfs, tmpfs scratch, dropped capabilities, explicit memory limits.

**This document changes nothing.** No Dockerfile, manifest, template or renderer was
touched. The chart-surface lane owns those files.

## Verdict

The security-posture half of item 8 is **already ~90% satisfied and was not recorded as
such**. Every first-party service workload already runs non-root with a read-only root
filesystem, `drop: [ALL]`, `seccompProfile: RuntimeDefault`, and an explicit memory limit.

The uncovered surface is **five third-party images**, not the fleet: `turn`, `vernemq`,
`clamav`, `mongodb`, `keycloak`. Track D8 as written implies a fleet-wide sweep. The real
work is five targeted changes, four of which need a staging soak rather than a code review.

That reframing is the main output of this audit. A fleet sweep would have been a large diff
across ~30 files that changed nothing, on the eve of a brand-new-project deployment.

## Method and evidence rule

Every claim below is grepped from the real file and cited `file:line`. Workload resources
render from Helm values, not the Kustomize base (`runtime-bundle-cost-cell.yaml` reads
`{{ toYaml .Values.workloadResources.* }}`), so resource claims cite the values file.
Anything not determinable is written "not determined" with the reason, never guessed.

Reproduce the posture sweep:

```sh
for f in $(grep -rl "kind: Deployment\|kind: StatefulSet" deploy/k8s/base/); do
  echo "$f RO=$(grep -c 'readOnlyRootFilesystem: true' $f)" \
       "NONROOT=$(grep -c 'runAsNonRoot: true' $f)" \
       "DROP=$(grep -c 'drop:' $f) SECCOMP=$(grep -c seccompProfile $f)"
done
```

Note: 15 `service-pack.yaml` / patch files match that `grep -l` because they contain the
literal string `kind: Deployment` in a ConfigMap list, or are strategic-merge patches
(`deploy/k8s/base/media/runtime-config-consumers.yaml:2` is a `StatefulSet` patch carrying
only labels and annotations). They are not workloads and are excluded throughout.

## Posture inventory

### Group A — compliant on all six dimensions (28 of 33 workloads)

Inventory rows 1-6, 10-26, 28, 30-33. Every one of these carries, at the container level,
`allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`, `capabilities.drop: [ALL]`,
and at the pod level `runAsNonRoot: true` with a numeric `runAsUser` and
`seccompProfile.type: RuntimeDefault`. Memory limits are explicit for every one.

Representative citations rather than 28 near-identical ones:

| Workload (inventory row)   | Evidence                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------ |
| web (1)                    | `runtime-bundle-cost-cell.yaml:10301-10319` RO true, uid 10001, drop ALL, RuntimeDefault |
| api-gateway-core (2)       | `deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml` RO/nonroot/drop/seccomp |
| topology + sidecar (5)     | `deploy/k8s/base/platform-core/topology-service/deployment.yaml:116,130-132` haproxy RO true |
| live-transcoder (26)       | `deploy/k8s/base/live-video/live-transcoder/workload.yaml:112,118,127` RO true + `/tmp` emptyDir |
| integration-dispatcher (22)| `deploy/k8s/base/integrations/integration-dispatcher/deployment.yaml:42-43,93` uid 10001, RO true |

Seccomp coverage on real workloads is 100%. No workload is missing a memory limit.

### Group B — the five real gaps

| Workload (row) | Non-root                     | RO rootfs               | Caps                                        | Seccomp | Mem limit |
| -------------- | ---------------------------- | ----------------------- | ------------------------------------------- | ------- | --------- |
| turn (29)      | **no** — `runAsUser: 0`      | yes                     | drop ALL, **add NET_BIND_SERVICE**          | yes     | yes       |
| clamav (9)     | **no** — `runAsUser: 0`      | **key absent** (⇒ false) | drop ALL, **add 5 back**                    | yes     | yes       |
| vernemq (27)   | yes (uid 10000)              | **false**               | drop ALL                                    | yes     | yes       |
| mongodb (8)    | yes (uid 999)                | **false**               | drop ALL                                    | yes     | yes       |
| keycloak (7)   | yes (uid 1000)               | **false**               | drop ALL                                    | yes     | yes       |

Evidence, exact:

- **turn** — `deploy/k8s/base/live-video/turn/workload.yaml:71-75` pod context
  `runAsNonRoot: false`, `runAsUser: 0`. Container `:120-127`:
  `allowPrivilegeEscalation: true`, `readOnlyRootFilesystem: true`, `drop: [ALL]` then
  `add: [NET_BIND_SERVICE]`. It is the only workload in the estate with
  `allowPrivilegeEscalation: true`.
- **clamav** — `deploy/k8s/base/reports/clamav.yaml:30-37` pod context
  `runAsNonRoot: false`, `runAsUser: 0`, `runAsGroup: 0`, `fsGroup: 100`. Container
  `:68-78`: no `readOnlyRootFilesystem` key at all, and `drop: [ALL]` followed by
  `add: [CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID]`. That add-back is a near-complete
  reversal of the drop.
- **vernemq** — `deploy/k8s/base/live-video/vernemq/workload.yaml:108-113` (init container)
  and `:154-159` (main) both set `readOnlyRootFilesystem: false`. Pod context `:82-89` is
  otherwise clean (uid/gid 10000, `fsGroupChangePolicy: OnRootMismatch`, RuntimeDefault).
- **mongodb** — `deploy/helm/veyviz-hub/templates/mongodb.yaml:159-164`
  `readOnlyRootFilesystem: false`. Pod context `:92-97` clean (uid 999, RuntimeDefault).
- **keycloak** — `deploy/k8s/base/platform-core/keycloak/deployment.yaml`. Two containers,
  and the posture is the reverse of what container order suggests: the **sidecar**
  `cloud-sql-proxy` (`:46-67`) is fully hardened with `readOnlyRootFilesystem: true` at
  `:63`, while the **main** `keycloak` container (`:68-132`, image
  `quay.io/keycloak/keycloak:24.0.4` at `:69`) sets `readOnlyRootFilesystem: false` at
  `:125`. Pod context `:41-42` is clean (uid 1000). Keycloak's only volumeMount is a
  read-only CSI secret at `:130-132`, so it has **no writable volume at all** — it is
  writing to its own root filesystem, which is why the flag is off.

Pattern: all five are vendor images (`coturn/coturn:4.5.2` at turn `workload.yaml:78`,
`clamav/clamav:stable` at `clamav.yaml:40`, `vernemq/vernemq:1.13.0`, `mongo:7`,
`quay.io/keycloak/keycloak:24.0.4`). Every first-party image is compliant. **The estate's
hardening gap is entirely inherited from upstream image defaults.**

## Who actually writes to disk

The read-only rootfs question is decided by runtime writes, not by assumption. Measured,
not guessed:

**First-party Node services write nothing to disk at runtime.**

```
grep -rn "writeFile\|writeFileSync\|mkdirSync\|mkdtemp\|createWriteStream\|rmSync" \
  services --include=*.ts | grep -v "\.spec\." | grep -v node_modules
→ 0 matches
```

Control for the grep: `readFileSync` returns **190** non-spec matches across the same tree
(CSI secret material at `/run/secrets/veyviz/*`, TLS bundles). So the search works and the
zero is real. The one `rmSync` in the tree is
`services/api-gateway/src/api/topology/ai-rule-measurements.service.spec.ts:239` — a test
fixture, not shipped.

This is why `readOnlyRootFilesystem: true` was safe to set fleet-wide and why it has not
caused an incident. Each service still mounts an emptyDir at `/tmp` for the Node runtime's
own scratch (e.g. `live-transcoder/workload.yaml:118,127`), which is correct belt-and-braces
rather than a live dependency.

The five gap workloads do write, and where:

| Workload  | Writes                                    | Already on a volume?                              |
| --------- | ----------------------------------------- | ------------------------------------------------- |
| clamav    | `/var/lib/clamav` (signature DB), `/run/clamav` (socket), `/tmp` | **yes, all three** — `clamav.yaml:79-92`, three emptyDirs |
| vernemq   | `/vernemq/data`, and probably `/vernemq/etc` (see below) | `/vernemq/data` yes, emptyDir at `workload.yaml:173-174`; `/vernemq/etc` **no** |
| mongodb   | `/data/db`                                | yes, `volumeClaimTemplates` at `mongodb.yaml:188-196` |
| turn      | `/tmp` only, per `workload.yaml:128-130`  | yes — and it already runs `readOnlyRootFilesystem: true` |

Two of these rest partly on vendor image behaviour that cannot be read from this repo. Per
the evidence rule, they are marked as inference and what would settle them is stated:

- **clamav `/etc/clamav`: not determined.** The manifest mounts no volume there
  (`clamav.yaml:79-85`). The official image is widely documented to render `clamd.conf` and
  `freshclam.conf` from env at boot, and `CLAMAV_NO_FRESHCLAMD=false` at `:43-44` confirms
  the freshclam daemon is enabled, but this audit did not run the image. **Inference, not
  fact.** Settle it by running `clamav/clamav:stable` with `--read-only` and reading the
  failure before writing the manifest change.
- **clamav's root requirement: inference from the capability set.** The specific five
  capabilities added back at `:73-78` — `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETGID`,
  `SETUID` — are exactly the set an entrypoint needs to start as root, fix ownership, then
  drop to an unprivileged user. That is a strong reading of the manifest's own evidence, and
  it implies non-root may not be achievable without an image change. Treat item 3 below as
  two separable changes: the rootfs flag (likely easy) and non-root (likely blocked).
- **vernemq `/vernemq/etc`: inference.** `envFrom: configMapRef: vernemq-config` at
  `:127-129` shows config arrives as environment variables, and VerneMQ's entrypoint renders
  `vernemq.conf` into `/vernemq/etc` from those. Corroborating manifest evidence: the ACL is
  mounted at `/vernemq/etc/runtime-config` (`:163-165`), i.e. inside that directory. Settle
  the same way, by running the image read-only.
- **mongodb: not determined.** Whether `mongo:7` writes outside `/data/db` at startup was not
  established. Deciding it requires a runtime experiment this audit did not perform. Do not
  set the flag blind on the durable store.

## Ordered change plan

### Phase A — safe to harden mechanically, no tmpfs needed

1. **turn: drop root.** `deploy/k8s/base/live-video/turn/workload.yaml:71-75` and `:120-127`.
   Set `runAsNonRoot: true` with a numeric uid, and `allowPrivilegeEscalation: false`.
   Rationale, and this is the substantive finding: coturn's lowest bound port is **3478**
   (`workload.yaml:15` `listening-port=3478`, `:16` `tls-listening-port=5349`, relay range
   `:17-18` `min-port=49152 max-port=50175`, container ports `:92-101`). **Every one is
   above 1024.** `NET_BIND_SERVICE` and `runAsUser: 0` are therefore not required by port
   binding. They are almost certainly inherited from the upstream coturn image's
   assumptions. Drop the capability add too.

   Blast radius if wrong: **total live video outage on every tenant.** Inventory row 29 —
   turn is the only public media path, carrying 100% of live video, at `replicas: 1`. Do
   not do this and the mediamtx work in the same release train. Soak in staging with a real
   WebRTC session before it goes anywhere near a customer.

Phase A contains exactly one change. Nothing else in the estate can be hardened without
either a new volume or a runtime experiment first.

### Phase B — needs a tmpfs mount, and exactly where

2. **clamav: `readOnlyRootFilesystem: true` first; non-root separately.** `clamav.yaml:68-78`.
   Its three known write paths are *already* emptyDir volumes (`:79-92`): `/var/lib/clamav`,
   `/run/clamav`, `/tmp`. Add `readOnlyRootFilesystem: true` **and** an emptyDir at
   `/etc/clamav` (`sizeLimit: 16Mi`) in the same change — see the `/etc/clamav` inference above; confirm it by running the image read-only before writing the manifest, and drop
   the extra mount if the run shows it is not needed.

   Keep the non-root half as a **separate, later change**. The capability set at `:73-78`
   suggests the entrypoint genuinely needs to start as root and drop privileges, which no
   manifest edit can fix. Do not bundle a speculative non-root change with a rootfs change
   that is likely to work — a bundled failure tells you nothing about which half broke.

   Blast radius: report **and** watchlist uploads fail closed (`CLAMAV_REQUIRED=true` both).
   Inventory row 9 flags the standing hazard that clamav is gated by the `reports` pack
   while watchlist depends on it — that hazard is orthogonal to hardening but means a
   clamav outage has a wider blast radius than its gate suggests.

3. **vernemq: `readOnlyRootFilesystem: true` + emptyDir at `/vernemq/etc`.**
   `workload.yaml:154-159` (main) and `:108-113` (init). Per the inference above, the image
   renders `vernemq.conf` into `/vernemq/etc` from the `envFrom` config at `:127-129`.
   `/vernemq/etc/runtime-config` is already a read-only mount at `:163-165`, so the emptyDir
   must go on the *parent* with the runtime-config mount layered inside it. Getting that
   ordering wrong silently hides the ACL file — the pod goes Ready and the ACL is empty,
   which is the worst possible failure mode for an MQTT authorization file.

   Blast radius: all edge telemetry and SD tiles (row 27). Prove the ACL file is still
   readable after the change, not just that the pod is Ready.

### Phase C — investigate before touching

4. **mongodb rootfs.** `templates/mongodb.yaml:159-164`. Determine mongod's non-`/data/db`
   write set empirically first. Blast radius per inventory row 8: **the whole product's
   durable state**, single StatefulSet serving 14 databases. This buys the least of any item
   here and risks the most. Recommend deferring past the first customer cutover.

5. **keycloak rootfs.** `deploy/k8s/base/platform-core/keycloak/deployment.yaml:125`. This
   is not a one-line flag flip: the container has no writable volume (`:130-132` is a
   read-only CSI mount), so setting the flag without adding one will fail at boot. Keycloak
   24 writes its Quarkus augmentation output and transaction state under `/opt/keycloak/data`
   — **which specific paths, and whether an emptyDir there is sufficient, is not determined**
   and needs a read-only run of `quay.io/keycloak/keycloak:24.0.4` to settle.

   Blast radius: **all login**, for web and mobile (row 7). Rank this last of the five. The
   honest read is that keycloak's `false` is probably deliberate and correct for a
   build-on-boot runtime, and the audit finding here is that it is undocumented, not that it
   is wrong.

### Phase D — do not touch

6. **Every Group A workload.** They are already compliant. Opening ~30 files to reconfirm
   what is already true is diff for its own sake and a merge-conflict generator against the
   chart-surface lane.

7. **`turn` replica count.** Out of scope here. Noted only because Phase A item 1 touches
   the same file and the `replicas: 1` SPOF (row 29) is a larger availability problem than
   anything in this audit.

## The Dockerfile half

29 Dockerfiles, `find . -name Dockerfile -not -path "*/node_modules/*"`.

Multi-stage: 25 of 29. All first-party NestJS services are 2- or 3-stage with a distinct
`AS builder` / `AS runner` split, all pinned by digest (e.g.
`services/watchlist/Dockerfile:2,24` on `node@sha256:fb4cd12c...`). `apps/web/Dockerfile`
is 5-stage.

Single-stage, and each is fine as-is:

- `services/live-transcoder/Dockerfile:1` — already on
  `cgr.dev/chainguard/python@sha256:...`, i.e. already the hardened/distroless runtime the
  mandate asks for, with `USER nonroot` at `:15`. A second stage would add nothing.
- `docker/keycloak/Dockerfile`, `docker/internal-tls-proxy/Dockerfile`,
  `tools/mock-camera-publisher/Dockerfile`, `tools/redis/Dockerfile` — thin vendor-image
  wrappers and non-production tools.
- `services/cloud-processor/Dockerfile` — single-stage, but the workload is off in the
  chart (inventory preamble).

**Missing `USER` directive:** `services/integration-dispatcher/Dockerfile` and
`services/runtime-config-refresher/Dockerfile` declare no `USER` in the runner stage, so the
image default is root. For integration-dispatcher this is masked by the pod context
(`deployment.yaml:42-43`, `runAsUser: 10001`), so it runs non-root in production today. It
is still worth fixing: the image is only non-root because of a manifest a hundred files
away. Adding `USER node` costs one line and removes the coupling. This is the one Dockerfile
change worth making, and it is cosmetic-adjacent — it changes no runtime behaviour.

## What this buys

Per `docs/superpowers/specs/2026-07-29-cost-fit-program-design.md:128-129`, and repeated
here because it is the honest number: **direct bill effect ~$0.**

Nothing in Phase A-C removes a pod, shrinks a request, or empties a node. The workload
inventory's requests are unchanged by every item above. Consistent with the standing finding
in the task log that the cluster already runs at roughly a third of its node-pool floor,
removing or hardening pods does not move the invoice.

What it actually buys:

- **Attack surface.** Up to four containers stop being able to write their own binaries, and one
  (turn — the single internet-exposed media relay, row 29) stops running as uid 0 with
  privilege escalation permitted. That is the entire value of this track and it is worth
  doing on its own merits.
- **Node fit.** Marginal and indirect: read-only rootfs pushes writes onto declared volumes,
  which makes memory accounting honest. See the conflict section — it can cut the other way.
- **Rollout speed.** Zero from Phase A-C. Rollout speed comes from the D7 bundling pilot and
  layer ordering, not from security contexts.

Do not report this track as a cost saving. It is a security deliverable with no bill effect.

## Conflicts with the single e2-standard-2 target

e2-standard-2 is 2 vCPU / 8 GiB. Three real tensions:

1. **tmpfs is charged to the node, and nothing here is bounded.** `grep -rn sizeLimit` across
   `deploy/k8s/base/` and `templates/mongodb.yaml` returns **zero**. Not one emptyDir in the
   estate declares a `sizeLimit`. For `emptyDir: {}` (disk-backed) that is a node-disk risk;
   for memory-backed it is a node-memory risk. Phases B adds two more unbounded emptyDirs
   (`/etc/clamav`, `/vernemq/etc`) unless sizeLimit is set at the same time. Both are small
   config directories — **set `sizeLimit: 16Mi` on each**, or the hardening change quietly
   hands a process the ability to fill node memory.

2. **One existing memory-medium tmpfs, unbounded.**
   `deploy/helm/veyviz-hub/templates/mongodb.yaml:178-180` mounts `mongodb-auth` as
   `emptyDir: { medium: Memory }` with no `sizeLimit`. It holds a keyfile so the real usage
   is bytes, but on an 8 GiB node an unbounded memory-medium volume is a latent hole. This
   is the only memory-medium emptyDir in the estate.

3. **Limits overcommit the node badly, independent of hardening.** From
   `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:453-513`: clamav
   `limits.memory: 2Gi` (`:492`), live-transcoder `2Gi` (`:506`), web `1Gi` (`:460`),
   keycloak `1Gi` (`:499`), vernemq `1Gi` (`:513`). Requests fit the node; limits do not,
   by a wide margin. That is normal and intended — but it means a concurrent-scan burst in
   clamav can claim 2 GiB on an 8 GiB node that is also hosting mongodb's working set, and
   the eviction that follows will not pick the container you would have chosen. **Flagging,
   not proposing:** if the single-node target is real, clamav's 2Gi limit deserves its own
   decision. Item 3 above (making clamav non-root and read-only) does not change this and
   should not be blocked on it.

Nothing in Phases A-D increases any request or limit.

## One line on the wider pattern

The connector's loopback MediaMTX relay leaves RTMP, HLS, WebRTC and SRT bound to the
wildcard address with no authentication (`src/connector_enterprise/local_relay.py`,
`LocalRelayConfig.write`, in the separate connector repo; being fixed there under
`CONN-SEC-loopback-exposure`). Taken with this audit's finding that all four hardening gaps
are inherited vendor-image defaults and none are first-party, the dominant exposure pattern
in this estate is **defaults left on**, not controls deliberately omitted. That should shape
where review effort goes: auditing what upstream images and libraries enable by default
buys more than re-checking capability drops we already set correctly 28 times.
