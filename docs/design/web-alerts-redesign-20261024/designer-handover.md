# Designer handover prompt — Redesign Veyviz WEB Alerts

## Assignment

Act as a senior UX and interaction designer. Redesign the entire **desktop web Alerts experience** so users with different responsibilities can quickly grasp the situation at their permitted sites or areas, find the alerts they care about, and inspect evidence with fewer actions.

This is **not mobile UI** and **not a redesign of the existing right-side filter form**. Filters already exist and are less preferred. Solve the information hierarchy, navigation and comprehension problem. Use actionable cards, dropdown buttons or other navigation patterns when they demonstrably simplify a task.

The user rejected previous concepts as confusing: “I don’t understand the UI.” Those explorations are **not approved references**. They combined situation cards, pinned views, multiple pivots, site cards, popovers, lists and evidence panels. Do not inherit that crowded composition. Do not require users to understand “Critical + non-critical Operational + non-critical Suspicious” arithmetic. Start with a clear landing state and progressive disclosure.

## Users and intended outcomes

Treat these as responsibility profiles to validate, not fixed permission rules or assumptions about every individual.

| Profile | Likely first question | Outcome |
| --- | --- | --- |
| Security head | What needs attention across my permitted sites? | Understand priority, affected places and relevant evidence |
| Security manager | What suspicious or critical activity needs investigation? | Reach the right incident quickly |
| Operations head | Where are operational issues accumulating? | Understand recorded issues and inspect contributing incidents |
| Operations manager | What operational activity needs attention now? | Reach relevant types or places without repeated filtering |
| Site manager | What is happening at my site, floor or zone? | Understand local activity and inspect exceptions |
| Lower-level staff | What needs my attention in my area? | Find relevant alerts with minimal interpretation |

**Profile establishes a useful starting presentation; interest determines the path.** Any user may begin with an alert type, floor, zone, camera or criticality. Job title must not force one hierarchy.

Role, responsibility, personal interests and access permissions are different concepts. Preferences never grant access. Do not invent person-assignment workflows. Where assigned sites or areas are proposed, identify how that assignment is supplied. Without explicit responsibility data, provide a comprehensible all-permitted-locations fallback.

## Information model and truthfulness

Known categories are **Operational** and **Suspicious**. Alert types are tenant/configuration driven and **dynamic**: design for 20, 100 and 500 types, not a few fixed examples.

Inventory can contain many sites, a variable number of floors and zones, and thousands of cameras. Confirm the actual relationships instead of assuming every camera has complete site/floor/zone metadata.

Existing incident details include active/closed status, incident identity, first seen, last seen, detection count and evidence. Exact capabilities still require confirmation.

Keep category, type, severity, lifecycle status, location and time distinct. Define whether the primary result unit is an alert, an incident or a detection. Repeated detections must not silently inflate incident counts.

Every summary count needs an understandable permission scope, location scope, time window, timestamp basis and relationship to the list it opens. Distinguish totals from loaded-page counts and partial results. If summaries overlap, explain that without requiring arithmetic.

“Intelligent” means predictable organisation, explicit rules and useful context. Do not fabricate AI-inferred interests, site-safety conclusions, loss of coverage, business impact, automatic assignment or opaque priority scores. Zero recorded alerts does not prove a site is safe.

## Nonnegotiable experience requirements

### Understandable first screen

Without opening a filter or configuring a dashboard, a user should understand:

- What sites or areas and what time period they are viewing.
- What recorded activity requires attention.
- Where it is happening.
- How to open a relevant alert.

Situational awareness must support a decision, not become a wall of inert statistics. Explain what each summary contributes and where its main action leads. Show freshness and uncertainty honestly.

### Multiple direct entry paths

Allow entry by **alert type, floor, zone, camera and criticality**. Never require site → floor → zone → camera traversal before showing results.

A card or dropdown choice should open its matching results directly, not another intermediate overview. Users should be able to jump to a known zone or type without expanding its entire parent tree.

Keep a component’s main action distinct from its dropdown/disclosure action. Do not merely distribute the existing filter form across the page and call it navigation.

The selected context must remain apparent. Define which choices replace the current view, which retain context and which intentionally combine dimensions. Avoid hidden intersections, contradictory type/category choices and surprise resets. Provide a clear way to broaden the view.

### Dynamic types and inventory at scale

Demonstrate 20, 100 and 500 types, long and similar names, custom types, and thousands of cameras. Do not create a permanent tile/card for every type, assume fixed “top three” types, or rely on names fitting one line.

Show how users find unfamiliar types, reach the remainder of a shortened list and distinguish a configured type with zero matches from an unavailable or unauthorized type. Search can support navigation through a large catalogue; it must not become mandatory multi-field filtering.

If showing frequent, important or top types, make the selection rule explicit. Preserve dependable ordering and access to all authorized choices. Do not silently hide a new critical incident because its type is unfamiliar or not pinned.

### Profiles and recurring interests

Explore useful defaults grounded in explicit responsibilities and personal choices. Optional saved interests may provide direct entry into recurring combinations, such as a particular zone, alert type or criticality.

