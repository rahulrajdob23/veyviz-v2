# Windows handover: Hub investigation and repair

## Scope and baseline

Human-authorized implementation of findings A/B/C in the connector team's `HANDOVER_CUSTOMER_WINDOWS_STAGING_2026-10-23.md`. The connector bundle, customer installations, withdrawn thirteen peer-policy changes and unrelated application work are excluded. Actual customer acceptance remains pending while the Lenovo equipment is offline.

Authoritative repository: `E:/vw/veyviz-mobile-app-v2`, branch `codex/customer-windows-handover-20261024`, original master `7befaef32ac7735782e4d60b8eaf69f7faee79f9`. Read-only Cloud capture `18164b35-a2cf-449e-bb89-2520dd136e8a` in **asia-south1** succeeded and independently confirms deployed staging revision **200**, 35 controllers and the preserved Web/Signaling/MQTT/controller digests. Its private originals and owner queries are retained under `artifacts/customer-windows-handover-20261024/readonly-result/label-baseline/` and the corresponding staging release-evidence bucket. No runtime changes occurred in that job.

Both supplied HAR/runtime hashes match the handover. Five historical offers failed around 7.6 seconds; five preview sockets targeted host `ws`. The separate historical 8.52-second answer is not attributed to those five sessions.

## A: startup deadline

The Web BFF, browser and outer player previously used conflicting 7.5/8/10-second limits. The player now owns one monotonic 15-second connector startup budget across preparation, negotiation, decoded progression and displayed-frame confirmation. It does not restart that budget on automatic retries. The BFF accepts a positive integer bounded duration for its own request timeout, subtracts local elapsed time and classifies cancellation, timeout and unavailability. Existing bearer/origin/target validation remains.

**Reviewed implementation-method adjustment:** Astra recommended retaining the unchanged Signaling ten-second cap and delivering a Web-only correction. Its bounded continuation after browser abandonment is distinct from the browser startup deadline; no server remaining-budget propagation is claimed. The BFF does not forward the new local allowance upstream. This avoids adding a new release profile or changing the withdrawn delivery policy. Close, cancellation, late-answer and replacement-session checks remain required.

Presentation bounds hanging `play()`, preserves the previous stream, retains cloud tracks arriving during connector presentation and closes the actual cloud peer only after confirmed connector display. Initial review identified two races in that new handover timing; both were corrected with corresponding regression cases before qualification. Existing HD soft timeout and 60-second cloud recovery remain.

## B: policy publication evidence

The historical runtime snapshot was captured at **2026-10-23T15:04:27.389Z**, with version/ACK zero. Current owner rows for all seven `lenovo-rameez-replay` cameras are version 3, enabled for SD/cloud SD, with publication records at **15:08:02–15:08:30Z**. Earlier version-2 publication records also exist. Canonical resource IDs map to source aliases such as `sm-parking`; current device ACLs include those source-alias policy topics. Demand and off-seeding flags remain false, matching the restored operating mode.

These records establish saved policy and recorded publication, **not broker retained receipt or device application**. The later version-3 rows cannot be used as simultaneous evidence for the earlier snapshot. No policy, flag, customer permission, certificate or camera feed was changed to manufacture a result. Broker receipt and controlled integration require their own retained evidence; customer application remains unproved until equipment returns.

## C: preview URL

The shared URL helper now normalizes blank/whitespace configuration through its existing fallback path, preventing `/` plus `/ws/sd` from becoming hostname `ws`. Helper regressions cover browser/SSR, protocols, relative and absolute paths and the shared alerts fallback. The existing component suite checks the actual WebSocket constructor, camera/agent/surface parameters and ticket-only subprotocol. Runtime environment edits alone do not repair compiled Web assets.

## Qualification and release status

Application source `799c73607125580f751aaa8a6d3fc9d48fe15e8d` contains nine Web files only. Test-only follow-up `77d00cfd1eb2d513fb65edfca4e3379f3b8fe014` fixes an intentional partial Response fixture's TypeScript cast. Native and adversarial source reviews found no remaining introduced defect after the two handover corrections; adversarial test inspection was summary-only. External Claude review returned an expired OAuth error, so outside review coverage is unavailable, not passed.

Image source is assembled on the exact deployed Web source parent `87794f8bb72269acbe0d2213a3cfc150b89889d7`; every changed file's original blob matches the authoritative baseline. The image source excludes unrelated consolidated application changes and all connector changes. Private source bindings identify every selected path and patch hash.

| Evidence | Status and scope |
|---|---|
| First Web image `29ca1b22-01f0-4dec-9bd9-4a2a2aafe190` | SUCCESS; image build is not acceptance |
| First checks `0368ba51-09a3-4647-b4bb-33afc716892c`, `3ecf94b4-af48-4a0d-ba51-6060cbfda4d2` | FAILURE before tests: new test stub cast TS2352; originals preserved |
| Corrected image source | `f0af2c0c2e5cd90c7a634355898c815bd4f97109`; application bytes unchanged from first image source |
| Corrected original regressions `c72faf52-5ef8-4096-97d1-a673bb83e914` | Submitted, result pending |
| Corrected focused mechanisms `17314957-168d-4b9b-a792-aa6659ab88ea` | Submitted, result pending |
| Staging repair release | Not yet performed |
| Controlled one/seven-source integration and customer acceptance | Not yet established |

All listed new builds are in asia-south1. A global submission was rejected before job creation because the connected repository is regional; the original successful baseline receipt independently identifies asia-south1. Do not infer build region from an old note. The native build receipt is authoritative.

## Completion and preservation gates

Require all focused assertions and original regressions to pass before release. Reuse the established Web-only canonical Cloud Build/Helm route, actual baseline values/chart/manifest/hooks and unchanged settings. Preserve the existing HD image as rollback. Do not rerun Helm if only a post-check fails: inspect actual revision and exact differences first. Actual browser destination, advancing frames and HD-to-SD recovery are required after convergence. Customer-specific acceptance and any unavailable controlled variant remain explicitly open.
