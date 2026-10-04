# N06 native result: accepted without callback

Saved matrix criterion: N06 requires submitted/unknown truth after provider acceptance when no callback arrives; SMTP transport acceptance does not prove inbox receipt.

The isolated run passed on compiled Web BUILD_ID `6951wJyIPSaFH0tg7xIwm` using native Alerts/Topology owners, the real Mongo outbox, the actual Gateway and compiled Web. The Aisensy HTTP adapter received a loopback 2xx provider reference; the SMTP adapter received a loopback `250` after DATA. No callback was emitted. Independent cold owner and Gateway reads showed both records as `status=sent`, `state=submitted`, `providerAcceptanceState=accepted`, and no authenticated callback. The Web displayed “Submitted to messaging service,” stayed there after reload and a fresh browser context, and never displayed “Delivered.”

The separate HTTP lost-ack fixture remained `unknown`/`indeterminate` and displayed “Delivery status unavailable.” It was not used as evidence of provider acceptance. No public resend was available; the existing endpoint returned 404 and did not add an attempt. No external email, WhatsApp, handset or inbox was contacted.

Run `b051fa627c124860b75b47275c8eb787` passed all native-owner checks and four connected browser checks. Primary receipts: `N06-connected-owner.json`, `N06-browser.json`; fixture and runner: `N06-manifest.json`, `N06-connected-owner.cjs`, `N06-connected-browser.cjs`. Browser needed the authorized local execution path because the default sandbox rejected Chromium with `spawn EPERM`. An arbitrary dynamic Gateway port was also rejected by the Web upstream allowlist; the successful run used its allowed port 3001, dynamic Web and owner ports, and a fresh tenant/database.

Post-run verification found no listeners on Gateway 3001 or the run’s Web/owner ports. The five source hashes recorded in the primary owner receipt still match. Earlier partial runs and their failures remain preserved under sibling `N06-native`, `N06-native-run2`, and `N06-native-run3` folders.

Limit: this establishes truthful provider submission, not handset delivery or inbox arrival. This is local native proof only; it does not certify live vendor behavior or full N06 family acceptance.
