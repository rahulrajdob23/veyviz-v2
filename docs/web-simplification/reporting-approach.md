# How Veyviz should generate PDF reports

Investigation and proposal, 2026-07-26. No production code was changed and
nothing was deployed. Every number is labelled **measured** or **estimated**.

## 1. Recommendation

**Keep what was built in `a9c88437`. Headless Chromium printing an HTML page to
PDF is the industry standard, not an immature choice.**

Effectively every product that emits a designed PDF from a web stack does it
this way. Playwright and Puppeteer are among the most actively maintained
projects in the JavaScript ecosystem — both had commits on the day this was
written (95.4k and 93.5k stars respectively, **measured** via the GitHub API on
2026-07-26).

The question asked was whether a "completely different way" is warranted. It is
not. The alternatives are either less capable, less maintained, or a far bigger
change than the problem justifies. The detail is in §7.

**But the thing that was built has never been proven, and three gaps need
closing. None of them requires changing the approach.**

1. **The image has never been built.** Alpine 3.23 ships Chromium **149.0.7827.53**;
   the installed `playwright@1.59.1` pins browser build **147.0.7727.15**. Two
   majors apart. CDP is generally backwards-tolerant across a few majors, but
   **whether this specific pairing works is unverified** — it has never been
   executed. This is the largest open risk in the current design.
2. **Fonts are missing.** The container installs only `ttf-freefont`. The
   report HTML asks for `Inter, ui-sans-serif, system-ui, …`, none of which are
   present, so fontconfig substitutes FreeSans — Latin renders but not as
   designed. **Arabic has no glyph coverage at all**, and `pnpm run check:i18n`
   enforces an Arabic locale in this repo. Fix is one word: add `font-noto` and
   `font-noto-symbols` (**11.6 MB measured**, on top of an image that already
   grows by ~677 MB — i.e. free).
3. **768Mi is thin.** Node alone is ~150-200 MB before Chromium starts. See §5.

**Not worth doing:** rewriting the renderer. Switching away from Chromium
changes the monthly GCP bill by essentially nothing (§4).

## 2. Verification of the five stated facts

**Fact 1 — two renderers, silent downgrade. CONFIRMED, and already closed.**
`report-pdf.renderer.ts` defines `ReportRendererMode = 'html_playwright' | 'pdfkit'`,
defaulting to `html_playwright`; `values.yaml:878` sets `report-renderer: playwright`.
The silent downgrade is **already fixed** — the renderer now throws, and
`main.ts` calls `assertReportRendererAvailable()`, which renders a real probe
PDF before the service accepts traffic. A broken Chromium now fails the pod
instead of shipping a degraded document. That is the correct design.

**Fact 2 — footfall data sent to quickchart.io and discarded. CONFIRMED, fixed.**
`report-charts.ts` now draws bar and line charts in-process as SVG at 800x400,
embedded as `data:image/svg+xml;base64,…`. Nothing touches the network. A spec
asserts `expect(html).not.toContain('quickchart')`.

Minor residue: the chart axis font is `Helvetica, Arial, sans-serif`
(`report-charts.ts:15`), neither of which is installed in the container.

**Fact 3 — `apk add chromium`, never built. CONFIRMED.** `Dockerfile:52`, with
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser` at `:54`. Docker
could not be used to verify: `failed to connect to docker API at
npipe:////./pipe/dockerDesktopLinuxEngine`, consistent with the known-unhealthy
Docker Desktop Linux engine recorded in `context/CURRENT_TASK.md`.

**Fact 4 — 768Mi limit. CONFIRMED, with a correction.**
`deploy/k8s/base/reports/reports-service/deployment.yaml:93-99` sets
requests 100m/256Mi, limits 750m/768Mi. Production runs the `cost-cell`
profile (`veyviz-product-premium-shared-cost.yaml:26-27`), and
`deploy/k8s/overlays/env/cost-cell/kustomization.yaml:339-358` patches
reports-service to requests **25m/128Mi** — but leaves limits at
**750m/768Mi**. The overlay lowers the _request_, not the _limit_.

Verified against the live cluster (**measured**, 2026-07-26):

