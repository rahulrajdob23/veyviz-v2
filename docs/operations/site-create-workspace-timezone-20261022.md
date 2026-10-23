# Site creation, workspace name and timezone correction — 22 October 2026

## Observed staging failure

An authenticated `realmtesting` administrator had global `topology.sites.write` in
`GET /web-api/iam/me`. `POST /web-api/sites` with ID `edappally`, name `home`,
timezone `Asia/Kolkata`, reporting start `07:00`, version `0` returned HTTP 403:
`Site reporting-time write is not permitted`. Correlation ID:
`842fcc30-fddc-42d6-bb4e-4eb293bea440`. No site was created by that request.

The Gateway permission guard recognizes new-site creation with `siteUpsert:true`.
The Topology reporting-time authorization rechecks the same actor but discarded
that intent. IAM therefore attempted to authorize an existing site; the new ID
had no owner reference, and authorization failed before evaluating global grants.
The correction derives intent from POST semantics, carries it through the native
IAM client, and preserves existing global-only creation and exact-scope update
rules. It does not grant new permissions or bypass a denied decision.

## Workspace identity

The current email-discovery response names selected realm `realmtesting` with
display name `realmtesting`. The Web helper discarded that legitimate value
because it matched the realm; the shell then substituted `Dashboard`.
The correction supplies only the authenticated tenant's owner-catalogue name in
the existing `/iam/me` response, uses the existing actor/tenant-scoped access
cache, and falls back to that authenticated realm when metadata is unavailable.
No unrelated customer's name is a permitted fallback.

## Reporting timezone

The persisted format remains an IANA timezone identifier, for example UK:
`Europe/London`, UAE: `Asia/Dubai`, India: `Asia/Kolkata`.
Country abbreviations or fixed offsets are not substitutes: regional identifiers
allow the clock to follow daylight-saving changes. The form offers country/city
suggestions from IANA public-domain `zone1970.tab`, plus browser-supported zones
and UTC. Existing valid saved identifiers remain accepted.

## Qualification and release requirements

- Topology: native domain, sites persistence, IAM client and reference-validation suites.
- IAM: existing hierarchy creation/negative contracts; no IAM source change.
- Gateway: IAM controller, sites controller and permission-guard suites.
- Web: reporting-time, timezone choices, workspace-title, effective-access cache,
  strict TypeScript and build coverage of the changed screens.
- Server checks/builds run in Cloud Build. No local product execution.
- The sole existing release owner coordinates the narrow Topology/Gateway/Web
  rollout. Topology must preserve the currently qualified archive exclusion
  (`7577eaada` source variant / `e46d57273`), rather than silently activating held
  Topology/Recordings work from combined main.
- After convergence: prove actual form save and persisted readback, existing-site
  update, authorization negatives, selected tenant label, UK/UAE suggestions and
  preservation of unrelated workloads/settings.

Source correction and written tests alone are not staging acceptance. Cloud
qualification, release and browser retest results must be appended when observed.

## Parallel product sweep

The human requested a separate read-only audit of analogous regressions across
the product. Subagent `product_action_regression_audit` owns that investigation;
it has no file, browser, Cloud, phone or runtime mutation rights. Root retains
these fixes and the existing release thread retains all deployment effects.
Confirmed findings and untested risks must be reported separately.
