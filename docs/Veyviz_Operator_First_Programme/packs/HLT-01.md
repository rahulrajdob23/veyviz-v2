# HLT-01 — Linux/Windows Connector and AI health end to end

**Release:** R5 | **Classification:** CORE / FIX

## Product problem and result
One MQTT online signal cannot prove stream quality or feature liveness.

## Position in the product tree
```text
Operator-first programme
  -> R5: Provider-qualified feature expansion and complete Connector health
     -> HLT-01
        -> Connector per-camera metrics + AI quality/last processed + Hub receipt deadlines -> feature health -> dashboard/rules/readiness
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: R3.
Resource leases: contracts, topology. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Actual external connector repos discovered before assigning writers; no invented path. Split two separate OS worktrees/resources; same versioned schema. Connector heartbeat and per-camera stream status, frame time/FPS/resolution/reconnect/decode/clock and supported metrics. AI reports feature cadence/quality/model/applied revision. Hub computes effective health and liveness; producer cannot report its own total silence. Per-feature deadlines derived approved cadence, monotonic runtime timers and UTC observation drift. MQTT scopes validate identity, rate limit, offline queue bounded and retain/lastwill semantics tested. Alerts outage rule uses appropriate subject, no camera disconnected as empty scene.

## Data owners, storage and query/command consequences
Topology/Analytics health owner read projection, source health history, Connector config/ref. Capacity resource measured; no perframewrite.

## Existing UI, controls and image-to-code acceptance
Camera detail health layers with specific remedies; Dashboard offline/degraded counts exact allowedcamera set; setup cannot pass absent health capability.

## Required automated tests
Windows and Linux real bundle smoke, connectoralive cameradead, videolive AIdead, frozen frame, lowFPS, movedcamera, delayedtelemetry, brokerreconnect, clock skew, wrong tenant.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Unplug test camera: connected connector remains green only its layer; camera unavailable; restore; perform rule hold unavailable test.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Roll connector bundle version by platform; backwards capability-negotiated health input not required until supported; never fabricate missing sensor.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
