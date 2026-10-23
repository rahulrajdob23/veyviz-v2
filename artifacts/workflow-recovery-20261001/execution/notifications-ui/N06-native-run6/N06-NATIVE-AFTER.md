# N06 native workflow result and module audit

The saved matrix N06 requires the UI to remain truthful when a provider accepts a message but no delivery callback arrives; SMTP acceptance also cannot be presented as proof of inbox receipt.

Run `3e011e07190a46b29d6703990cf01660` passed the native owner and browser checks on compiled Web BUILD_ID `6951wJyIPSaFH0tg7xIwm`. It used a fresh synthetic tenant and Mongo database `workflow_notifications_ui_3e011e07190a46b29d6703990cf01660`, native Alerts and Topology TCP owners, the actual Gateway and compiled Web, plus capped loopback-only HTTP and SMTP receivers.

The actual Aisensy HTTP adapter received a loopback 2xx provider reference, and the SMTP adapter received a loopback `250` after DATA. No callback was sent. Cold native owner and Gateway reads showed both accepted records as `status=sent`, `state=submitted`, `providerAcceptanceState=accepted`, with no authenticated callback. The Web displayed “Submitted to messaging service” after initial load, reload and a fresh browser context; it never displayed “Delivered.” A distinct lost-HTTP-ack record remained `unknown`/`indeterminate` and rendered “Delivery status unavailable.” No external vendor, handset or inbox was contacted.

All native-owner checks and all four browser checks passed. The no-resend endpoint remained 404 and caused no additional attempt; the viewer remained denied. Synthetic notification fixtures and transport effects are isolated and do not prove real handset or inbox delivery.

The Web proxy accepts its configured core upstream on port 3001. Successful runs used that supported Gateway port, a dynamically assigned Web port and dynamic owner/sink ports. Arbitrary dynamic core ports were rejected by the product allowlist in retained failed runs; no source change was made to bypass it. At closure, there were no listeners on Gateway 3001 or the run’s Web/owner ports.

Runtime provenance: `N06-owner-modules.json` records 148 actual service/Gateway/Topology/contracts modules at startup and shutdown; all module and mapped source hashes match across the run. This includes `libs/contracts/dist/report-owner-summary.js` and its mapped source hash. `N06-web-modules.json` is a live snapshot of 147 actual compiled Web server modules; its build ID matches the run and current `.next/BUILD_ID`. The five critical source hashes in the owner receipt match both the prior passing run and current source bytes. Run4 and run5 proofs remain immutable siblings; their captured failures and limitations are retained.

Primary receipts: `N06-connected-owner.json`, `N06-browser.json`, `N06-owner-modules.json`, and `N06-web-modules.json`. Runner files: `N06-connected-owner.cjs`, `N06-connected-browser.cjs`, and `N06-capture-modules.cjs`. The default sandbox returned Playwright `spawn EPERM`; execution used the authorized local test path. No build, source edit, external message or deployment was performed by this lane.
