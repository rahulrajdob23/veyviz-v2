# Corrected admission audit after20ef4e1e

The first job failed at the Gateway selector before owner reads. Its immutable Cloud source and retained results remain the original failed evidence. The correction changes the exact Gateway container/pin key to `api-gateway-core`; no generic `api-gateway` workload is assumed. Selection now follows the already-successful `source/resume/cloud-scope-package/read-current-camera-scope.py`: read all Pod metadata, select a Running/nondeleting Pod with one ready exact container. Only names, UID, phase, image and imageID are projected; no Pod environment or secret payload is captured. Unique selection remains mandatory.

Selectors audited:

- `api-gateway-core`: exact established successful scope capsule and actual `root/private/read3/results/runtime-selected.actual.json` deployment/container.
- `alerts-service`: same actual retained runtime receipt. Mongo URI authority prefix ALERTS and DB resolver match `services/alerts/src/config/mongo.module.ts:49`; actual collections `alerts`, `alerts_incident_changes`, `alerts_incident_change_cursors` match owner models. No model registration, migrations or lifecycle hooks.
- `reports-service`: actual retained runtime receipt has reports-service and reports-printer; exact owner container selection excludes the printer.
- `analytics-service`: configured workload in `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml:256,667`. Admission records actual current exact-container metadata and fails closed if absent/nonunique; it does not claim current runtime from configuration alone.
- `recordings-service`: configured workload at the same values file:259,718. Not selected or executed in read-only admission; later effects require independently captured exact image pin. No label alias is assumed.

Compiled Gateway module paths are `/app/dist/common/internal-tcp-client.js` and shared pure `@veyviz/shared/dist/config/secret-env`; Dockerfile CMD is dist/main.js with /app workdir. TLS/host/port resolution uses the existing helper and inherited owner environment. The token is resolved from existing INTERNAL_SERVICE_TOKEN_FILE/INTERNAL_SERVICE_TOKEN, never logged or supplied in packet JSON.

Admission payloads audited against native source:

- `lpr.visit_session`: owner controller and read service require tenant, exact id, allowedCameraIds; known replay camera is explicitly included. Explicit404 alone means absent. Media capability arrays are empty, so no media URL is requested. Read errors remain errors; no replay/write occurs.
- `cameras.registry`: TopologyDomainService.camerasRegistry validates the internal token and returns `{tenantId,items}`. CameraRegistryItem exposes `site`, not siteId; collector resolves either and outputs only owned a1/a2 canonical IDs/agent/zone fields.
- `lpr.visit_sessions`: native owner accepts tenant, siteId, allowedCameraIds, page and limit and returns `{data,meta}`. Collector filters candidate rows to owned synthetic plate/event prefixes before output.
- `live.cameras`: AnalyticsCoreController forwards the command to AnalyticsDomainService.liveCameras, which validates token and calls OperationalTelemetryService.listLiveCameras. Bodyless payload tenant/siteId is correct. No live_state.upsert is reachable in the included admit configuration.
- Health threshold read executes only a tiny Node expression selecting three explicit CAMERA_* names; no application import or environment dump.

Read-only default `source-remaining.REQUIRED.json` is unchanged: phase admit, writesfalse, seedLprfalse, Cloud-clock fixed cut. R08 reads run before Gateway admission; outputs are count/revision/coverage metadata only. No owner RPC snapshot/page certification side effects, business writes, Reports generation, secrets, actor impersonation, callback or grant mutation. No local tests or runtime reads were executed for this correction.
