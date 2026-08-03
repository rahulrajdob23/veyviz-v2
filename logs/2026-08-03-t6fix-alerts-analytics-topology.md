# Track-6 corrections — alerts / analytics / topology lane

Paths written: `services/topology/src/services/polygons.service.ts`,
`services/topology/src/services/polygons.service.spec.ts` (new),
`services/analytics/src/services/analytics.service.ts`,
`services/analytics/src/services/analytics-redis-retry.spec.ts`.
Nothing written in `services/alerts/**` (no finding landed there).

---

## FINDING 3 (High) — topology polygons: corrupt zones read as "no zones"

### Does it hold? YES.

`services/topology/src/services/polygons.service.ts:65-76` at HEAD:

```ts
return Object.values(raw)
  .map((entry) => this.parseRoi(entry))
  .filter((roi): roi is Roi => Boolean(roi));
```

`parseRoi` (`:162-172`) returns `null` on a JSON parse throw **and** on a
structurally wrong record (`!parsed?.id || !Array.isArray(parsed.points)`), and the
`.filter` drops them. Traced the whole path: `list()` -> `TopologyDomainService.polygonsList`
(`domains/topology/topology.service.ts:373-380`, passes the array straight through) ->
`@MessagePattern({cmd:'polygons.list'})` (`topology.controller.ts:141`) ->
gateway `api/polygons/polygons.service.ts:46` -> gateway `polygons.controller.ts:59`
`GET /api/polygons`. It is a bare array end to end, HTTP 200, no envelope, nowhere for a
"partial" flag to live. Confirmed the danger is real and not theoretical: `replace()`
(`:78-100`) does `redis.del(key)` **before** writing, so a whole-list PUT built on a
silently-shortened read deletes every zone the read failed to report.

### Contract I chose, and why — THE WEB AGENT SHOULD READ THIS

**Refuse the read. Not drop-and-report.**

- `GET /api/polygons?cameraId=X` returns **`200` with `[]`** if and only if the camera
  genuinely has no stored zones. That answer is now trustworthy and it is safe for the
  canvas to permit a whole-list PUT on it.
- If any stored field is unparseable or structurally invalid, the read now **fails with
  HTTP 500** and a message naming the offending field ids:
  `Stored zones for camera <id> are unreadable (1 of 3: roi-2); refusing to report a partial list`.
  Verified this survives the hop: `services/topology/src/http-rpc-exception.filter.ts:14-30`
  serialises `status`/`statusCode`/`message` from the `HttpException` and the gateway
  re-raises it, so the browser sees 500 + that text, not a generic error.

Why not drop-and-report (return `{ rois, unreadable }`): it is a wire-shape change on a
bare array consumed by the gateway controller, the web canvas and anything else reading
`GET /api/polygons` — i.e. a cross-boundary contract change landing in the same hour that
another agent is rewriting the consumer. Refusing the read gets the same guarantee
("the caller can always distinguish corruption from emptiness") with zero shape change:
the distinction is carried by the status code, which every client already handles.

Escape hatch, deliberately preserved and written into the code comment: an operator is not
locked out by one corrupt field, because recovery does not go through this endpoint —
`DELETE /api/polygons?cameraId=X` with no `id` (`remove()` `:126`, gateway schema makes
`id` optional) deletes the key outright, and `POST /api/polygons` (`saveOne`) still works.

### What changed

`list()` now iterates `Object.entries(raw)`, collects readable ROIs and unreadable field
names separately, and throws `InternalServerErrorException` naming the fields if any were
unreadable. `parseRoi` itself is unchanged (still the single place the two failure kinds
are recognised). +30/-4.

### Mutation proof

New file `services/topology/src/services/polygons.service.spec.ts`, 4 cases.
Deleted the `if (unreadable.length) { throw ... }` block, re-ran:

```
√ returns an empty list only when the camera really has no stored zones (13 ms)
√ returns every readable zone when nothing is corrupt (2 ms)
× refuses the read when a stored zone is unparseable instead of reporting a shorter list (6 ms)
× refuses the read when a stored zone parses but has lost its points (2 ms)
Tests: 2 failed, 2 passed, 4 total
```

Restored, re-ran:

```
√ returns an empty list only when the camera really has no stored zones (13 ms)
√ returns every readable zone when nothing is corrupt (4 ms)
√ refuses the read when a stored zone is unparseable instead of reporting a shorter list (31 ms)
√ refuses the read when a stored zone parses but has lost its points (1 ms)
Tests: 4 passed, 4 total
```

Exactly the two new corruption cases fail when the fix is reverted; the two
emptiness/happy-path cases stay green, which is the point — emptiness must not become an
error.

---

## FINDING 9 (Medium) — analytics Redis retry has no shutdown guard

### Does it hold? YES.

