'use client';

import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Loader2, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { Route } from 'next';
import {
  useCameras,
  useInventoryCameras,
  useZonesRegistry,
  useAgents,
  useSites,
} from '@/hooks/use-mock-data';
import { TimeRangePicker, type TimeRangeValue } from '@/components/atoms/time-range-picker';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CopyButton } from '@/components/CopyButton';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { Link } from '@/i18n/navigation';
import { toast } from '@/hooks/use-toast';
import { normalizeId } from '@/lib/normalize-id';
import { catalogMedia, catalogSegment, catalogSource, type CatalogSegment } from '@/components/recordings/catalog';
import { type RecordingSegment, type CameraStatus } from '@veyviz/shared';
import { AccessDeniedState } from '@/components/access-denied-state';
import {
  FORENSICS_SEARCH_ACCESS,
  ALERTS_NAV_ACCESS,
  LIVE_NAV_ACCESS,
  RECORDING_DELETE_ACCESS,
  RECORDING_EXPORT_ACCESS,
  RECORDINGS_NAV_ACCESS,
  hasAccess,
  isForbiddenErrorMessage,
} from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { buildRecordingDetailQueryString, buildRecordingPageQueryString, readRecordingDeepLink } from '@/lib/recordings-query';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { RecordingBrowser } from '@/components/recordings/recording-browser';
import { RecordingFilePlayback, type RecordingFileFilters } from '@/components/recordings/recording-file-playback';
import { RecordingTimeline } from '@/components/recordings/recording-timeline';
import { RecordingWindowCoverage } from '@/components/recordings/recording-window-coverage';
import { HistoricalRecordingPlayer } from '@/components/recordings/historical-recording-player';
import { RecordingExport } from '@/components/recordings/recording-export';
import { useRecordingWorkspaceData } from '@/components/recordings/use-recording-workspace-data';
import { buildAlertsCameraMetadataMap } from '@/lib/alerts-camera-scope';

type FilterCameraMeta = {
  id: string;
  segmentCameraId: string;
  alias?: string;
  name: string;
  siteId: string;
  siteName: string;
  status: CameraStatus;
  floorId?: string;
  floorName?: string;
  zoneId?: string;
  zoneName?: string;
  isFallback?: boolean;
};

function recordingCameraLookup(cameras: FilterCameraMeta[]) {
  return buildAlertsCameraMetadataMap(cameras.map(camera => ({ cameraId: camera.segmentCameraId, alias: camera.alias, camera })));
}

type RecordingFilterState = {
  site: string;
  cameraKey: string;
  cameraId: string;
  floorId: string;
  zoneId: string;
  label: string;
  kind: 'all' | 'unknown' | 'event_clip';
  range: TimeRangeValue;
};

const RECORDING_FILTER_DEFAULT: RecordingFilterState = {
  site: 'All Sites',
  cameraKey: 'all',
  cameraId: 'all',
  floorId: 'all',
  zoneId: 'all',
  label: '',
  kind: 'all',
  range: { from: null, to: null },
};

function useRecordingFilters(cameras: FilterCameraMeta[]) {
  const { siteId } = useGlobalSiteScope();
  const site = siteId === 'all' ? 'All Sites' : siteId;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = searchParams?.toString() ?? '';
  const filters = useMemo<RecordingFilterState>(() => {
    const link = readRecordingDeepLink(new URLSearchParams(query));
    const lookup = recordingCameraLookup(cameras);
    const camera = (lookup.get(link.cameraId ?? '') ?? lookup.get(normalizeId(link.cameraId)))?.camera;
    return {
      ...RECORDING_FILTER_DEFAULT,
      site,
      cameraId: camera?.segmentCameraId ?? link.cameraId ?? 'all',
      cameraKey: camera?.id ?? link.cameraId ?? 'all',
      floorId: link.floorId ? normalizeId(link.floorId) : 'all',
      zoneId: link.zoneId ? normalizeId(link.zoneId) : 'all',
      label: link.label ?? '',
      kind: link.kind,
      range: {
        from: link.from === undefined ? null : new Date(link.from),
        to: link.to === undefined ? null : new Date(link.to),
      },
    };
  }, [cameras, query, site]);

  const replaceFilters = useCallback((next: RecordingFilterState) => {
    const search = buildRecordingPageQueryString({
      ...readRecordingDeepLink(new URLSearchParams(query)),
      recordingId: undefined,
      siteId,
      cameraId: next.cameraId,
      floorId: next.floorId,
      zoneId: next.zoneId,
      label: next.label,
      kind: next.kind,
      from: next.range.from?.getTime(),
      to: next.range.to?.getTime(),
    }, query);
    router.replace(`${pathname}${search}${window.location.hash}` as Route, { scroll: false });
  }, [pathname, query, router, siteId]);

  const updateFilters = useCallback(
    (patch: Partial<RecordingFilterState>) => {
      const prev = filters;
      const next: RecordingFilterState = { ...prev, ...patch };
      if (patch.cameraKey !== undefined) {
        if (patch.cameraKey === 'all') {
          next.cameraKey = 'all';
          next.cameraId = 'all';
        } else {
          const cameraMeta = cameras.find((camera) => camera.id === patch.cameraKey);
          if (cameraMeta) {
            next.cameraKey = patch.cameraKey;
            next.cameraId = cameraMeta.segmentCameraId;
            next.floorId = cameraMeta.floorId ?? 'all';
            next.zoneId = cameraMeta.zoneId ?? 'all';
          }
        }
      }
      if (patch.cameraId !== undefined) {
        next.cameraId = patch.cameraId === 'all' ? 'all' : normalizeId(patch.cameraId);
        if (patch.cameraId === 'all') {
          next.cameraKey = 'all';
        }
      }
      if (patch.floorId !== undefined) {
        const floorValue = patch.floorId;
        const floorChanged = floorValue !== prev.floorId;
        next.floorId = floorValue;
        if (patch.zoneId === undefined && floorChanged) {
          next.zoneId = 'all';
        }
      }
      if (patch.zoneId !== undefined) {
        next.zoneId = patch.zoneId === 'all' ? 'all' : normalizeId(patch.zoneId);
      }
      replaceFilters(next);
    },
    [cameras, filters, replaceFilters],
  );

  const reset = useCallback(() => {
    replaceFilters({ ...RECORDING_FILTER_DEFAULT, site });
  }, [replaceFilters, site]);

  const filteredCameras = useMemo(() => {
    return cameras.filter((camera) => {
      if (site !== 'All Sites' && camera.siteId !== site) {
        return false;
      }
      if (filters.floorId !== 'all' && camera.floorId !== filters.floorId) {
        return false;
      }
      if (filters.zoneId !== 'all' && camera.zoneId !== filters.zoneId) {
        return false;
      }
      return true;
    });
  }, [cameras, filters.floorId, site, filters.zoneId]);

  return {
    filters: { ...filters, site },
    updateFilters,
    reset,
    filteredCameras,
  };
}

