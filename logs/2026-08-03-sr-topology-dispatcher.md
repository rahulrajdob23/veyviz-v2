# topology + integration-dispatcher lane

Paths written: `services/topology/**`, `services/integration-dispatcher/**`. Nothing else touched.

## Item 1 — zone shape validation (topology)

### Found

`services/topology/src/services/polygons.service.ts` had three separate holes, all the same class:

1. `parseRoi` accepted `{ id: <anything truthy>, points: <any array> }` and cast `as Roi`. A zone
   whose coordinates were corrupt read as a confident valid zone.
2. `coerceRoi` (the write path) checked only that `points` was a non-empty array — element shape
   unchecked — and, worse, **minted a fresh `randomUUID()` for any id that was not a non-empty
   string**. That is the same silent rename the browser does, done a second time on the server.
3. **`replace` deleted the camera key BEFORE validating the submitted list.** One bad zone in a
   whole-camera PUT wiped every zone the camera had and then answered 400. This is the destructive
   path the task pointed at, and it was reachable from a plain bad payload, not only from stored
   corruption.

The canonical point shape was established from the wire, not from a fixture:
`apps/web/components/drawing/VideoCanvasOverlay.tsx:803-813` keeps only `{ x: number, y: number }`,
silently drops anything else, and regenerates the id at `:816`; the whole normalised list is then
saved back at `:2716`. Every calibration consumer in topology reads the same `{x, y}` shape.

### Changed

- Added `RoiPoint` and one shared validator `findRoiShapeProblem(id, points)` used by **both** the
  read and the write path — one rule, both directions. Point elements must be objects whose `x` and
  `y` are `Number.isFinite` (rejects strings, `null`, `NaN`, `Infinity`, missing coordinates).
  `Roi.points` is now `RoiPoint[]` instead of `unknown[]`, so the cast is honest.
- `coerceRoi`: absent / `null` / `''` id still mints one (a newly drawn zone). An id present as any
  other type is now a 400 rather than a silent rename that orphans the referencing rule.
- `replace`: build and validate the whole payload first, then `del`, then `hset`.

### Deliberately NOT done

- No range check on coordinates (`0..1`). The canvas uses normalised coordinates but nothing in the
  repo states that as a contract, and rejecting out-of-range values could refuse legitimate stored
  data. Type validity only.
- No `type` enum validation (`polygon` | `line`) — the task asked for ids and point elements.
- `replace` still does `del` then `hset` as two round trips rather than one `multi()`. The crash
  window between them is pre-existing and was not what was reported.

### Fixture correction

`polygons.service.spec.ts` carried `points: [[0, 0], [1, 1]]` — a tuple shape the wire has never
produced. Corrected to `{x, y}` with a comment saying why. Flagging it explicitly because "change
the fixture to fit the new validation" is normally the wrong move; here the fixture was the thing
that was wrong (standing repo rule: verify against the wire, never a fixture).

### Mutation proof

Reverted the element check to `return null` (the pre-fix behaviour):

```
× refuses the read when a stored zone has a point that is not an object
× refuses the read when a stored zone has a point missing y
× refuses the read when a stored zone has a point with string coordinates
× refuses the read when a stored zone has a point with a non-finite coordinate
× refuses a saved zone carrying a point that is not an object
× refuses a saved zone carrying a point missing y
× refuses a saved zone carrying a point with string coordinates
× refuses a saved zone carrying a point with a non-finite coordinate
× rejects a bad zone in a replace without deleting the zones already stored
Tests: 9 failed, 9 passed, 18 total
```

Separately, moved `redis.del` back ahead of validation (pre-fix ordering) with the element check
intact:

```
× rejects a bad zone in a replace without deleting the zones already stored
Tests: 1 failed, 17 passed, 18 total
```

Restored both; 18/18 green, `prettier --check` clean.

## Item 2 — the dispatcher's probe shape

### Found (and this is the owner-facing part)

`services/integration-dispatcher/src/lib.mjs:317` — `markFailure` sets `status.healthy = false`.
It is called at `lib.mjs:537` for **any failed webhook delivery**, i.e. a POST to a *customer's*
endpoint that timed out or answered 500. The health server answered 503 whenever `healthy` was
false, and `deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml:8222/8232` points **both**
the liveness probe and the readiness probe at `/`.

So: one customer's broken webhook made Kubernetes restart our pod. Restarting cannot fix their
server, and while we boot, deliveries stop for every other customer too. The pod would also flap
indefinitely as long as that customer stayed down.

The boot window described in the brief was a symptom of the same conflation: `healthy` started
`true` so `/` answered 200 before the first poll, because starting honest would have let liveness
kill the pod.

### Changed

`probeState(status, { nowMs, livenessStallMs })` in `lib.mjs` — one pure function, three answers:

