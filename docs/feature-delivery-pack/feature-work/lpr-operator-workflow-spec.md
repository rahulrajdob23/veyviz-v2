# LPR Operator Workflow, Vehicle Policies, and Visit Ledger

## Title

LPR operator workflow, vehicle policies, visit ledger, and settings architecture

## Summary

- Current behavior: the product has a live LNPR monitor page backed by raw per-detection telemetry in `lnpr_events`, but it does not yet support visit pairing, vehicle thumbnails, entry/exit session records, operator visitor logs, plate policies, or Hub-owned alert derivation from LPR detections.
- Desired behavior: the product should evolve from a pure LNPR telemetry monitor into an operator-first LPR workflow with a visit ledger, entry/exit snapshots, optional recordings, privileged vehicle monitoring policies, visit annotations, and alert generation driven by Hub policy as well as AI input.
- User/system outcome: operators can review vehicle visits as real business records, not only as OCR detections, while admins can control which plates are monitored, restricted, or auto-allowed without forcing every recognition to become an alert.

## Product Truth Inputs

- `docs/feature-delivery-pack/feature-work/lnpr-end-to-end-integration-spec.md`
- `docs/feature-delivery-pack/spec-kit/templates/feature-spec-template.md`
- `C:/Users/rahul/Downloads/lpr_dashboard.html`
- `apps/web/app/[locale]/lnpr/page.tsx`
- `apps/web/lib/lnpr.ts`
- `apps/web/app/[locale]/settings/page.tsx`
- `apps/web/app/[locale]/watchlist/page.tsx`
- `apps/web/lib/menu-config.ts`
- `libs/shared/src/domain/alert-type.ts`
- `services/analytics/src/models/lnpr-event.model.ts`
- `services/analytics/src/services/analytics.service.ts`
- `services/analytics/src/services/analytics-queries.service.ts`

## Product Reality Conflicts

- The current page is still a telemetry monitor. It does not match the desired operator workflow in `lpr_dashboard.html`.
- The current raw data model stores one detection row per OCR read. It does not yet store visit sessions, entry/exit pairing, visitor details, or vehicle policy state.
- The current UI uses LNPR wording and exposes monitor diagnostics that are not the right primary UX for a security operator workflow.
- The product already has a separate Watchlist capability. LPR must not overload that product concept in operator-facing wording.

## Human Clarifications

### Alert taxonomy vs vehicle policy

- Alert taxonomy is the system catalog of alert classes, such as `lpr_detection`, `lpr_monitored_vehicle`, or `lpr_restricted_vehicle`.
- Vehicle policy is the rule for one specific number plate, such as `log_only`, `monitor`, `restrict`, or `auto_allow`.
- Example:
  - Plate `DL10CV8821` is added by an admin as `restrict`.
  - When the plate is detected, Hub creates a `lpr_restricted_vehicle` alert and marks the visit as restricted.
  - Plate `MH12AB1234` is added as `auto_allow`.
  - When it is detected, Hub records the visit and may open the gate, but it does not have to create an alert.
  - Plate `KA01XY9999` is `log_only`.
  - It appears in history, but no alert is created.
- In short: taxonomy defines the alert types available in the product; vehicle policy decides what should happen for a specific plate.

### Settings when LPR is disabled by menu config

- LPR settings must not appear as a free-floating settings section when the tenant has `lnpr` hidden in `VV_TENANT_MENU_CONFIG_JSON`.
- The LPR settings subsection must be gated by the same top-level menu config and IAM checks as the LPR feature itself.
- Decision: if `topLevel.lnpr === false` for a tenant, the LPR settings panel is hidden from Settings as well.

### How Analytics should include LPR

- In the current repo, `analytics` and `lnpr` are already separate top-level menu ids.
- Decision: the operator workflow stays on the dedicated LPR page, not inside the Analytics page.
- Analytics may show lightweight LPR summary cards or charts only if both of these are true:
  - `topLevel.analytics === true`
  - `topLevel.lnpr === true`
- Example:
  - If Analytics is enabled and LPR is enabled, Analytics can show summary insights like total LPR visits, unique vehicles, restricted hits, and dwell distribution, with a drill-through link to `/lnpr`.
  - If Analytics is enabled but LPR is disabled, Analytics must not expose LPR widgets, filters, or drill-through links.
  - If LPR is enabled but Analytics is disabled, the tenant still gets the dedicated LPR page, but no LPR summary block appears in Analytics because the whole Analytics page is hidden.
- This keeps responsibilities clear:
  - Analytics = aggregate reporting
  - LPR page = live operator workflow and visit operations

### Sessionizer and `lpr_visit_sessions`

- Yes, the sessionizer updates a dedicated `lpr_visit_sessions` collection.
- Raw `lnpr_events` remain append-only telemetry.
- `lpr_visit_sessions` becomes the operator-facing source for the table and details panel.