```
{"limits":{"cpu":"750m","memory":"768Mi"},"requests":{"cpu":"25m","memory":"128Mi"}}
```

**Fact 5 — dead `quickchart-js` in api-gateway. CONFIRMED.**
`services/api-gateway/package.json:49` declares it; repo-wide there are zero
import sites.

## 3. What the Chromium layer actually costs

**Measured** by resolving the Alpine 3.23 APKINDEX dependency closure
(`node:20-alpine` is Alpine 3.23):

|                                               | Installed    | Download     |
| --------------------------------------------- | ------------ | ------------ |
| `chromium nss freetype harfbuzz ttf-freefont` | **718.6 MB** | 286.0 MB     |
| already present in `node:20-alpine`           | 41.6 MB      | 16.4 MB      |
| **net addition**                              | **677.0 MB** | **269.6 MB** |

Largest contributors: `chromium` 276.0 MB, **`llvm21-libs` 170.4 MB**, `mesa`
40.2 MB, `x265-libs` 20.4 MB, `ffmpeg-libavcodec` 19.2 MB.

**The 170 MB of LLVM is not optional.** The path was traced explicitly to rule
out a resolver artefact:

```
chromium -> mesa-dri-gallium -> mesa -> llvm21-libs   (via "so:libLLVM.so.21.1")
```

Mesa's Gallium software rasteriser is JIT-compiled through LLVM. No `apk` flag
removes it.

**`chromium-headless-shell` is not the escape hatch it looks like** — 181.3 MB
against 276.0 MB, but it depends on `mesa-dri-gallium` too, so the closure only
falls to 592.3 MB installed. About 85 MB saved for a narrower, more fragile
browser. Not structural.

## 4. Does any of this change the ~$811/month GCP bill?

**No. Essentially zero, whichever renderer is chosen.**

Three independent reasons:

1. **CPU is not the constraint.** `tools/deploy/check-greenfield-node-capacity.mjs`
   shows the cluster requesting 2.030 vCPU / 7.312 GiB against a node-pool floor
   of 6 vCPU / 24 GiB — **34% of a floor already being paid for**. Reports-service
   requests 25m. Removing it entirely would not remove a node.
2. **The workload is tiny.** `reports.service.ts:837` runs `EVERY_MINUTE`, but
   the overwhelming majority of those ticks evaluate and return.
3. **Image storage is cents.** +270 MB compressed in Artifact Registry at
   ~$0.10/GB/month across retained versions (**estimated** from published
   pricing, not read off an invoice).

**Plainly: choosing PDFKit over Chromium to save money would save approximately
nothing.** The earlier survey already identified where the money is — the
always-warm node pool, the versioned recordings bucket, per-request logging, and
the recording egress round trip. Report rendering is not on that list.

## 5. Is 768Mi enough, and what must change together?

**Probably, but with no margin. Raise to 1Gi.**

- Node + NestJS + Mongo driver + loaded report data: ~150-200 MB
  (**measured-typical** for this codebase).
- Chromium browser + renderer during an A4 print with two 800x400 embedded SVGs:
  ~250-400 MB peak (**estimated** from published benchmarks; not measured in
  this container, Docker being unavailable).

Peak ~400-600 MB against a 768Mi limit — it fits, with 25-45% headroom. Fine for
a typical report, thin for a long one: a tenant with a full 24-bucket series
across several sites. An OOMKill restarts the pod and kills whatever else that
minute's cron was doing.

`--disable-dev-shm-usage` is correctly set (Kubernetes provides only 64 MiB of
`/dev/shm`) but that pushes more allocation into the heap.

Raising the _limit_ is free in both senses: the request need not change, and the
node-capacity gate is unaffected — `check-greenfield-node-capacity.mjs:36-37`
sums `resources.requests` only and never reads limits.

**Observed on the live cluster** (2026-07-26): the running reports pod has 1
restart, with `lastState.terminated` = `exitCode: 137`, `reason: "Error"`,
started 2026-07-22T19:03:25Z and finished 19:05:29Z — killed after two minutes
of uptime. Exit 137 is SIGKILL. Kubernetes normally labels a memory kill
`OOMKilled` rather than `Error`, so this is **more likely a failed startup or
liveness probe than an OOM**, and the currently deployed image predates the
Chromium change in any case. Recorded as a data point, not as evidence for the
memory limit.

