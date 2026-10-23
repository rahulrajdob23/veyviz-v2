// apps/mobile/src/redesign-v2/insights/useVehicleVisitDetail.ts
//
// Data seam for F6 Vehicle visit detail. Owned here (not in a Navigator,
// out of this task's scope), matching how live/useCameraDetail.ts pairs with
// CameraDetailScreen.tsx. This screen self-fetches by visitId rather than
// taking a pre-hydrated F5 row because it is also a notification deep-link
// target (navigation/linking.ts: `lnpr` -> Insights / VehicleVisitDetail /
// visitId) - a tap from a notification can never assume the list screen ever
// ran in this session.
import { useCallback, useRef, useState } from 'react';
import { insightsT } from './insightsTranslation';
import { mergeVisitPages, visitPageHasMore } from './visitPaging';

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
    // True when the history request itself failed. An empty `history` means one
    // of two opposite things - "this vehicle has been seen once" and "we could
    // not ask" - and the screen has to be able to tell them apart. Same rule and
    // same reason as live/cameraDetailProjection.ts's `unavailable`.
    historyUnavailable: boolean;
  };

export function useVehicleVisitDetail(visitId: string) {
  const services = useServices();
  const identity = JSON.stringify([services.activeWorkspaceId, services.session.tenantId, services.session.principalId, visitId]);
  const pages = useRef({ identity, rows: new Map<number, ProjectedVehicleVisit[]>() });
  const [cursor, setCursor] = useState({ identity, page: 1 });
  const page = cursor.identity === identity ? cursor.page : 1;

  const loader = useCallback(async (signal: AbortSignal): Promise<LoaderResult<VehicleVisitDetailModel>> => {
    const detailResult = await services.api.getLnprVisitDetail(services.session, visitId);
    if (!detailResult.ok) return { ok: false, error: detailResult.error };
    const visit = detailResult.data;
    const siteId = readString(visit, 'siteId') ?? undefined;

    const [sitesResult, zonesResult, camerasResult, historyResult] = await Promise.all([
      services.api.listSites(services.session),
      services.api.listZones(services.session),
      services.api.getCameras(services.session, siteId),
      services.api.getVehicleHistory(services.session, visitId, { page, limit: PAGE_LIMIT }),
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
          message: insightsT('visit.couldNotOpen'),
          retryable: false,
        },
      };
    }
    const facts = projectVehicleVisitDetail(visit);
    // A failed history read used to arrive here as an empty array, and the screen
    // printed "No other visits are recorded for this vehicle yet." over it - the
    // app stating, on the page an owner opens to see where else a plate has been,
    // a fact it does not have. The rows are still kept as [] so the rest of the
    // page renders, and the failure is carried alongside them instead.
    const historyRows = historyResult.ok ? historyResult.data : [];
    if (signal.aborted) return { ok: false, error: { code: 'cancelled', message: insightsT('visit.requestCancelled'), retryable: true } };
    if (pages.current.identity !== identity || (page === 1 && historyResult.ok)) pages.current = { identity, rows: new Map() };
    if (historyResult.ok) pages.current.rows.set(page, projectLnprVisits(historyRows, names));
    const history = mergeVisitPages(pages.current.rows);

    return {
      ok: true,
      data: {
        ...core,
        ...facts,
        history,
        historyCapped: historyResult.ok ? visitPageHasMore(historyResult.meta, page, historyRows.length) : page > 1,
        historyUnavailable: !historyResult.ok,
      },
    };
  }, [services, visitId, identity, page]);

  const state = useResource<VehicleVisitDetailModel>(loader, { key: identity });
  const loadMoreHistory = useCallback(() => {
    if (state.refreshing || state.status === 'loading') return;
    if (state.data?.historyUnavailable) state.reload();
    else if (state.data?.historyCapped) setCursor({ identity, page: page + 1 });
  }, [state.refreshing, state.status, state.data, state.reload, identity, page]);
  const reload = useCallback(() => {
    if (page !== 1) setCursor({ identity, page: 1 });
    else state.reload();
  }, [page, identity, state.reload]);
  return { ...state, reload, loadMoreHistory };
}
