# LPR decision double-activation browser proof

This isolated copy extends the retained LP02 connected fixture with one fresh synthetic visit in a fresh tenant and Mongo database. It runs the current compiled Web build through the existing real Gateway controllers and LPR owner, using the original local E2E session and IAM fixture leaves. Existing LP01–LP07/W01–W03 receipts and harnesses remain untouched.

The LP02 addition holds the actual response to the first `authorized_once` decision at Chromium's CDP Fetch response stage. While that response is paused, it dispatches two native CDP mouse clicks at the disabled selected `Saving...` control and one at the disabled conflicting `Authorized by manager` control. It records the browser's actual HTTP request, releases the untouched real response with `Fetch.continueResponse`, verifies one native owner decision row and unchanged decision controls, then opens a separate authenticated browser context and verifies the cold UI and Mongo decision row.

No product reply is fulfilled, no DOM handler is called, and no mock backend response is introduced. Runtime outputs use the `double-activation-*` prefix in this directory. The fixture preserves its synthetic database and logs after success or failure.

Preflight on 2026-10-02: build ID `RAX1GXwFvUTxF7ODyxvNJ`; ports 3001 and 3100 were free before launch and are released now; Mongo replica-set ping on 51469 passed; Redis on 51471 returned `ECONNREFUSED`. Tracing confirmed Redis is started by the unrelated `WatchlistStore.onModuleInit`; the LP02 browser page uses Gateway LPR/Analytics controllers and the native LPR owner, whose decision write persists directly to Mongo. The dedicated copy omits only the Watchlist owner/startup and exercises no Watchlist path. Before-prune runner copies and the initial sandbox `spawn EPERM` failure are retained. The approved elevated run passed LP02 in fresh database `workflow_lpr_watchlist_9160cea345d747f9a8b207283f976ae6`; the full result is in `double-activation-elevated-browser.json` and `double-activation-elevated-connected-ui.json`. Redis remains explicitly unavailable in the receipt.

Prerequisites: current built Web at `apps/web/.next/BUILD_ID`, compiled LPR/Gateway/Topology dependencies, local Mongo replica set on `127.0.0.1:51469`, and free Web ports `127.0.0.1:3001` and `127.0.0.1:3100`. Redis is a Watchlist startup dependency and is not required for this LP02-only run. Native owner TCP listeners are dynamically reserved. No build, dependency restore, deployment, external notification, or destructive cleanup is part of this runner.

Run from the repository root after confirming those prerequisites:

```powershell
rtk proxy node --check artifacts/workflow-recovery-20261001/execution/lpr-watchlist/double-activation-connected-browser-elevated.cjs
rtk proxy node --check artifacts/workflow-recovery-20261001/execution/lpr-watchlist/double-activation-browser-elevated.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/lpr-watchlist/double-activation-connected-browser-elevated.cjs
```