`analytics.service.ts:474-478` at HEAD schedules `setTimeout(() => void this.onModuleInit(), 10_000)`.
`onModuleDestroy` (`:482-489`) clears that timer — but the race is one step later than the
timer: once the timer has **fired**, it sets `redisRetryTimer = null` and enters
`onModuleInit`, which then sits on `await this.redis.connect()`. A shutdown arriving during
that await clears nothing (the handle is already null), runs the final `flush()` and
`redis.quit()`, and then `connect()` resolves and the continuation sets `running = true`,
starts three `consumeStream` loops and both `setInterval`s — after teardown. Neither
interval is ever cleared again, so the process is held open and `flush()` keeps writing
after the final flush. The track-6 comment claiming re-entry "cannot double-start them" is
about double-start, not about post-teardown start; it does not cover this.

### What changed

Added `private destroyed = false`, set at the top of `onModuleDestroy`; early return at the
top of `onModuleInit`; a second check immediately after `await connect()` that disconnects
and returns; and a check before scheduling a retry in the `catch`. +18/-0.

### Mutation proof

Third case added to `analytics-redis-retry.spec.ts`. Removed the post-`connect()` guard,
re-ran:

```
√ retries a boot connection that failed instead of going permanently deaf (18 ms)
√ does not schedule a retry once connected (7 ms)
× does not restart consumers when a retry connects after shutdown (15 ms)
  ● expect(received).toBe(expected) // Object.is equality
    Expected: false
    Received: true
    > 128 |     expect((service as any).running).toBe(false);
Tests: 1 failed, 2 passed, 3 total
```

Restored, re-ran:

```
√ retries a boot connection that failed instead of going permanently deaf (27 ms)
√ does not schedule a retry once connected (12 ms)
√ does not restart consumers when a retry connects after shutdown (7 ms)
Tests: 3 passed, 3 total
```

Only the new test fails; the two pre-existing retry tests are unaffected.

---

## Verbatim check output

`npx pnpm@9.12.3 --filter @veyviz/topology test`

```
Test Suites: 26 passed, 26 total
Tests:       103 passed, 103 total
Snapshots:   0 total
Time:        66.834 s
```

(baseline 25/99 -> 26/103; +1 suite, +4 tests, all new)

`npx pnpm@9.12.3 --filter @veyviz/analytics test`

```
A worker process has failed to exit gracefully and has been force exited. ...
Test Suites: 22 passed, 22 total
Tests:       231 passed, 231 total
Snapshots:   0 total
Time:        67.626 s
```

(baseline 22/230 -> 22/231; +1 test)

`npx pnpm@9.12.3 --filter @veyviz/alerts test`

```
A worker process has failed to exit gracefully and has been force exited. ...
Test Suites: 32 passed, 32 total
Tests:       186 passed, 186 total
Snapshots:   0 total
Time:        145.25 s
```

(baseline 32/186, unchanged — I changed nothing in alerts)

`cd services/analytics && npx tsc --noEmit -p tsconfig.json`

```
TypeScript: No errors found
```

`npx pnpm@9.12.3 --filter @veyviz/topology build` -> `nest build`, exit 0.

`npx eslint --max-warnings=0` on all four touched files:

```
ESLint: No issues found
```

`npx prettier --write` run on all four files -> `All files formatted correctly`.
`git diff --stat` for my paths: analytics.service.ts +18, analytics-redis-retry.spec.ts +37,
polygons.service.ts +30/-4, plus the new polygons.service.spec.ts. No line-ending inflation.

### On the "worker process has failed to exit gracefully" warning

It is **not mine**. Evidence: it appears in the `@veyviz/alerts` run, which I did not touch
at all; it appears in the analytics full run with my service fix and the **original**
unmodified spec file (230 tests); and it does **not** appear when
`analytics-redis-retry.spec.ts` is run alone with `--detectOpenHandles` (no handles
reported). One HEAD control run happened to be quiet — the warning is intermittent host
noise, not a regression.

---

## Outside my paths — still needs doing

1. **`apps/web` polygon canvas (the agent doing the web fix).** The contract is now:
   `200 + []` means "this camera really has no zones" and is safe to build a whole-list PUT
   on; **any non-2xx** (including the new 500 with `... are unreadable ...`) means the zone
   list is unknown and the canvas must render an error and refuse to save, because
   `replace` deletes the key before writing. Do not treat a failed load as an empty canvas.
2. **`services/api-gateway`** needs no change — `http-rpc-exception.filter.ts` in topology
   already carries `status: 500` and the message across the RPC hop, and the gateway
   re-raises it. Stated here only so nobody "fixes" it twice.
3. Operator-facing note for the runbook (not written by me): if `GET /api/polygons` starts
   returning the new 500, the recovery is `DELETE /api/polygons?cameraId=<id>` with no `id`
   then redraw — the zones are unrecoverable either way, but the deletion is now explicit
   instead of happening silently on the next save.