function groupSegments(segments: RecordingSegment[]) {
  return segments.reduce<Record<string, RecordingSegment[]>>((acc, segment) => {
    if (!acc[segment.cameraId]) {
      acc[segment.cameraId] = [];
    }
    acc[segment.cameraId].push(segment);
    return acc;
  }, {});
}

type TimelineItem =
  | { type: 'header'; label: string; subtype: 'site' | 'floor' | 'zone'; id: string }
  | { type: 'row'; camera: FilterCameraMeta; segments: RecordingSegment[]; id: string };

function useTimelineData(
  cameras: FilterCameraMeta[],
  segments: RecordingSegment[],
  filters: ReturnType<typeof useRecordingFilters>['filters'],
): TimelineItem[] {
  const locale = useLocale();
  const grouped = useMemo(() => groupSegments(segments), [segments]);

  const rangeFrom = filters.range.from ? new Date(filters.range.from).getTime() : null;
  const rangeTo = filters.range.to ? new Date(filters.range.to).getTime() : null;

  const filteredCameras = useMemo(() => {
    return cameras
      .filter((camera) => {
        if (filters.site !== 'All Sites' && camera.siteId !== filters.site) {
          return false;
        }
        if (filters.cameraId !== 'all' && camera.segmentCameraId !== filters.cameraId) {
          return false;
        }
        if (filters.floorId !== 'all' && camera.floorId !== filters.floorId) return false;
        if (filters.zoneId !== 'all' && camera.zoneId !== filters.zoneId) return false;
        return true;
      })
      .sort((a, b) => {
        // 1. Site
        const siteA = a.siteId || 'unassigned';
        const siteB = b.siteId || 'unassigned';
        const diffSite = siteA.localeCompare(siteB);
        if (diffSite !== 0) return diffSite;

        // 2. Floor
        const floorA = a.floorId || '';
        const floorB = b.floorId || '';
        const diffFloor = floorA.localeCompare(floorB);
        if (diffFloor !== 0) return diffFloor;

        // 3. Zone
        const zoneA = a.zoneId || '';
        const zoneB = b.zoneId || '';
        const diffZone = zoneA.localeCompare(zoneB);
        if (diffZone !== 0) return diffZone;

        // 4. Name
        return a.name.localeCompare(b.name);
      });
  }, [cameras, filters.cameraId, filters.site, filters.floorId, filters.zoneId]);

  return useMemo(() => {
    const items: TimelineItem[] = [];
    const canonicalLineage = (segment: RecordingSegment, camera: FilterCameraMeta) => {
      const catalog = (segment as CatalogSegment).catalog;
      return Boolean(catalog && catalog.cameraId === camera.segmentCameraId && catalog.siteId && normalizeId(catalog.siteId) === camera.siteId && camera.siteId !== 'unassigned');
    };
    const matchesFilters = (segment: RecordingSegment, camera: FilterCameraMeta) => {
      const start = new Date(segment.start).getTime();
      const end = new Date(segment.end).getTime();
      if (rangeFrom !== null && end < rangeFrom) {
        return false;
      }
      if (rangeTo !== null && start > rangeTo) {
        return false;
      }
      if (filters.label && filters.label.length > 0) {
        if (!segment.label?.toLowerCase().includes(filters.label.toLowerCase())) {
          return false;
        }
      }
      if (filters.floorId !== 'all') {
        if (normalizeId(segment.floorId || (canonicalLineage(segment, camera) ? camera.floorId : undefined)) !== filters.floorId) {
          return false;
        }
      }
      if (filters.zoneId !== 'all') {
        if (normalizeId(segment.zoneId || (canonicalLineage(segment, camera) ? camera.zoneId : undefined)) !== filters.zoneId) {
          return false;
        }
      }
      return true;
    };

    let lastSite = '';
    let lastFloor = '';
    let lastZone = '';

    filteredCameras.forEach((camera) => {
      const sourceSegments = grouped[camera.segmentCameraId] ?? [];
      const cameraSegments = sourceSegments
        .filter((segment) => {
          if (camera.floorId && normalizeId(segment.floorId || (canonicalLineage(segment, camera) ? camera.floorId : undefined)) !== camera.floorId) {
            return false;
          }
          if (camera.zoneId && normalizeId(segment.zoneId || (canonicalLineage(segment, camera) ? camera.zoneId : undefined)) !== camera.zoneId) {
            return false;
          }
          return true;
        })
        .filter(segment => matchesFilters(segment, camera));

      // Every camera that passes the filters gets a row, even with no segments in the window —
      // it renders as "No recordings". A camera silently missing from the list would read as a
      // camera that does not exist rather than one with nothing recorded in the chosen period.

      // Determine hierarchy change
      const site = camera.siteId || 'Unassigned';
      const floor = camera.floorId || '';
      const zone = camera.zoneId || '';

      if (site !== lastSite) {
        items.push({
          type: 'header',
          subtype: 'site',
          label: camera.siteName,
          id: `site-${site}`,
        });
        lastSite = site;
        lastFloor = ''; // Reset deeper levels
        lastZone = '';
      }

      if (floor !== lastFloor) {
        // Only show floor header if floor exists
        if (floor) {
          items.push({
            type: 'header',
            subtype: 'floor',
            label: displayResourceName(camera.floorName, 'floor', locale),
            id: `site-${site}-floor-${floor}`,
          });
        }
        lastFloor = floor;
        lastZone = '';
      }

      if (zone !== lastZone) {
        // Only show zone if zone exists
        if (zone) {
          items.push({
            type: 'header',
            subtype: 'zone',
            label: displayResourceName(camera.zoneName, 'zone', locale),
            id: `site-${site}-floor-${floor || 'null'}-zone-${zone}`,
          });
        }
        lastZone = zone;
      }

      items.push({
        type: 'row',
        camera,
        segments: cameraSegments,
        id: `cam-${camera.id}`,
      });
    });

    return items;
  }, [
    filteredCameras,
    grouped,
    filters.label,
    filters.floorId,
    filters.zoneId,
    rangeFrom,
    rangeTo,
    locale,
  ]);
}

