# Product-owned viewer delivery policy

SD and source HD use the product's configured ordered route list. The server default is P2P, TURN, cloud, then JPEG for SD; HD has no JPEG downgrade. `LIVE_VIEWER_DELIVERY_POLICY` is one JSON policy propagated from `runtime.viewerDeliveryPolicy` to Web, Gateway, signaling, MQTT bridge and demand control. Invalid supplied configuration fails closed. Browser clients require the authenticated policy response and never invent an alternate list.

New human peer assertions bind the camera, session, `sd` or `hd_source` variant, explicit `p2p` or `turn` route, and positive policy revision. The connector facilitates exactly that admission. P2P uses no TURN servers; TURN uses relay-only ICE. AI_HD remains a separate machine-authorized feed. Per-camera capability v2 advertises supported routes, variants and readiness; an SD-only connector cannot be mistaken for an HD peer.

SD viewer leases begin with cloud publication disabled. Actual cloud playback enables it; peer delivery does not. Product demand control stops idle on-demand cameras after the existing hold-down. Demand-source failure restores allowed publication, without overriding a product exclusion of cloud. Staging enables demand and on-demand seeding; existing explicit always-on camera policies remain authoritative.

Legacy mobile mixed-ICE discovery is advertised only when both SD peer routes are permitted. This compatibility rule does not add HD support to an older mobile client. New API admission remains strict.

Native connector 0.1.6 packages include Windows EXE/ZIP and Linux amd64/arm64 archives. The earlier Linux 0.1.2 archives already set `SD_ON_DEMAND=true`; staging's disabled demand controller was a distinct product issue. Native verification is recorded in the connector repository's `dist/connector-0.1.6.verification.json`.

Validation status: source changes and native packages prepared. Cloud checks, canonical rollout and actual installed/staging flow acceptance are pending. Package checks alone are not live-flow proof. Policy changes govern new admission and renewal; this change does not promise immediate revocation of already admitted media sessions.
