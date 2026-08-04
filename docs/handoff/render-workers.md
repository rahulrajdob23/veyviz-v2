# Handoff: moving PDF rendering out of the reports scheduler pod

Status: **NOT IMPLEMENTED. Stopped before writing YAML or code.** The premise the task was
built on does not hold, and four of the five files the change needs are outside this lane's
lease. Nothing was edited. This file is the design plus the evidence, so the next lane does
not have to re-derive it.

---

## 1. Which renderer actually makes the customer PDF (answered by reading the code path)

**Headless Chromium. The owner is right.**

- `services/reports/src/services/report-pdf.renderer.ts:191` —
  `resolveReportRendererMode()` returns `'pdfkit'` **only** when `process.env.REPORT_RENDERER`
  is exactly `pdfkit`; every other value, including unset, returns `'html_playwright'`.
- `deploy/helm/veyviz-hub/values.yaml:1115` sets `report-renderer: playwright`. Nothing in
  `veyviz-product-premium-shared-cost.yaml`, `veyviz-staging-premium-shared-cost.yaml` or any
  overlay overrides it to `pdfkit`. So in every deployed environment the mode is
  `html_playwright`.
- Path taken: `ReportsService.run()` (`reports.service.ts:780`) -> `renderBrandedPdf()`
  (`:1805`) -> `renderReportPdf()` -> `renderEnterpriseReportHtml()` +
  `chromium.launch()` + `page.pdf()`.

**Both are reachable, and pdfkit is not dead code — it is an unused deliberate fallback.**
`renderLegacyReportPdf()` runs only under `REPORT_RENDERER=pdfkit`, which no config sets. It
is guarded on both sides: the run path warns `PDFKIT_DOWNGRADE_WARNING`, and
`assertReportRendererAvailable()` in `main.ts` warns at boot. Under `playwright` the renderer
deliberately **throws** rather than silently downgrading.

**Should pdfkit be dropped from the image? No, and it would not help.** It is already a
dynamic `await import('pdfkit')` inside `renderLegacyReportPdf`, so a production pod never
loads it and pays no memory for it. On disk it is single-digit MB against a ~363 MB image
whose bulk is the `apk add chromium nss freetype harfbuzz ttf-freefont` layer in
`services/reports/Dockerfile:52`. Removing pdfkit trades away the only escape hatch for a
broken Chromium in exchange for a rounding error. Leave it.

The real image win is not pdfkit — it is that **after a split, the scheduler/API image no
longer needs the Chromium apk layer at all.** That is worth roughly 300 MB on the scheduler
image and is the strongest argument for eventually splitting images rather than sharing one.

---

## 2. The blocking finding: the delivery-job queue is DOWNSTREAM of the render

The task says "a render worker that consumes the existing delivery-job queue and does the
Chromium rendering". That cannot be built, because the queue does not carry render work.

`ReportsService.run()` is one straight-line synchronous pipeline:

```
buildTemplateData()      Mongo aggregations
  -> renderBrandedPdf()  Chromium, in-process            <-- the render
  -> storePdf()          GCS upload
  -> sendEmail()         -> deliveryOutbox.enqueueAndSend()   <-- the queue starts HERE
```

`reports.service.ts:1912-1949` puts the **already-rendered PDF** into the job:

```ts
const attachment = { filename, contentBase64: pdf.toString('base64'), contentType: 'application/pdf' };
...
payload: { from, to: recipient, subject, html, text, reportArtifact, attachments: [attachment] }
```

So a `notification_delivery_jobs` row is created only after Chromium has already run. A worker
claiming those rows finds finished PDFs to email, never work to render. `DeliveryOutboxService`
confirms it — it is an SMTP/WhatsApp send loop (`drainOnce` -> `processDueJobs`), with no
renderer anywhere in it.

Nor can a render job be shoehorned into that collection. `DeliveryJobEntity` requires
`recipientHash`, `recipientMasked`, `recipientLabel`, `channel` and `provider`, and
`libs/shared/src/domain/delivery-outbox.ts:38,42` fixes the enums to
`['email','whatsapp','push']` and `['smtp','twilio','aisensy','expo']`. A render job has no
recipient, no channel and no provider. Adding a `render` channel is an enum change in
`libs/shared` on a live collection — that is inventing a new queue wearing the delivery
queue's clothes, which the task explicitly forbids.

**Consequence: rendering cannot be moved off the scheduler pod by deployment YAML alone.**
It requires a service-logic change in `services/reports/src/services/reports.service.ts`,
which this lane does not own.

---

## 3. The design that does work (recommended: synchronous RPC, not a queue)

Two options were considered.

### Option A — RPC to a render workload (recommended)

Keep `run()` synchronous, but replace the in-process render with an internal RPC call with a
hard timeout.