### Every file that must change together

The byte-parity gate is `tools/deploy/audit-helm-runtime-bundle-parity.mjs`,
invoked as `--enforce` from `deploy:readiness:schema`, itself inside
`deploy:readiness:static`. Hand-editing a generated bundle fails it; so does
editing source without regenerating.

Edit by hand:

1. `deploy/k8s/base/reports/reports-service/deployment.yaml:99` — `768Mi` -> `1Gi`
2. `deploy/k8s/overlays/env/cost-cell/kustomization.yaml:358` — reports-service limit

Then regenerate, never hand-edit, `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml`
and `runtime-bundle-cost-cell.yaml`:

```bash
pnpm run deploy:helm:render
node tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce
pnpm run deploy:readiness:static
```

Safety notes: the `prod` overlay does **not** patch reports-service, so
`runtime-bundle.yaml` inherits the base directly. There is **no**
`templates/reports-service.yaml` — the deployment exists only inside the two
generated bundles. **No test asserts the 768Mi value.** Leave the other `768Mi`
occurrences under `deploy/` alone (legal, lpr, policy-audit, cloud-processor,
media-proof-publisher, QA values).

`deploy:readiness:static` is **already failing on this branch for unrelated
reasons** (unresolved `<notification-delivery-retention-days>` and
`<topology-service-tls-enabled>` placeholders, per `context/CURRENT_TASK.md`).
Read the parity audit's own output directly so a pre-existing failure does not
mask a new one.

## 6. Is there a cheaper architecture?

**The cheaper architecture is already built. Nothing to do.**

- **Render once, cache:** already the case. `reports.service.ts:932-943` renders
  then calls `storePdf()`, which uploads to `GCS_REPORTS_BUCKET` and returns a
  URL (`:1967-1986`). Re-downloading does not re-render.
- **On demand instead of cron:** both already exist.
  `services/api-gateway/src/api/reports/reports.controller.ts:273-284` exposes
  `@Post('/run')` guarded by `@RequirePermission('report.jobs.execute')`.
- **The every-minute cron is not the cost** — it evaluates and returns.

One genuinely open architectural item, unrelated to cost: the deployment carries
`reports.veyviz.com/singleton: 'true'`, reason
`scheduled-report-generation-has-no-distributed-lock`. Reports cannot scale to
two replicas without duplicate renders.

## 7. Option comparison

Maintenance status is **measured** via the GitHub API on 2026-07-26. Size,
memory and CPU for non-current options are **estimated**.

| Option                              | Image                              | Memory           | Fonts & Arabic/RTL                                 | Charts                                              | Maintenance                              | Licence      |
| ----------------------------------- | ---------------------------------- | ---------------- | -------------------------------------------------- | --------------------------------------------------- | ---------------------------------------- | ------------ |
| **Chromium + Playwright** (current) | +677 MB                            | ~400-600 MB peak | Full bidi + shaping; needs `font-noto`             | HTML/SVG/CSS; existing SVGs work as-is              | Playwright pushed **2026-07-26**, 75.5k★ | Apache-2.0   |
| PDFKit                              | ~0 MB                              | ~30-60 MB        | **No bidi, no shaping**                            | Every box, axis and label hand-drawn                | Pushed **2026-07-26**, 10.7k★            | MIT          |
| pdfmake                             | ~+1 MB                             | ~50-100 MB       | Weak; RTL long-requested, incomplete               | Manual vector primitives                            | Pushed **2026-06-12**, 12.3k★            | MIT          |
| jsPDF                               | ~0 MB                              | ~50-150 MB       | Weak; `html2canvas` rasterises text (unselectable) | Canvas rasterisation only                           | Pushed **2026-07-24**, 31.3k★            | MIT          |
| **Typst**                           | +30-40 MB Rust binary              | ~50-150 MB       | Good; RTL supported, fonts must ship               | Native plotting immature; would embed existing SVGs | Pushed **2026-07-25**, **55.1k★**        | Apache-2.0   |
| WeasyPrint                          | +150-250 MB (Python + cairo/pango) | ~150-300 MB      | Good — Pango does real shaping and bidi            | HTML/CSS/SVG                                        | Pushed **2026-07-24**, 9.4k★             | BSD-3-Clause |
| wkhtmltopdf                         | +80 MB                             | ~200-400 MB      | Ancient WebKit; poor                               | Old WebKit                                          | **ARCHIVED. Last push 2022-11-22**       | LGPL-3.0     |
| HTML print-to-PDF in the browser    | ~0 MB                              | ~0               | Whatever the client has                            | SVG                                                 | n/a                                      | n/a          |

