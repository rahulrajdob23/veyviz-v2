'use client';

import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Layers, Loader2, MapPin, Play, Radio, Search, Trash2, Video } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { Route } from 'next';
import {
  useCameras,
  useInventoryCameras,
  useZonesRegistry,
  useAgents,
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
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CopyButton } from '@/components/CopyButton';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { Link } from '@/i18n/navigation';
import { toast } from '@/hooks/use-toast';
import { normalizeId } from '@/lib/normalize-id';
import { catalogMedia, readCatalogSelection, catalogSource, type CatalogSegment } from '@/components/recordings/catalog';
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
import { RecordingLivePanel } from '@/components/recordings/recording-live-panel';
import type { LiveCamera } from '@/lib/live-camera';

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
  kind: 'all' | 'unknown' | 'continuous' | 'event_clip';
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

function useRecordingFilters(cameras: FilterCameraMeta[], siteId: string) {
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
      if (site !== 'All Sites' && camera.siteId !== normalizeId(site)) {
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
        if (filters.site !== 'All Sites' && camera.siteId !== normalizeId(filters.site)) {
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
      if (filters.label.trim()) {
        const query = filters.label.trim().toLocaleLowerCase(locale);
        const occurrence = (segment as CatalogSegment).catalog?.occurrence;
        const matchesText = [segment.label, camera.name, segment.cameraId, camera.siteName, camera.floorName, camera.zoneName,
          occurrence?.eventId, occurrence?.typeLabel, occurrence?.typeKey].some(value => value?.toLocaleLowerCase(locale).includes(query));
        const matchesMarker = segment.alertMarkers?.some(marker => [marker.id, marker.type].some(value => value.toLocaleLowerCase(locale).includes(query)));
        if (!matchesText && !matchesMarker) {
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
  const { siteId, requestSiteId, hasExplicitSite, setSiteId, sites } = useGlobalSiteScope();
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
  const canViewLive = Boolean(authScope && menuConfig.topLevel.live && hasAccess(access, LIVE_NAV_ACCESS));
  const { cameras: liveCameras } = useCameras({ enabled: canViewLive, includeAlertSummary: false });
  const { cameras: inventoryCameras } = useInventoryCameras({ includeLiveStatus: false });
  const { zones } = useZonesRegistry();
  const { agents } = useAgents();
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
    const siteNames = new Map(sites.map(site => [normalizeId(site.id), site.name]));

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
      const siteName = displayResourceName(siteNames.get(siteId), 'site', locale);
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

  const recordingFilters = useRecordingFilters(filterCameras, siteId);
  const cameraLookup = useMemo(() => recordingCameraLookup(filterCameras), [filterCameras]);
  const { segments, loading, error, refetch, page, occurrenceCount, hasNextPage, setPage } = useRecordingWorkspaceData({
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
  const visibleRecordings = useMemo(() => timelineItems.flatMap(item => item.type === 'row' ? item.segments : []), [timelineItems]);

  const floorOptions = useMemo(() => {
    const entries = new Map<string, string>();
    filterCameras.filter((camera) => recordingFilters.filters.site === 'All Sites' || camera.siteId === normalizeId(recordingFilters.filters.site)).forEach((camera) => {
      if (camera.floorId) {
        entries.set(camera.floorId, displayResourceName(camera.floorName, 'floor', locale));
      }
    });
    return Array.from(entries.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [filterCameras, recordingFilters.filters.site, locale]);

  const zoneOptions = useMemo(
    () =>
      filterCameras.filter((camera) => recordingFilters.filters.site === 'All Sites' || camera.siteId === normalizeId(recordingFilters.filters.site))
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
  const [playerRequested, setPlayerRequested] = useState(false);
  const waitingForPlayerSource = useRef(false);
  const showPlayer = playerRequested || Boolean(activeSegment);
  const displayedSegment = useMemo(() => {
    if (!activeSegment) return null;
    const camera = (cameraLookup.get(activeSegment.cameraId) ?? cameraLookup.get(normalizeId(activeSegment.cameraId)))?.camera;
    return { ...activeSegment,
      cameraName: activeSegment.cameraName ?? camera?.name,
      floorName: activeSegment.floorName ?? agentMap.get(normalizeId(activeSegment.floorId)),
      zoneName: activeSegment.zoneName ?? zoneMap.get(normalizeId(activeSegment.zoneId)),
    };
  }, [activeSegment, cameraLookup, agentMap, zoneMap]);
  const playerSiteName = activeSegment
    ? (cameraLookup.get(activeSegment.cameraId) ?? cameraLookup.get(normalizeId(activeSegment.cameraId)))?.camera.siteName
    : undefined;
  const liveOptions = useMemo(() => {
    if (!canViewLive) return [];
    return liveCameras.filter(camera => {
      const match = (cameraLookup.get(camera.id) ?? cameraLookup.get(normalizeId(camera.id)))?.camera;
      return Boolean(match && camera.site && normalizeId(camera.site) === match.siteId && (siteId === 'all' || match.siteId === normalizeId(siteId))
        && camera.status === 'online' && camera.readinessStatus !== 'unavailable'
        && Object.values(camera.streamCapabilities ?? {}).some(capability => capability?.browserPlayable === true && capability.ready !== false && capability.preferredPlayback !== 'unavailable'));
    });
  }, [liveCameras, canViewLive, cameraLookup, siteId]);
  const [liveCameraId, setLiveCameraId] = useState<string | null>(null);
  const liveActive = Boolean(liveCameraId && liveOptions.some(camera => camera.id === liveCameraId));
  const liveCamera = liveOptions.find(camera => camera.id === activeSegment?.cameraId) ?? null;
  useEffect(() => { setLiveCameraId(null); }, [siteId, authScope]);
  useEffect(() => { if (liveCameraId && !liveActive) setLiveCameraId(null); }, [liveCameraId, liveActive]);
  const recordingTrigger = useRef<HTMLElement | null>(null);
  const lastRecording = useRef<RecordingSegment | null>(null);
  const pendingPlay = useRef<{ scope: string; site: string; owner: string; id: string } | null>(null);
  const pendingCamera = useRef<{ scope: string; site: string; cameraId: string; fromQuery: string; expectedQuery: string; arrived: boolean } | null>(null);
  const openLive = useCallback((cameraId: string) => {
    if (!liveOptions.some(camera => camera.id === cameraId)) return;
    pendingPlay.current = null;
    pendingCamera.current = null;
    if (document.fullscreenElement === document.getElementById('recordings-file-workspace')) void document.exitFullscreen?.().catch(() => undefined);
    setLiveCameraId(cameraId);
  }, [liveOptions]);
  const openRecording = useCallback((segment: RecordingSegment, intent?: 'play') => {
    waitingForPlayerSource.current = false;
    setPlayerRequested(true);
    lastRecording.current = segment;
    pendingCamera.current = null;
    setLiveCameraId(current => intent === 'play' ? null : current ? (liveOptions.find(camera => camera.id === segment.cameraId)?.id ?? null) : null);
    continuedFile.current = null;
    if (!activeSegment && document.activeElement instanceof HTMLElement) recordingTrigger.current = document.activeElement;
    setActiveSelection(null);
    const listQuery = buildRecordingPageQueryString({
      ...readRecordingDeepLink(new URLSearchParams(query)), siteId,
    }, query);
    const source = catalogSource(segment);
    pendingPlay.current = intent === 'play' && authScope ? { scope: authScope, site: siteId, owner: source.owner, id: source.id } : null;
    router.push(`${pathname}${buildRecordingDetailQueryString(listQuery, source.id, source.owner)}${window.location.hash}` as Route, { scroll: false });
  }, [activeSegment, authScope, liveOptions, pathname, query, router, siteId]);
  const continueRecording = useCallback((segment: RecordingSegment) => {
    const source = catalogSource(segment);
    if (!authScope || !activeSegment || segment.cameraId !== activeSegment.cameraId ||
        (siteId !== 'all' && (segment as CatalogSegment).siteId && (segment as CatalogSegment).siteId !== siteId) ||
        !hasAccess(access, source.owner === 'alerts' ? ALERTS_NAV_ACCESS : RECORDINGS_NAV_ACCESS) ||
        !(segment as CatalogSegment).catalog?.media.playback) return false;
    continuedFile.current = { scope: authScope, site: siteId, owner: source.owner, id: source.id };
    lastRecording.current = segment;
    setActiveSelection({ scope: authScope, site: siteId, segment });
    router.replace(`${pathname}${buildRecordingDetailQueryString(query, source.id, source.owner)}${window.location.hash}` as Route, { scroll: false });
    return true;
  }, [authScope, activeSegment, siteId, access, pathname, query, router]);
  const closeRecording = useCallback(() => {
    waitingForPlayerSource.current = false;
    setPlayerRequested(false);
    continuedFile.current = null;
    pendingPlay.current = null;
    pendingCamera.current = null;
    router.replace(`${pathname}${buildRecordingDetailQueryString(query)}${window.location.hash}` as Route, { scroll: false });
    setActiveSelection(null);
    const trigger = recordingTrigger.current;
    window.setTimeout(() => { if (trigger?.isConnected) trigger.focus(); }, 0);
  }, [pathname, query, router]);
  useEffect(() => { setActiveSelection(null); setPlayerRequested(false); waitingForPlayerSource.current = false; lastRecording.current = null; pendingPlay.current = null; pendingCamera.current = null; }, [siteId, authScope]);
  useEffect(() => {
    if (!playerRequested || !waitingForPlayerSource.current || activeSegment || linkedRecordingId || loading || error) return;
    const target = visibleRecordings.find(segment => segment.id === lastRecording.current?.id) ?? visibleRecordings[0];
    if (target) openRecording(target);
  }, [playerRequested, activeSegment, linkedRecordingId, loading, error, visibleRecordings, openRecording]);
  useEffect(() => { if (activeSegment) document.getElementById('recordings-player-heading')?.focus(); }, [activeSegment?.id]);
  useEffect(() => {
    const pending = pendingCamera.current;
    if (!pending) return;
    if (pending.scope !== authScope || pending.site !== siteId || (query !== pending.expectedQuery && (pending.arrived || query !== pending.fromQuery))) { pendingCamera.current = null; return; }
    if (query === pending.expectedQuery) pending.arrived = true;
    if (query !== pending.expectedQuery || loading || pending.cameraId !== recordingFilters.filters.cameraId) return;
    pendingCamera.current = null;
    if (error) return;
    const next = scopedSegments.find(segment => segment.cameraId === pending.cameraId);
    if (next) openRecording(next);
  }, [authScope, error, loading, openRecording, query, recordingFilters.filters.cameraId, scopedSegments, siteId]);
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
    if (!linkedRecordingId || !authScope) { pendingPlay.current = null; return; }
    if (pendingPlay.current && (pendingPlay.current.scope !== authScope || pendingPlay.current.site !== siteId || pendingPlay.current.owner !== linkedOwner || pendingPlay.current.id !== linkedRecordingId)) pendingPlay.current = null;
    const controller = new AbortController();
    setLinkedRecordingLoading(true);
    void authenticatedFetch(authScope, `/web-api/recording-catalog/${linkedOwner}/${encodeURIComponent(linkedRecordingId)}?includeFidelity=1${linkedOwner === 'alerts' ? '&includeContinuousContext=1' : ''}`, {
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
        const data = readCatalogSelection(await response.json());
        if (data.catalog?.sourceOwner !== linkedOwner || data.catalog.sourceId !== linkedRecordingId) throw new Error('The linked source does not match the request.');
        if (!controller.signal.aborted) {
          const ownedSiteId = data.siteId ?? linkedInventoryRef.current.find((camera) => camera.id === data.cameraId || camera.cameraId === data.cameraId)?.site;
          if (hasExplicitSite && requestSiteId && ownedSiteId !== requestSiteId) {
            throw new Error('The linked recording belongs to a different site.');
          }
          const selectionSite = !hasExplicitSite && ownedSiteId && ownedSiteId !== siteId ? ownedSiteId : siteId;
          if (selectionSite !== siteId) setSiteId(selectionSite);
          lastRecording.current = data;
          setActiveSelection({ scope: authScope, site: selectionSite, segment: data });
        }
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) { continuedFile.current = null; pendingPlay.current = null; setActiveSelection(null); setLinkedRecordingError(error.message); }
      })
      .finally(() => {
        if (!controller.signal.aborted) { continuedFile.current = null; setLinkedRecordingLoading(false); }
      });
    return () => {
      controller.abort();
      const pending = pendingPlay.current;
      if (pending?.scope === authScope && pending.site === siteId && pending.owner === linkedOwner && pending.id === linkedRecordingId) pendingPlay.current = null;
    };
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

  const selectedRange = recordingFilters.filters.range;
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const todaySelected = selectedRange.from?.getTime() === todayStart.getTime()
    && selectedRange.to?.toDateString() === todayStart.toDateString();

  return (
    <MenuRouteGate menuId="recordings">
      <div className="dark flex h-full flex-col bg-[#0b1220] text-slate-100 [--primary:221_83%_53%] [--primary-foreground:0_0%_100%] [&_button]:min-h-11 [&_input]:min-h-11 sm:[&_button]:min-h-0 sm:[&_input]:min-h-0">
        <header className="sticky top-0 z-10 border-b border-slate-800 bg-[#0f172a] px-4 py-2 sm:px-5">
          <div className="flex w-full flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
              <span className="bg-primary text-primary-foreground rounded-lg p-2"><Video aria-hidden="true" className="h-4 w-4" /></span>
              <h1 className="text-sm font-bold uppercase tracking-tight">{locale === 'ar' ? t('title') : 'VEYVIZ RECORDINGS'}</h1>
              <nav aria-label={locale === 'ar' ? 'مساحة التسجيلات' : 'Recordings workspace'} className="ms-3 flex flex-wrap rounded-lg border border-slate-800 bg-slate-900 p-0.5">
              <button type="button" aria-current={!showPlayer ? 'page' : undefined} onClick={() => { pendingCamera.current = null; if (showPlayer) closeRecording(); }} className={`rounded-md px-3 py-1 text-xs font-semibold ${!showPlayer ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-white'}`}>{locale === 'ar' ? 'دليل التسجيلات' : `1. Recordings Directory (${visibleRecordings.length})`}</button>
              <button type="button" aria-current={showPlayer ? 'page' : undefined} onClick={() => {
                if (showPlayer) return;
                waitingForPlayerSource.current = true;
                setPlayerRequested(true);
              }} className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold ${showPlayer ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-white'}`}><Play aria-hidden className="h-3 w-3" /><span>{locale === 'ar' ? '٢. مشغل الفيديو' : '2. Video Player'}{displayedSegment?.cameraName ? ` (${displayedSegment.cameraName})` : ''}</span></button>
              </nav>
              </div>
              <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" type="button" variant="outline" className="border-rose-500/35 bg-rose-500/10 text-rose-200" disabled={!liveOptions.length} onClick={() => {
                const selected = liveOptions.find(camera => camera.id === recordingFilters.filters.cameraId);
                if (liveActive) setLiveCameraId(null); else if (liveOptions.length) openLive(selected?.id ?? liveCamera?.id ?? liveOptions[0].id);
              }}><Radio aria-hidden="true" className="me-1.5 h-3.5 w-3.5 text-rose-300" />{liveActive ? (locale === 'ar' ? 'إغلاق البث المباشر' : 'Close Live Feed') : (locale === 'ar' ? 'فتح البث المباشر' : 'Open Live Camera Feed')}</Button>
              </div>
            </div>

            <div>
              <div className="flex w-full flex-col gap-2 text-sm">
                <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2 lg:max-w-[960px] lg:grid-cols-[minmax(13rem,1fr)_minmax(13rem,1fr)_minmax(15rem,1.5fr)]">
                  <div className="min-w-0">
                    <Label className="sr-only">
                      {t('filters.floor')}
                    </Label>
                    <Select
                      value={recordingFilters.filters.floorId}
                      onValueChange={(value) =>
                        recordingFilters.updateFilters({
                          floorId: value,
                          zoneId: 'all',
                          cameraId: 'all',
                          cameraKey: 'all',
                        })
                      }
                      disabled={floorOptions.length === 0}
                    >
                      <SelectTrigger id="recordings-floor" className="h-8 gap-2 text-xs border-slate-700 bg-slate-900 text-slate-100">
                        <Layers aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-emerald-400" /><div className="min-w-0 flex-1 truncate"><SelectValue placeholder={t('filters.floor')} /></div>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t('filters.allFloors')} ({floorOptions.length})</SelectItem>
                        {floorOptions.map(([floorId, floorName]) => (
                          <SelectItem key={floorId} value={floorId}>
                            {floorName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="min-w-0">
                    <Label className="sr-only">
                      {t('filters.zone')}
                    </Label>
                    <Select
                      value={recordingFilters.filters.zoneId}
                      onValueChange={(value) => recordingFilters.updateFilters({ zoneId: value, cameraId: 'all', cameraKey: 'all' })}
                      disabled={zoneOptionsForFloor.length === 0}
                    >
                      <SelectTrigger id="recordings-zone" className="h-8 gap-2 text-xs border-slate-700 bg-slate-900 text-slate-100">
                        <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-amber-400" /><div className="min-w-0 flex-1 truncate"><SelectValue placeholder={t('filters.zone')} /></div>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t('filters.allZones')} ({zoneOptionsForFloor.length})</SelectItem>
                        {zoneOptionsForFloor.map((zone) => (
                          <SelectItem key={zone.id} value={zone.id}>
                            {zone.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="min-w-0">
                    <Label className="sr-only">
                      {t('filters.camera')}
                    </Label>
                    <Select
                      value={recordingFilters.filters.cameraKey}
                      onValueChange={(value) => {
                        const camera = filterCameras.find(item => item.id === value);
                        const expected = camera ? buildRecordingPageQueryString({
                          ...readRecordingDeepLink(new URLSearchParams(query)), recordingId: undefined, siteId,
                          cameraId: camera.segmentCameraId, floorId: camera.floorId ?? 'all', zoneId: camera.zoneId ?? 'all',
                        }, query) : '';
                        pendingCamera.current = activeSegment && authScope && camera && value !== recordingFilters.filters.cameraKey
                          ? { scope: authScope, site: siteId, cameraId: camera.segmentCameraId, fromQuery: query, expectedQuery: new URLSearchParams(expected).toString(), arrived: false } : null;
                        recordingFilters.updateFilters({ cameraKey: value });
                      }}
                    >
                      <SelectTrigger id="recordings-camera" className="h-8 gap-2 text-xs border-slate-700 bg-slate-900 text-slate-100">
                        <Camera aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-blue-400" /><div className="min-w-0 flex-1 truncate"><SelectValue placeholder={t('filters.camera')} /></div>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{locale === 'ar' ? t('filters.allCameras') : 'All Cameras in Scope'} ({recordingFilters.filteredCameras.length})</SelectItem>
                        {recordingFilters.filteredCameras.map((camera) => (
                          <SelectItem key={camera.id} value={camera.id}>
                            {camera.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="flex flex-wrap items-start gap-2">
                  <div role="group" aria-label={locale === 'ar' ? 'نوع التسجيل' : 'Recording kind'} className="flex gap-0.5 rounded-lg border border-slate-800 bg-slate-900 p-0.5 [&_button]:h-6 [&_button]:px-2.5 [&_button]:text-xs">
                    {(['all', 'continuous', 'event_clip', ...(recordingFilters.filters.kind === 'unknown' ? ['unknown' as const] : [])] as const).map(kind => <Button key={kind} type="button" size="sm" variant={recordingFilters.filters.kind === kind ? 'default' : 'ghost'} aria-pressed={recordingFilters.filters.kind === kind} onClick={() => recordingFilters.updateFilters({ kind })}>{kind === 'all' ? (locale === 'ar' ? 'كل الأنواع' : 'All Types') : kind === 'continuous' ? (locale === 'ar' ? 'مستمر' : 'Continuous') : kind === 'unknown' ? (locale === 'ar' ? 'نوع غير معروف' : 'Unknown') : (locale === 'ar' ? 'مقاطع الأحداث' : 'AI Clips')}</Button>)}
                  </div>
                  <div className="flex items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-900 p-0.5 [&_button]:h-6 [&_button]:px-2.5 [&_button]:text-xs">
                    <Button type="button" size="sm" variant={!selectedRange.from && !selectedRange.to ? 'default' : 'ghost'} aria-pressed={!selectedRange.from && !selectedRange.to} onClick={() => recordingFilters.updateFilters({ range: { from: null, to: null } })}>{locale === 'ar' ? 'كل التواريخ' : 'All Dates'}</Button>
                    <Button type="button" size="sm" variant={todaySelected ? 'default' : 'ghost'} aria-pressed={todaySelected} onClick={() => { const from = new Date(); from.setHours(0, 0, 0, 0); recordingFilters.updateFilters({ range: { from, to: new Date() } }); }}>{locale === 'ar' ? 'اليوم' : 'Today'}</Button>
                    <details className="relative"><summary className="flex min-h-11 cursor-pointer list-none items-center rounded-md px-2.5 text-xs text-slate-400 hover:text-white sm:min-h-6">{locale === 'ar' ? 'نطاق مخصص' : 'Custom Range'}{!todaySelected && (selectedRange.from || selectedRange.to) ? ` · ${selectedRange.from?.toLocaleString(locale) ?? '…'} — ${selectedRange.to?.toLocaleString(locale) ?? '…'}` : ''}</summary><div className="absolute start-0 top-full z-20 mt-2 w-[min(36rem,calc(100vw-3rem))] rounded-lg border border-slate-700 bg-slate-950 p-3 shadow-xl"><TimeRangePicker value={recordingFilters.filters.range} onChange={(range) => recordingFilters.updateFilters({ range })} variant="compact" /></div></details>
                  </div>
                  <div className="relative w-full sm:w-52">
                    <Label className="sr-only">
                      {t('filters.labelContains')}
                    </Label>
                    <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <Input
                      id="recordings-label"
                      aria-label={locale === 'ar' ? 'البحث في التسجيلات المحملة أو الكاميرات' : 'Search loaded recordings or cameras'}
                      value={recordingFilters.filters.label}
                      placeholder={locale === 'ar' ? 'البحث في التسجيلات المحملة' : 'Search camera, zone, alert...'}
                      title={locale === 'ar' ? 'البحث في الصفحة المحملة فقط' : 'Search applies to the loaded page'}
                      className="h-7 border-slate-700 bg-slate-900 ps-8 text-xs text-slate-100"
                      onChange={(event) =>
                        recordingFilters.updateFilters({ label: event.target.value })
                      }
                    />
                  </div>
                  {recordingFilters.filters.floorId !== 'all' || recordingFilters.filters.zoneId !== 'all' || recordingFilters.filters.cameraKey !== 'all' ? <div className="flex items-end">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => recordingFilters.updateFilters({ floorId: 'all', zoneId: 'all', cameraId: 'all', cameraKey: 'all' })}
                      className="h-7 w-full px-2.5 text-xs text-blue-300 sm:w-auto"
                    >
                      {locale === 'ar' ? 'إزالة عوامل التصفية' : 'Clear Filter'}
                    </Button>
                  </div> : null}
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

        <div hidden={showPlayer}>
        <section className="relative flex-1">
          {loading ? (
            <div className="text-muted-foreground flex h-full items-center justify-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin" />
              {t('states.loading')}
            </div>
          ) : error ? (
            <div role="status" className="text-muted-foreground flex min-h-48 items-center justify-center px-4 text-center">
              {t('states.loadError')}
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
              showSearch={false}
              onSelect={openRecording}
              canOpenLive={cameraId => liveOptions.some(camera => camera.id === cameraId)}
              onOpenLive={openLive}
            />
          )}
        </section>
        {page > 1 || hasNextPage ? <nav aria-label={locale === 'ar' ? 'صفحات التسجيلات' : 'Recording pages'} className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-3 px-5 pb-4 text-xs">
          <p role="status" className="text-muted-foreground">
            {locale === 'ar' ? `الصفحة ${page} · ${segments.length} تسجيلات محملة` : `Page ${page} · ${segments.length} loaded recordings`}
            {occurrenceCount === null || occurrenceCount === undefined ? '' : ` · ${locale === 'ar' ? 'الأحداث المحملة' : 'Loaded occurrences'}: ${occurrenceCount}`}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}>{locale === 'ar' ? 'السابق' : 'Previous'}</Button>
            <Button variant="outline" size="sm" disabled={loading || !hasNextPage} onClick={() => setPage(page + 1)}>{locale === 'ar' ? 'التالي' : 'Next'}</Button>
          </div>
        </nav> : null}
        </div>

        {showPlayer && !activeSegment ? (
          <section aria-labelledby="recordings-empty-player" className="flex min-h-48 flex-col items-center justify-center gap-3 px-4 text-center">
            <h2 id="recordings-empty-player" className="text-base font-semibold">{locale === 'ar' ? 'مشغل الفيديو' : 'Video Player'}</h2>
            <p role="status" className="text-muted-foreground text-sm">
              {loading || linkedRecordingLoading
                ? t('states.loading')
                : locale === 'ar' ? 'اختر تسجيلاً من الدليل.' : 'Choose a recording from the directory.'}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={closeRecording}>
              {locale === 'ar' ? 'العودة إلى دليل التسجيلات' : 'Back to Recordings Directory'}
            </Button>
          </section>
        ) : null}

        <RecordingDrawer
          segment={displayedSegment}
          resultCount={visibleRecordings.length}
          siteName={playerSiteName}
          autoPlay={Boolean(activeSegment && pendingPlay.current && pendingPlay.current.scope === authScope && pendingPlay.current.site === siteId && pendingPlay.current.owner === catalogSource(activeSegment).owner && pendingPlay.current.id === catalogSource(activeSegment).id)}
          onAutoPlayConsumed={() => { pendingPlay.current = null; }}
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
          liveCamera={liveCamera}
          liveActive={liveActive}
          onOpenLive={() => { if (liveCamera) openLive(liveCamera.id); }}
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
        {liveActive && liveCameraId ? <RecordingLivePanel cameras={liveOptions} cameraId={liveCameraId} onCameraChange={openLive} onClose={() => setLiveCameraId(null)} locale={locale} /> : null}
      </div>
    </MenuRouteGate>
  );
}

function RecordingDrawer({
  segment,
  resultCount,
  siteName,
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
  liveCamera,
  liveActive,
  onOpenLive,
  canReadEvents,
  autoPlay,
  onAutoPlayConsumed,
}: {
  segment: RecordingSegment | null;
  resultCount: number;
  siteName?: string;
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
  liveCamera: LiveCamera | null;
  liveActive: boolean;
  onOpenLive: () => void;
  canReadEvents: boolean;
  autoPlay: boolean;
  onAutoPlayConsumed: () => void;
}) {
  const t = useTranslations('recordings.page.drawer');
  const locale = useLocale();
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteConfirmValue, setDeleteConfirmValue] = useState('');
  const [deleteFeedback, setDeleteFeedback] = useState<'blocked' | 'pending' | 'unconfirmed' | null>(null);
  const [playbackSource, setPlaybackSource] = useState<'clip' | 'historical'>('clip');
  const authScope = useAuthenticatedScope();
  const source = segment ? catalogSource(segment) : null;
  const clipUrl = segment && canExport ? catalogMedia(segment).download : null;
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
    <div className="w-full overflow-y-auto p-0">
        {segment && (
          <>
            {playbackSource === 'clip' ? <RecordingFilePlayback
              key={JSON.stringify([authScope, segment.cameraId, canPlayback])}
              segment={segment} loadedSegments={relatedSegments} canPlayback={canPlayback} canReadEvents={canReadEvents}
              locale={locale} filters={fileFilters} autoPlay={autoPlay} onAutoPlayConsumed={onAutoPlayConsumed}
              onSelect={onSelectSegment} onTransition={onTransitionSegment} onBack={onClose} suspended={liveActive}
              resultCount={resultCount} siteName={siteName} playerTitle={segment.label ?? t('defaultClipName')}
              onOpenLive={liveCamera && !liveActive ? onOpenLive : undefined}
              actions={<RecordingExport segment={segment} canExport={canExport} locale={locale} compact />}
            /> : <div className="border-b border-slate-800 bg-[#020617] px-4 py-1.5">
              <div className="flex flex-wrap items-center gap-3">
                {(segment as CatalogSegment).catalog?.kind === 'continuous' ? <span className="rounded bg-blue-600 px-2 py-1 text-[10px] font-bold uppercase text-white">{locale === 'ar' ? 'تسجيل مستمر' : 'Continuous Recording'}</span>
                  : (segment as CatalogSegment).catalog?.kind === 'event_clip' ? <span className="rounded bg-rose-700 px-2 py-1 text-[10px] font-bold uppercase text-white">{locale === 'ar' ? 'مقطع حدث' : 'AI Event Clip'}</span> : null}
                <div className="min-w-0 space-y-0.5">
                  <h2 id="recordings-player-heading" tabIndex={-1} className="text-sm font-semibold">{segment.label ?? t('defaultClipName')}</h2>
                  <p className="text-muted-foreground text-xs">
                    {(segment as CatalogSegment).catalog && !(segment as CatalogSegment).catalog?.capture
                      ? (locale === 'ar' ? 'حدود التقاط المقطع غير معروفة' : 'Clip capture bounds unknown')
                      : `${new Date(segment.start).toLocaleString(locale)} — ${new Date(segment.end).toLocaleString(locale)}`}
                  </p>
                </div>
              </div>
            </div>}

            {segmentContextLabels.length > 0 && (
              <div className="text-muted-foreground px-4 pt-2 text-xs">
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

            <div className="space-y-2 px-3 py-2">
              {playbackSource === 'historical' ? <RecordingTimeline segment={segment} loadedSegments={relatedSegments} locale={locale} onSelect={onSelectSegment} /> : null}
              <div role="group" aria-label={locale === 'ar' ? 'مصدر التشغيل' : 'Playback source'} className="flex flex-wrap gap-2">
                <Button variant={playbackSource === 'clip' ? 'secondary' : 'outline'} aria-pressed={playbackSource === 'clip'} onClick={() => setPlaybackSource('clip')}>{locale === 'ar' ? 'المقطع المحفوظ' : 'Saved recording'}</Button>
                <Button variant={playbackSource === 'historical' ? 'secondary' : 'outline'} aria-pressed={playbackSource === 'historical'} onClick={() => setPlaybackSource('historical')}>{locale === 'ar' ? 'سجل المسجل' : 'Recorder history'}</Button>
              </div>
              {playbackSource === 'historical' ? (!liveActive ? <HistoricalRecordingPlayer cameraResourceId={segment.cameraId}
                  from={coverageFrom ?? (segment as CatalogSegment).catalog?.capture?.from ?? ((segment as CatalogSegment).catalog ? undefined : Date.parse(segment.start))}
                  to={coverageTo ?? (segment as CatalogSegment).catalog?.capture?.to ?? ((segment as CatalogSegment).catalog ? undefined : Date.parse(segment.end))}
                  canPlayback={canReadHistorical} canReadEvents={canReadEvents} locale={locale} /> : <p role="status">{locale === 'ar' ? 'تم إيقاف التسجيل أثناء البث المباشر.' : 'Recorded playback stopped while Live is open.'}</p>) : null}
              <RecordingWindowCoverage cameraId={segment.cameraId} from={coverageFrom} to={coverageTo} locale={locale} />
              {playbackSource !== 'clip' ? <p role="status" className="text-muted-foreground text-xs">{locale === 'ar' ? 'تصدير مصدر المسجل وحذفه وإرساله إلى البحث الجنائي غير مدعومة هنا. اختر المقطع المحفوظ لاستخدام إجراءات الملف المحفوظ.' : 'Export, deletion and Forensics handoff from this recorder source are unavailable here. Choose Saved clip to use the retained file actions.'}</p> : null}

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

            <div className="flex flex-col gap-3 px-4 pb-4">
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
            </div>
          </>
        )}
    </div>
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
