# Scoped web Live recovery — 20 October 2026

Fresh normal Kapil sign-in to the Gated Community realm succeeded. No password,
role, grant, feed or runtime configuration was changed. No web source fix or
deployment is claimed.

## Actual observations

- Admin control: all five KGF camera videos readyState 4, width 960; playback
  clocks advanced approximately 57 seconds between observations.
- Kapil initially saw a preview-denial overlay on Gate and Reception even while
  their hidden video clocks advanced. Floor Entrance displayed video normally.
- Actual IAM camera requests for source aliases and canonical registry IDs
  returned HTTP 200 with sdTicket.allowed=false. Effective global permissions
  were empty; scoped permissions contained camera.streams.read.
- Existing IAM tests explicitly distinguish stream-read permission from
  ws.tickets.execute. Astra's bounded review rejected broadening permissions or
  claiming alias ambiguity as the proven cause.
- One normal reload recovered the top three cameras. Normal scrolling activated
  Dubbing Studio and Refresh Area, previously outside the active viewport.
- All five then reported connected, active demand, readyState 4, width 960.
  Independent later samples showed all five playback clocks advancing; the lower
  two advanced from approximately 9 seconds to 22 seconds. No new deployment.
- Captured fresh-start Live requests showed camera/credential reads 200, demand
  creation 201, lease updates 200, connector admission 201, transport offers 200,
  WHEP creation 201. No Live 403 was observed in that capture.

## Limits and ownership

This establishes current recovery, not a permanent repair of the earlier hidden
video/status disagreement. The transition causing that disagreement remains
unproved. Do not suppress genuine access errors or change transport entitlement
based solely on this observation.

Local private evidence: artifacts/web-scoped-live-20261020/recovered.actual.json,
kapil-preview-before.png and kapil-five-cameras-recovered.png. Credentials and
session tokens are excluded. These ignored artifacts are not claimed as Git data.

The existing operator-label thread remains the sole release/effect owner. It was
explicitly released from waiting for speculative web changes. Qualified mobile
Gateway fix 4ffd289de259790aa3a7d1aa0fddde04fa9e0b91 remains separately owned by
the APK thread; actual deployment and sustained Samsung proof are still required.

Reports remains stopped at 8/18 under its prior budget decision. This web recovery
does not award any Reports family or prove mobile playback.

## Authorized continuation

Human approved a separate Gateway rollout, Samsung APK28 retest and general web
repair, with usage ceiling 23% and checkpoint 21% (baseline 19%).

Web commits b7e0bd5df and 2f6bb937c make only the optional backup preview report
its own unavailability, instead of suggesting the whole camera is forbidden.
Inactive previews stop showing an obsolete admission warning. Standalone preview
denial, ticket admission, socket suppression, actor/camera isolation and all
server permission checks remain intact. No user/tenant/camera exceptions exist.

Cloud 38ac9a80-2d28-44a7-87a8-c8fb2188d0b9 failed: web typecheck and two suites
(19 tests) passed, but the existing mounted preview suite could not load its
undeclared jsdom environment. Astra reviewed the permanent package declaration;
the already-locked 29.7.0 package/snapshot was reused, without a local install or
test. The original failure remains retained.

Corrected Cloud c9b7f30a-607f-4f2a-94d8-68ce7afa266d, asia-south1, source
2f6bb937c5f060a7b943aa6de4ef48b4d356ed82: SUCCESS. Frozen filtered install,
whole-web typecheck and 42/42 tests in all three selected suites passed, with no
pending or skipped cases. The mounted regression exercises actual Surface plus
preview: denied optional backup, live connection then hiding that layer, inactive
warning removal, standalone denial and retained actor/camera negative cases.
Private original Jest output is retained at:
gs://veyviz-staging-release-evidence/release-evidence/web-scoped-live-20261020/checks/c9b7f30a-607f-4f2a-94d8-68ce7afa266d/results/web.json

Fresh normal Kapil POST /web-api/live/connector-access for unassigned
n100-edge/replay-package returned 403 Forbidden, insufficient permission, with no
credential issued. This is web scope-denial proof, not Samsung proof.

Gateway deployed independently at revision 184, digest
sha256:0867dff01e7a60a4fa9e7f3998d7d7412385ba47738f288abeeffa617a6220ee.
Web deployed at revision 185, digest
sha256:f38345cf9b00460f843c52b06e1a9eb3c21b75ece4b3e6c133839e1ad6c803e9,
through successful canonical Cloud 6e849bee-405a-4609-98ae-3578cc969a0d.
Its actual baseline replaced the rejected stale chart fingerprint; the earlier
attempt made no Helm change. All 35 controller bindings and protected settings
were preserved. Gateway remained deployed.

Post-185 actual scoped Kapil session: five connected 960-pixel streams showed
decoded frame counts 48/48/31/51/39 increasing to 401/387/377/393/382.
The unassigned replay request still returned 403 and issued no credential.
Local originals: artifacts/web-scoped-live-20261020/post185-browser-proof.json
and post185-scoped.png. The controlled optional-backup browser assertion was
NOT observed: the session redirected to workspace login. Browser networking
blocks were restored to empty before further login work. A subsequent browser
document-response pause prevented the second-user Admin check; neither assertion
is marked passed. The mounted Cloud regression above remains valid.

The source change fixes misleading failure presentation; it does not establish
the cause of every intermittent startup failure. Samsung APK28 passed all five
cameras individually, but that does not close the simultaneous-grid variant.
The mobile owner retains that open defect and owns qualification/delivery of
the isolated bounded-recovery and teardown fix, followed by actual phone proof.
No new APK is claimed delivered here. Root handed the server release window back
after revision 185; no further server effect is held for mobile work.
