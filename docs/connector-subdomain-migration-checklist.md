# Connector Subdomain Migration Checklist

This checklist is for the later migration from the current single-host path model to dedicated connector subdomains.

Current model:

- app UI and browser APIs: `https://hub.veyviz.com`
- bootstrap path: `https://hub.veyviz.com/connector-bootstrap/...`
- connector mTLS path: `https://hubingest.veyviz.com/connector-api/...`

Target model:

- app UI and browser APIs: `https://hub.veyviz.com`
- bootstrap host: `https://bootstrap.hub.veyviz.com/...`
- connector mTLS host: `https://connector.hub.veyviz.com/...`

## Checklist

- Create DNS records for `bootstrap.hub.veyviz.com` and `connector.hub.veyviz.com`.
- Provision valid TLS certificates for both new hostnames.
- Add separate Caddy site blocks for the bootstrap and connector hosts.
- Remove `/connector-bootstrap/*` and `/connector-api/*` path routing from the shared `APP_HOST` block after cutover.
- Move device client-certificate handling from optional client auth on `APP_HOST` to the dedicated connector host blocks.
- Set `CONNECTOR_BOOTSTRAP_BASE` to `https://bootstrap.hub.veyviz.com`.
- Set `CONNECTOR_API_BASE` to `https://connector.hub.veyviz.com`.
- Regenerate enrollment packages so new connectors receive the new endpoint URLs.
- Update connector examples and packaged defaults to the subdomain endpoints.
- Verify existing connectors can still rotate certificates after the endpoint switch.
- Verify browser traffic on `hub.veyviz.com` no longer advertises optional client-cert handling.
- Confirm logs, alerts, and dashboards distinguish browser traffic from connector traffic by hostname.
- Update operator runbooks and onboarding docs after the migration is complete.
