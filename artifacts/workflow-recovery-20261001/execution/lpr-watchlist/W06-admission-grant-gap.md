NO: existing F06 authority does not permit the whole W06 chain.

Tenant f06-8c48a3cf, camera owned-camera, site owned-site: human d1081267-5296-4638-b1b1-a6b3af6328d2 and client 30ce7573-8c08-45a6-ae39-e8ff4f62840b share site role 8fa8ce38-5904-4542-b927-11e07faa95c6. Current native IamService.resolveAllowedCameraIdsForPermission returned owned-camera for alerts.alerts.read and recording.files.read for both. It returned empty sets for watchlist.people.read, watchlist.matches.read, watchlist.people.write, analytics.infrastructure.read and report.summary.read for both.

Only those two existing principals and one custom role are present. No bound viewer or foreign-tenant principal exists in this retained IAM graph, so real viewer/second-tenant denial evidence remains unestablished. No principal was substituted into another tenant; no HTTP403/session claim is made.

All26 whole collections and25 loaded source/dist/helper pins stayed exact. No init hooks, new grant/membership, token/session, browser or fixture write occurred.

Current IAM source SHA62d241ba288bf2b2bef4d7016ab8c3ddec5afda44684d4650b7e31182375e5db; dist SHA021df803385d6bd45895a448159ee99d04ca9674e6aaeba16c1ada98a6090c6a. The exact native-read receipt is W06-admission-existing-grants-2026-10-04T07-57-46.457Z.json.

Stop: specific isolated IAM grant/membership authorization is required before W06 execution. The other-tenant W02 watchlist_sync certificate remains unchanged and cannot authorize ingest or media.