### Recordings

- If AI sends a recording URL, Hub stores it as a media reference on the visit session and optionally on the alert.
- The UI must expose the recording as playable and downloadable for authorized users.
- Hub does not need to generate the clip itself for this feature if AI already provides the recording URL.

### How monitoring is connected to alerts

- Monitoring is the privileged action that creates or updates the per-plate vehicle policy.
- After that, Hub evaluates each new detection against the plate policy.
- If the matching policy says `monitor` or `restrict`, Hub creates the correct alert type itself. It does not need to rely on AI to send that alert first.
- This is how the architecture supports historical-only detections and policy-driven alerts at the same time.

## Scope

### In scope

- Reposition the current LNPR page into an operator-first LPR workflow.
- Keep raw `lnpr_events` as the ingestion truth for OCR detections.
- Add visit session aggregation with entry/exit pairing.
- Add an LPR visit ledger UI with snapshot thumbnails, entry/exit timestamps, duration, and visit details.
- Add privileged vehicle policy management, including plates not yet present in history.
- Add visitor/passenger logging on visit sessions.
- Add tenant-scoped predefined visit purposes.
- Add Hub-owned alert derivation from detections plus vehicle policy.
- Add playable/downloadable recording support when AI provides a recording URL.
- Keep a small live strip/player with expand behavior as a secondary operator aid.
- Rename operator-facing UI copy from `LNPR` to `LPR`, while keeping existing internal route and permission names for compatibility in this phase.
- Add optional Analytics-page summary widgets for LPR only when both Analytics and LPR are tenant-enabled.

### Out of scope

- Replacing the raw Redis detection contract shipped by AI.
- Rewriting all internal `lnpr` identifiers to `lpr` across every backend contract in this phase.
- Building a physical gate relay integration beyond policy/state wiring.
- Copying external recording URLs into Hub-managed storage as a required first-phase behavior.
- Bulk backfilling historical visit sessions from old detections.

## Screen Architecture

### Primary screen

- Route remains `/lnpr` in this phase for compatibility, but the page title, nav label, and user-facing strings switch to `LPR`.
- The primary page becomes a two-zone operator layout:
  - top strip: compact live player for the selected LPR-enabled camera, with expand/fullscreen action
  - main body: visit ledger table and right-side inspector
- The current diagnostic blocks like `Current camera`, `Detection status legend`, and `Live state` must not dominate the page. Keep only lightweight status indicators that materially help operators.

### Analytics page inclusion

- The existing Analytics page remains the aggregate reporting surface.
- LPR must not be moved wholesale into Analytics.
- If implemented, Analytics shows a compact LPR summary section only:
  - total visits
  - unique vehicles
  - monitored hits
  - restricted hits
  - average dwell time
  - camera/site filters consistent with other analytics sections
- That section links operators into the dedicated LPR page for visit-level actions and detail inspection.
- The Analytics page must not duplicate the LPR inspector, policy-management modal, visitor-log modal, or recording workflow.

### Visit ledger table

- Use the mock’s table-first interaction model from `lpr_dashboard.html`.
- Columns:
  - default thumbnail
  - plate number
  - vehicle policy status
  - camera
  - entry time
  - exit time
  - duration
  - visitor log summary
  - quick actions
- The thumbnail defaults to the `entry` snapshot.
- If a session has both entry and exit captures, the inspector shows both.
- If there are multiple snapshots for the same plate over a visit, they are shown in the inspector timeline, tagged as `Entry`, `Exit`, or `Pass`.

### Inspector panel

- The inspector is the detail surface for one selected visit session.
- It shows:
  - entry/exit snapshot gallery
  - plate, confidence, direction summary
  - entry and exit timestamps
  - dwell time
  - current vehicle policy
  - recording actions and media preview
  - visit log entries
  - privileged actions like `Configure Monitor`, `Restrict`, `Auto-Allow`, and `Flag to Authorities`

### Settings

- Add an LPR settings subsection inside Settings only when:
  - the tenant menu config has `topLevel.lnpr === true`
  - the user has the required LPR configuration permission
- The LPR settings subsection contains:
  - predefined visit purposes
  - LPR policy defaults
  - alert taxonomy mapping for LPR alert types

## Architecture

```mermaid
flowchart LR
    A["AI detection stream (analytics:lnpr)"] --> B["analytics-service raw ingest"]
    B --> C["lnpr_events (append-only detections)"]
    B --> D["LPR sessionizer / policy evaluator"]
    D --> E["lpr_visit_sessions"]
    D --> F["lpr_vehicle_policies"]
    D --> G["alerts service via Hub-owned alert creation"]
    E --> H["LPR ledger APIs"]
    F --> H
    H --> I["/lnpr UI: ledger + inspector + live strip"]
    J["AI recording URL / snapshot URL"] --> E
    K["operator visit log + purposes"] --> E
```

