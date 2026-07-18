# Mobile Experience Owner

`@veyviz/mobile-experience` owns tenant-safe mobile DTO composition and mobile
capability policy. It has no database, does not exchange identity tokens, and
does not mint or proxy media grants. Durable alerts, recordings, topology,
analytics, and LPR data remain with their domain owners.

The service is fail-closed. Requests are available only when all of these are
true:

- `MOBILE_API_V1_ENABLED=true`
- the request tenant is listed in `MOBILE_API_V1_ALLOWED_TENANTS`
- the authenticated principal tenant matches the request tenant
- the authenticated principal carries a non-empty identity scope

Streaming, recording export, and LPR policy are independently controlled by
`MOBILE_STREAM_TOKEN_ENABLED`, `MOBILE_RECORDING_EXPORT_ENABLED`, and
`MOBILE_LNPR_ENABLED`. All flags default to disabled.

The inbound RPC request carries an internal service token, tenant ID, principal
identity, and an explicit `allowedCameraIds` scope resolved by the authenticated
gateway boundary. An empty camera scope is never interpreted as unrestricted.

Internal TCP binding defaults to port `7001` and can be set with
`MOBILE_EXPERIENCE_HOST` and `MOBILE_EXPERIENCE_PORT`. Owner RPC calls use
service-specific host and port environment variables and default to a five
second timeout (`MOBILE_OWNER_RPC_TIMEOUT_MS`).
