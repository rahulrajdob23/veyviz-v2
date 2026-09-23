# Connector camera-scoped MQTT signaling

Compatible connectors advertise `streamRuntime.viewerPeer.signalingScope: camera` per camera. Capability viewerPeer remains version 1; the additive scope field versions MQTT routing without changing signed viewer admission claims. Analytics stamps reportedAt on receipt. Signaling retrieves the authorized live-camera record on each offer/renew/close; exact canonical resource/agent/camera, online status, ready/running and age <=15 seconds are required. It never routes using viewer history or caller-supplied scope.

Camera scope uses `tenants/{tenant}/agents/{agent}/cameras/{camera}/webrtc/offer` for offer, renew and close; response is the corresponding `/webrtc/answer`. SDP carries gathered ICE candidates, so this contract does not add camera-scoped trickle topics. Signed admission still enforces tenant, enrollment, agent, canonical camera/resource and session binding in the connector. The payload camera must match the topic camera before processing.

Legacy fresh readiness without signalingScope uses the previous agent topic. This is only usable by identities already authorized for that agent topic. No camera-only device receives an agent topic ACL grant, and failure on camera scope never retries a broader topic. Upgrade camera-bound older connectors to restore their viewer path.

Responses must match the pending offer's exact agent, camera and signaling scope, including when forwarded between Hub replicas. Topic tenant and payload tenant must agree. Legacy unbound response channels cannot complete a bound MQTT offer. A delayed answer from another camera, another agent or the former agent-scoped path is refused.

Hub subscribes to camera answer topics and retries failed/denied subscriptions every five seconds. This handles the rolling-upgrade window before the runtime policy owner installs the new ACL, without a manual signaling restart. Successful subscriptions stop retrying; reconnect reestablishes them. Rollback to older Hub routing requires a compatible agent-bound connector or cloud viewer route; do not broaden camera identity permissions to accommodate rollback.
