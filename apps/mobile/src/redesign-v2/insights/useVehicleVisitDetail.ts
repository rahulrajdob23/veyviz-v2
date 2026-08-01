// apps/mobile/src/redesign-v2/insights/useVehicleVisitDetail.ts
//
// Data seam for F6 Vehicle visit detail. Owned here (not in a Navigator,
// out of this task's scope), matching how live/useCameraDetail.ts pairs with
// CameraDetailScreen.tsx. This screen self-fetches by visitId rather than
// taking a pre-hydrated F5 row because it is also a notification deep-link
// target (navigation/linking.ts: `lnpr` -> Insights / VehicleVisitDetail /
// visitId) - a tap from a notification can never assume the list screen ever
// ran in this session.
import { useCallback } from 'react';

import { PAGE_LIMIT, useResource, type LoaderResult } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import {
  projectLnprVisit,
  projectLnprVisits,
  projectVehicleVisitDetail,
  type ProjectedVehicleVisit,
  type VehicleVisitDetailFacts,
} from './lnprProjection';
import { buildNameMaps, readString } from '../state/records';

export type VehicleVisitDetailModel = ProjectedVehicleVisit &
  VehicleVisitDetailFacts & {
    history: ProjectedVehicleVisit[];
    // A capped history page is never a total - the screen shows its own
    // "more not loaded" banner rather than implying this is every visit.
    historyCapped: boolean;
  };

export function useVehicleVisitDetail(visitId: string) {
  const services = useServices();

  const loader = useCallback(async (): Promise<LoaderResult<VehicleVisitDetailModel>> => {
    const detailResult = await services.api.getLnprVisitDetail(services.session, visitId);
    if (!detailResult.ok) return { ok: false, error: detailResult.error };
    const visit = detailResult.data;
    const siteId = readString(visit, 'siteId') ?? undefined;

    const [sitesResult, zonesResult, camerasResult, historyResult] = await Promise.all([
      services.api.listSites(services.session),
      services.api.listZones(services.session),
      services.api.getCameras(services.session, siteId),
      services.api.getVehicleHistory(services.session, visitId),
    ]);

    const sites = sitesResult.ok ? sitesResult.data : [];
    const zones = zonesResult.ok ? zonesResult.data : [];
    const cameras = camerasResult.ok ? camerasResult.data : [];
    const names = buildNameMaps({ cameras, sites, zones });

    // getLnprVisitDetail already resolves "not found" into a proper error
    // (veyvizPorts.ts), so a genuinely missing visit surfaces through the
    // normal error path. This guards the separate case of a payload that
    // came back ok but without even an id - dropped rather than opened with
    // no honest identity, matching lnprProjection.ts's own rule for a row.
    const core = projectLnprVisit(visit, names);
    if (!core) {
      return {
        ok: false,
        error: {
          code: 'invalid_visit',
          message: 'This vehicle visit could not be opened.',
          retryable: false,
        },
      };
    }
    const facts = projectVehicleVisitDetail(visit);
    const historyRows = historyResult.ok ? historyResult.data : [];
    const history = projectLnprVisits(historyRows, names);

    return {
      ok: true,
      data: { ...core, ...facts, history, historyCapped: historyRows.length >= PAGE_LIMIT },
    };
  }, [services, visitId]);

  return useResource<VehicleVisitDetailModel>(loader);
}