What the table says:

- **wkhtmltopdf is dead** — archived for over three years; its own maintainers
  point users at headless Chromium. Anyone recommending it is working from
  stale advice.
- **Typst is impressive and the wrong choice here.** Fastest and smallest option
  that still yields a designed document, and worth a serious look for a
  greenfield report. But the report already exists as an HTML design; moving
  means rewriting it in a new markup language, adding a Rust binary to a JS
  monorepo, and maintaining a second layout system nobody on the team knows — to
  save a few hundred MB that costs cents.
- **Nothing in the pure-JS column can typeset Arabic properly.** This is
  decisive. Arabic requires bidirectional reordering and contextual glyph
  shaping. Chromium and Pango do this; PDFKit, pdfmake and jsPDF do not. Since
  `pnpm run check:i18n` enforces an Arabic locale, a pure-JS renderer means
  shipping a broken Arabic report.
- **Browser print-to-PDF cannot serve a scheduled, emailed report**, which is the
  whole feature. Viable only as an addition.

## 8. If the recommendation is accepted, exactly what changes

**A. Prove the image runs** _(no file change)_. Once Docker's Linux engine is
healthy:

```bash
docker build -f services/reports/Dockerfile -t veyviz-reports-probe .
docker run --rm veyviz-reports-probe node -e "require('playwright').chromium.launch({executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--disable-dev-shm-usage']}).then(b=>b.close()).then(()=>console.log('CDP OK'))"
```

Then run the service so `assertReportRendererAvailable()` renders its probe PDF,
and record the built image size and peak RSS. **These are the two numbers this
document could not measure.**

**B. Add the missing fonts.** `services/reports/Dockerfile:52`:

```dockerfile
RUN apk add --no-cache chromium nss freetype harfbuzz ttf-freefont font-noto font-noto-symbols
```

11.6 MB on top of 677 MB. Then render one Arabic report and look at it.

**C. Raise the memory limit to 1Gi** — the four files and the regeneration
command are in §5.

**D. Delete two dead things.** `services/api-gateway/package.json:49`
`"quickchart-js"` (zero imports, confirmed); and
`services/reports/src/i18n/report-i18n.ts:169-186` `resolveFontPath()` (no
caller — both Helm values that feed it, `report-font-path` and
`report-arabic-font-path` at `values.yaml:879-880`, are empty strings). It is a
fossil of the abandoned PDFKit font approach.

**Deliberately not recommended:**

- Do not pin the Chromium version. The Dockerfile comment is right — `apk` drops
  old revisions, so a pin breaks the build within months. The boot probe is the
  correct guard.
- Do not switch to `chromium-headless-shell`: ~85 MB narrower, more fragile.
- Do not remove PDFKit yet. It costs nothing and is the only escape hatch if
  Chromium fails on a customer deployment. Revisit once Chromium is proven in a
  built image.

## 9. Everything left unverified

- **Built image size and layer size.** Docker unavailable. All sizes above are
  _installed package closure_, a good proxy for the layer but not the layer.
- **Peak RSS of a Chromium print render in this container.** Estimated.
- **Whether Playwright 1.59.1 drives Alpine's musl Chromium 149 over CDP.**
  Never executed. The largest open risk.
- **Whether Arabic renders glyphs or boxes.** Inferred from the installed font set.
- **CPU seconds per report.** Estimated.
- **Artifact Registry storage cost.** Estimated from published pricing.
- **The reports service's share of the ~$811/month bill.** Not separable here.
  The §4 argument does not depend on it — it depends on the cluster running below
  its own node-pool floor, which is measured.
