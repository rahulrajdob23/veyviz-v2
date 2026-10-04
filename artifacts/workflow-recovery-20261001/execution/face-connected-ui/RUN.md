# Face Search connected browser execution

Root runs after the serial image build/test gate releases. Requires retained owned Mongo /51469, PostgreSQL /51470 and compiled Web/Gateway/owners. Ports 3001 and 3100 must be free; the harness refuses occupied ports. It stops only its own Web and Gateway.

```powershell
node artifacts/workflow-recovery-20261001/execution/owners/forensics-cancel-real-pg.cjs --connected-browser
```

F03/C05 variants: actual cold job link and recording interval; strict body, anonymous, viewer and owner-scope denials with unchanged business state; actual cancellation commit before lost browser response then cold reload; actual retry commit before lost response then reload/stable key replay, one new attempt, immutable predecessor and previous-attempt navigation. Read audit events are allowed and excluded from business-mutation comparison; mutation audit events are still counted.

Native local E2E sessions and Gateway identity/IAM leaf seams remain controlled. Actual owner IAM/Topology permission checks, RPC, PostgreSQL persistence and Web BFF/Gateway replies run. Product responses are never synthesized. The response-loss seam fetches the actual committed response before aborting it; replay uses that actual upstream response. This is separate from Keycloak, staging, external worker application and inference accuracy.

Separate receipts retain previous cancellation evidence: owners/forensics-connected-browser-real-pg{,-failure}.json and face-connected-ui/forensics-connected-ui.json, Web log and trace.
