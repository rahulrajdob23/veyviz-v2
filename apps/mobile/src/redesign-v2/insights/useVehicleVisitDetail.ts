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
import { statusForError } from '../state/resourceState';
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
    if (pages.current.identity !== identity) pages.current = { identity, rows: new Map() };
    const historyPages = pages.current.rows;
    const detailResult = await services.api.getLnprVisitDetail(services.session, visitId);
    const cancelled = (): LoaderResult<VehicleVisitDetailModel> => ({
      ok: false, error: { code: 'cancelled', message: insightsT('visit.requestCancelled'), retryable: true },
    });
    if (signal.aborted || pages.current.rows !== historyPages) return cancelled();
    if (!detailResult.ok) {
      if (statusForError(detailResult.error) !== 'error') historyPages.clear();
      return { ok: false, error: detailResult.error };
    }
    const visit = detailResult.data;
    if (visit.id !== visitId) {
      historyPages.clear();
      return { ok: false, error: { code: 'MOBILE_RESOURCE_NOT_FOUND', message: insightsT('visit.couldNotOpen'), retryable: false } };
    }
    const siteId = readString(visit, 'siteId') ?? undefined;
    const historyPage = historyPages.has(1) ? page : 1;

    const [sitesResult, zonesResult, camerasResult, historyResult] = await Promise.all([
      services.api.listSites(services.session),
      services.api.listZones(services.session),
      services.api.getCameras(services.session, siteId),
      services.api.getVehicleHistory(services.session, visitId, { page: historyPage, limit: PAGE_LIMIT }),
    ]);
    if (signal.aborted || pages.current.rows !== historyPages) return cancelled();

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
    if (historyResult.ok) {
      if (historyPage === 1) historyPages.clear();
      historyPages.set(historyPage, projectLnprVisits(historyResult.data, names));
    } else if (statusForError(historyResult.error) !== 'error') {
      historyPages.clear();
    }
    const history = mergeVisitPages(historyPages);

    return {
      ok: true,
      data: {
        ...core,
        ...facts,
        history,
        historyCapped: historyResult.ok
          ? visitPageHasMore(historyResult.meta, historyPage, historyResult.data.length) : historyPage > 1,
        historyUnavailable: !historyResult.ok,
      },
    };
  }, [services, visitId, identity, page]);

  const state = useResource<VehicleVisitDetailModel>(loader, { key: identity });
  const loadMoreHistory = useCallback(() => {
    if (state.refreshing || state.status === 'loading') return;
    if (state.data?.historyUnavailable || (state.data?.historyCapped && !pages.current.rows.has(page))) state.reload();
    else if (state.data?.historyCapped) setCursor({ identity, page: page + 1 });
  }, [state.refreshing, state.status, state.data, state.reload, identity, page]);
  const reload = useCallback(() => {
    if (page !== 1) setCursor({ identity, page: 1 });
    else state.reload();
  }, [page, identity, state.reload]);
  return { ...state, reload, loadMoreHistory };
}
