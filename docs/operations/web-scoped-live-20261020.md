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

Web image/deployment and post-release two-user checks remain pending. This source
change fixes the proven misleading failure presentation; it does not establish
the cause of every intermittent media startup failure. The sole release owner
must deploy Gateway independently, then the qualified isolated web patch. The
APK owner has a connected unlocked Samsung on existing APK28 and owns sustained
five-camera and detail-to-grid verification after actual Gateway convergence.
