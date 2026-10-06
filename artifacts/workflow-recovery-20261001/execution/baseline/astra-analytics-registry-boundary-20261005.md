# Actual Astra MEDIUM: Analytics camera permission boundary

Observed genuine metadata and camera-analytics requests returned HTTP 200, but Analytics displayed no camera row. Analytics gates useCameras on camera.streams.read; that hook requests /api/live/cameras, correctly protected by stream permission. Separate /api/cameras and /api/cameras/registry contracts require camera.registry.read.

This is a data-source coupling bug. Analytics directory/selector/history navigation needs metadata, not Live access. Reuse the existing inventory hook without requiring optional Live enrichment, gate on registry permission, preserve site/agent/identity filtering, and leave Live/Recordings consumers intact. Do not add stream authority to the test roles to make the case pass. Registry streamStatus is hardcoded down, so metadata-only UI must not claim observed offline health.

Require a focused registry-read/no-stream-access camera/history test and denied-registry metadata test, then narrowly build Web and perform genuine connected main/cold. The frozen f9 failure remains a failure. Existing authentication may be reused only through a demonstrated native refresh/session contract; idle lifetime alone does not establish upstream JWT validity.
