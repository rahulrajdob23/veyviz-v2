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
