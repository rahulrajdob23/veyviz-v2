# AiSensy WhatsApp Alerts

Veyviz Alerts can send WhatsApp notifications through AiSensy API Campaigns as
the primary provider, with Twilio still available as a fallback provider.

## Production Wiring

Use Helm/Terraform/Cloud Build only:

- Terraform models the Secret Manager reference per tenant.
- Helm mounts the campaign key into `alerts-service` as
  `AISENSY_API_CAMPAIGN_KEY_FILE`.
- Cloud Build produces the `alerts-service` image that contains the provider
  adapter.

For the `vevyiz-tenants` premium cell, the configured Secret Manager secret is:

`vevyiz-tenants-premium-cell-alerts-aisensy-api-campaign-key`

The same secret value can be used for every tenant today. Later, each tenant can
have its own Secret Manager secret with the same suffix pattern and the same Helm
environment contract.

## Runtime Settings

Set these through Helm values, not by editing pods:

```env
ALERTS_WHATSAPP_PROVIDER=aisensy
ALERTS_TWILIO_ENABLED=false
AISENSY_API_BASE_URL=https://backend.aisensy.com/campaign/t1/api/v2
AISENSY_API_CAMPAIGN_KEY_FILE=/run/secrets/veyviz/AISENSY_API_CAMPAIGN_KEY
AISENSY_SOURCE=veyviz-alerts
AISENSY_REQUEST_TIMEOUT_MS=5000
AISENSY_CRITICAL_ALERT_CAMPAIGN=veyviz_critical_alert_v1
AISENSY_HIGH_ALERT_CAMPAIGN=veyviz_critical_alert_v1
AISENSY_DEFAULT_ALERT_CAMPAIGN=veyviz_critical_alert_v1
AISENSY_DRY_RUN=false
AISENSY_SEND_MEDIA_ENABLED=false
```

`AISENSY_API_CAMPAIGN_KEY` is supported for local tests only. Production should
prefer the mounted file variable.

## Template Parameters

The alert adapter sends five template parameters:

1. Tenant or site name
2. Alert type
3. Camera name
4. Zone or floor name
5. Alert timestamp

The provider payload also includes safe attributes such as tenant id, alert id,
severity, and category. It does not store or enqueue the campaign key in the
delivery outbox payload.

## Dry Run And Canary

`AISENSY_DRY_RUN=true` proves formatting without calling AiSensy.

For live proof:

1. Ensure the campaign key secret has an enabled version.
2. Deploy the alerts image through Cloud Build and Helm.
3. Set `ALERTS_WHATSAPP_PROVIDER=aisensy`.
4. Set `AISENSY_DRY_RUN=false`.
5. Trigger a canary alert with an explicit WhatsApp recipient.
6. Capture provider acceptance or provider error without printing the campaign
   key or full recipient number.

## Rollback

To stop live WhatsApp sends, deploy one of these Helm settings:

```env
ALERTS_WHATSAPP_PROVIDER=disabled
```

or switch back to Twilio:

```env
ALERTS_WHATSAPP_PROVIDER=twilio
ALERTS_TWILIO_ENABLED=true
```

Do not delete or rotate the AiSensy secret as a rollback unless the key itself
is compromised.
