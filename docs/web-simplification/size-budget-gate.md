# Size budget gate (image + bundle regression)

Track D item 9 of the cost-fit program: a CI gate that fails a change when a
container image or a build bundle grows past its committed baseline. It is what
stops the Docker multi-stage / distroless / bundling work eroding silently after
it lands.

- Gate: `pnpm run check:size-budgets` (`tools/quality/size-budget-check.mjs`)
- Baseline: `tools/quality/size-budget-baseline.json`
- Test: `pnpm run check:size-budgets:test`
- Wired into `check:lean`, which `tools/quality/ci-release-gates.mjs` already runs
  as its "repo hygiene" step, so it runs on every PR gate invocation.

## What it measures

| Kind     | How                                                                     |
| -------- | ----------------------------------------------------------------------- |
| `image`  | `docker image inspect <repo>/<imageName>:<tag> --format {{.Size}}`      |
| `bundle` | total bytes of a build-output directory or file, e.g. `services/x/dist` |

Image references are resolved as
`${SIZE_BUDGET_IMAGE_REPO:-local/veyviz}/<imageName>:${SIZE_BUDGET_IMAGE_TAG:-ci}`.
No GCP project, registry or cluster is assumed anywhere in this gate.

## Every committed baseline number today is a placeholder

`baselineBytes` is `null` for all 28 artifacts and `measured` is `false`. Nothing
in this repo has ever built and measured these images or bundles, and an estimate
must never be committed as if it were a measurement. The gate therefore reports
those entries as `UNRECORDED` (when the artifact exists) or `SKIPPED` (when it
does not) and does not fail. It starts protecting an artifact the moment a real
measurement is recorded for it.

Its own test asserts this: any entry carrying a number without `measured: true`
fails `check:size-budgets:test`.

## Recording a baseline, and accepting a genuine increase

Both are the same action, and both are a reviewable commit:

```bash
# after building the images/bundles you want to record
pnpm run check:size-budgets:update
git diff tools/quality/size-budget-baseline.json   # review, then commit
```

There is no environment variable or flag that raises a budget at run time. The
only way past the gate is a committed diff someone can see.

## Flags

- `--baseline=<path>` — use a different baseline file.
- `--strict` — fail if _nothing_ was measurable. Use this in a job that is
  supposed to have built artifacts, so the gate cannot quietly become decorative.
- `tolerancePercent` in the baseline (default 5) is the allowed growth before a
  failure.

## Scope not covered yet

- Bundle entries exist for `apps/web` and for the two Track D7 pilot services
  (`legal`, `policy-audit`). Add the rest when single-file bundling rolls out
  fleet-wide.
- `services/runtime-config-refresher` has a Dockerfile but no `cloudbuild.*`
  build step, so it is not in the baseline.
- The older `pnpm run docker:size:check` (`tools/docker/check-image-size.mjs`) is
  a separate fixed-ceiling check against `local/veyviz-*:ci` tags that nothing in
  this repo builds. It is untouched here.
