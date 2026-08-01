# Track B — ai_hd direct feed over tailnet: design

Date: 2026-07-29. Decision (Product Owner, 2026-07-28): the registered AI service client
receives `hd_ai` **directly from the connector over the Tailscale tailnet**, not through
cloud MediaMTX — while the product remains the sole controller. This is T3.1 in the cost
plan, and the only change that removes the per-camera scaling trap (the video round trip
through Mumbai).

> **Figures retracted 2026-08-01.** This section carried ≈$191/month and ≈$26.70 per camera
> per month. Both were allocations, not measurements: they were produced by dividing the
> Cloud NAT meter by the camera count, which assumes the answer to the question they were
> quoted to settle. What is measured is $427.57/month of network charges across Cloud NAT
> and internet egress; how much of it this design removes is not established, and the media
> relay is a serious rival claim on the same meter. One hour of flow logging settles it. Do
> not plan a connector release around a dollar figure until it runs. See
> `docs/web-simplification/cost-validation-2026-07-31.md`.

Today: connector publishes `hd_ai` to cloud MediaMTX; the AI runtime (already a tailnet
node, e.g. `pukalakkatt-ai-runtime-prod-v2`) pulls the same frames back down. The cloud
applies no transform to `hd_ai` (`hd_ai` is not a transcoder output; browser WHEP rejects
it — machine-only).

## Authorization model (Product Owner, restated 2026-07-30)

**There is no fallback.** A camera either serves `hd_ai` from the connector directly to a
registered service client over the tailnet, or the feed is off. Nothing silently reverts to
cloud delivery.

**Registration is the authorization.** Only a service client **registered with the
application** ever receives the feed. The admin authorizes it **in the web application**, on
the camera row in Inventory → Cameras — the same place and the same interaction as today's
AI_HD toggle (`apps/web/app/[locale]/inventory/page.tsx:515-570`, badge at `:2220-2235`).
Registration lives at `apps/web/app/[locale]/settings/service-clients/`; `aiHdAllowedPeers` is
**derived** from the authorized registration, never hand-entered. This is Track B Task B8 and
it is **required**, not deferred.

## Control plane (product stays in charge)

Additive fields on the retained policy payload (same topic, same `version` guard):

```json
{ "aiHdEnabled": true, "aiHdDelivery": "cloud" | "direct", "aiHdAllowedPeers": ["100.x.y.z"] }
```

- `aiHdDelivery` defaults `"cloud"` — absent field means today's behavior, so old
  connectors and old policies are safe (strictly additive).
- `aiHdAllowedPeers`: tailnet IPs of the registered AI client(s), sourced from the
  service-client registration surface admins already use. The connector serves the direct
  feed **only** to these peers.
- Kill switch unchanged: `aiHdEnabled: false` stops the feed in both modes.
- **No automatic fallback to cloud on direct failure** — silent fallback would put the
  round trip back without anyone noticing. Direct failure surfaces on the connector state topic
  (`streamRuntime.lastError`) and in inventory; an operator flips `aiHdDelivery` back.

## Connector data plane

- The local relay currently **enforces loopback-only bind** (`local_relay.py:47-49`).
  The direct feed is a deliberate, separately-validated second listener: bind only to the
  Tailscale interface IP (validated to be the tailscale interface and inside CGNAT
  100.64.0.0/10 — never 0.0.0.0, never the LAN NIC).
- Serve the canonical path shape `tenants/{t}/agents/{a}/{camera}/hd_ai` on that listener
  so the AI client's path semantics do not change.
- Per-path read auth restricted to `aiHdAllowedPeers` (MediaMTX per-path IP allowlist in
  the generated config). Tailscale ACLs remain defense-in-depth, but product policy is
  the enforcement the product owns.
- `sourceOnDemand` on the direct path: the camera HD session exists only while the AI
  client is actually reading.
- When `aiHdDelivery: "direct"` is active for a camera, the connector **stops the cloud
  `hd_ai` sink** for it (topology planner change in `media_topology.py` mirroring the SD
  gate). That is where the money is.
- Connector state topic reports: direct listener up/down, per-camera direct reader count,
  last denied peer (rate-limited).

## Hub read path for the AI client

The AI camera registry (`ai:camera:*` in Redis, written by
`stream-policy-owner.ts:82-116`) gains an absolute `aiHdUrl` when direct mode is on:
`rtsp://<connector-tailnet-ip>:<port>/tenants/.../hd_ai`. Connector tailnet address
arrives via the connector's state reporting; registry keeps `aiHdPath` for cloud mode.
Vendor contract docs (`docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md`,
`docs/ai-hd-toggle-architecture.md`) get a versioned addendum: consumers must prefer
`aiHdUrl` when present.

## Sequencing & pilot

1. Connector: listener + planner + policy handling behind `aiHdDelivery` (default cloud).
   Ships in the same connector release as Track A0 — one edge rollout.
2. Hub: policy fields, registry `aiHdUrl`, and the web admin authorization surface (B8 —
   required: delivery-mode control, authorized-service-client binding, direct-feed state).
3. Pilot (train 3): Pukalakkatt, 1 camera. Flip `aiHdDelivery: direct`; verify with an
   extended `tools/product-proof/check-service-client-hd-ai-stream.mjs` (direct-mode
   variant): AI client receives frames over the tailnet, cloud MediaMTX shows **no**
   `hd_ai` publisher for that camera, alerts continue to ingest.
4. Watch Cloud NAT ingest/egress for the pilot site drop; then roll remaining AI cameras.
5. Only after B is proven does the cost-plan floor arithmetic hold.

## Security posture

Keeping `hd_ai` on the customer's own network is a stronger isolation posture than
hairpinning it through the cloud. Nothing about mTLS ingest, tenant scoping, or audit
changes. The cloud loses the ability to observe the exact frames the AI saw — accepted;
alert evidence stills continue to arrive via the ingest API.

## Rollback

Per camera: `aiHdDelivery: "cloud"` (retained policy, takes effect on next reconcile).
Connector-level: the feature is inert without policy saying `direct`.
