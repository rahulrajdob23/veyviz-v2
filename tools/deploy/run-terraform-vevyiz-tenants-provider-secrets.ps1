throw @"
This helper is retired.

SMTP, Twilio, and report provider credential payloads are operator-owned in Secret Manager.
Terraform may create the Secret Manager secret shell and IAM bindings, but it must not create
or replace provider credential secret versions.

Rotate these secrets by adding new Secret Manager versions out-of-band:
- vevyiz-tenants-premium-cell-alerts-smtp-password
- vevyiz-tenants-premium-cell-alerts-twilio-auth-token
- vevyiz-tenants-premium-cell-reports-smtp-pass
- vevyiz-tenants-premium-cell-reports-smtp-user

Run normal Terraform without TF_VAR_runtime_secret_value_overrides for these provider secrets.
"@