- **live** = the poll loop is still turning (`lastPollAt` is not older than the stall threshold).
- **ready** = live, plus one subscription config loaded and one full poll completed.
- **`status.healthy`** keeps its old meaning ("the last poll delivered with no failure"), is still
  reported in the body for operators and alerting, and **no longer decides an HTTP status code**.

`main.mjs` routes by path: `/livez` → live, `/readyz` → ready, everything else (including `/`) →
`live && ready`. Body now carries `live`, `ready`, `notReadyReason`, `stalledForMs`,
`livenessStallMs` alongside the existing status record.

Because liveness is now separate, readiness can be honest during boot without risking a kill:

```
boot      /livez  200      customer-webhook-down  /livez  200
boot      /readyz 503                             /readyz 200
boot      /       503                             /       200
```

`INTEGRATION_DISPATCHER_LIVENESS_STALL_MS`, default `max(pollMs * 20, 300000)`. Marked
`ponytail:` in `main.mjs` — it is a wall-clock stall detector, not a model of how long a poll may
legitimately take. Every webhook POST and every RPC already carries its own timeout, so an
unbounded hang is the only thing it can catch, and the default is set far above any honest poll so
a slow poll over many timing-out subscriptions cannot trip it.

### THE HELM CHANGE STILL NEEDED — not made, `deploy/` is another agent's lease

`deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml`, container
`name: integration-dispatcher` (lines ~8222 and ~8232):

```yaml
livenessProbe:
  httpGet:
    path: /livez # was: /
    port: http
  initialDelaySeconds: 15
  periodSeconds: 20
readinessProbe:
  httpGet:
    path: /readyz # was: /
    port: http
  initialDelaySeconds: 5
  periodSeconds: 10
```

Same port, same thresholds, nothing else changes. `/` deliberately keeps answering `live && ready`
so the two commits can land in either order. Written up in the new
`services/integration-dispatcher/README.md`.

### Mutation proof

Made `probeState` read the delivery-health flag again (the pre-fix behaviour):

```
✖ a failed delivery to a customer webhook does not make this process unhealthy to Kubernetes
ℹ pass 34 / ℹ fail 1
```

Removed the readiness gate (`if (false)`):

```
✖ probeState is not ready until the first poll has loaded a config and completed
ℹ pass 34 / ℹ fail 1
```

Restored; 35/35 green both times.

## Verbatim check output

```
npx pnpm@9.12.3 --filter @veyviz/topology test
Test Suites: 26 passed, 26 total
Tests:       117 passed, 117 total          (baseline 26 / 103; +14 new polygon tests)

cd services/integration-dispatcher && node --test src/lib.test.mjs
ℹ tests 35   ℹ pass 35   ℹ fail 0           (baseline 32; +3 new probe tests)

npx pnpm@9.12.3 --filter @veyviz/alerts test
Test Suites: 32 passed, 32 total
Tests:       186 passed, 186 total          (baseline 32 / 186, unchanged)

npx pnpm@9.12.3 --filter @veyviz/analytics test
Test Suites: 22 passed, 22 total
Tests:       231 passed, 231 total          (baseline 22 / 231, unchanged)

npx pnpm@9.12.3 --filter @veyviz/topology build   -> nest build, clean
npx eslint --max-warnings=0 <both topology files> -> ESLint: No issues found
node --check services/integration-dispatcher/src/main.mjs -> OK
npx prettier --check / --write on all five touched files -> All files formatted correctly
```

`git diff --stat` for my paths: `lib.mjs +41`, `lib.test.mjs +87`, `main.mjs +45/-11`,
`polygons.service.ts +98/-33`, `polygons.service.spec.ts +88/-6`, plus new `README.md`. No CRLF
inflation.

alerts and analytics were run as regression checks only; nothing in them was changed.

## Outside my paths — needs someone else

1. **The Helm probe split above.** Until it lands, `/` is both probes; the restart-on-customer-
   failure bug is fixed either way, but readiness cannot be honest during boot.
2. `apps/web/components/drawing/VideoCanvasOverlay.tsx:803-816` still silently drops unusable
   points and mints a fresh id over a non-string one, with no notice to the operator. The server
   now refuses to store such a zone, so the corruption cannot originate server-side any more — but
   if a bad zone is already in Redis, the read fails loudly (500 naming the field) and the operator
   has no in-product recovery beyond `DELETE /api/polygons?cameraId=` which clears the lot. A
   per-field repair or a "these zones are unreadable" surface in the drawing screen belongs in the
   web lane.
3. `apps/web/app/web-api/polygons/route.spec.ts:69` PUTs `rois: [{ id: 'legacy-roi-1', points: [] }]`.
   It is a pure passthrough assertion (it only checks the body is forwarded) so it still passes, but
   the payload it names would now be rejected by the gateway. Worth correcting in the web lane so it
   does not read as a supported shape.