## Implementation Changes

### Behavior

- Keep `lnpr_events` as the raw OCR event collection written by analytics ingest.
- Add a backend sessionizer that groups raw reads into visit sessions by tenant, plate, camera scope, and direction logic.
- A visit session opens on a valid entry signal and closes on a valid exit signal, or remains open when no exit is observed.
- A visit session may hold multiple captures for the same plate. The operator table shows the default `entry` thumbnail, while the inspector exposes the timeline.
- The UI must allow a privileged user to create a vehicle policy for:
  - a plate already seen in the table
  - a plate never seen before
- Not every detection becomes an alert.
- Hub policy evaluation decides whether a detection results in:
  - historical record only
  - monitored alert
  - restricted alert
  - allowed automation outcome with optional no-alert behavior
- If AI sends a recording URL, Hub stores and displays it. If no recording URL is provided, the recording section stays empty unless another future recording path exists.

### Interfaces and Contracts

- Keep the existing raw read APIs for backward compatibility:
  - `GET /api/analytics/lnpr-events`
  - `GET /api/analytics/lnpr-stats`
- Add visit-ledger read APIs backed by `lpr_visit_sessions`:
  - `GET /api/analytics/lpr-visit-sessions`
  - `GET /api/analytics/lpr-visit-sessions/:id`
- Add vehicle policy APIs:
  - `GET /api/lpr/vehicle-policies`
  - `POST /api/lpr/vehicle-policies`
  - `PUT /api/lpr/vehicle-policies/:id`
  - `DELETE /api/lpr/vehicle-policies/:id`
- Add visit log API:
  - `POST /api/lpr/visit-sessions/:id/visitor-log`
- Add purpose catalog APIs:
  - `GET /api/lpr/purposes`
  - `PUT /api/lpr/purposes`
- Add alert derivation behavior in Hub:
  - raw LPR detections are evaluated against tenant-scoped vehicle policies
  - matched policies create Hub-owned alerts under configured LPR alert types
- Add recording fields to session detail responses when present:

```ts
type LprRecordingRef = {
  source: 'ai-service';
  url: string;
  playable: true;
  downloadable: true;
  mimeType?: string;
  durationSeconds?: number;
};

type LprVisitSnapshot = {
  tag: 'entry' | 'exit' | 'pass';
  ts: string;
  imageUrl: string;
};

type LprVisitSession = {
  id: string;
  tenantId: string;
  plateText: string;
  cameraId: string;
  cameraName?: string;
  entryAt: string;
  exitAt?: string;
  durationSeconds?: number;
  status: 'inside' | 'exited' | 'open';
  policyStatus: 'unconfigured' | 'monitor' | 'restrict' | 'auto_allow' | 'log_only';
  entrySnapshot?: LprVisitSnapshot;
  exitSnapshot?: LprVisitSnapshot;
  snapshots: LprVisitSnapshot[];
  recording?: LprRecordingRef;
  visitorLog: LprVisitorLogEntry[];
};
```

### Auth and Permissions

- Keep `analytics.lnpr.read` as the base read permission for the page and visit ledger.
- Add privileged LPR permissions:
  - `lpr.policies.read`
  - `lpr.policies.write`
  - `lpr.visits.annotate`
  - `lpr.recordings.read`
  - `lpr.gate.execute`
  - `lpr.settings.configure`
- The following actions are IAM-restricted and hidden or disabled unless allowed:
  - create or edit vehicle policy
  - flag or restrict a plate
  - enable auto-allow behavior
  - add or edit visitor log details
  - play or download recordings if recording access is restricted
- The logged-in but denied-user case must be tested in production with a real no-access user, not only mocked locally.

### Data and Persistence

- Keep existing collection:
  - `lnpr_events`
- Add collection:
  - `lpr_visit_sessions`
- Add collection:
  - `lpr_vehicle_policies`
- Add collection:
  - `lpr_purpose_catalog`
- Decision: visitor logs are embedded inside `lpr_visit_sessions` rather than stored in a separate collection, because operators typically read them together with the visit record and the write volume is low.
- Suggested `lpr_visit_sessions` fields:
  - `tenantId`
  - `plateText`
  - `normalizedPlateText`
  - `cameraId`
  - `cameraName`
  - `entryAt`
  - `exitAt`
  - `durationSeconds`
  - `status`
  - `snapshots[]`
  - `recording`
  - `policyStatus`
  - `policyId`
  - `visitorLog[]`
  - `createdAt`
  - `updatedAt`
- Suggested indexes:
  - `{ tenantId: 1, entryAt: -1 }`
  - `{ tenantId: 1, normalizedPlateText: 1, entryAt: -1 }`
  - `{ tenantId: 1, cameraId: 1, entryAt: -1 }`
  - `{ tenantId: 1, status: 1, entryAt: -1 }`
