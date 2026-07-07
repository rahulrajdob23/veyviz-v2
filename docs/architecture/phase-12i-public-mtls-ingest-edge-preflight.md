# Phase 12I Public mTLS Ingest Edge Preflight

## Result

Status: `blocked`.

This is not a new plan and not a fake 12I pass. It is the preflight that prevents counting DNS or TLS challenge behavior as external AI/service-client ingest proof.

Current evidence:

- The Terraform-expected QA global static address `veyviz-qa-ingest-ip` is now reserved as `34.128.157.9`.
- DNS for `ingest.veyviz.com` is converged: the local resolver, `8.8.8.8`, and `1.1.1.1` return `34.128.157.9`.
- The live `veyviz-qa` Ingress at the old app IP `8.233.159.30` is `app-veyviz-com`.
- The live Ingress host list contains only `app.veyviz.com`.
- The live ManagedCertificate contains only `app.veyviz.com`.
- No live `ingest-api` Service is present in `veyviz-qa`.
- The API Gateway service is present and receives the public app `/api` route.
- The 12I synthetic harness still cannot run end to end because there is no proven public mTLS ingest app path.

## Terraform / Helm Reconciliation

Terraform already has source for a strict mTLS global ingest edge:

- `google_certificate_manager_certificate.ingest`
- `google_certificate_manager_trust_config.ingest`
- `google_network_security_server_tls_policy.ingest`
- `google_compute_url_map.ingest`
- `google_compute_target_https_proxy.ingest`
- `google_compute_global_forwarding_rule.ingest`

QA source now declares an ingest-only edge:

- `deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json` has `create_global_edge=true`.
- `edge_enable_browser_admin_edge=false`, so Terraform does not attempt to own the existing app/Keycloak browser edge.
- `edge_enable_ingest_edge=true`, so Terraform can own only the strict-mTLS ingest edge.
- QA `address_ingest` is `veyviz-qa-ingest-ip`, now reserved as `34.128.157.9`.
- The old app DNS target `8.233.159.30` remains the active app Ingress IP and is not used for the ingest-only global edge.
- The Terraform path still creates a separate ingest HTTPS forwarding rule on port `443`.
- Runtime apply/import is still pending, so this is durable source readiness, not runtime proof.

Helm/K8s source still has only intent:

- `deploy/k8s/base/ingress/public-https/ingress-surface.yaml` is `implementationState: placeholder-only`.
- `deploy/k8s/base/external-ingest/ingest-api/service.yaml` is `ClusterIP`.
- `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml` carries ingest route intent, but no concrete public mTLS route has been applied.

## Required Next Action

Apply the durable route and prove it:

1. Apply/import the Terraform `global_edge` ingest path using the dedicated ingest IP, certificate map, trust config, target HTTPS proxy, and backend NEG wiring.
2. Prove `ingest.veyviz.com` reaches the current `veyviz-qa` backend and not only a DNS/TLS edge.

After that, run the synthetic 12I harness with real Veyviz service-client identity material and prove:

- tenant A positive app JSON response
- tenant B negative isolation
- wrong/no/revoked cert rejection where possible
- audit/metrics/trace evidence

`productionReady=false`.
