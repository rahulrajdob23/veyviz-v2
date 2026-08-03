# Handoff: per-environment Tailscale identity

Owner of `tools/deploy/render-greenfield-target-profile.mjs` and `deploy/config/**` - this is the
paste-ready spec. I did not touch either.

## What changed on my side

`deploy/terraform/envs/prod/` now takes three variables and publishes them on the existing
`tailscale_operator_runtime` output. `tools/deploy/generate-tailscale-runtime-values.mjs` writes
them into the runtime overlay, which Helm applies last, so it overrides
`deploy/helm/tailscale-operator/values.yaml`.

| Terraform variable            | Type           | Default (= production today, unchanged) |
| ----------------------------- | -------------- | --------------------------------------- |
| `tailscale_operator_hostname` | `string`       | `veyviz-tailscale-operator`             |
| `tailscale_operator_tags`     | `list(string)` | `["tag:veyviz-k8s-operator"]`           |
| `tailscale_proxy_tag`         | `string`       | `tag:veyviz-k8s-prod-proxy`             |

Production's tfvars needs **no** change - the defaults reproduce its live identity exactly. Do not
add these keys to `veyviz-product.premium-shared-cost.tfvars.json`; adding the hostname key with a
different value would re-register the live production operator as a new tailnet device.

## Exactly what to add to the staging profile

Add these three keys to `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json`
(the file is alphabetically ordered, so they sit between the `s*` and `te*` keys):

```json
  "tailscale_operator_hostname": "veyviz-staging-tailscale-operator",
  "tailscale_operator_tags": ["tag:veyviz-k8s-staging-operator"],
  "tailscale_proxy_tag": "tag:veyviz-k8s-staging-proxy",
```

If the generator derives staging keys from the production base, the base has no value to derive
from (production relies on the Terraform defaults). These three are staging-only literals and must
be added as overrides, not as a transform of a base key.

`node tools/deploy/render-greenfield-target-profile.mjs --environments --check` reported
`veyviz-staging: up to date` at my HEAD; it will need a regenerate after you add these.

## Why the values are not negotiable

The owner has already published the live tailnet policy. It authorises exactly:

```
"tag:veyviz-k8s-staging-operator":    ["autogroup:admin", "tag:veyviz-k8s-staging-operator"]
"tag:veyviz-machine-ingress-staging": ["tag:veyviz-k8s-staging-operator"]
"tag:veyviz-redis-publisher-staging": ["tag:veyviz-k8s-staging-operator"]
"tag:veyviz-k8s-staging-proxy":       ["tag:veyviz-k8s-staging-operator"]
```

The staging OAuth client is scoped to `tag:veyviz-k8s-staging-operator` only. Any other tag and
Tailscale refuses registration, the operator pod never becomes ready, and the Helm install rolls
back after its 20-minute `--atomic --wait`.

## BLOCKER still in the way of a staging deploy - not mine, not fixed

`tools/deploy/generate-tailscale-runtime-values.mjs` hard-codes production at the top:

```js
const EXPECTED_PROJECT = 'veyviz-product';
const EXPECTED_CLIENT_ID_SECRET = 'veyviz-product-premium-cell-tailscale-oauth-client-id';
const EXPECTED_CLIENT_SECRET_SECRET = 'veyviz-product-premium-cell-tailscale-oauth-client-secret';
```

and rejects anything else (`project_id must be veyviz-product`, plus a service-account regex pinned
to `@veyviz-product.iam.gserviceaccount.com`). A staging run of the deploy script therefore fails
while writing the overlay, before Helm is ever called. These are deliberate anti-cross-project
guards, so widening them is a security decision, not a rename - it needs its own change with its
own test. I left them alone.
