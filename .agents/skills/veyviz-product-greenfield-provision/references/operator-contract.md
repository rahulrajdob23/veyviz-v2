# Operator Contract

## Required Operator Inputs

Collect values privately and validate presence without printing them.

| Input                                                     | Owner                          | Handling                                                                                             |
| --------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| GCP account, project, billing, organization policy, quota | Operator                       | Authenticate locally; orchestrator verifies fixed account/project.                                   |
| Base domain and DNS provider access                       | Operator                       | Apply only the generated DNS handoff after Edge succeeds.                                            |
| Tailscale OAuth client ID/secret and permitted tags       | Operator/Tailnet               | Keep in private JSON; Terraform writes Secret Manager versions; Helm receives references only.       |
| AiSensy campaign API key                                  | Provider/operator              | Required for current alert WhatsApp profile.                                                         |
| Alerts SMTP password                                      | Provider/operator              | Required; never derive or generate.                                                                  |
| Keycloak SMTP password                                    | Provider/operator              | Required when email actions are enabled.                                                             |
| Reports SMTP user/password                                | Provider/operator              | Required for report delivery.                                                                        |
| Twilio token                                              | Provider/operator              | Optional only when Twilio is selected instead of AiSensy.                                            |
| Forensics processor bearer token                          | Veyviz and processor operators | Optional unless processor is enabled; the same shared credential must be configured on both systems. |
| Reports summary LLM API key                               | Provider/operator              | Optional unless summary LLM is enabled.                                                              |

Use the exact allowed secret names enforced by `invoke-veyviz-product-greenfield-deploy.ps1`. Reject unknown, empty, or placeholder names/values. Keep the private JSON outside Git and run artifacts. Do not enable shell tracing.

## Terraform-Generated Material

With the clean-install profile's `manage_secret_material=true`, Terraform owns stable generated material, including:

- internal service tokens and JWT/WS secrets;
- Mongo root, keyfile, backup, migration, per-service passwords, and authenticated service URIs;
- Redis URLs and gateway administration credentials;
- Keycloak, Forensics, Device Identity, and Policy Audit database credentials;
- Keycloak bootstrap credentials and internal clients;
- device/media CA, private-key, certificate, and internal PKI material;
- webhook signing and other internal-only secrets declared by the profile.

Do not manually create, replace, or copy these values. Preserve Terraform state. A fresh project gets fresh generated credentials.

## Operator Secret Rotation

Terraform writes operator values with write-only secret payload fields. To rotate:

1. Replace only the private value.
2. Increment only its matching monotonic version counter.
3. Run Foundation plan and inspect the exact Secret Manager version change.
4. Apply the reviewed plan, then Helm rollout through the orchestrator.
5. Prove provider acceptance and rollback behavior.

Reusing a counter is a no-op. Decrementing is invalid. Never rotate unrelated generated secrets to change one provider credential.

## Tailscale Contract

Require the OAuth client to create only the committed tags:

- `tag:veyviz-k8s-operator`
- `tag:veyviz-k8s-prod-proxy`
- `tag:veyviz-redis-publisher-prod`
- `tag:veyviz-machine-ingress-prod`

Fail closed if the tailnet rejects a tag. Do not weaken tags or expose machine ingress publicly.

## DNS Handoff

Terraform owns addresses and certificate resources; the external DNS operator owns records. The handoff must contain:

- `hub.veyviz.com` -> Terraform browser/admin IPv4;
- `hubingest.veyviz.com` -> Terraform ingest IPv4;
- type `A`;
- TTL 300;
- RunId, source commit, config digest, and generation time.

Do not reuse addresses from another project. Do not claim completion until authoritative DNS resolves to the handoff values and managed certificates are `ACTIVE`.
