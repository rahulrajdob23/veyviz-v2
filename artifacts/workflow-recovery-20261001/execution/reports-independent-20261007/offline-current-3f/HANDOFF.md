# Current native renderer — prepared, Chromium not launched

**Offline rendering is prepared against clean current release `3f0f04f6431854c04fd05ff0e4cc13d870e4cae1`. Execution awaits ROOT's exclusive local lease and fresh memory admission.** The separate UI publication `f3cad655` was not merged or used.

Exact command, working directory `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy "C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe" --max-old-space-size=192 artifacts/workflow-recovery-20261001/execution/reports-independent-20261007/offline-current-3f/render-exact.cjs --root-exclusive-lease
```

Actual `--preflight` passed: native function imported, source/package/input hashes verified, installed matching Chromium path present; Node RSS109MiB, free2998MiB. Chromium launches0, database queries0, report writes0, auth/delivery actions0. No dependencies installed. Render has **not** run.

Prerequisites: ROOT lease; fresh free memory >=3072MiB after source import; installed ts-node10.9.2/TypeScript, Playwright1.59.1, Chromium revision1217 (`chrome-win64/chrome.exe`). The floor is a conservative admission choice, not measured Chromium peak. Runner uses exact native source copies and unchanged `snapshot.template`/`meta.runContext`, explicitly selects Chromium, and refuses overwriting a candidate. It imports no service/bootstrap/storage/provider code. Native renderer closes its browser in `finally`. Do not terminate its process and assume child cleanup; inspect any owned child before retry.

`source-pins.json` records all11 source hashes, installed package manifests, binary path/revision and snapshot SHA `a05e734b10c0a76d74c99f3512217a03dd15c7ff410587bb81bc4f4bd6f5eedf`. Native PDF renderer SHA `4f7255122bf4bcb9c68ff287cbf076c6ac068fa465cb843046cb9ee8702198a8`; HTML renderer SHA `053d267397bbbd03c46515e00a5dada29b1f50989358bafe676bf5fcbef1e29e`.

No deterministic current-source omission proven: `siteFactsSection` renders every retained metric, including confirmed matches1, source status/reason/time basis/capture watermark and full window; evidence warnings render separately. Historical PDFKit findings cannot justify a current fix. Actual pagination/tags/glyphs await rendering. The export omits saved `row.summary`; this is frozen-template rendering, not full saved-summary/owner workflow proof. Windows fonts also do not prove the release image's fonts. No acceptance family closure.