```
reports-service (scheduler + API)          reports-render-worker (new Deployment)
  buildTemplateData()            ---RPC--->  renderReportPdf()   Chromium
  storePdf(), sendEmail()        <--PDF----
```

Why this and not a queue:

- `reports.run` returns `{ reportId, filename, link, delivery }` synchronously to the API
  Gateway today. Making rendering asynchronous changes that wire contract and every consumer
  of it. That is a much larger blast radius than the problem justifies.
- It fixes the stated harm exactly. "A stuck render can take the scheduler with it" is true
  today because `await renderReportPdf(...)` has **no timeout anywhere** —
  `chromium.launch()`, `page.setContent()` and `page.pdf()` are all unbounded awaits. An RPC
  with a timeout turns a hung Chromium into a failed report on a worker pod that the
  liveness probe then restarts, instead of a wedged scheduler.
- It gets the Chromium memory, the replica count and the HPA onto their own workload, which
  is what was asked for.

Concrete edits, by owner:

| File                                                       | Owner                           | Change                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/reports/src/services/reports.service.ts`         | **reports-scheduler-lock lane** | `renderBrandedPdf()` calls the render RPC client instead of `renderReportPdf()` directly, with an explicit timeout (suggest 120 s — a full report with charts should print in single-digit seconds; 120 s is "hung", not "slow"). On timeout, fail the run and let `publishReportFailedEvent` fire. Keep the direct call as the code path the worker itself uses. |
| `services/reports/src/main-render-worker.ts` (new)         | this lane, once unblocked       | Second entrypoint: `assertReportRendererAvailable()` then `bootstrapMicroservice(ReportsRenderModule, { serviceLabel: 'reports render worker', portEnvKeys: ['REPORTS_RENDER_PORT'], tlsCertName: 'reports-render-worker', ... })`. Module contains **only** the render controller — no `@Cron`, no `DeliveryOutboxService`, no Mongo models.                     |
| `libs/contracts/src/generated/internal-command-catalog.ts` | **contracts owner**             | New governed command `reports.render_pdf`, sender `services/reports/...`, handler the new controller. Must be regenerated, not hand-edited; `pnpm run contracts:check` enforces it.                                                                                                                                                                               |
| `deploy/k8s/base/reports/reports-service/`                 | this lane, once unblocked       | New `render-worker-deployment.yaml` + `render-worker-service.yaml`; `network-policy.yaml` must allow reports-service -> render-worker on the new port; the internal PKI cert name `reports-render-worker` must be issued.                                                                                                                                         |
| `deploy/helm/veyviz-hub/values.yaml`                       | **helm values owner**           | `autoscaling.hpa.workloads.reports-render-worker` block (see sizing below). Also drop `reports-service` from any render-shaped sizing.                                                                                                                                                                                                                            |
| `deploy/helm/veyviz-hub/templates/runtime-bundle*.yaml`    | **generated**                   | Re-render via `deploy:helm:render:default` and `deploy:helm:render:cost-cell`. **Note: `deploy:helm:render:default` writes the production bundle, so this step changes production.**                                                                                                                                                                              |

### Option B — a real render queue

Only worth doing if the API must become asynchronous anyway (owner polls for a report instead
of waiting). It needs a new `report_render_jobs` collection with the same
`claimToken`/`claimedAt`/`claimExpiresAt` shape that `delivery-job.model.ts` already proves
works, plus a changed `reports.run` contract. Do not do this to solve the Chromium problem;
do it only if the product wants asynchronous report generation.

---

## 4. Honest sizing

The repo contains **no measured Chromium render footprint**, and Docker is down on this host,
so these are engineering numbers with stated reasoning, not measurements. They must be
re-measured in staging before production.

**Render worker: request `250m` CPU / `512Mi` memory, limit `1000m` / `1Gi`.**

Why 512Mi request:

- Headless Chromium printing one A4 multi-page HTML document with charts runs a browser
  process plus a renderer process; 250-400 MB peak RSS is the normal range for that shape.
- On top of that the Node process holds the report `TemplateData`, the rendered HTML string,
  the returned PDF `Buffer` **and** its base64 copy simultaneously (`pdf.toString('base64')`
  at `reports.service.ts:1913` is a second, 1.33x-larger copy of the same document).
- `libs/shared`'s `export *` CommonJS barrel costs roughly 14 MB RSS per process (measured
  previously in this repo and recorded in `delivery-job.model.ts`'s own comment).
- 1Gi limit gives one concurrent render real headroom without letting a leaking Chromium
  take a node. Concurrency stays at 1 render per pod — scale out with replicas, not threads.

Why `--disable-dev-shm-usage` matters to the sizing: it is already set
(`report-pdf.renderer.ts:206`) because Kubernetes gives 64 MiB `/dev/shm`. It pushes
Chromium's shared memory into `/tmp`, which is the existing `emptyDir` volume. That memory is
then charged to the pod, so the emptyDir needs a `sizeLimit` (suggest `256Mi`) or a bad render
can fill the node's ephemeral storage.

**Scheduler/API after the split: request `100m` CPU / `256Mi` memory, limit `500m` / `512Mi`.**
It keeps the Mongo aggregations in `buildTemplateData` and the SMTP outbox drain, and drops
Chromium entirely. The current pod is `100m`/`256Mi` request, `750m`/`768Mi` limit — the
limits come down because the only thing that needed them was the browser. Cluster measurement
recorded in `context/CURRENT_TASK.md` puts today's combined pod at 180m CPU / 135Mi, but that
CPU is dominated by the every-minute scheduling sweep, which the reports-scheduler-lock lane
is changing — re-measure after that lands rather than sizing against a number about to move.

---

## 5. Scale-to-zero: no. Use a floor of 1.

Zero is not safe or even reachable here, for three separate reasons:

1. **Option A is a synchronous RPC.** A caller cannot wake a Deployment scaled to zero. There
   is no queue depth to trigger on and no activator in front of the port. Zero would turn
   every scheduled report into a connection refused.
2. **Plain HPA cannot scale to zero at all.** `deploy/helm/veyviz-hub/templates/autoscaling-hpa.yaml`
   emits an `autoscaling/v2` HPA whose `minReplicas` defaults to 1; the API rejects 0 without
   the `HPAScaleToZero` feature gate.
3. **KEDA, which could do it, is switched off and explicitly blocked.**
   `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:297-315` has
   `keda.enabled: false` with `blocker: no-durable-backlog-metric-exposed-for-qa-preonboarding`,
   and five workloads individually disabled for the same reason. Rendering would be a sixth
   entry in that list, not an exception to it.

Claim expiry does not rescue it either, and this is worth stating precisely because the task
asked. In Option B, `NOTIFICATION_DELIVERY_WORKER_LEASE_MS` defaults to 30 s
(`delivery-outbox.service.ts:137`). A KEDA cold start — 30 s polling interval, plus pod
schedule, plus image pull, plus the Chromium boot probe in `main.ts` — is comfortably longer
than a 30 s lease. A job claimed by a worker that has not finished booting expires and is
re-claimed, so scale-from-zero would produce **duplicate renders** until the lease was raised
above the cold-start time. If zero is ever wanted, the lease must be raised first.

**Recommendation: `minReplicas: 1`, `maxReplicas: 3`, CPU target 70%.** One idle Node process
with no browser running costs little; the browser only exists during a render.

---

## 6. Node capacity: there is no room for a new workload today

Measured on the current tree, `node tools/deploy/check-greenfield-node-capacity.mjs`:

```
budget:  cpuM 2130,  memoryMi 10625
product: cpuM 2195,  memoryMi 7936
fits:    false          exit code 1
```

The gate **already fails at HEAD** — `deploy/helm/veyviz-hub/values.yaml` and
`veyviz-product-premium-shared-cost.yaml` are both unmodified in the working tree
(`git diff --stat` on them is empty), so this is not caused by any in-flight lane. Production
is 65 mCPU over its day-one node budget before anything is added.

Adding a render worker at 250m makes it 2445m against 2130m — 315m over. Memory is fine
(7936 + 512 = 8448 against 10625). **So the split cannot ship on the current day-one node
shape without either the node being resized or the reports scheduler giving back the CPU the
worker takes.** After the every-minute-sweep fix the scheduler should return most of its
180m, which roughly funds a 250m worker but does not fix the pre-existing 65m overrun.

---

## 7. Two smaller fixes worth taking regardless

Neither needs a new workload, and both attack the actual stated harm.

1. **`renderReportPdf` has no timeout.** `chromium.launch()`, `page.setContent()` and
   `page.pdf()` are all unbounded awaits, and `browser.close()` is only in the `finally` of
   the try that wraps `newPage`/`pdf` — a hang inside `page.pdf()` never reaches it. A
   `Promise.race` with a timeout plus `browser.close()` on the timeout path is roughly ten
   lines in `report-pdf.renderer.ts` and is the difference between "the scheduler is wedged
   forever" and "one report failed". **This is the single highest value-per-line change in
   this whole area.** Owner: whoever holds `report-pdf.renderer.ts`.
2. **Split the images, not just the workloads.** Once the render worker exists, the
   scheduler/API image can drop `apk add chromium nss freetype harfbuzz ttf-freefont` from
   `services/reports/Dockerfile:52`, taking the scheduler from ~363 MB to roughly 60 MB.
   `assertReportRendererAvailable()` in `main.ts` must then be moved to the worker entrypoint
   only, or the scheduler will refuse to boot on a missing Chromium.