export default function RecordingsPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const query = searchParams?.toString() ?? '';
  const authScope = useAuthenticatedScope();
  const { siteId, requestSiteId, hasExplicitSite, setSiteId } = useGlobalSiteScope();
  const linkedRecordingId = searchParams?.get('recordingId')?.trim();
  const linkedOwner = searchParams?.get('sourceOwner') === 'alerts' ? 'alerts' : 'recordings';
  const t = useTranslations('recordings.page');
  const locale = useLocale();
  const { access } = useEffectiveAccess();
  const menuConfig = useMenuConfig();
  const canSendToForensics =
    menuConfig.topLevel.forensics &&
    menuConfig.forensicsFeatures.search &&
    hasAccess(access, FORENSICS_SEARCH_ACCESS);
  const { cameras: liveCameras } = useCameras();
  const { cameras: inventoryCameras } = useInventoryCameras();
  const { zones } = useZonesRegistry();
  const { agents } = useAgents();
  const { sites } = useSites();
  useEffect(() => {
    if (hasExplicitSite) return;
    const cameraId = searchParams?.get('cameraId');
    const camera = inventoryCameras.find((entry) => entry.id === cameraId || entry.cameraId === cameraId);
    if (camera?.site && camera.site !== siteId) setSiteId(camera.site);
  }, [hasExplicitSite, inventoryCameras, searchParams, setSiteId, siteId]);

  const agentMap = useMemo(() => {
    return new Map(agents.map((a) => [a.id, displayResourceName(a.name, 'floor', locale)]));
  }, [agents, locale]);

  const zoneMap = useMemo(() => {
    const map = new Map<string, string>();
    zones.forEach((z) => {
      if (z.id) {
        // Map both raw and normalized ID to name for maximum hit rate
        map.set(z.id, displayResourceName(z.name, 'zone', locale));
        const normalized = normalizeId(z.id);
        if (normalized) map.set(normalized, displayResourceName(z.name, 'zone', locale));
      }
    });
    return map;
  }, [zones, locale]);

  const filterCameras = useMemo<FilterCameraMeta[]>(() => {
    const entries = new Map<string, FilterCameraMeta>();

    const registerCamera = (camera: {
      cameraId?: string;
      id?: string;
      name?: string;
      site?: string;
      agentId?: string;
      floorLabel?: string;
      zoneId?: string;
      zoneLabel?: string;
      status?: CameraStatus;
      streamStatus?: 'up' | 'down';
    }) => {
      const segmentCameraId = camera.id?.trim() || camera.cameraId?.trim();
      if (!segmentCameraId) {
        return;
      }

      const optionKey =
        camera.id ??
        `${camera.agentId ?? 'cam'}-${camera.cameraId ?? segmentCameraId}-${entries.size}`;

      const floorIdRaw = camera.agentId;
      const normalizedFloorId = floorIdRaw ? normalizeId(floorIdRaw) : undefined;
      const zoneIdRaw = camera.zoneId;
      const normalizedZoneId = zoneIdRaw ? normalizeId(zoneIdRaw) : undefined;

      const status: CameraStatus =
        camera.status ??
        (camera.streamStatus ? (camera.streamStatus === 'up' ? 'online' : 'offline') : 'online');

      const siteIdRaw = camera.site || 'unassigned';
      const siteId = normalizeId(siteIdRaw) || siteIdRaw.toLowerCase();
      const siteName = displayResourceName(sites.find(site => site.id === siteIdRaw)?.name, 'site', locale);
      const floorName = displayResourceName(
        camera.floorLabel || (normalizedFloorId ? agentMap.get(normalizedFloorId) : undefined), 'floor', locale);
      const zoneName = displayResourceName(
        camera.zoneLabel || (normalizedZoneId ? zoneMap.get(normalizedZoneId) : undefined), 'zone', locale);

      entries.set(optionKey, {
        id: optionKey,
        segmentCameraId,
        alias: camera.cameraId?.trim(),
        name: displayResourceName(camera.name, 'camera', locale),
        siteId,
        siteName,
        status,
        floorId: normalizedFloorId,
        floorName,
        zoneId: normalizedZoneId,
        zoneName,
        isFallback: false,
      });
    };

    if (inventoryCameras.length > 0) {
      inventoryCameras.forEach((camera) =>
        registerCamera({
          cameraId: camera.cameraId,
          id: camera.id,
          name: camera.name,
          site: camera.site,
          agentId: camera.agentId,
          floorLabel: camera.floorLabel,
          zoneId: camera.zoneId,
          zoneLabel: camera.zoneLabel,
          streamStatus: camera.streamStatus,
        }),
      );
    } else {
      liveCameras.forEach((camera) => registerCamera(camera));
    }

    return Array.from(entries.values());
  }, [inventoryCameras, liveCameras, agentMap, zoneMap, sites, locale]);

  const recordingFilters = useRecordingFilters(filterCameras);
  const cameraLookup = useMemo(() => recordingCameraLookup(filterCameras), [filterCameras]);
  const { segments, loading, error, refetch, page, ownerTotals, occurrenceCount, hasNextPage, setPage } = useRecordingWorkspaceData({
    siteId: recordingFilters.filters.site === 'All Sites' ? undefined : recordingFilters.filters.site,
    cameraId: recordingFilters.filters.cameraId,
    floorId: recordingFilters.filters.floorId,
    zoneId: recordingFilters.filters.zoneId,
    ...(recordingFilters.filters.kind !== 'all' ? { kind: recordingFilters.filters.kind } : {}),
    from: recordingFilters.filters.range.from
      ? new Date(recordingFilters.filters.range.from).getTime()
      : undefined,
    to: recordingFilters.filters.range.to
      ? new Date(recordingFilters.filters.range.to).getTime()
      : undefined,
  });
  const scopedSegments = useMemo(() => segments.flatMap(segment => {
    const camera = (cameraLookup.get(segment.cameraId) ?? cameraLookup.get(normalizeId(segment.cameraId)))?.camera;
    const segmentSite = 'siteId' in segment && typeof segment.siteId === 'string' ? normalizeId(segment.siteId) : '';
    if (!camera || (segmentSite && segmentSite !== camera.siteId)) return [];
    return [{ ...segment, cameraId: camera.segmentCameraId }];
  }), [segments, cameraLookup]);
  const timelineItems = useTimelineData(filterCameras, scopedSegments, recordingFilters.filters);

  const floorOptions = useMemo(() => {
    const entries = new Map<string, string>();
    filterCameras.filter((camera) => recordingFilters.filters.site === 'All Sites' || camera.siteId === recordingFilters.filters.site).forEach((camera) => {
      if (camera.floorId) {
        entries.set(camera.floorId, displayResourceName(camera.floorName, 'floor', locale));
      }
    });
    return Array.from(entries.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [filterCameras, recordingFilters.filters.site, locale]);

  const zoneOptions = useMemo(
    () =>
      filterCameras.filter((camera) => recordingFilters.filters.site === 'All Sites' || camera.siteId === recordingFilters.filters.site)
        .reduce<Array<{ id: string; name: string; floorId?: string }>>((acc, camera) => {
          if (camera.zoneId && !acc.some((entry) => entry.id === camera.zoneId)) {
            acc.push({
              id: camera.zoneId,
              name: displayResourceName(camera.zoneName, 'zone', locale),
              floorId: camera.floorId,
            });
          }
          return acc;
        }, [])
        .sort((a, b) => a.name.localeCompare(b.name)),
    [filterCameras, recordingFilters.filters.site, locale],
  );

  const zoneOptionsForFloor = useMemo(() => {
    if (recordingFilters.filters.floorId === 'all') {
      return zoneOptions;
    }
    return zoneOptions.filter((zone) => zone.floorId === recordingFilters.filters.floorId);
  }, [recordingFilters.filters.floorId, zoneOptions]);

  const [activeSelection, setActiveSelection] = useState<{ segment: RecordingSegment; scope: string; site: string } | null>(null);
  const continuedFile = useRef<{ scope: string; site: string; owner: string; id: string } | null>(null);
  const activeSegment = activeSelection?.scope === authScope && activeSelection.site === siteId ? activeSelection.segment : null;
  const displayedSegment = useMemo(() => {
    if (!activeSegment) return null;
    const camera = (cameraLookup.get(activeSegment.cameraId) ?? cameraLookup.get(normalizeId(activeSegment.cameraId)))?.camera;
    return { ...activeSegment,
      cameraName: activeSegment.cameraName ?? camera?.name,
      floorName: activeSegment.floorName ?? agentMap.get(normalizeId(activeSegment.floorId)),
      zoneName: activeSegment.zoneName ?? zoneMap.get(normalizeId(activeSegment.zoneId)),
    };
  }, [activeSegment, cameraLookup, agentMap, zoneMap]);
  const liveDestination = useMemo(() => {
    if (!activeSegment || !menuConfig.topLevel.live || !hasAccess(access, LIVE_NAV_ACCESS)) return null;
    const camera = liveCameras.find(item => item.id === activeSegment.cameraId);
    if (!camera || camera.status !== 'online' || camera.readinessStatus === 'unavailable'
      || !Object.values(camera.streamCapabilities ?? {}).some(capability => capability?.browserPlayable === true && capability.ready !== false && capability.preferredPlayback !== 'unavailable')) return null;
    const ownedSite = (activeSegment as CatalogSegment).siteId;
    if (ownedSite && normalizeId(ownedSite) !== normalizeId(camera.site)) return null;
    return `/${locale}/live?${new URLSearchParams({ cameraId: camera.id, siteId: camera.site || siteId })}`;
  }, [activeSegment, liveCameras, menuConfig.topLevel.live, access, locale, siteId]);
  const openLive = useCallback(() => {
    if (!liveDestination) return;
    // Commit media teardown before the existing Live route can mount its own lifecycle.
    // The current history entry retains the recording/window, so Back is passive.
    flushSync(() => setActiveSelection(null));
    router.push(liveDestination as Route, { scroll: false });
  }, [liveDestination, router]);
  const recordingTrigger = useRef<HTMLElement | null>(null);
  const openRecording = useCallback((segment: RecordingSegment) => {
    continuedFile.current = null;
    if (!activeSegment && document.activeElement instanceof HTMLElement) recordingTrigger.current = document.activeElement;
    setActiveSelection(null);
    const listQuery = buildRecordingPageQueryString({
      ...readRecordingDeepLink(new URLSearchParams(query)), siteId,
    }, query);
    const source = catalogSource(segment);
    router.push(`${pathname}${buildRecordingDetailQueryString(listQuery, source.id, source.owner)}${window.location.hash}` as Route, { scroll: false });
  }, [activeSegment, pathname, query, router, siteId]);
  const continueRecording = useCallback((segment: RecordingSegment) => {
    const source = catalogSource(segment);
    if (!authScope || !activeSegment || segment.cameraId !== activeSegment.cameraId ||
        ((segment as CatalogSegment).siteId && (segment as CatalogSegment).siteId !== siteId) ||
        !hasAccess(access, source.owner === 'alerts' ? ALERTS_NAV_ACCESS : RECORDINGS_NAV_ACCESS) ||
        !(segment as CatalogSegment).catalog?.media.playback) return false;
    continuedFile.current = { scope: authScope, site: siteId, owner: source.owner, id: source.id };
    setActiveSelection({ scope: authScope, site: siteId, segment });
    router.replace(`${pathname}${buildRecordingDetailQueryString(query, source.id, source.owner)}${window.location.hash}` as Route, { scroll: false });
    return true;
  }, [authScope, activeSegment, siteId, access, pathname, query, router]);
  const closeRecording = useCallback(() => {
    continuedFile.current = null;
    router.replace(`${pathname}${buildRecordingDetailQueryString(query)}${window.location.hash}` as Route, { scroll: false });
    setActiveSelection(null);
    const trigger = recordingTrigger.current;
    window.setTimeout(() => { if (trigger?.isConnected) trigger.focus(); }, 0);
  }, [pathname, query, router]);
  useEffect(() => setActiveSelection(null), [siteId, authScope]);
  const [linkedRecordingError, setLinkedRecordingError] = useState<string | null>(null);
  const [linkedRecordingLoading, setLinkedRecordingLoading] = useState(false);
  const [linkedRecordingAttempt, setLinkedRecordingAttempt] = useState(0);
  const linkedInventoryRef = useRef(inventoryCameras);
  linkedInventoryRef.current = inventoryCameras;
  useEffect(() => {
    const continued = continuedFile.current;
    const isContinuation = continued?.scope === authScope && continued.site === siteId && continued.owner === linkedOwner && continued.id === linkedRecordingId;
    if (!isContinuation) { continuedFile.current = null; setActiveSelection(null); }
    setLinkedRecordingError(null);
    setLinkedRecordingLoading(false);
    if (!linkedRecordingId || !authScope) return;
    const controller = new AbortController();
    setLinkedRecordingLoading(true);
    void authenticatedFetch(authScope, `/web-api/recording-catalog/${linkedOwner}/${encodeURIComponent(linkedRecordingId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(
            response.status === 403 || response.status === 404
              ? 'The linked recording is unavailable or you do not have access.'
              : 'The linked recording could not be loaded. Try again.',
          );
        }
        const { item } = await response.json();
        const data = catalogSegment(item);
        if (data.catalog?.sourceOwner !== linkedOwner || data.catalog.sourceId !== linkedRecordingId) throw new Error('The linked source does not match the request.');
        if (!controller.signal.aborted) {
          const ownedSiteId = data.siteId ?? linkedInventoryRef.current.find((camera) => camera.id === data.cameraId || camera.cameraId === data.cameraId)?.site;
          if (hasExplicitSite && requestSiteId && ownedSiteId !== requestSiteId) {
            throw new Error('The linked recording belongs to a different site.');
          }
          if (!hasExplicitSite && ownedSiteId && ownedSiteId !== siteId) setSiteId(ownedSiteId);
          setActiveSelection({ scope: authScope, site: ownedSiteId || siteId, segment: data });
        }
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) { continuedFile.current = null; setActiveSelection(null); setLinkedRecordingError(error.message); }
      })
      .finally(() => {
        if (!controller.signal.aborted) { continuedFile.current = null; setLinkedRecordingLoading(false); }
      });
    return () => controller.abort();
  }, [linkedRecordingId, linkedOwner, linkedRecordingAttempt, hasExplicitSite, requestSiteId, setSiteId, siteId, authScope]);
  const activeForensicsHref = useMemo(
    () => resolveForensicsHref(activeSegment, filterCameras),
    [activeSegment, filterCameras],
  );
  if (isForbiddenErrorMessage(error)) {
    return (
      <MenuRouteGate menuId="recordings">
        <AccessDeniedState title={t('accessDenied.title')} message={t('accessDenied.message')} />
      </MenuRouteGate>
    );
  }

  return (
    <MenuRouteGate menuId="recordings">
      <div className="flex h-full flex-col [&_button]:min-h-11 [&_input]:min-h-11">
        <header className="border-border/70 bg-background/90 dark:bg-background/60 sticky top-0 z-10 border-b px-4 py-4 backdrop-blur sm:px-6 sm:py-5">
          <div className="flex w-full flex-col gap-4">
            <div>
              <h1 className="text-xl font-bold tracking-tight">{t('title')}</h1>
              <p className="text-muted-foreground text-xs font-medium">{t('description')}</p>
            </div>

            <div className="border-border/60 bg-card/40 rounded-xl border px-4 py-3 shadow-sm">
              <div className="flex w-full flex-col gap-4 text-sm">
                <div className="flex w-full flex-col gap-3 lg:flex-row lg:flex-wrap">
                  <div className="flex w-full flex-col gap-1 sm:min-w-[200px] lg:min-w-[160px] lg:flex-1">
                    <Label className="text-muted-foreground text-xs uppercase tracking-wide">
                      {t('filters.floor')}
                    </Label>
                    <Select
                      value={recordingFilters.filters.floorId}
                      onValueChange={(value) =>
                        recordingFilters.updateFilters({
                          floorId: value,
                          cameraId: 'all',
                          cameraKey: 'all',
                        })
                      }
                      disabled={floorOptions.length === 0}
                    >
                      <SelectTrigger id="recordings-floor" className="h-9">
                        <SelectValue placeholder={t('filters.floor')} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t('filters.allFloors')}</SelectItem>
                        {floorOptions.map(([floorId, floorName]) => (
                          <SelectItem key={floorId} value={floorId}>
                            {floorName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex w-full flex-col gap-1 sm:min-w-[200px] lg:min-w-[160px] lg:flex-1">
                    <Label className="text-muted-foreground text-xs uppercase tracking-wide">
                      {t('filters.zone')}
                    </Label>
                    <Select
                      value={recordingFilters.filters.zoneId}
                      onValueChange={(value) => recordingFilters.updateFilters({ zoneId: value })}
                      disabled={zoneOptionsForFloor.length === 0}
                    >
                      <SelectTrigger id="recordings-zone" className="h-9">
                        <SelectValue placeholder={t('filters.zone')} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t('filters.allZones')}</SelectItem>
                        {zoneOptionsForFloor.map((zone) => (
                          <SelectItem key={zone.id} value={zone.id}>
                            {zone.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex w-full flex-col gap-1 sm:min-w-[200px] lg:min-w-[160px] lg:flex-1">
                    <Label className="text-muted-foreground text-xs uppercase tracking-wide">
                      {t('filters.camera')}
                    </Label>
                    <Select
                      value={recordingFilters.filters.cameraKey}
                      onValueChange={(value) =>
                        recordingFilters.updateFilters({ cameraKey: value })
                      }
                    >
                      <SelectTrigger id="recordings-camera" className="h-9">
                        <SelectValue placeholder={t('filters.camera')} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t('filters.allCameras')}</SelectItem>
                        {recordingFilters.filteredCameras.map((camera) => (
                          <SelectItem key={camera.id} value={camera.id}>
                            {camera.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex w-full flex-col gap-1 sm:min-w-[200px] lg:min-w-[160px] lg:flex-1">
                    <Label className="text-muted-foreground text-xs uppercase tracking-wide">
                      {t('filters.labelContains')}
                    </Label>
                    <Input
                      id="recordings-label"
                      value={recordingFilters.filters.label}
                      placeholder={t('filters.labelPlaceholder')}
                      className="text-sm"
                      onChange={(event) =>
                        recordingFilters.updateFilters({ label: event.target.value })
                      }
                    />
                  </div>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={recordingFilters.reset}
                      className="w-full sm:w-auto"
                    >
                      {t('filters.reset')}
                    </Button>
                  </div>
                </div>
                <div className="w-full">
                  <Label>{locale === 'ar' ? 'نوع التسجيل' : 'Recording kind'}</Label>
                  <Select value={recordingFilters.filters.kind} onValueChange={kind => recordingFilters.updateFilters({ kind: kind as RecordingFilterState['kind'] })}>
                    <SelectTrigger aria-label={locale === 'ar' ? 'نوع التسجيل' : 'Recording kind'}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{locale === 'ar' ? 'جميع الأنواع' : 'All kinds'}</SelectItem>
                      <SelectItem value="unknown">{locale === 'ar' ? 'نوع غير معروف' : 'Unknown kind'}</SelectItem>
                      <SelectItem value="event_clip">{locale === 'ar' ? 'مقاطع الأحداث' : 'Event clips'}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="w-full">
                  <TimeRangePicker
                    value={recordingFilters.filters.range}
                    onChange={(range) => recordingFilters.updateFilters({ range })}
                    variant="compact"
                  />
                </div>
              </div>
            </div>
          </div>
        </header>

        {linkedRecordingLoading ? (
          <p role="status" className="px-4 py-2 text-sm">
            {t('states.loadingLinkedRecording')}
          </p>
        ) : null}
        {linkedRecordingError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
            <span>{linkedRecordingError}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLinkedRecordingAttempt((attempt) => attempt + 1)}
            >
              {t('states.retry')}
            </Button>
          </div>
        ) : null}

        {/* A failed recordings load still leaves every camera row on screen, each one showing
            "Segments: 0". Without this banner that reads as "nothing was recorded", which is a
            different — and much worse — answer than "we could not ask". */}
        {error && !loading ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 sm:px-6 dark:text-amber-300">
            {t('states.loadWarning')}
            <Button type="button" size="sm" variant="outline" onClick={refetch}>{t('states.retry')}</Button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 text-sm sm:px-6">
          <p role="status" className="text-muted-foreground">
            {locale === 'ar' ? `الصفحة ${page} · ${ownerTotals ? `${ownerTotals.recordings} سجلات تسجيل و${ownerTotals.alerts} مقاطع تنبيه` : 'الأعداد غير متاحة'}. أعداد المصادر ليست ملفات فريدة. البحث بالاسم للصفحة المحملة فقط.` : `Page ${page} · ${ownerTotals ? `${ownerTotals.recordings} Recording rows; ${ownerTotals.alerts} Alert clips` : 'Owner counts unavailable'}. Owner counts are not unique files. Label search applies only to the loaded page.`}
            {occurrenceCount === null || occurrenceCount === undefined ? '' : ` · ${locale === 'ar' ? 'الأحداث المحملة' : 'Loaded occurrences'}: ${occurrenceCount}`}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}>{locale === 'ar' ? 'السابق' : 'Previous'}</Button>
            <Button variant="outline" size="sm" disabled={loading || !hasNextPage} onClick={() => setPage(page + 1)}>{locale === 'ar' ? 'التالي' : 'Next'}</Button>
          </div>
        </div>
        <section className="relative flex-1">
          {loading ? (
            <div className="text-muted-foreground flex h-full items-center justify-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin" />
              {t('states.loading')}
            </div>
          ) : timelineItems.length === 0 ? (
            <div className="text-muted-foreground flex h-full items-center justify-center">
              {error ? t('states.loadError') : t('states.empty')}
            </div>
          ) : (
            <RecordingBrowser
              key={`${authScope}:${siteId}`}
              cameras={timelineItems.flatMap(item => item.type === 'row' ? [item.camera] : [])}
              segments={timelineItems.flatMap(item => item.type === 'row' ? item.segments : [])}
              locale={locale}
              onSelect={openRecording}
            />
          )}
        </section>

        <RecordingDrawer
          segment={displayedSegment}
          relatedSegments={scopedSegments}
          onSelectSegment={openRecording}
          onTransitionSegment={continueRecording}
          fileFilters={{ siteId: recordingFilters.filters.site === 'All Sites' ? undefined : recordingFilters.filters.site,
            floorId: recordingFilters.filters.floorId === 'all' ? undefined : recordingFilters.filters.floorId,
            zoneId: recordingFilters.filters.zoneId === 'all' ? undefined : recordingFilters.filters.zoneId,
            kind: recordingFilters.filters.kind, from: recordingFilters.filters.range.from?.getTime(), to: recordingFilters.filters.range.to?.getTime() }}
          canDelete={access?.roles?.includes('admin') === true && hasAccess(access, RECORDING_DELETE_ACCESS) && (!(activeSegment as CatalogSegment | null)?.catalog || ((activeSegment as CatalogSegment).catalog?.sourceOwner === 'recordings' && (activeSegment as CatalogSegment).catalog?.actions.delete === true))}
          canExport={hasAccess(access, RECORDING_EXPORT_ACCESS) && (!(activeSegment as CatalogSegment | null)?.catalog || (activeSegment as CatalogSegment).catalog?.actions.export === true)}
          canPlayback={hasAccess(access, (activeSegment as CatalogSegment | null)?.catalog?.sourceOwner === 'alerts' ? ALERTS_NAV_ACCESS : RECORDINGS_NAV_ACCESS) && (!(activeSegment as CatalogSegment | null)?.catalog || (activeSegment as CatalogSegment).catalog?.media.playback === true)}
          canSendToForensics={canSendToForensics}
          canReadHistorical={hasAccess(access, RECORDINGS_NAV_ACCESS)}
          canReadEvents={hasAccess(access, { any: ['alerts.alerts.read'] })}
          canOpenLive={Boolean(liveDestination)}
          onOpenLive={openLive}
          isUnregisteredCamera={
            activeSegment
              ? !(cameraLookup.has(activeSegment.cameraId) || cameraLookup.has(normalizeId(activeSegment.cameraId)))
              : false
          }
          forensicsHref={activeForensicsHref}
          coverageFrom={recordingFilters.filters.range.from?.getTime()}
          coverageTo={recordingFilters.filters.range.to?.getTime()}
          onClose={closeRecording}
          onDeleted={() => {
            closeRecording();
            refetch();
          }}
          onRefresh={() => { refetch(); setLinkedRecordingAttempt(value => value + 1); }}
        />
      </div>
    </MenuRouteGate>
  );
}

function RecordingDrawer({
  segment,
  relatedSegments,
  onSelectSegment,
  onTransitionSegment,
  fileFilters,
  canDelete,
  canExport,
  canPlayback,
  canSendToForensics,
  isUnregisteredCamera,
  forensicsHref,
  onClose,
  onDeleted,
  coverageFrom,
  coverageTo,
  onRefresh,
  canReadHistorical,
  canOpenLive,
  onOpenLive,
  canReadEvents,
}: {
  segment: RecordingSegment | null;
  relatedSegments: RecordingSegment[];
  onSelectSegment: (segment: RecordingSegment) => void;
  onTransitionSegment: (segment: RecordingSegment) => boolean;
  fileFilters: RecordingFileFilters;
  canDelete: boolean;
  canExport: boolean;
  canPlayback: boolean;
  canSendToForensics: boolean;
  isUnregisteredCamera: boolean;
  forensicsHref?: string | null;
  onClose: () => void;
  onDeleted: () => void;
  coverageFrom?: number;
  coverageTo?: number;
  onRefresh: () => void;
  canReadHistorical: boolean;
  canOpenLive: boolean;
  onOpenLive: () => void;
  canReadEvents: boolean;
}) {
  const t = useTranslations('recordings.page.drawer');
  const locale = useLocale();
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteConfirmValue, setDeleteConfirmValue] = useState('');
  const [deleteFeedback, setDeleteFeedback] = useState<'blocked' | 'pending' | 'unconfirmed' | null>(null);
  const [playbackSource, setPlaybackSource] = useState<'clip' | 'historical'>('clip');
  const source = segment ? catalogSource(segment) : null;
  const clipUrl = segment && canExport ? catalogMedia(segment).download : null;
  const authScope = useAuthenticatedScope();
  const deleteScope = useRef('');
  const deleteContext = useRef({ key: '', generation: 0 });
  const deleteKey = JSON.stringify([authScope, segment?.id, source?.owner, source?.id, segment?.cameraId, segment?.start, segment?.end, canDelete, playbackSource]);
  if (deleteContext.current.key !== deleteKey) deleteContext.current = { key: deleteKey, generation: deleteContext.current.generation + 1 };
  deleteScope.current = JSON.stringify([deleteKey, deleteContext.current.generation]);
  useEffect(() => {
    setDeleteConfirmOpen(false);
    setDeleteConfirmValue('');
    setDeleteLoading(false);
    setDeleteFeedback(null);
    setPlaybackSource('clip');
  }, [segment?.id, authScope, canDelete]);
  useEffect(() => {
    if (playbackSource !== 'clip') { setDeleteConfirmOpen(false); setDeleteConfirmValue(''); setDeleteLoading(false); setDeleteFeedback(null); }
  }, [playbackSource]);

  const deleteConfirmationToken = source?.id ?? segment?.label ?? '';
  const deleteConfirmationMatches =
    deleteConfirmationToken.length > 0 && deleteConfirmValue.trim() === deleteConfirmationToken;

  const handleDelete = useCallback(async () => {
    if (!segment || playbackSource !== 'clip' || catalogSource(segment).owner !== 'recordings' || !canDelete || deleteFeedback || !deleteConfirmationMatches) {
      return;
    }
    const requestScope = deleteScope.current;
    try {
      setDeleteLoading(true);
      const response = await authenticatedFetch(authScope, `/web-api/recordings/${encodeURIComponent(catalogSource(segment).id)}`, {
        method: 'DELETE',
        headers: { 'Idempotency-Key': `recording-delete-${Date.now()}-${Math.random().toString(36).slice(2)}` },
      });
      if (!response.ok) {
        if (deleteScope.current === requestScope) setDeleteFeedback(response.status === 409 ? 'blocked' : response.status === 503 ? 'pending' : 'unconfirmed');
        throw new Error(`Delete failed with status ${response.status}`);
      }
      if (deleteScope.current !== requestScope) return;
      const receipt = await response.json();
      if (receipt?.deleted !== true || receipt?.status !== 'completed' || typeof receipt?.operationId !== 'string' || !receipt.operationId.trim()) throw new Error('Deletion is not confirmed complete');
      if (deleteScope.current !== requestScope) return;
      toast({
        title: t('deleteSuccessTitle'),
        description: t('deleteSuccessMessage'),
      });
      setDeleteConfirmOpen(false);
      setDeleteConfirmValue('');
      onDeleted();
      onClose();
    } catch {
      if (deleteScope.current !== requestScope) return;
      setDeleteFeedback(current => current ?? 'unconfirmed');
      // The failure reason is for the log, not for the person: a status code tells them nothing
      // they can act on, so the toast says what happened and who can help instead.
      toast({
        title: t('deleteErrorTitle'),
        description: t('deleteErrorMessage'),
        variant: 'destructive',
      });
    } finally {
      if (deleteScope.current === requestScope) setDeleteLoading(false);
    }
  }, [canDelete, authScope, playbackSource, deleteFeedback, deleteConfirmationMatches, segment, onClose, onDeleted, t]);

  const tags = useMemo(() => {
    if (!segment?.meta) return [] as string[];
    const raw = segment.meta['tags'];
    if (Array.isArray(raw)) {
      return raw
        .map((tag) => (typeof tag === 'string' ? tag.trim() : ''))
        .filter(Boolean)
        .slice(0, 12);
    }
    if (typeof raw === 'string') {
      return raw
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean)
        .slice(0, 12);
    }
    return [] as string[];
  }, [segment, locale]);

  const segmentContextLabels = useMemo(() => {
    if (!segment) {
      return [] as string[];
    }
    const floorName = displayResourceName(segment.floorName, 'floor', locale);
    const zoneName = displayResourceName(segment.zoneName, 'zone', locale);
    const cameraName = displayResourceName(segment.cameraName, 'camera', locale);
    return [cameraName, floorName, zoneName].filter(Boolean);
  }, [segment, locale]);

  return (
    <Drawer open={!!segment} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent side="right" className="w-full max-w-5xl overflow-y-auto [&_button]:min-h-11 [&_input]:min-h-11">
        {segment && (
          <>
            <DrawerHeader>
              <DrawerTitle className="text-lg font-semibold">
                {segment.label ?? t('defaultClipName')}
              </DrawerTitle>
              <DrawerDescription className="text-muted-foreground text-sm">
                {(segment as CatalogSegment).catalog && !(segment as CatalogSegment).catalog?.capture
                  ? (locale === 'ar' ? 'حدود التقاط المقطع غير معروفة' : 'Clip capture bounds unknown')
                  : `${new Date(segment.start).toLocaleString(locale)} — ${new Date(segment.end).toLocaleString(locale)}`}
              </DrawerDescription>
            </DrawerHeader>

            {segmentContextLabels.length > 0 && (
              <div className="text-muted-foreground px-4 text-xs">
                {segmentContextLabels.join(' · ')}
              </div>
            )}

            {isUnregisteredCamera && (
              <div className="text-muted-foreground px-4 text-xs">{t('cameraNotInList')}</div>
            )}
            {tags.length > 0 && (
              <div className="px-4 pt-2">
                <div className="text-muted-foreground text-[11px] uppercase tracking-wide">
                  {t('tags')}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {tags.map((tag) => (
                    <Badge key={tag} variant="secondary">
                      {tag}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-4 px-4 pb-4">
              {playbackSource === 'historical' ? <RecordingTimeline segment={segment} loadedSegments={relatedSegments} locale={locale} onSelect={onSelectSegment} /> : null}
              <RecordingWindowCoverage cameraId={segment.cameraId} from={coverageFrom} to={coverageTo} locale={locale} />
              <div role="group" aria-label={locale === 'ar' ? 'مصدر التشغيل' : 'Playback source'} className="flex flex-wrap gap-2">
                <Button variant={playbackSource === 'clip' ? 'secondary' : 'outline'} aria-pressed={playbackSource === 'clip'} onClick={() => setPlaybackSource('clip')}>{locale === 'ar' ? 'المقطع المحفوظ' : 'Saved clip'}</Button>
                <Button variant={playbackSource === 'historical' ? 'secondary' : 'outline'} aria-pressed={playbackSource === 'historical'} onClick={() => setPlaybackSource('historical')}>{locale === 'ar' ? 'سجل المسجل' : 'Recorder history'}</Button>
              </div>
              {playbackSource === 'clip' ? <RecordingFilePlayback key={JSON.stringify([authScope, segment.cameraId, canPlayback])} segment={segment} loadedSegments={relatedSegments} canPlayback={canPlayback} canReadEvents={canReadEvents} locale={locale} filters={fileFilters} onSelect={onSelectSegment} onTransition={onTransitionSegment} />
                : <HistoricalRecordingPlayer cameraResourceId={segment.cameraId}
                  from={coverageFrom ?? (segment as CatalogSegment).catalog?.capture?.from ?? ((segment as CatalogSegment).catalog ? undefined : Date.parse(segment.start))}
                  to={coverageTo ?? (segment as CatalogSegment).catalog?.capture?.to ?? ((segment as CatalogSegment).catalog ? undefined : Date.parse(segment.end))}
                  canPlayback={canReadHistorical} canReadEvents={canReadEvents} locale={locale} />}
              {playbackSource === 'clip' ? <RecordingExport segment={segment} canExport={canExport} locale={locale} />
                : <p role="status" className="text-muted-foreground text-xs">{locale === 'ar' ? 'تصدير مصدر المسجل وحذفه وإرساله إلى البحث الجنائي غير مدعومة هنا. اختر المقطع المحفوظ لاستخدام إجراءات الملف المحفوظ.' : 'Export, deletion and Forensics handoff from this recorder source are unavailable here. Choose Saved clip to use the retained file actions.'}</p>}

              {playbackSource === 'clip' ? <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="text-muted-foreground font-medium">{t('privateClipLink')}</span>
                <span className="text-foreground/80 min-w-0 break-all font-mono text-xs" title={clipUrl ?? undefined}>
                  {clipUrl ? truncateUrl(clipUrl) : t('linkUnavailable')}
                </span>
                {canExport ? (
                  <CopyButton
                    text={clipUrl ?? ''}
                    label={t('copyPrivateClipLink')}
                    disabled={!clipUrl}
                  />
                ) : null}

              </div> : null}
            </div>

            <DrawerFooter className="flex flex-col gap-3 px-4">
              {playbackSource === 'clip' && deleteFeedback ? <div role="alert" className="space-y-2 text-sm">
                <p>{locale === 'ar' ? (deleteFeedback === 'blocked' ? 'الحذف محظور. لم يتم تأكيد أي حذف.' : 'لم يتم تأكيد اكتمال الحذف. حدّث التفاصيل قبل المحاولة مجدداً.') : (deleteFeedback === 'blocked' ? 'Deletion is blocked. No deletion was confirmed.' : 'Deletion has not been confirmed complete. Refresh details before trying again.')}</p>
                <Button variant="outline" onClick={onRefresh}>{locale === 'ar' ? 'تحديث التفاصيل' : 'Refresh details'}</Button>
              </div> : null}
              {playbackSource === 'clip' && canDelete && deleteConfirmOpen ? (
                <div className="border-destructive/30 bg-destructive/5 space-y-3 rounded-lg border p-3">
                  <div className="space-y-1">
                    <div className="text-destructive text-sm font-semibold">{t('deleteTitle')}</div>
                    <p className="text-muted-foreground text-xs">
                      {t('deleteConfirmInstruction', { token: deleteConfirmationToken })}
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="recording-delete-confirm">{t('confirmLabel')}</Label>
                    <Input
                      id="recording-delete-confirm"
                      value={deleteConfirmValue}
                      onChange={(event) => setDeleteConfirmValue(event.target.value)}
                      autoComplete="off"
                      disabled={deleteLoading}
                    />
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setDeleteConfirmOpen(false);
                        setDeleteConfirmValue('');
                      }}
                      disabled={deleteLoading}
                    >
                      {t('cancel')}
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={handleDelete}
                      disabled={deleteLoading || Boolean(deleteFeedback) || !deleteConfirmationMatches}
                      className="flex items-center gap-2"
                    >
                      {deleteLoading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {t('deleting')}
                        </>
                      ) : (
                        <>
                          <Trash2 className="h-4 w-4" />
                          {t('deletePermanently')}
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              ) : null}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  {canOpenLive ? <Button variant="outline" type="button" onClick={onOpenLive}>{locale === 'ar' ? 'عرض البث المباشر' : 'View Live camera'}</Button> : null}
                  {playbackSource === 'clip' && canSendToForensics && forensicsHref ? (
                    <Button asChild variant="outline" type="button">
                      <Link href={forensicsHref}>{t('sendToForensics')}</Link>
                    </Button>
                  ) : null}
                  {playbackSource === 'clip' && canDelete ? (
                    <Button
                      variant="destructive"
                      type="button"
                      onClick={() => setDeleteConfirmOpen(true)}
                      disabled={deleteLoading || Boolean(deleteFeedback) || deleteConfirmOpen}
                      className="flex items-center gap-2"
                    >
                      <Trash2 className="h-4 w-4" />
                      {t('deleteRecording')}
                    </Button>
                  ) : null}
                </div>
                <Button variant="secondary" onClick={onClose} type="button">
                  {t('close')}
                </Button>
              </div>
            </DrawerFooter>
          </>
        )}
      </DrawerContent>
    </Drawer>
  );
}

function truncateUrl(url: string, max = 64) {
  if (url.length <= max) {
    return url;
  }

  const half = Math.floor(max / 2);
  return `${url.slice(0, half - 1)}...${url.slice(-half + 2)}`;
}

function resolveForensicsHref(segment: RecordingSegment | null, cameras: FilterCameraMeta[]) {
  if (!segment || catalogSource(segment).owner !== 'recordings') {
    return null;
  }

  const lookup = recordingCameraLookup(cameras);
  const cameraMatch = (lookup.get(segment.cameraId) ?? lookup.get(normalizeId(segment.cameraId)))?.camera;

  const params = new URLSearchParams();
  params.set('recordingId', catalogSource(segment).id);
  params.set('cameraId', segment.cameraId);
  if (segment.zoneId || cameraMatch?.zoneId) {
    params.set('zoneId', segment.zoneId ?? cameraMatch?.zoneId ?? '');
  }
  if (cameraMatch?.siteId) {
    params.set('siteId', cameraMatch.siteId);
  }
  params.set('timeFrom', segment.start);
  params.set('timeTo', segment.end);

  return `/forensics?${params.toString()}`;
}
