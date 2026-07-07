# Feature Intake Template

## 1. Change Summary

Describe the feature in 3 to 8 short bullets.

## 2. Why This Exists

- user problem
- business reason
- security or compliance reason
- technical reason

## 3. Primary Audience

- browser users
- admins
- external machines
- devices/connectors
- internal operators

## 4. Product Surfaces Affected

Check all that apply:

- web UI
- BFF routes
- public API
- internal API
- external machine ingest
- websocket/realtime
- MQTT
- MediaMTX/RTSP/WebRTC
- Redis streams/pubsub
- MongoDB
- object storage
- IAM/permissions
- Keycloak/OIDC
- scheduled jobs

## 5. Exact Runtime Impact

List:

- services affected
- docs affected
- env vars/secrets affected
- routes/channels/topics affected
- stores/collections/streams affected

## 6. New or Changed Contracts

List any:

- HTTP routes
- request/response shapes
- websocket message shapes
- MQTT topic changes
- Redis stream changes
- callback contracts

## 7. Auth and Permission Model

State exactly:

- who is allowed
- how identity is resolved
- which permission or role gates apply
- what must fail

## 8. Data and Retention

State:

- source of truth
- new collections or streams
- new indexes
- TTL or trimming
- rollup or raw event behavior

## 9. Runtime and Rollout Impact

State:

- new env vars
- new secrets
- resource impact
- deployment impact
- rollback concerns

## 10. Validation Evidence Needed

List the minimum test evidence required:

- unit
- integration
- e2e
- external black-box
- load or soak

## 11. Known Risks or Open Questions

List only real unresolved items.