- Suggested `lpr_vehicle_policies` fields:
  - `tenantId`
  - `plateText`
  - `normalizedPlateText`
  - `mode: 'log_only' | 'monitor' | 'restrict' | 'auto_allow'`
  - `enabled`
  - `alertTypeKey`
  - `severity`
  - `notes`
  - `expiresAt?`
  - `createdBy`
  - `updatedBy`
- Suggested `lpr_purpose_catalog` fields:
  - `tenantId`
  - `label`
  - `enabled`
  - `sortOrder`

### Runtime, Config, and Secrets

- Reuse the existing `LNPR_STREAM_KEY` ingestion config.
- Reuse the existing menu config gate `topLevel.lnpr`.
- For any LPR summary section inside Analytics, also honor `topLevel.analytics`.
- Reuse existing media URL handling for snapshots and recordings, but ensure the browser receives safe playable/downloadable URLs.
- No new secret is required purely for purpose catalog or policy management.

## Alert Taxonomy Decisions

- Keep `lnpr_detection` for raw AI-driven detection alerts where applicable.
- Add Hub-owned LPR alert types for policy outcomes:
  - `lpr_monitored_vehicle`
  - `lpr_restricted_vehicle`
- These alert types remain configurable in the existing Settings taxonomy UI and may be categorized by admins as `operational` or `suspicious`.
- Vehicle policy determines whether to emit one of these alert types.
- Taxonomy determines how the resulting alert is labeled, categorized, and notified.

## Acceptance Criteria

- The `/lnpr` route shows operator-facing `LPR` labeling in the UI.
- The page primary workflow is a visit ledger with thumbnail, entry time, exit time, duration, and quick actions.
- A selected visit session shows entry/exit snapshots in the inspector when available.
- Multiple snapshots for the same recognized plate are shown as tagged timeline items.
- A privileged user can add a vehicle policy for a plate not currently in history.
- A non-privileged user cannot create or edit vehicle policies.
- A privileged user can log visit details including purpose, destination, people count, and contact details.
- Purpose values can be selected from a tenant-scoped predefined list when configured.
- If the tenant menu config disables `lnpr`, the LPR settings subsection is not shown in Settings.
- If the tenant menu config disables `lnpr`, the Analytics page shows no LPR summary widgets even when Analytics itself remains enabled.
- If both Analytics and LPR are enabled, Analytics may show aggregate LPR widgets with a drill-through link to `/lnpr`.
- Raw detections can exist without creating alerts.
- A vehicle policy with `monitor` or `restrict` causes Hub to derive the configured alert type from matching detections.
- If AI provides a recording URL, authorized users can play and download the recording from the visit detail view.
- The operator can still access a small live strip/player and expand it without losing the ledger workflow.

## Test Plan

- Unit:
  - sessionizer pairing logic for entry, exit, pass-through, and unmatched cases
  - vehicle policy evaluation and alert derivation
  - purpose catalog CRUD validation
- Integration:
  - raw `lnpr_events` ingest updates `lpr_visit_sessions`
  - policy match creates the correct Hub-owned alert type
  - session detail returns recording refs and visitor logs
  - settings gating obeys `topLevel.lnpr`
- E2E:
  - operator can review ledger and inspector
  - privileged user can add a plate policy from the table
  - privileged user can add a plate policy for a new plate not in history
  - privileged user can add visitor details
  - denied user sees LPR read-only or fully denied states according to permission mix
  - recording playback/download works when a recording URL exists
- Production UAT:
  - verify real menu-gated visibility
  - verify a real no-access user
  - verify at least one AI-supplied recording URL path
  - verify multi-snapshot entry/exit display on a real visit

## Rollout and Rollback

- Rollout order:
  - backend collections and APIs
  - Hub policy evaluator and alert derivation
  - web ledger and settings UI
  - tenant IAM/bootstrap for new permissions
- Operational validation:
  - confirm raw detection ingest still works
  - confirm visit sessions are being created and updated
  - confirm policy-driven alerts appear in Alerts with the configured taxonomy category
  - confirm settings hide correctly when `lnpr` is disabled in menu config
- Rollback:
  - web can revert to the current monitor-first page
  - new collections can remain unused if the web/API feature is rolled back
  - raw `lnpr_events` behavior remains intact through rollback

## Assumptions

- Internal route and permission key names may remain `lnpr` in this phase, while UI labels change to `LPR`.
- AI continues to send raw detections through Redis and may optionally attach snapshot and recording URLs.
- Hub remains the system of record for vehicle policies, visitor logs, and policy-driven alert creation.
- Visit purpose configuration is tenant-scoped and hidden when the LPR feature is hidden for that tenant.
