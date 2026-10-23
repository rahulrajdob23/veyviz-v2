# V03 local deep-link proof

The saved matrix requires an exact Recordings owner ID that is outside the current camera/time list result, followed by browser Back with the original filters intact. The existing `apps/web/tests/e2e/recordings-deep-link.spec.ts` covers the shape with intercepted API replies; it is not evidence for this connected run.

`v03-deeplink-connected-browser.cjs` is the owned connected browser driver. It has no route interception or fabricated product response. It consumes `V03_FIXTURE_PATH` from a separate native owner run and `V03_BASE_URL` from the current local Web lease. It verifies a cold BFF metadata read, an actual empty filtered-list response, the exact-ID drawer, browser Back with unchanged camera/from/to URL values, and a second cold metadata read. Its fixture must contain `tenantId`, `recordingId`, `cameraId`, `tStart`, `tEnd`, `filterFrom`, and `filterTo`; optional `siteId`, `floorId`, and `zoneId` are preserved in both URLs.

The local browser runtime is not launched while Reports Repair owns the shared Web/Gateway ports 3100/3001. The remaining native integration dependency is a fresh isolated tenant/recording written through the actual Recordings owner and readable by the BFF/Gateway used by the browser. The R06 coverage harness uses an isolated Mongo database and does not automatically connect that database to the active app service; do not treat its owner receipt as browser-visible until the runtime wiring is explicit.

Syntax check passed with `rtk proxy node --check artifacts/workflow-recovery-20261001/execution/recordings/v03-deeplink-connected-browser.cjs`. No product source, existing browser test, or shared runtime was changed or launched.
