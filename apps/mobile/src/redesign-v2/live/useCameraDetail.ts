// apps/mobile/src/redesign-v2/live/useCameraDetail.ts
//
// Data seam for the C3 Camera detail screen. Owned here (not in a Navigator,
// which is out of this task's scope) so the screen stays self-contained,
// matching how more/RecordingsScreen.tsx calls its own useRecordings.
import { useCallback } from 'react';

import { projectRecordings } from '../more/recordingProjection';
import { PAGE_LIMIT, useResource, type LoaderResult } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import {
  projectCameraDetail,
  recordingResourceId,
  type CameraDetailModel,
} from './cameraDetailProjection';
import { projectLiveCameras } from './liveProjection';
import { buildNameMaps, readString, type CameraHealth } from '../state/records';

export function useCameraDetail(
  cameraId: string,
  // What the Live tree already showed for this camera, from the other endpoint.
  // The detail row often carries no status of its own, and without this the
  // screen answered "Status not reported" about a camera the owner had just
  // watched being called online one tap earlier. A primitive, so a re-render
  // with the same health does not refetch; a deep link that meets its live row
  // late does.
  liveHealth?: CameraHealth | null,
) {
  const services = useServices();

  const loader = useCallback(async (): Promise<LoaderResult<CameraDetailModel>> => {
    // getCameraDetail already resolves "not found" into a proper error
    // (veyvizPorts.ts), so a missing camera surfaces through the normal
    // error path rather than a fabricated empty model.
    const cameraResult = await services.api.getCameraDetail(services.session, cameraId);
    if (!cameraResult.ok) return { ok: false, error: cameraResult.error };
    const camera = cameraResult.data;
    const siteId = readString(camera, 'siteId') ?? undefined;
    const canonicalCameraId = recordingResourceId(camera, cameraId);

    const [sitesResult, zonesResult, alertsResult, recordingsResult, liveResult] = await Promise.all([
      services.api.listSites(services.session),
      services.api.listZones(services.session),
      services.api.getAlerts(services.session, siteId, 1, { cameraId }),
      services.api.getRecordings(services.session, siteId, 1, canonicalCameraId),
      siteId ? services.api.getLiveGroups(services.session, { siteId }) : Promise.resolve(null),
    ]);

    const unavailable: string[] = [];
    const sites = sitesResult.ok ? sitesResult.data : (unavailable.push('site names'), []);
    const zones = zonesResult.ok ? zonesResult.data : (unavailable.push('zone names'), []);
    const alerts = alertsResult.ok ? alertsResult.data : (unavailable.push('alerts'), []);
    const recordingRows = recordingsResult.ok
      ? recordingsResult.data
      : (unavailable.push('recordings'), []);
    if (liveResult && !liveResult.ok) unavailable.push('camera status');

    const names = buildNameMaps({ cameras: [camera], sites, zones });
    const business =
      services.workspaces.find((workspace) => workspace.tenantId === services.activeWorkspaceId)
        ?.displayLabel ?? null;

    // The server now filters by camera, so the page that arrives is this camera's.
    // It used to be the whole site's first fifty, sieved here - which quietly hid
    // any recording of this camera that fell past row fifty of the site.
    const recordings = projectRecordings(recordingRows);
    const liveRows = liveResult?.ok ? projectLiveCameras(liveResult.data, names) : [];
    const registryId = readString(camera, 'id');
    const liveRow = registryId
      ? liveRows.find((row) => row.resourceId === registryId)
      : liveRows.find((row) => row.cameraId === cameraId);

    const model = projectCameraDetail({
      cameraId,
      camera,
      names,
      business,
      alerts,
      alertsCapped: alerts.length >= PAGE_LIMIT,
      recordings,
      // A full page is this camera's own page now, so "more not shown" means
      // exactly that rather than a site page that may have crowded this camera out.
      recordingsCapped: recordingRows.length >= PAGE_LIMIT,
      unavailable,
      // A completed lookup with no matching row/health is an explicit unknown.
      // A failed lookup is also unknown and marked unavailable above. Neither
      // may reuse a prior Live-tab observation as though it were current.
      liveHealth: liveResult ? (liveResult.ok ? liveRow?.health ?? null : null) : liveHealth,
    });

    return {
      ok: true,
      data: model,
      truncation:
        model.alertsCapped || model.recordingsCapped
          ? {
              shown: model.alertsCapped ? model.alerts.length : model.recordings.length,
              capped: true,
            }
          : undefined,
    };
  }, [services, cameraId, liveHealth]);

  return useResource<CameraDetailModel>(loader);
}
