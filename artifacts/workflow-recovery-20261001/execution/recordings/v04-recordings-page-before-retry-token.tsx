'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Film, Lock, Loader2, RefreshCw, Trash2, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import {
  useCameras,
  useInventoryCameras,
  useZonesRegistry,
  useAgents,
  useRecordings,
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
import { StatusDot } from '@/components/atoms/status-dot';
import { CopyButton } from '@/components/CopyButton';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { Link } from '@/i18n/navigation';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { normalizeId } from '@/lib/normalize-id';
import { humanizeCameraLabel, humanizeLocationLabel } from '@/lib/location-label';
import { recordingClipUrl, recordingThumbnailUrl } from '@/lib/media-proxy-url';
import { type RecordingSegment, type CameraStatus } from '@veyviz/shared';
import { AccessDeniedState } from '@/components/access-denied-state';
import {
  FORENSICS_SEARCH_ACCESS,
  RECORDING_DELETE_ACCESS,
  RECORDING_EXPORT_ACCESS,
  RECORDINGS_NAV_ACCESS,
  hasAccess,
  isForbiddenErrorMessage,
} from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { readRecordingDeepLink } from '@/lib/recordings-query';

type FilterCameraMeta = {
  id: string;
  segmentCameraId: string;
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

type RecordingFilterState = {
  site: string;
  cameraKey: string;
  cameraId: string;
  floorId: string;
  zoneId: string;
  label: string;
  range: TimeRangeValue;
};

const RECORDING_FILTER_DEFAULT: RecordingFilterState = {
  site: 'All Sites',
  cameraKey: 'all',
  cameraId: 'all',
  floorId: 'all',
  zoneId: 'all',
  label: '',
  range: { from: null, to: null },
};

function useRecordingFilters(cameras: FilterCameraMeta[]) {
  const searchParams = useSearchParams();
  const query = searchParams?.toString() ?? '';
  const initialFilters = useCallback(() => {
    const link = readRecordingDeepLink(new URLSearchParams(query));
    return {
      ...RECORDING_FILTER_DEFAULT,
      site: link.siteId ? normalizeId(link.siteId) : RECORDING_FILTER_DEFAULT.site,
      cameraId: link.cameraId ?? 'all',
      cameraKey: link.cameraId ?? 'all',
      floorId: link.floorId ? normalizeId(link.floorId) : 'all',
      zoneId: link.zoneId ? normalizeId(link.zoneId) : 'all',
      range: {
        from: link.from === undefined ? null : new Date(link.from),
        to: link.to === undefined ? null : new Date(link.to),
      },
    };
  }, [query]);
  const [filters, setFilters] = useState<RecordingFilterState>(initialFilters);
  useEffect(() => setFilters(initialFilters()), [initialFilters]);

  const updateFilters = useCallback(
    (patch: Partial<RecordingFilterState>) => {
      setFilters((prev) => {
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
              next.site = cameraMeta.siteId;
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
        return next;
      });
    },
    [cameras],
  );

  const reset = useCallback(() => {
    setFilters({ ...RECORDING_FILTER_DEFAULT });
  }, []);

  const filteredCameras = useMemo(() => {
    return cameras.filter((camera) => {
      if (filters.site !== 'All Sites' && camera.siteId !== filters.site) {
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
  }, [cameras, filters.floorId, filters.site, filters.zoneId]);

  useEffect(() => {
    if (!cameras.length || filters.site === 'All Sites') {
      return;
    }
    if (!cameras.some((camera) => camera.siteId === filters.site)) {
      setFilters((prev) => ({
        ...prev,
        site: 'All Sites',
        cameraKey: 'all',
        cameraId: 'all',
        floorId: 'all',
        zoneId: 'all',
      }));
    }
  }, [cameras, filters.site]);

  useEffect(() => {
    if (filters.cameraId === 'all') {
      return;
    }
    // Preserve explicit camera scope while registry data loads or the camera is unavailable.
    const camera = filteredCameras.find((entry) => entry.segmentCameraId === filters.cameraId);
    if (camera && camera.id !== filters.cameraKey) {
      setFilters((prev) => ({ ...prev, cameraKey: camera.id }));
    }
  }, [filteredCameras, filters.cameraId, filters.cameraKey]);

  useEffect(() => {
    if (!cameras.length || filters.floorId === 'all') {
      return;
    }
    if (!cameras.some((camera) => camera.floorId === filters.floorId)) {
      setFilters((prev) => ({ ...prev, floorId: 'all' }));
    }
  }, [cameras, filters.floorId]);

  useEffect(() => {
    if (!cameras.length || filters.zoneId === 'all') {
      return;
    }
    const hasZone = cameras.some(
      (camera) =>
        camera.zoneId === filters.zoneId &&
        (filters.floorId === 'all' || camera.floorId === filters.floorId),
    );
    if (!hasZone) {
      setFilters((prev) => ({ ...prev, zoneId: 'all' }));
    }
  }, [cameras, filters.floorId, filters.zoneId]);

  return {
    filters,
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
  }, [cameras, filters.cameraId, filters.site]);

  return useMemo(() => {
    const items: TimelineItem[] = [];
    const matchesFilters = (segment: RecordingSegment) => {
      const start = new Date(segment.start).getTime();
      const end = new Date(segment.end).getTime();
      if (rangeFrom && end < rangeFrom) {
        return false;
      }
      if (rangeTo && start > rangeTo) {
        return false;
      }
      if (filters.label && filters.label.length > 0) {
        if (!segment.label?.toLowerCase().includes(filters.label.toLowerCase())) {
          return false;
        }
      }
      if (filters.floorId !== 'all') {
        if (normalizeId(segment.floorId) !== filters.floorId) {
          return false;
        }
      }
      if (filters.zoneId !== 'all') {
        if (normalizeId(segment.zoneId) !== filters.zoneId) {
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
          if (camera.floorId && normalizeId(segment.floorId) !== camera.floorId) {
            return false;
          }
          if (camera.zoneId && normalizeId(segment.zoneId) !== camera.zoneId) {
            return false;
          }
          return true;
        })
        .filter(matchesFilters);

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
          label: camera.siteName || site,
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
            label: camera.floorName || floor,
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
            label: camera.zoneName || zone,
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
  ]);
}

export default function RecordingsPage() {
  const searchParams = useSearchParams();
  const linkedRecordingId = searchParams?.get('recordingId')?.trim();
  const t = useTranslations('recordings.page');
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

  const agentMap = useMemo(() => {
    return new Map(agents.map((a) => [a.id, humanizeLocationLabel(a.name, 'Floor')]));
  }, [agents]);

  const zoneMap = useMemo(() => {
    const map = new Map<string, string>();
    zones.forEach((z) => {
      if (z.id) {
        // Map both raw and normalized ID to name for maximum hit rate
        map.set(z.id, humanizeLocationLabel(z.name, 'Zone'));
        const normalized = normalizeId(z.id);
        if (normalized) map.set(normalized, humanizeLocationLabel(z.name, 'Zone'));
      }
    });
    return map;
  }, [zones]);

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
      const segmentCameraId =
        normalizeId(camera.cameraId ?? camera.id) ?? camera.cameraId ?? camera.id;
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
      const siteName = humanizeLocationLabel(siteIdRaw, 'Unassigned');

      const floorName = normalizedFloorId
        ? (agentMap.get(normalizedFloorId) ??
          humanizeLocationLabel(floorIdRaw ?? normalizedFloorId, 'Floor'))
        : undefined;

      let zoneName = normalizedZoneId
        ? (zoneMap.get(normalizedZoneId) ??
          humanizeLocationLabel(zoneIdRaw ?? normalizedZoneId, 'Zone'))
        : undefined;

      // Zone ids are stored fully qualified (`<floor>-<zone>`), so a zone label derived from one
      // repeats the floor the caller already sees. Drop the leading floor id, or the floor's
      // display name when the label was humanized from that instead.
      if (zoneName && floorIdRaw) {
        const prefix = floorIdRaw.toLowerCase();
        const floorNameLower = floorName?.toLowerCase();
        const zNameLower = zoneName.toLowerCase();

        if (zNameLower.startsWith(prefix)) {
          zoneName = zoneName.slice(prefix.length).replace(/^[\s_-]+/, '');
        } else if (
          floorNameLower &&
          floorNameLower !== 'floor' &&
          zNameLower.startsWith(floorNameLower)
        ) {
          zoneName = zoneName.slice(floorNameLower.length).replace(/^[\s_-]+/, '');
        }
      }

      entries.set(optionKey, {
        id: optionKey,
        segmentCameraId,
        name: humanizeCameraLabel(camera.name ?? camera.cameraId ?? camera.id ?? optionKey, {
          siteName,
          floorName,
          zoneName,
        }),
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
      liveCameras.forEach((camera) =>
        registerCamera({
          cameraId: camera.cameraId,
          id: camera.id,
          name: camera.name,
          site: camera.site,
          agentId: camera.agentId,
          floorLabel: camera.agentId,
          zoneId: camera.zoneId,
          zoneLabel: camera.zoneId,
          status: camera.status,
        }),
      );
    }

    return Array.from(entries.values());
  }, [inventoryCameras, liveCameras, agentMap, zoneMap]);

  const recordingFilters = useRecordingFilters(filterCameras);
  const registeredCameraIds = useMemo(
    () =>
      new Set(
        filterCameras.map(
          (camera) => normalizeId(camera.segmentCameraId) || camera.segmentCameraId,
        ),
      ),
    [filterCameras],
  );
  const { segments, loading, error, refetch } = useRecordings({
    cameraId: recordingFilters.filters.cameraId,
    from: recordingFilters.filters.range.from
      ? new Date(recordingFilters.filters.range.from).getTime()
      : undefined,
    to: recordingFilters.filters.range.to
      ? new Date(recordingFilters.filters.range.to).getTime()
      : undefined,
  });
  const timelineItems = useTimelineData(filterCameras, segments, recordingFilters.filters);

  const siteOptions = useMemo(() => {
    const entries = new Map<string, string>();
    filterCameras.forEach((camera) => {
      if (camera.siteId && !entries.has(camera.siteId)) {
        entries.set(
          camera.siteId,
          camera.siteName || humanizeLocationLabel(camera.siteId, 'Unassigned'),
        );
      }
    });
    return Array.from(entries.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [filterCameras]);

  const floorOptions = useMemo(() => {
    const entries = new Map<string, string>();
    filterCameras.forEach((camera) => {
      if (camera.floorId) {
        entries.set(camera.floorId, camera.floorName ?? camera.floorId);
      }
    });
    return Array.from(entries.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [filterCameras]);

  const zoneOptions = useMemo(
    () =>
      filterCameras
        .reduce<Array<{ id: string; name: string; floorId?: string }>>((acc, camera) => {
          if (camera.zoneId && !acc.some((entry) => entry.id === camera.zoneId)) {
            acc.push({
              id: camera.zoneId,
              name: camera.zoneName ?? camera.zoneId,
              floorId: camera.floorId,
            });
          }
          return acc;
        }, [])
        .sort((a, b) => a.name.localeCompare(b.name)),
    [filterCameras],
  );

  const zoneOptionsForFloor = useMemo(() => {
    if (recordingFilters.filters.floorId === 'all') {
      return zoneOptions;
    }
    return zoneOptions.filter((zone) => zone.floorId === recordingFilters.filters.floorId);
  }, [recordingFilters.filters.floorId, zoneOptions]);

  const [activeSegment, setActiveSegment] = useState<RecordingSegment | null>(null);
  const [linkedRecordingError, setLinkedRecordingError] = useState<string | null>(null);
  const [linkedRecordingLoading, setLinkedRecordingLoading] = useState(false);
  const [linkedRecordingAttempt, setLinkedRecordingAttempt] = useState(0);
  useEffect(() => {
    setActiveSegment(null);
    setLinkedRecordingError(null);
    setLinkedRecordingLoading(false);
    if (!linkedRecordingId) return;
    const controller = new AbortController();
    setLinkedRecordingLoading(true);
    void fetch(`/web-api/recordings/${encodeURIComponent(linkedRecordingId)}`, {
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
        const { data } = await response.json();
        if (
          !data?.id ||
          !data.cameraId ||
          !Number.isFinite(data.tStart) ||
          !Number.isFinite(data.tEnd)
        ) {
          throw new Error('The linked recording has incomplete metadata.');
        }
        if (!controller.signal.aborted) {
          setActiveSegment({
            ...data,
            start: new Date(data.tStart).toISOString(),
            end: new Date(data.tEnd).toISOString(),
            hasMedia: data.hasMedia ?? Boolean(data.vaultKey),
            meta: data.meta ?? {},
          });
        }
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setLinkedRecordingError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLinkedRecordingLoading(false);
      });
    return () => controller.abort();
  }, [linkedRecordingId, linkedRecordingAttempt]);
  const activeForensicsHref = useMemo(
    () => resolveForensicsHref(activeSegment, filterCameras),
    [activeSegment, filterCameras],
  );
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());

  const toggleCollapse = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const visibleItems = useMemo(() => {
    const result = [];
    let skipLevel = Infinity;
    // Levels: Site=0, Floor=1, Zone=2, Row=3

    const getLevel = (subtype: string) => {
      if (subtype === 'site') return 0;
      if (subtype === 'floor') return 1;
      if (subtype === 'zone') return 2;
      return 3;
    };

    for (const item of timelineItems) {
      if (item.type === 'header') {
        const level = getLevel(item.subtype);
        if (level <= skipLevel) {
          // New header at higher or same level -> stop skipping
          skipLevel = Infinity;
          result.push(item);

          if (collapsedIds.has(item.id)) {
            skipLevel = level;
          }
        }
        // else: deeper header while parent collapsed -> skip
      } else {
        // Row is level 3
        if (3 > skipLevel) {
          // skipped
        } else {
          result.push(item);
        }
      }
    }
    return result;
  }, [timelineItems, collapsedIds]);

  const parentRef = useRef<HTMLDivElement | null>(null);
  const rowVirtualizer = useVirtualizer({
    count: visibleItems.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => {
      const item = visibleItems[index];
      if (item.type === 'header') {
        return item.subtype === 'zone' ? 30 : 40;
      }
      return 160;
    },
    overscan: 6,
  });

  if (isForbiddenErrorMessage(error)) {
    return (
      <MenuRouteGate menuId="recordings">
        <AccessDeniedState title={t('accessDenied.title')} message={t('accessDenied.message')} />
      </MenuRouteGate>
    );
  }

  return (
    <MenuRouteGate menuId="recordings">
      <div className="flex h-full flex-col">
        <header className="border-border/70 bg-background/90 dark:bg-background/60 sticky top-0 z-10 border-b px-4 py-4 backdrop-blur sm:px-6 sm:py-5">
          <div className="flex w-full flex-col gap-4">
            <div>
              <h1 className="text-xl font-bold tracking-tight">{t('title')}</h1>
              <p className="text-muted-foreground text-xs font-medium">{t('description')}</p>
            </div>

            <div className="border-border/60 bg-card/40 rounded-xl border px-4 py-3 shadow-sm">
              <div className="flex w-full flex-col gap-4 text-sm xl:flex-row xl:items-end xl:gap-6">
                <div className="flex w-full flex-col gap-3 lg:flex-row lg:flex-wrap">
                  <div className="flex w-full flex-col gap-1 sm:min-w-[200px] lg:min-w-[160px] lg:flex-1">
                    <Label className="text-muted-foreground text-xs uppercase tracking-wide">
                      {t('filters.site')}
                    </Label>
                    <Select
                      value={recordingFilters.filters.site}
                      onValueChange={(value) =>
                        recordingFilters.updateFilters({
                          site: value,
                          cameraKey: 'all',
                          cameraId: 'all',
                          floorId: 'all',
                          zoneId: 'all',
                        })
                      }
                    >
                      <SelectTrigger id="recordings-site" className="h-9">
                        <SelectValue placeholder={t('filters.site')} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="All Sites">{t('filters.allSites')}</SelectItem>
                        {siteOptions.map(([siteId, siteName]) => (
                          <SelectItem key={siteId} value={siteId}>
                            {siteName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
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
                <div className="w-full xl:min-w-[320px] xl:flex-1">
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
        {error && !loading && timelineItems.length > 0 ? (
          <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 sm:px-6 dark:text-amber-300">
            {t('states.loadWarning')}
          </div>
        ) : null}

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
            <div ref={parentRef} className="h-full overflow-auto">
              <div style={{ height: `${rowVirtualizer.getTotalSize()}px` }} className="relative">
                {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                  const item = visibleItems[virtualRow.index];
                  return (
                    <div
                      key={virtualRow.key}
                      className="absolute left-0 top-0 w-full"
                      style={{ transform: `translateY(${virtualRow.start}px)` }}
                    >
                      {item.type === 'header' ? (
                        <div
                          className={cn(
                            'border-border/40 flex select-none items-center border-b px-4 text-xs font-semibold uppercase tracking-wide',
                            item.subtype === 'site'
                              ? 'bg-muted/50 text-foreground sticky top-0 z-10 h-[40px] pl-6'
                              : item.subtype === 'floor'
                                ? 'bg-muted/20 text-muted-foreground border-l-primary/10 ml-4 h-[40px] border-l'
                                : 'text-primary border-l-primary/20 ml-8 h-[30px] border-l',
                          )}
                        >
                          <button
                            onClick={() => toggleCollapse(item.id)}
                            className="focus-visible:ring-primary/20 flex h-full w-full items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset"
                          >
                            <span
                              className={cn(
                                'rounded-sm p-0.5 transition-transform hover:bg-black/5 dark:hover:bg-white/10',
                                collapsedIds.has(item.id) ? '' : 'rotate-90',
                              )}
                            >
                              <ChevronRight className="h-4 w-4" />
                            </span>

                            {item.subtype === 'site' && (
                              <span className="bg-primary/10 text-primary rounded px-1.5 py-0.5 text-[10px]">
                                {t('groups.site')}
                              </span>
                            )}
                            {item.subtype === 'floor' && (
                              <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[10px]">
                                {t('groups.floor')}
                              </span>
                            )}
                            {item.subtype === 'zone' && (
                              <span className="text-primary/70 text-[10px]">
                                {t('groups.zone')}
                              </span>
                            )}

                            <span>{item.label}</span>
                          </button>
                        </div>
                      ) : (
                        <TimelineRow
                          camera={item.camera}
                          segments={item.segments}
                          onSelectSegment={setActiveSegment}
                          range={recordingFilters.filters.range}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <RecordingDrawer
          segment={activeSegment}
          canDelete={hasAccess(access, RECORDING_DELETE_ACCESS)}
          canExport={hasAccess(access, RECORDING_EXPORT_ACCESS)}
          canPlayback={hasAccess(access, RECORDINGS_NAV_ACCESS)}
          canSendToForensics={canSendToForensics}
          isUnregisteredCamera={
            activeSegment
              ? !registeredCameraIds.has(
                  normalizeId(activeSegment.cameraId) || activeSegment.cameraId,
                )
              : false
          }
          forensicsHref={activeForensicsHref}
          onClose={() => setActiveSegment(null)}
          onDeleted={() => {
            setActiveSegment(null);
            refetch();
          }}
        />
      </div>
    </MenuRouteGate>
  );
}

function TimelineRow({
  camera,
  segments,
  onSelectSegment,
  range,
}: {
  camera: FilterCameraMeta;
  segments: RecordingSegment[];
  onSelectSegment: (segment: RecordingSegment) => void;
  range: TimeRangeValue;
}) {
  const t = useTranslations('recordings.page');
  return (
    <div className="flex gap-4 px-6 py-4">
      <div className="w-48 space-y-1">
        <div className="text-foreground flex items-center gap-2 text-sm font-medium">
          <StatusDot status={camera.status} />
          {camera.name}
        </div>
        <p className="text-muted-foreground text-xs">{camera.siteName}</p>
        {camera.isFallback && (
          <p className="text-muted-foreground text-xs">{t('row.cameraNotInList')}</p>
        )}
      </div>
      <div className="border-border/60 bg-muted/10 relative flex-1 rounded-lg border p-3">
        <div className="text-muted-foreground flex items-center gap-2 text-xs">
          <Badge variant="outline">{t('row.clipCount', { count: segments.length })}</Badge>
        </div>
        <div className="mt-3 flex h-32 items-stretch gap-2 overflow-x-auto pb-1">
          {segments.map((segment) => {
            const labelLower = (segment.label ?? '').toLowerCase();
            const isImportant =
              labelLower.includes('threshold') ||
              labelLower.includes('motion') ||
              labelLower.includes('alert');
            return (
              <button
                key={segment.id}
                type="button"
                onClick={() => onSelectSegment(segment)}
                className={cn(
                  'border-border/60 hover:bg-primary/20 focus-visible:ring-ring group relative flex h-full flex-1 scroll-mt-40 flex-col overflow-hidden rounded-md border text-left transition focus-visible:outline-none focus-visible:ring-2',
                  isImportant
                    ? 'border-l-2 border-l-red-500 bg-red-500/10'
                    : 'bg-primary/10 border-l-2 border-l-sky-500',
                )}
                style={{
                  flexBasis: `${calculateSegmentWidth(segment, range)}%`,
                  minWidth: '120px',
                }}
                aria-label={t('row.openClipAria', {
                  label: segment.label ?? t('row.defaultClipName'),
                  duration: formatDuration(segment.start, segment.end),
                })}
              >
                {(segment.hasMedia ?? Boolean(segment.vaultKey)) ? (
                  <span
                    className="from-primary/20 to-muted/30 text-muted-foreground relative flex aspect-video w-full items-center justify-center overflow-hidden border-b border-white/10 bg-gradient-to-br"
                    aria-label={t('row.clipPreviewAria', {
                      label: segment.label ?? t('row.defaultClipName'),
                    })}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- Authenticated BFF media route cannot use Next image optimization. */}
                    <img
                      src={recordingThumbnailUrl(segment.id)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="absolute inset-0 h-full w-full object-cover"
                      onError={(event) => {
                        event.currentTarget.style.display = 'none';
                      }}
                    />
                    <Film className="h-5 w-5" aria-hidden />
                  </span>
                ) : null}
                <span className="block px-3 py-2">
                  <span
                    className={cn(
                      'flex items-center gap-1 text-xs font-semibold',
                      isImportant ? 'text-red-800 dark:text-red-300' : 'text-foreground',
                    )}
                  >
                    {segment.label ?? t('row.defaultClipName')}
                    {(segment.hasMedia ?? Boolean(segment.vaultKey)) && (
                      <Lock className="h-3 w-3" aria-hidden />
                    )}
                  </span>
                  <span className="text-muted-foreground mt-1 block text-[11px]">
                    {formatDuration(segment.start, segment.end)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function RecordingDrawer({
  segment,
  canDelete,
  canExport,
  canPlayback,
  canSendToForensics,
  isUnregisteredCamera,
  forensicsHref,
  onClose,
  onDeleted,
}: {
  segment: RecordingSegment | null;
  canDelete: boolean;
  canExport: boolean;
  canPlayback: boolean;
  canSendToForensics: boolean;
  isUnregisteredCamera: boolean;
  forensicsHref?: string | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const t = useTranslations('recordings.page.drawer');
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [clipReloadToken, setClipReloadToken] = useState(0);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteConfirmValue, setDeleteConfirmValue] = useState('');
  const clipUrl = segment && canPlayback ? recordingClipUrl(segment.id) : null;

  useEffect(() => {
    if (!segment) {
      setUrlError(null);
      return;
    }

    if (!canPlayback) {
      setUrlError(t('playbackNotAllowed'));
      return;
    }

    if (typeof window !== 'undefined' && !window.navigator.onLine) {
      setUrlError(t('playbackOffline'));
      return;
    }

    setUrlError(null);
  }, [canPlayback, segment, clipReloadToken, t]);

  useEffect(() => {
    setClipReloadToken(0);
    setDeleteConfirmOpen(false);
    setDeleteConfirmValue('');
  }, [segment?.id]);

  const refreshLink = useCallback(() => {
    setClipReloadToken((value) => value + 1);
    videoRef.current?.load();
  }, []);

  const deleteConfirmationToken = segment?.id ?? segment?.label ?? '';
  const deleteConfirmationMatches =
    deleteConfirmationToken.length > 0 && deleteConfirmValue.trim() === deleteConfirmationToken;

  const handleDelete = useCallback(async () => {
    if (!segment || !deleteConfirmationMatches) {
      return;
    }
    try {
      setDeleteLoading(true);
      const response = await fetch(`/web-api/recordings/${encodeURIComponent(segment.id)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        throw new Error(`Delete failed with status ${response.status}`);
      }
      toast({
        title: t('deleteSuccessTitle'),
        description: t('deleteSuccessMessage'),
      });
      setDeleteConfirmOpen(false);
      setDeleteConfirmValue('');
      onDeleted();
      onClose();
    } catch {
      // The failure reason is for the log, not for the person: a status code tells them nothing
      // they can act on, so the toast says what happened and who can help instead.
      toast({
        title: t('deleteErrorTitle'),
        description: t('deleteErrorMessage'),
        variant: 'destructive',
      });
    } finally {
      setDeleteLoading(false);
    }
  }, [deleteConfirmationMatches, segment, onClose, onDeleted, t]);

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
  }, [segment]);

  const segmentContextLabels = useMemo(() => {
    if (!segment) {
      return [] as string[];
    }
    const floorName = humanizeLocationLabel(segment.floorName ?? segment.floorId, '');
    const zoneName = humanizeLocationLabel(segment.zoneName ?? segment.zoneId, '');
    const cameraName = humanizeCameraLabel(segment.cameraName ?? segment.cameraId, {
      floorName,
      zoneName,
    });
    return [cameraName, floorName, zoneName].filter(Boolean);
  }, [segment]);

  return (
    <Drawer open={!!segment} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent side="right" className="w-full max-w-xl">
        {segment && (
          <>
            <DrawerHeader>
              <DrawerTitle className="text-lg font-semibold">
                {segment.label ?? t('defaultClipName')}
              </DrawerTitle>
              <DrawerDescription className="text-muted-foreground text-sm">
                {new Date(segment.start).toLocaleString()} —{' '}
                {new Date(segment.end).toLocaleString()}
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
              <div className="border-border/60 relative aspect-video w-full overflow-hidden rounded-lg border bg-black/40">
                {clipUrl && !urlError ? (
                  <video
                    key={`${clipUrl}:${clipReloadToken}`}
                    ref={videoRef}
                    className="h-full w-full bg-black"
                    src={clipUrl}
                    controls
                    autoPlay
                    playsInline
                    onError={(event) => {
                      event.currentTarget.removeAttribute('src');
                      event.currentTarget.load();
                      setUrlError(t('playbackUnavailable'));
                    }}
                  />
                ) : (
                  <div
                    role="alert"
                    className="text-muted-foreground flex h-full items-center justify-center"
                  >
                    <span className="text-sm">{urlError ?? t('playbackUnavailable')}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="text-muted-foreground font-medium">{t('privateClipLink')}</span>
                <span className="text-foreground/80 font-mono text-xs" title={clipUrl ?? undefined}>
                  {clipUrl ? truncateUrl(clipUrl) : (urlError ?? t('linkUnavailable'))}
                </span>
                {canExport ? (
                  <CopyButton
                    text={clipUrl ?? ''}
                    label={t('copyPrivateClipLink')}
                    disabled={!clipUrl}
                  />
                ) : null}
                {canPlayback ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={refreshLink}
                    disabled={!clipUrl}
                    className="gap-2"
                  >
                    <RefreshCw className="h-4 w-4" />
                    {t('refreshLink')}
                  </Button>
                ) : null}
              </div>
            </div>

            <DrawerFooter className="flex flex-col gap-3 px-4">
              {canDelete && deleteConfirmOpen ? (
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
                      disabled={deleteLoading || !deleteConfirmationMatches}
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
                  {canSendToForensics && forensicsHref ? (
                    <Button asChild variant="outline" type="button">
                      <Link href={forensicsHref}>{t('sendToForensics')}</Link>
                    </Button>
                  ) : null}
                  {canDelete ? (
                    <Button
                      variant="destructive"
                      type="button"
                      onClick={() => setDeleteConfirmOpen(true)}
                      disabled={deleteLoading || deleteConfirmOpen}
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

function calculateSegmentWidth(segment: RecordingSegment, range: TimeRangeValue) {
  if (!range.from || !range.to) {
    return 100;
  }

  const rangeStart = new Date(range.from).getTime();
  const rangeEnd = new Date(range.to).getTime();
  const totalRange = Math.max(rangeEnd - rangeStart, 1);

  const segmentStart = new Date(segment.start).getTime();
  const segmentEnd = new Date(segment.end).getTime();
  const segmentDuration = Math.max(segmentEnd - segmentStart, 1);

  return Math.max((segmentDuration / totalRange) * 100, 5);
}

function formatDuration(start: string, end: string) {
  const startDate = new Date(start);
  const endDate = new Date(end);
  const durationMs = Math.abs(endDate.getTime() - startDate.getTime());
  const minutes = Math.floor(durationMs / 60000);
  const seconds = Math.floor((durationMs % 60000) / 1000)
    .toString()
    .padStart(2, '0');

  return `${minutes}m ${seconds}s`;
}

function truncateUrl(url: string, max = 64) {
  if (url.length <= max) {
    return url;
  }

  const half = Math.floor(max / 2);
  return `${url.slice(0, half - 1)}...${url.slice(-half + 2)}`;
}

function resolveForensicsHref(segment: RecordingSegment | null, cameras: FilterCameraMeta[]) {
  if (!segment) {
    return null;
  }

  const cameraMatch = cameras.find(
    (camera) =>
      normalizeId(camera.segmentCameraId) === normalizeId(segment.cameraId) ||
      normalizeId(camera.id) === normalizeId(segment.cameraId),
  );

  const params = new URLSearchParams();
  params.set('recordingId', segment.id);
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
