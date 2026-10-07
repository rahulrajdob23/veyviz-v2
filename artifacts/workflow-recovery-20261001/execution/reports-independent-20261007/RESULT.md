# Independent Reports continuation — 2026-10-07

**R18/P05/P06 remain open.** This packet adds actual deployed-browser observations, not acceptance. Older deployed app; candidate commit mapping remains unestablished. Prior nine width/RTL observations and axe scans were not repeated.

## New actual observations

- Existing authenticated Gated Community human browser session matched the approved credential account privately. No credentials entered, cookies extracted or authentication changed. This lane did not perform its own OIDC bootstrap.
- Profile menu opened with Enter; Escape returned focus to its trigger. Site picker opened with Enter; keyboard selection and Escape returned focus to its trigger.
- Four header scope switches completed from 16:42:27.039Z to 16:42:28.059Z: All sites → Aluva → All sites → Aluva. Second Reports tab retained All sites, blank Site and 60-minute window; first tab retained its separate `aluva-ekm` Site and 15-minute window. This proves visible per-tab header/form state, **not response isolation**. Header scope does not change the separate Reports Site field. `rapid-scope-states.json` preserves all four actual AX states.
- Existing long scope `workflow-owner-20261002-5d7adb8f synthetic media site` retained its complete accessible value. **Visual defect:** selected label wraps across three lines beyond the selector border, overlapping its upper/lower edges. `long-scope.png` shows this; do not treat no horizontal overflow as complete long-name readability. Geometry is in `actual.json`; no new names or fixtures were created.
- Enter on Load summary for existing authorized site `aluva-ekm`, 15 minutes, visibly changed the button to disabled Loading. Focus fell to page body and remained there after failure. Error: “The summary could not be loaded. Please try again in a moment.” DOM inspection found no alert/live region for this error; only recipient status had `aria-live=polite`. Speech was not observed. `summary-keyboard.aria.txt` and `summary-keyboard-error.png` preserve failure.
- Open report preview through keyboard reached `/en/reports/template`, then failed to load figures. Its deployed link remained `/en/reports/template` after Site/window changes, omitting both values. One source-supported scoped deep link with `site=aluva-ekm&windowMs=900000` also failed. Neither showed PDF content, download controls or report history.
- Four `ctrl+plus` shortcuts changed neither viewport nor DPR: before/after width1280, height720, DPR1, visual scale1. **200% browser zoom unqualified.** No metric emulation or CSS scaling used.

## Contract and remaining work

Current source supports `email:false`: Reports page request → Web run proxy → Gateway `report.jobs.execute` → Reports `resolveEmailEnabled` → guarded send branch. Current source also adds scope-preserving preview links, artifact history and download controls. Those controls are absent from the observed deployed page; source is not deployed execution proof.

No report generated. Deployed UI exposes no explicit report title/reason or stored artifact download path, and this lane did not capture the exact deployed run body. Therefore a clearly named, send-disabled report with a usable stored-PDF download was not established. The one-report allowance remains unused. Existing site ID was read from actual Site Topology: `aluva-ekm`; no camera selection, camera mutation or grant/policy change performed.

Still required: candidate post-rollout selector/history/preview checks; genuine 200% browser zoom; actual screen-reader speech/task completion; real multipage stored-PDF download and headings/glyphs/page breaks; request/response oracle for stale cross-scope overwrites; native phone tasks; other changed panels. No family promoted.

## Custody and limitations

Only this new directory written. Both owned IAB tabs closed; header scope restored to All sites first. One summary calculation invoked; backend durable effects were not measured. Zero report-run/send/config/grant/policy/fixture/camera/terms actions. No mocked product responses. Existing audit/data retained.

Host memory at16:38:07.392Z:2657MiB free/16003MiB total, including this browser; Node OS read used after CIM access denial. No local fixtures, ADB, Metro, build or rollout touched.

Ponytail full and i-have-adhd0.4.1 read. RTK0.43 callable. Jev direct through `~typesafe/jev-latest` returned TypeSafe Jev1.13, existing-preview/download priority probability1/confidence.99; judgment did not waive tests. QMD lexical callable but context index stale (October4, older93/133 content); current originals read. Archex index exists; Archex/Headroom calls and parent-message tool require approval and are blocked by this chat's `never` policy. No indexes rebuilt. Parent can read this packet directly.
