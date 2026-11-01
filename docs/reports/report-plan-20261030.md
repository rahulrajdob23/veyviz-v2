# Reports plan and implementation boundary — 30 October 2026

Reviewed once with Astra LOW against `docs/platform/veyviz-intelligence-program/PRODUCT_DEFINITION.md`. This is a Reports-only change. No dashboard orchestration, builds, release, database operation or model benchmark is authorized by this document.

## What a Veyviz report is for

A site manager should be able to answer: What happened? What deserves attention? What can we reasonably do next? What can the evidence not tell us?

The report is a frozen, authorized account of a site and time window. It explains configured capabilities and retained observations, rather than filling a template with every available database field. Current readings, reporting-day totals, interval counts, estimates and sampled history retain their different meanings. Missing observations are not zero. Overlapping areas are never added together.

## Reading order

1. Site, window/timezone, configuration capture time and any test-data label.
2. A short operational briefing: observations, their bounded significance and supported review actions.
3. Verified current/period context, with observation times and measurement basis.
4. Configured-area activity: retained samples, observed peaks, sample means and gaps. Multiple intervals use a time chart; one interval uses a table.
5. Incident history: grouped incidents versus detections, place, time, lifecycle and evidence availability. Only owner-qualified time buckets are charted; missing intervals remain gaps.
6. Camera history and its consequences for interpretation. Retained detections do not prove continuous tamper duration, and incident closure does not prove physical recovery.
7. Evidence-backed actions, eligible statistical forecasts, comparison/continuity status and material limitations.

The existing all-sites report path is preserved. The new configuration/history analysis is single-site; it must not attribute one site's configuration or history to a tenant-wide union.

## Product calculations and model reasoning

The product calculates and validates counts, grouping, sample statistics, time alignment, camera-history intervals, forecast eligibility and scope. Current published configuration does not establish historical configuration or billing entitlement. Previous-window comparisons and recommendation continuity remain explicitly unavailable when their owner evidence is absent.

LFM receives frozen facts and provenance in atomic reasoning units. Each unit includes its operands and limitations. Global scope, test classification and otherwise unassigned facts accompany each call. Token counts include the system prompt and full payload. Oversized units fail to the deterministic report rather than losing qualifications. Receipts account for supplied facts; they do not prove model comprehension.

The model identifies evidence relationships and compatible next steps: repeated incidents at the same canonical camera/type; active records needing review; recording-evidence gaps; observed activity interpreted with sampling limits; eligible period changes; source-coverage limitations; and camera conditions needing inspection.

The server independently reconstructs those permissible relationships from the frozen typed data. It rejects stale hashes, invented IDs, missing qualifications, incompatible actions, duplicate insights, extra prose and links. The product renders the accepted observation, meaning, action and limitations in plain language. This is bounded operational interpretation, not unrestricted causal consulting. Arbitrary model prose cannot be guaranteed truthful merely by requiring citations, so it is not published as verified report content.

## Security and fallback

The existing isolated WebGPU worker and pinned public-asset broker remain the boundary. Report data, credentials and model output cannot become download URLs or tool calls. Model text never becomes executable HTML. A browser without suitable WebGPU, a failed model, incomplete coverage accounting or invalid reasoning uses the frozen deterministic report. No paid server model is invoked for a new freeze.

Preview, native PDF printing, email and comparison variants consume the same report projection. Accepted model reasoning changes the briefing; the fallback and model variants retain the same frozen facts, scope, charts and timestamps. Comparison export does not replace the saved winning report.

## Code acceptance before deployment

- Fix the omitted `business-analysis` timing stage and undefined optional-field hash handling.
- Preserve verified current readings, accepted forecasts, authorized aliases and all-sites compatibility.
- Test valid and invalid evidence relationships, camera-duration honesty, batch completeness, context overflow, strict API transport, first-writer behavior, fallback, and identical frozen PDF/preview inputs.
- Run the existing mocked Reports and Web suites locally, as explicitly requested. Do not install dependencies or start service/database stacks.
- Show the diff and test receipts before release authorization. Local mocked tests do not establish real LFM quality, actual browser inference or printed-PDF visual parity; those remain release verification work.