Do not require setup before the page is useful. Do not make role switching a means of widening access. Do not make saved views, multiple navigation tabs and many cards all mandatory on one screen.

### Recent and history

Support rolling recent windows including **last 1 hour, last 2 hours and last 24 hours**, with a remembered preference where appropriate. Recent is not a universal fixed duration.

History is occasional and uses explicit dates. Keep effective time visible and preserve context across summaries, results and evidence. Define timezone, inclusive/exclusive boundaries and the timestamp used for inclusion: first occurrence, latest occurrence or another agreed field.

If older active critical incidents remain discoverable, show their wider date scope explicitly. Never silently mix them into recent totals. Clarify whether incident history changes when new detections arrive.

### Fewer actions to actual alerts and evidence

Measure from the Alerts page already loaded. Include opening menus, selecting entries, applying changes and opening results. Record typing/search effort separately; do not hide it when reporting click counts.

Test these as design targets, not claims about existing behavior:

- A saved interest opens its queue and an appropriate preview in one action.
- A visible alert row opens its preview in one action.
- A known type or place can be reached through a direct chooser without traversing every parent.
- Available clip playback requires no extra details-modal → media-modal chain; count the Play action separately.
- Browsing adjacent alerts preserves the selected context.

Show first-use and returning-user paths separately. Opening a preview must not acknowledge, close or otherwise change an incident. Do not equate showing a still preview with playing a clip.

## Hierarchy exploration

Explore two or three **low-fidelity** approaches against the same tasks before recommending one coherent design. Potential directions include a results-led workspace, a concise situation-led entry into results, or a context-led workspace with direct jumps across dimensions.

These are alternatives to compare, not controls to combine into one screen. Explain what appears immediately, what is progressively disclosed and why the chosen hierarchy remains understandable at scale.

Adjacent results and evidence may reduce navigation, but this arrangement is a design option, not a required composition. Recommend the clearest structure based on task evidence.

## Representative journeys

Use realistic, explicitly synthetic data. Show selections, resulting context, counts and action costs.

1. **Security head:** Understand critical activity across permitted sites in the last two hours; reach a relevant incident and inspect evidence. Explain criticality across both categories.
2. **Operations manager:** Find a particular operational type among 100+ types during the last hour; narrow to a floor only if needed.
3. **Site manager:** Start with a known zone, understand activity over 24 hours, compare relevant severities and open an alert while retaining context.
4. **Staff member:** Start with a known camera among thousands; view relevant alerts and play an available clip. Include restricted-scope and no-results variants.
5. **Historical investigation:** Choose explicit dates, locate a suspicious incident, inspect evidence and restore the previous recent view.
6. **Older active incident:** Discover an active critical incident outside the recent window without confusing its dates or count with recent activity.
7. **Changed interest:** Move from a criticality-led view to a type, floor or zone; make retained constraints obvious and show recovery from an empty combination.

## States, accessibility and continuity

Specify loading, zero matches, unavailable data, stale data, insufficient permission and partial results separately. Failed requests must not appear as reassuring zero activity.

Handle missing evidence, delayed media, playback failure, unavailable cameras, incomplete locations, long labels and historical items whose referenced inventory changed. Preserve useful incident details when media fails.

Live updates must not unexpectedly move the selected row, replace evidence or steal focus. Define how users discover new activity while investigating an existing incident.

Provide keyboard navigation, meaningful focus order, accessible labels, readable contrast, severity/status text in addition to colour, usable target sizes, no hover-only controls and layouts usable at 200% zoom. Address right-to-left behavior if supported. Design responsive **web** behavior for wide and narrower browser windows.

## Deliverables and acceptance

Deliver:

1. Information hierarchy and count/time/navigation semantics.
2. Low-fidelity alternatives compared against the same journeys.
3. One recommended high-fidelity direction with rationale.
4. Clickable prototype with measured action paths, keyboard paths and recovery states.
5. Component, interaction, responsive and state specifications for engineering.
6. Clear separation of existing capabilities, proposed capabilities and unresolved dependencies.

Use the existing light slate/white palette, blue accent, sans-serif typography and web sidebar as context; substantial Alerts redesign is allowed.

Validate with representative users: can they explain the landing screen, identify scope and time, choose where to start, reach the relevant evidence and explain what each count means? Demonstrate this with 500 types without multiplying permanent controls. Evaluate task comprehension and completion, not visual preference alone.

## Questions to resolve before final specification

Prioritize: canonical result unit and deduplication; severity model; time-inclusion rule; available aggregate counts; permitted locations and explicit responsibility assignments; site/floor/zone/camera relationships; supported lifecycle actions; evidence availability/retention; freshness; localization; and performance constraints.

Begin hierarchy exploration with labelled assumptions, but resolve consequential data and permission questions before final specification. Current code context and stated needs are available; live behavior and comprehension have not been validated.

**Final instruction:** deliver a clear, dependable way to understand the situation and reach relevant alerts. Do not deliver another crowded dashboard or a renamed filter form.

