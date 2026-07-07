# Enterprise Report Template

This directory stores the committed source-of-truth HTML template for the enterprise reporting surface.

Template file:
- `veyviz_enterprise_report_template.html`

Expected renderer inputs:
- `meta.siteName`, `meta.siteLocation`, `meta.preparedFor`
- `meta.reportId`, `meta.generatedAt`, `meta.window`, `meta.classification`
- `summary.status`, `summary.text`
- `dataQuality.label`, `dataQuality.description`, `dataQuality.coveragePct`, `dataQuality.tone`
- `kpis.totalEntries`, `kpis.totalOccupancy`, `kpis.peakOccupancy`, `kpis.cameraHealth`, `kpis.cameraTotal`, `kpis.cameraOffline`, `kpis.floorsMonitored`, `kpis.activeZones`
- `alerts.total`, `alerts.byCategory`, `alerts.byType`, `alerts.byZone`, `alerts.byFloor`
- `analytics.footfall`, `analytics.hourlyFootfall`, `analytics.occupancyCurve`, `analytics.perimeters`
- `analytics.hotColdZones`, `analytics.anomalies`, `analytics.offlineCameras`, `analytics.systemUptimePct`
- `topRisks`, `recommendedActions`, `topEntryLocation`, `topAlertCategory`

Rendering rules:
- Hide empty charts instead of rendering placeholder chrome.
- Suppress zero-only detail rows and zero-only leaderboards.
- Prefer human-readable labels over internal IDs wherever possible.
- Keep methodology and caveats visible so print/PDF output stays trustworthy.
