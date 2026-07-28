// apps/mobile/src/redesign-v2/live/useCameraDetail.ts
//
// Data seam for the C3 Camera detail screen. Owned here (not in a Navigator,
// which is out of this task's scope) so the screen stays self-contained,
// matching how more/RecordingsScreen.tsx calls its own useRecordings.
import { useCallback } from 'react';

import { projectRecordings } from '../more/recordingProjection';
import { PAGE_LIMIT, useResource, type LoaderResult } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { projectCameraDetail, type CameraDetailModel } from './cameraDetailProjection';
import { buildNameMaps, readString } from './records';

export function useCameraDetail(cameraId: string) {
  const services = useServices();

  const loader = useCallback(async (): Promise<LoaderResult<CameraDetailModel>> => {
    // getCameraDetail already resolves "not found" into a proper error
    // (veyvizPorts.ts), so a missing camera surfaces through the normal
    // error path rather than a fabricated empty model.
    const cameraResult = await services.api.getCameraDetail(services.session, cameraId);
    if (!cameraResult.ok) return { ok: false, error: cameraResult.error };
    const camera = cameraResult.data;
    const siteId = readString(camera, 'siteId') ?? undefined;

    const [sitesResult, zonesResult, alertsResult, recordingsResult] = await Promise.all([
      services.api.listSites(services.session),
      services.api.listZones(services.session),
      services.api.getAlerts(services.session, siteId, 1, { cameraId }),
      services.api.getRecordings(services.session, siteId, 1),
    ]);

    const unavailable: string[] = [];
    const sites = sitesResult.ok ? sitesResult.data : (unavailable.push('site names'), []);
    const zones = zonesResult.ok ? zonesResult.data : (unavailable.push('zone names'), []);
    const alerts = alertsResult.ok ? alertsResult.data : (unavailable.push('alerts'), []);
    const recordingRows = recordingsResult.ok
      ? recordingsResult.data
      : (unavailable.push('recordings'), []);

    const names = buildNameMaps({ cameras: [camera], sites, zones });
    const business =
      services.workspaces.find((workspace) => workspace.tenantId === services.activeWorkspaceId)
        ?.displayLabel ?? null;

    // getRecordings has no cameraId filter (siteId and page only), so this
    // camera's recordings are found by filtering the site's page client-side -
    // the same shape of gap Home already hit for names (records.ts header).
    const cameraRows = recordingRows.filter((row) => readString(row, 'cameraId') === cameraId);
    const recordings = projectRecordings(cameraRows);

    const model = projectCameraDetail({
      cameraId,
      camera,
      names,
      business,
      alerts,
      alertsCapped: alerts.length >= PAGE_LIMIT,
      recordings,
      // The site's recordings page - not this camera's own list - is what was
      // capped, so a fuller site page could still hide more of this camera's
      // recordings even though the filtered list on screen looks short.
      recordingsCapped: recordingRows.length >= PAGE_LIMIT,
      unavailable,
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
  }, [services, cameraId]);

  return useResource<CameraDetailModel>(loader);
}
