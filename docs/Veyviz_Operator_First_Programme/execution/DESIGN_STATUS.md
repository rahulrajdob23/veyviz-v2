# R1A count-card design preparation

**DRAFT_NOT_READY_TO_CODE. No screen implementation or design approval.** This narrow proposal concerns the existing dashboard's source-data meaning under D01/D04, not R2 capability-adaptive Dashboard activation.

Actual authenticated reference: `evidence/dashboard-staging-reference.png`. The supplied test1 account has the observed admin role and effective permissions recorded without credentials in `evidence/dashboard-staging-reference.json`. Requesting `/en/analytics` redirected to `/en`; the screenshot is the existing dashboard, not Analytics. It shows 0 visitors, a zero occupancy graph and a safe-status label with no registered cameras/floors. That observation is not a seeded R1A test.

Actual generated proposal: `evidence/r1a-count-unavailable-proposal.png`. Created with built-in `image_gen__imagegen` using that reference, then copied into this workspace. It replaces the unsupported occupancy zero with explicit unavailable/configuration reason and omits the unsupported safe-status pill. Camera/alert cards remain reference context, not redesigned or certified behavior. The generated image's size differs from the requested reference viewport, so exact viewport comparison remains pending.

The generation prompt asked for the existing dark shell and controls to remain, only changing the occupancy heading/value/reason, empty plot explanation and method/observation rows. It requested no new actions, setup screen or upsell. The full invoked prompt is in this task's tool record. This proposal is **not a running screenshot**.

## Changed-element mapping draft

All selectors below are proposed acceptance selectors, not existing tested selectors. The typed fact projection exists; its endpoint and paired readers do not yet exist.

| Element | Data owner / DTO | Action / next view | Permission | Validation/error | Proposed selector |
|---|---|---|---|---|---|
| Page occupancy subheading | Analytics outward `operator.fact.v1` | Read-only / current page | Existing dashboard snapshot read plus tenant/site/camera scope | Unavailable reason; never coerce null to0 | `r1a-header-occupancy` |
| Safe-status pill suppression | Existing dashboard status composition plus fact quality | Read-only | Same scoped snapshot permission | Missing occupancy cannot itself justify safe; separate camera/alert status retained | `r1a-header-condition-status` |
| Mall occupancy estimate title | Versioned metric dictionary | Read-only | Scoped dashboard read | Must match mall/site `mall_occupancy_estimate`, people, entry_exit_balance | `r1a-occupancy-title` |
| Unavailable value | Analytics fact status/value/reason | Read-only | Scoped dashboard read | `status=unavailable,value=null`; real zero on available branch stays0 | `r1a-occupancy-value` |
| Configuration needed label/icon | Fact reason and quality | Read-only; icon decorative | Scoped dashboard read | Reason allowlist translated; unknown reason uses safe generic wording | `r1a-occupancy-quality` |
| Exterior/baseline explanation | Topology policy/boundary ownership projected by Analytics | Read-only in this proposal | Same scope; no implied configure right | Display actual missing reason; do not assert absent baseline if only source stale | `r1a-occupancy-reason` |
| Empty trend message | Analytics exactness/range/availability | Read-only | Existing dashboard history read, same scope/range | No flat zero trend for missing history; error and sampled-legacy states distinct | `r1a-occupancy-trend-empty` |
| Method label/value | Fact calculation and translation | Read-only | Scoped read | Entry/exit balance only for approved mall estimate | `r1a-occupancy-method` |
| Observation label/value | Fact observedAt, timezone/timePolicyVersion | Read-only | Scoped read | Null shows not available; stale time retained; viewer display never changes site policy | `r1a-occupancy-observed-at` |

Existing source bindings inspected: `apps/web/components/dashboard/hub-dashboard.tsx` Header and KpiOccupancy; `apps/web/hooks/use-mock-data.ts` snapshot/history hooks currently use `/api/dashboard/snapshot` and `/api/dashboard/history`. Do not silently reinterpret those legacy DTOs. Existing Refresh, Send report and Manage inventory actions must be mapped/tested with the full retained shell before this screen is ready. Sending a report can have an external side effect; design review is not permission to trigger it.

## Outstanding gate

Complete the full screen's retained-element mapping and available/stale/loading/error/forbidden/mobile/Arabic states, obtain design approval, invoke the installed image-to-code skill on that selected target, implement all paired readers, then compare actual running screenshots at matching viewports and test every mapped action.

Skill evidence: imagegen SKILL.md read and built-in tool actually invoked; Product Design index/critical overrides/user-context read; user-context preflight found no saved context. Installed `C:/Users/rahul/.codex/plugins/cache/openai-curated-remote/product-design/0.1.53/skills/image-to-code/SKILL.md` read. No image-to-code implementation invocation yet. Manual verification remains NOT_RUN.
