# UAT Golden Data Manual Runbook

Use this when you need to create or delete the full product UAT fixture set by hand after the Terraform and Helm deployment is running.

## Safety Contract

- Use tenant IDs `veyviz-uat-a` and `veyviz-uat-b`.
- Prefix display names with `[UAT-COST-CELL]`.
- Prefix object IDs with `uat_a_`, `uat_b_`, or `uat-cost-cell-`.
- Add metadata `source=synthetic-uat` and `managedBy=veyviz-uat-golden-data`.
- Never seed these fixtures into `veyviz-prod` or `veyviz-prod-b`.

## Create Tenants

Create two product tenants:

| Tenant | Tenant ID      | Realm          | Display name               |
| ------ | -------------- | -------------- | -------------------------- |
| A      | `veyviz-uat-a` | `veyviz-uat-a` | `[UAT-COST-CELL] Tenant A` |
| B      | `veyviz-uat-b` | `veyviz-uat-b` | `[UAT-COST-CELL] Tenant B` |

Each tenant gets:

- 2 sites.
- 2 floors per site.
- 2 zones per floor.
- Online and offline cameras in every zone.
- One deleted-camera historical fixture.
- One camera-moved-between-zones fixture.

## Create Users

Create these users in each UAT realm or tenant IAM surface:

| ID  | User                          | Permissions / scope                                        |
| --- | ----------------------------- | ---------------------------------------------------------- |
| R1  | `uat-admin-global`            | Global admin. All tabs and actions.                        |
| R2  | `uat-viewer-global`           | Global read-only viewer. No writes/deletes/admin actions.  |
| R3  | `uat-viewer-camera`           | Read-only viewer scoped to selected cameras only.          |
| R4  | `uat-viewer-camera-watchlist` | Same camera scope as R3 plus global tenant watchlist read. |
| R5  | `uat-forensics-readonly`      | Forensics history/read only. No search execution.          |
| R6  | `uat-no-access`               | Authenticated user with no product permissions.            |
| R7  | `uat-revoked-expired`         | Start valid, then revoke or expire during session tests.   |

## Create Product Fixtures

For each tenant, seed:

- Alerts: operational, suspicious, custom taxonomy, old timestamp, latest timestamp.
- LPR/LNPR: known plate, unknown plate, allowed policy, denied policy, watchlist-linked plate/person.
- Watchlist: one person with image/face refs, one person without matches, one broken image ref.
- Recordings: recording exists for some cameras, missing recording for others.
- Forensics: queued, running, done, and error search rows.
- Reports/settings: configured alert email, unconfigured alert email, configured report template, unconfigured template.
- Operations ledger: alert review, LPR policy change, watchlist change, forensics execution, IAM grant/revoke.

Keep values distinguishable:

```text
[UAT-COST-CELL] Tenant A / Site 1 / Floor 1 / Zone 1 / Online Cam
[UAT-COST-CELL] Tenant B / Site 1 / Floor 1 / Zone 1 / Online Cam
uat_a_plate_known_001
uat_b_plate_known_001
```

That makes data leakage visible in the UI and in API responses.

## Delete Later

Delete only records matching one of these selectors:

- Tenant IDs: `veyviz-uat-a`, `veyviz-uat-b`.
- ID prefixes: `uat_a_`, `uat_b_`, `uat-cost-cell-`.
- Display prefix: `[UAT-COST-CELL]`.
- Metadata: `source=synthetic-uat`, `managedBy=veyviz-uat-golden-data`.

Delete order:

1. Revoke R1-R7 UAT sessions.
2. Delete UAT users and roles from Keycloak/IAM.
3. Delete report jobs/exports and signed URLs for UAT tenants.
4. Delete forensics searches/results for UAT tenants.
5. Delete recordings, alerts, LPR events, watchlist people/matches, operations ledger rows for UAT tenants.
6. Delete cameras, zones, floors, sites.
7. Delete the UAT tenant records/realms last.

After cleanup, run tenant-leakage checks against production tenants and confirm no API/UI response contains `[UAT-COST-CELL]`, `veyviz-uat-a`, `veyviz-uat-b`, `uat_a_`, or `uat_b_`.
