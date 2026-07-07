# Live UAT Final Proof

Date: 2026-07-04

Agent: 8, Live UAT

Branch: `codex/fpc-live-uat`

Machine-readable proof:
`artifacts/product-proof/live-uat-proof.json`

Blocked artifact:
`artifacts/product-proof/live-uat.BLOCKED.json`

## Result

Live multi-tenant UAT is blocked, not passed.

`multiTenantUatPassed=false` because the two required seed approval variables
were absent:

- `VEYVIZ_MULTI_TENANT_SEED_APPROVED=I_APPROVE_MULTI_TENANT_SEED`
- `VEYVIZ_PRODUCTION_SEED_APPROVED=I_APPROVE_PRODUCTION_SEED`

No seed was run. No production data mutation was run. No deployment, Terraform
apply, Helm upgrade/install, kubectl mutation, Secret Manager mutation, or DB
mutation was run from this branch.

## Scope

Owned files for this lane:

- `docs/product-readiness/live-uat-final-proof.md`
- `artifacts/product-proof/live-uat-proof.json`
- `artifacts/product-proof/live-uat.BLOCKED.json`

This branch was first fast-forwarded to `origin/codex/fpc-final-integration`
at `49113f148dfc0d2600bf4ba0088940040c795654`.

The approved environment is `vevyiz-tenants`. The forbidden environment
`surveillance-demo-490508` was not used. Cloud metadata checks used explicit
`--project=vevyiz-tenants`.

## Required Chain Status

| Chain | Passed |
| --- | --- |
| Multi-tenant UAT | false |
| Draw/AI alert -> Analytics -> Ledger -> Report | false |
| LPR policy -> Visit -> Ledger -> Report | false |
| Forensics callback -> Result -> Audit | false |
| Report generation -> Email delivery status | false |

The source and mock contracts exercised by this lane passed, but they do not
replace live UAT. The dependent chains remain live-blocked until seed approval,
live Tenant A/Tenant B credentials, live data/mutation proof, provider canaries,
and forensics callback evidence are supplied.

## Inputs Found

Process environment:

- Required seed approvals: absent.
- Required live E2E admin/viewer credentials: absent.
- Tenant B UAT credentials: absent.
- Visual/data-plane tenant matrix env or files: absent.

Approved GCP project metadata:

- `gcloud projects describe vevyiz-tenants --project=vevyiz-tenants` returned
  active project metadata.
- `gcloud container clusters list --project=vevyiz-tenants` returned
  `vevyiz-tenants-gke-asia-south1` in `RUNNING` state.
- Secret Manager metadata search read no secret values. It found one
  UAT-adjacent secret name:
  `vevyiz-tenants-premium-cell-keycloak-e2e-client-secret`.

Repo search found the UAT proof runner, the two live UAT Playwright specs, and
the prior full-UAT blocked artifact. It did not find usable live credentials or
seed approvals.

## Commands Run

Key non-mutating commands and results are recorded in
`live-uat-proof.json#commandsRun`. Highlights:

- `git fetch origin codex/fpc-final-integration`: passed.
- `git merge --no-edit FETCH_HEAD`: passed, fast-forward.
- `node tools\deploy\product-proof-runner.mjs --dry-run --json`: blocked with
  missing live E2E env, as expected.
- `node --test tools\deploy\product-proof-runner.test.mjs ...`: passed,
  `35/35`.
- `node tools\quality\vendor-integration-mock-canary.mjs`: passed.
- `node tools\quality\vendor-webhook-delivery-mock-canary.mjs`: passed.
- `node tools\quality\vendor-provider-mock-canary.mjs`: passed.
- `node tools\quality\forensics-processor-mock-canary.mjs`: passed.
- `node --test tools\quality\vendor-webhook-delivery-mock-canary.test.mjs ...`:
  passed, `21/21`.
- `node --test tools\quality\native-lpr-cutover-source-proof.test.mjs`:
  passed, `1/1`.
- `npx pnpm@9.12.3 --filter @veyviz/web exec playwright test ... --list`:
  passed, listing 9 UAT tests without executing live UAT.

## Blockers

Live UAT cannot proceed until all of the following are supplied:

- Both seed approval variables with exact values.
- `E2E_WEB_BASE_URL=https://app.veyviz.com`.
- Tenant A and Tenant B identifiers.
- Tenant A admin/viewer credentials.
- Tenant B admin/viewer credentials.
- UAT scoped-user credentials for R3-R7 role/scope checks.
- Visual and data-plane tenant matrices, or equivalent approved files.
- Provider canary proof for alert/report delivery and webhook delivery.
- Forensics live processor URL, allowlist, token source, callback service-client,
  callback result, and audit evidence.

## Resume

After operator approval and live inputs are present, resume with a dry listing
first, then run the live UAT specs:

```powershell
$env:VEYVIZ_MULTI_TENANT_SEED_APPROVED='I_APPROVE_MULTI_TENANT_SEED'
$env:VEYVIZ_PRODUCTION_SEED_APPROVED='I_APPROVE_PRODUCTION_SEED'
$env:E2E_WEB_BASE_URL='https://app.veyviz.com'
npx pnpm@9.12.3 --filter @veyviz/web exec playwright test tests/e2e/prod-tenant-isolation-uat.spec.ts tests/e2e/prod-uat-role-scope.spec.ts --project=chromium --list
npx pnpm@9.12.3 --filter @veyviz/web exec playwright test tests/e2e/prod-tenant-isolation-uat.spec.ts tests/e2e/prod-uat-role-scope.spec.ts --project=chromium
```

Do not run seed scripts unless both required approval variables are present
exactly.

## Rollback

No live rollback is required because this branch did not deploy or mutate live
data. Revert this proof commit to remove the proof doc and artifacts.
