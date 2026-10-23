# R06 native recording coverage admission

Run from the repository root, after coordinator source/dist freeze:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/reports/recording-coverage-admission-real-owner.cjs
```

Requires the existing Mongo replica set at loopback51469, installed native dependencies and fresh Recordings/Topology/Alerts/Reports builds. Uses fresh UUID tenant/database and dynamically allocated loopback TCP ports. Source/dist freshness plus immutable SHA256 guards refuse stale or changing inputs. No PostgreSQL/Redis, browser, deployment, credentials, cleanup or dependency install.

Native RecordingsController→DomainService resolves actual Topology camera/site scope before actual RecordingsService.ingest. The native media-owner enforces the configured synthetic bucket, tenant keys and camera/site association; native RecordingSchema/indexes persist every input. Native StorageService.inspectObjectAvailability is unchanged. Its only substitute is the SDK object transport: exact fixture-owned bucket/keys, real local Mongo object bytes, native metadata reads or declared404/503 transport faults. No summary, availability-method return or product response is fabricated. Bytes are synthetic metadata inputs; decoded playback remains unavailable.

Independent literal O2 oracle: window[0,100000), cameraA intervals[0,40000),[20000,60000),[80000,120000) produce indexed union80000/gap20000, first two positive objects and third missing produce media union60000/gap40000. CameraB[10000,30000) contributes its own20000 union, never an overlapping cross-camera union. Exact-to, later nonoverlap, sibling-site and foreign-tenant controls cannot enter counts or SDK probes. Cold native owner/controller, controlled SDK503 and real token/scope/bucket/tenant-key/site denials retain rows unchanged.

Actual Reports.templateData reads native Recordings TCP, saves the original snapshot/summary and renders HTML. It must admit segment counts separately from indexed/media union metrics, keep index partial and playback unavailable. A later gap-fill through native ingest changes current owner coverage; a new Reports owner/connection with the same relative key must return the exact old frozen facts, interval and HTML. Other unavailable owners/Analytics/history stay explicitly unavailable. Date.now changes only for this report-window fixture; native Date constructors and BSON types remain intact. Storage signing, GCS, decoded playback, Gateway/browser/human IAM and full R06-family acceptance are outside this bounded proof.

Coordinator rebuilt only Recordings after initial freshness inspection found four stale source/dist pairs. Product source was not edited. Failed attempts receive unique immutable receipts; fixtures and prior evidence are retained.

First native receipt recording-coverage-admission-real-owner-2026-10-02T17-09-42.366Z-ad2a4790-0243-480a-8301-8c995fcfd6e5.json retained: native ingest stored8rows, but raw initial Topology siteA/cameraA differed from native Recordings normalizeId lowercasing sitea/cameraa. Cold scoped DB read established the mismatch. Only synthetic canonical identifiers now use lowercase site-a/camera-a (and equivalent control IDs), consistent with native generated UUID casing; literal interval expectations are unchanged. Exact pre-correction driver retained as recording-coverage-admission-real-owner.before-canonical-case.cjs. No product repair or pass is inferred from that setup failure.

Second native receipt recording-coverage-admission-real-owner-2026-10-02T17-11-17.203Z-d28ddc3b-7417-4811-8f04-ccf063140d55.json passed five owner-level oracle groups. Reports admission also executed, but the fixture then accessed an accidentally renamed site-facts property (ReferenceError). Corrected to the actual native siteFacts field; exact before driver and failure receipt remain retained. No owner response or metric oracle changed.

Actual final run PASS seven workflow groups: recording-coverage-admission-real-owner-2026-10-02T17-12-27.535Z-799aaec2-f539-42aa-96fe-6cdaa10366df.json. Literal indexed/media coverage, separate-camera sums, half-open/scope controls, actual SDK503 unknown, native cold denials, Reports admission and exact saved facts/HTML after later native gap-fill passed. No playback/GCS/public-edge/full-family claim. Current runner frozen SHA256e185ff31325998282ccd90ed97a322e9a207f067118052230e37abfafe343023.
