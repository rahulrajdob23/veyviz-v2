'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { LiveCamera } from '@/lib/live-camera';
import { useAgents, useLiveCameraPage, useZonesRegistry } from '@/hooks/use-mock-data';
import { useLiveGridStore, type StreamQuality } from '@/store/live-grid';
import { CameraCard } from '@/components/atoms/camera-card';
import { useResizeObserver } from '@/hooks/use-resize-observer';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import WebRTCPlayer, { type WebRTCPlaybackState } from '@/components/webrtc/WebRTCPlayer';
import { prepareLiveNetwork, invalidateLiveNetwork } from '@/components/webrtc/WebRTCPlayer';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import PTZPad from '@/components/PTZPad';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { StatusDot } from '@/components/atoms/status-dot';
import { toast } from '@/hooks/use-toast';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AccessDeniedState } from '@/components/access-denied-state';
import { LIVE_PTZ_ACCESS, hasAccess, isForbiddenErrorMessage } from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { cn } from '@/lib/utils';
import {
  useViewerHdLease,
  type ViewerHdLeaseLostEvent,
  type ViewerHdStartReason,
} from '@/hooks/use-viewer-hd-lease';
import { useLocale, useTranslations } from 'next-intl';
import { useFiltersStore } from '@/store/filters';
import { useSearchParams } from 'next/navigation';

import { ChevronDown, ChevronRight, Maximize2, Minimize2 } from 'lucide-react';

const CARD_MIN_WIDTH = 320;
const COMPACT_CARD_MIN_WIDTH = 280;
const GAP = 24;
const UNASSIGNED_AGENT_ID = '__unassigned__';

export function LiveGrid({ allowedCameraIds, requiredSiteId, renderCurrentPage }: { allowedCameraIds?: readonly string[]; requiredSiteId?: string; renderCurrentPage?: (cameras: readonly LiveCamera[]) => ReactNode } = {}) {
  const searchParams = useSearchParams();
  const linkedCameraId = searchParams?.get('cameraId')?.trim() ?? '';
  const page = useLiveCameraPage({ allowedCameraIds, requiredSiteId, linkedCameraId });
  const { cameras: authorizedCameras, loading, error } = page;
  // Configuration references are canonical registry IDs; an empty set intentionally shows nothing.
  const allowedKey = allowedCameraIds === undefined ? undefined : JSON.stringify([...allowedCameraIds].sort());
  const allowed = useMemo(() => allowedKey === undefined ? null : new Set<string>(JSON.parse(allowedKey)), [allowedKey]);
  const cameras = useMemo(() => authorizedCameras.filter(camera => (allowed === null || allowed.has(camera.id)) && (!requiredSiteId || ((camera as LiveCamera & { siteId?: string }).siteId ?? camera.site) === requiredSiteId)), [authorizedCameras, allowed, requiredSiteId]);
  const currentAllowed = useRef(new Set<string>()); currentAllowed.current = new Set(cameras.map(camera => camera.id));
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const networkConfiguration = JSON.stringify(
    cameras.map((camera) => [
      camera.id,
      camera.agentId,
      camera.status,
      camera.streams,
      camera.streamCapabilities,
    ]),
  );
  const networkScope = useAuthenticatedScope();
  useEffect(() => {
    const prepare = () => {
      invalidateLiveNetwork();
      if (networkScope && (allowed === null || cameras.length > 0)) void prepareLiveNetwork(networkScope);
    };
    prepare();
    window.addEventListener('online', prepare);
    window.addEventListener('offline', invalidateLiveNetwork);
    const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
    connection?.addEventListener('change', prepare);
    return () => {
      invalidateLiveNetwork();
      window.removeEventListener('online', prepare);
      window.removeEventListener('offline', invalidateLiveNetwork);
      connection?.removeEventListener('change', prepare);
    };
  }, [networkScope, networkConfiguration, allowed, cameras.length]);
  const t = useTranslations('live.grid');
  const locale = useLocale();
  const linkedCamera = useMemo(
    () =>
      cameras.find(
        (camera) =>
          normalizeId(camera.id) === normalizeId(linkedCameraId) ||
          normalizeId(camera.cameraId) === normalizeId(linkedCameraId),
      ),
    [cameras, linkedCameraId],
  );
  const appliedLinkedCameraRef = useRef('');
  const selectedSiteId = useFiltersStore((state) => state.siteId);
  const { agents } = useAgents();
  const { zones } = useZonesRegistry();
  const parentRef = useRef<HTMLDivElement | null>(null);
  const hasScrolled = useRef(false);
  const canStartViewportImmediately = useCallback(
    () => !hasScrolled.current && parentRef.current?.scrollTop === 0 && window.scrollY === 0,
    [],
  );
  const { ref: shellRef, size } = useResizeObserver<HTMLDivElement>();
  const [agentFilter, setAgentFilter] = useState<'all' | string>('all');
  const [zoneFilter, setZoneFilter] = useState<'all' | string>('all');
  const [collapsedSites, setCollapsedSites] = useState<Set<string>>(new Set());

  const toggleSite = (site: string) => {
    setCollapsedSites((prev) => {
      const next = new Set(prev);
      if (next.has(site)) {
        next.delete(site);
      } else {
        next.add(site);
      }
      return next;
    });
  };

  const agentNameMap = useMemo(() => {
    const map = new Map<string, string>();
    agents.forEach((agent) => {
      const label = agent.name?.trim() || (allowed === null ? formatFromSlug(agent.id) : locale.startsWith('ar') ? 'الطابق غير متاح' : 'Floor unavailable');
      if (agent.id) {
        map.set(agent.id, label);
        map.set(normalizeId(agent.id), label);
      }
    });
    return map;
  }, [agents, allowed, locale]);

  const zoneNameMap = useMemo(() => {
    const map = new Map<string, string>();
    zones.forEach((zone) => {
      if (!zone.id) return;
      const label = zone.name?.trim() || (allowed === null ? formatFromSlug(zone.id) : locale.startsWith('ar') ? 'المنطقة غير متاحة' : 'Zone unavailable');
      map.set(zone.id, label);
      map.set(normalizeId(zone.id), label);
    });
    return map;
  }, [zones, allowed, locale]);

  const agentOptions = useMemo(() => {
    const map = new Map<string, string>();
    cameras.forEach((camera) => {
      const id = camera.agentId?.trim();
      if (!id) {
        return;
      }
      const label =
        camera.floorLabel?.trim() ??
        agentNameMap.get(id) ??
        agentNameMap.get(normalizeId(id)) ??
        (allowed === null ? formatFromSlug(id) : locale.startsWith('ar') ? 'الطابق غير متاح' : 'Floor unavailable');
      map.set(id, label);
    });
    if (cameras.some((camera) => !camera.agentId)) {
      map.set(UNASSIGNED_AGENT_ID, t('unassignedFloor'));
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [cameras, agentNameMap, t, allowed, locale]);

  const zoneOptions = useMemo(() => {
    const map = new Map<string, string>();
    cameras.forEach((camera) => {
      if (agentFilter !== 'all') {
        if (agentFilter === UNASSIGNED_AGENT_ID) {
          if (camera.agentId) return;
        } else if (camera.agentId !== agentFilter) {
          return;
        }
      }
      const zoneId = camera.zoneId?.trim();
      if (zoneId) {
        const normalized = normalizeId(zoneId);
        const label =
          camera.zoneLabel?.trim() ??
          zoneNameMap.get(zoneId) ??
          zoneNameMap.get(normalized) ??
          (allowed === null ? formatFromSlug(zoneId) : locale.startsWith('ar') ? 'المنطقة غير متاحة' : 'Zone unavailable');
        map.set(zoneId, label);
      }
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [agentFilter, cameras, zoneNameMap, allowed, locale]);

  const filteredCameras = useMemo(() => {
    const filtered = cameras.filter((camera) => {
      if (selectedSiteId !== 'all' && normalizeId(camera.site) !== normalizeId(selectedSiteId)) {
        return false;
      }

      if (agentFilter !== 'all') {
        if (agentFilter === UNASSIGNED_AGENT_ID) {
          if (camera.agentId) return false;
        } else if (camera.agentId !== agentFilter) {
          return false;
        }
      }

      if (zoneFilter !== 'all' && camera.zoneId !== zoneFilter) {
        return false;
      }

      return true;
    });

    return filtered.sort((a, b) => {
      // 0. Sort by Site (grouping key)
      const siteA = a.site?.trim() ?? 'unassigned';
      const siteB = b.site?.trim() ?? 'unassigned';
      const diffSite = siteA.localeCompare(siteB);
      if (diffSite !== 0) return diffSite;

      // 1. Sort by Agent/Floor ID
      const agentA = a.agentId ?? '';
      const agentB = b.agentId ?? '';
      const diffAgent = agentA.localeCompare(agentB);
      if (diffAgent !== 0) return diffAgent;

      // 2. Sort by Zone ID
      const zoneA = a.zoneId ?? '';
      const zoneB = b.zoneId ?? '';
      const diffZone = zoneA.localeCompare(zoneB);
      if (diffZone !== 0) return diffZone;

      // 3. Sort by Camera Name
      const nameA = a.name ?? a.id;
      const nameB = b.name ?? b.id;
      return nameA.localeCompare(nameB);
    });
  }, [cameras, selectedSiteId, agentFilter, zoneFilter]);

  useEffect(() => {
    setZoneFilter('all');
  }, [agentFilter]);

  useEffect(() => {
    setAgentFilter('all');
    setZoneFilter('all');
    setCollapsedSites(new Set());
  }, [selectedSiteId]);

  useEffect(() => {
    if (zoneOptions.length === 0 && zoneFilter !== 'all') {
      setZoneFilter('all');
    }
  }, [zoneOptions, zoneFilter]);

  const { columns, rowHeight } = useMemo(() => {
    if (size.width === 0) {
      return { columns: 3, rowHeight: 300 };
    }
    const cardMinWidth = size.width < 640 ? COMPACT_CARD_MIN_WIDTH : CARD_MIN_WIDTH;
    const availableWidth = size.width - (size.width < 640 ? 32 : 48);
    const estimatedCols = Math.max(1, Math.floor((availableWidth + GAP) / (cardMinWidth + GAP)));
    const cols = Math.min(4, Math.max(1, estimatedCols));

    // Calculate precise card height based on width to avoid overlap
    const colWidth = (availableWidth - (cols - 1) * GAP) / cols;
    // Card overhead: p-4 top/bottom (32) + header (52) + gap-4 (16) ~= 100px
    const height = Math.ceil(100 + (colWidth - 32) * (9 / 16));

    return { columns: cols, rowHeight: height };
  }, [size.width]);

  // Flattened grid structure for virtualization with site headers
  const gridItems = useMemo(() => {
    const items: Array<{
      type: 'header' | 'row';
      id: string;
      siteKey?: string;
      label?: string;
      cameras?: LiveCamera[];
      startIndex?: number;
    }> = [];

    // Group by site
    const grouped = new Map<string, LiveCamera[]>();
    filteredCameras.forEach((camera) => {
      const site = camera.site?.trim() || 'Unassigned';
      if (!grouped.has(site)) {
        grouped.set(site, []);
      }
      grouped.get(site)!.push(camera);
    });

    // Sort sites alphabetically (unassigned usually last or first, treating as string here)
    const sortedSites = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));

    sortedSites.forEach((site) => {
      items.push({
        type: 'header',
        id: `header-${site}`,
        siteKey: site,
        label: grouped.get(site)!.find((camera) => camera.site?.trim())?.site?.trim() ?? t('unassigned'),
      });

      if (collapsedSites.has(site)) {
        return;
      }

      const siteCameras = grouped.get(site)!;
      for (let i = 0; i < siteCameras.length; i += columns) {
        const chunk = siteCameras.slice(i, i + columns);
        items.push({
          type: 'row',
          id: `row-${site}-${i}`,
          cameras: chunk,
          startIndex: i,
        });
      }
    });

    return items;
  }, [filteredCameras, columns, collapsedSites, t]);

  const rowVirtualizer = useVirtualizer({
    count: gridItems.length,
    getItemKey: (index) => gridItems[index]?.id ?? index,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => {
      const item = gridItems[index];
      return item.type === 'header' ? 60 : rowHeight + GAP;
    },
    measureElement: (element) => {
      const index = Number(element.getAttribute('data-index') ?? '-1');
      const item = Number.isNaN(index) ? undefined : gridItems[index];
      const measuredHeight = element.getBoundingClientRect().height;

      return item?.type === 'row' ? measuredHeight + GAP : measuredHeight;
    },
    overscan: 2,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [columns, gridItems.length, rowHeight, rowVirtualizer]);

  const {
    focusedIndex,
    setFocusedIndex,
    fullscreenCameraId,
    setFullscreenCamera,
    qualityByCamera,
    setCameraQuality,
    resetLiveGrid,
  } = useLiveGridStore((state) => ({
    focusedIndex: state.focusedIndex,
    setFocusedIndex: state.setFocusedIndex,
    fullscreenCameraId: state.fullscreenCameraId,
    setFullscreenCamera: state.setFullscreenCamera,
    qualityByCamera: state.qualityByCamera,
    setCameraQuality: state.setCameraQuality,
    resetLiveGrid: state.reset,
  }));
  useEffect(() => {
    const linkedCameraKey = normalizeId(linkedCameraId);
    if (
      !linkedCameraKey ||
      loading ||
      !linkedCamera ||
      appliedLinkedCameraRef.current === linkedCameraKey
    ) {
      return;
    }
    appliedLinkedCameraRef.current = linkedCameraKey;
    if (fullscreenCameraId !== linkedCamera.id) {
      setFullscreenCamera(linkedCamera.id);
    }
  }, [fullscreenCameraId, linkedCamera, linkedCameraId, loading, setFullscreenCamera]);
  const hdRequestGenerationRef = useRef(new Map<string, number>());
  const hdRequestSequenceRef = useRef(0);
  const beginHdRequest = (cameraId: string) => {
    const generation = ++hdRequestSequenceRef.current;
    hdRequestGenerationRef.current.set(cameraId, generation);
    return generation;
  };
  const invalidateHdRequest = useCallback((cameraId: string) => {
    hdRequestGenerationRef.current.delete(cameraId);
  }, []);
  const activeHdCameraIdsRef = useRef<Set<string>>(new Set());
  const activeHdTargetsRef = useRef(new Map<string, { agentId?: string; cameraId: string }>());
  const viewportVisibleCameraIdsRef = useRef<Set<string>>(new Set());
  const [hdErrorsByCamera, setHdErrorsByCamera] = useState<Record<string, string>>({});
  const viewerHdLeaseRef = useRef<ReturnType<typeof useViewerHdLease> | null>(null);
  const handleViewerHdLeaseLost = useCallback(
    (event: ViewerHdLeaseLostEvent) => {
      const camera = cameras.find(
        (item) =>
          item.agentId?.trim() === event.agentId && resolveHdCameraId(item) === event.cameraId,
      );
      if (!camera) {
        return;
      }
      invalidateHdRequest(camera.id);
      void viewerHdLeaseRef.current?.stop('camera_changed', { agentId: event.agentId, cameraId: event.cameraId }).catch(() => false);
      activeHdCameraIdsRef.current.delete(camera.id);
      activeHdTargetsRef.current.delete(camera.id);
      setCameraQuality(camera.id, 'sd');
      setHdErrorsByCamera((current) => ({
        ...current,
        [camera.id]: t('hdLeaseExpired'),
      }));
    },
    [cameras, setCameraQuality, t],
  );
  const viewerHdLease = useViewerHdLease({ onLeaseLost: handleViewerHdLeaseLost });
  viewerHdLeaseRef.current = viewerHdLease;

  const handleCameraQualityChange = useCallback(
    async (
      camera: LiveCamera,
      next: StreamQuality,
      reason: ViewerHdStartReason = 'user_selected_hd',
    ) => {
      if (!mounted.current || !currentAllowed.current.has(camera.id)) return false;
      setHdErrorsByCamera((current) => {
        if (!current[camera.id]) return current;
        const nextErrors = { ...current };
        delete nextErrors[camera.id];
        return nextErrors;
      });
      if (next === 'hd') {
        const generation = beginHdRequest(camera.id);
        const target = { agentId: camera.agentId?.trim(), cameraId: resolveHdCameraId(camera) };
        activeHdTargetsRef.current.set(camera.id, target);
        activeHdCameraIdsRef.current.add(camera.id);
        try {
          const started = await viewerHdLease.start(target, reason);
          if (hdRequestGenerationRef.current.get(camera.id) !== generation) return false;
          if (!started) {
            throw new Error(t('hdUnavailable'));
          }
          if (!mounted.current || !currentAllowed.current.has(camera.id) || !activeHdCameraIdsRef.current.has(camera.id)) {
            activeHdCameraIdsRef.current.delete(camera.id);
            activeHdTargetsRef.current.delete(camera.id);
            setCameraQuality(camera.id, 'sd');
            void viewerHdLease.stop('camera_changed', target).catch(() => false);
            return false;
          }
          activeHdCameraIdsRef.current.add(camera.id);
          setCameraQuality(camera.id, 'hd');
          return true;
        } catch (error) {
          if (hdRequestGenerationRef.current.get(camera.id) !== generation) return false;
          invalidateHdRequest(camera.id);
          activeHdCameraIdsRef.current.delete(camera.id);
          activeHdTargetsRef.current.delete(camera.id);
          setCameraQuality(camera.id, 'sd');
          setHdErrorsByCamera((current) => ({
            ...current,
            [camera.id]:
              error instanceof Error && error.message.trim()
                ? error.message
                : t('hdUnavailable'),
          }));
          return false;
        }
      } else {
        const generation = beginHdRequest(camera.id);
        if (activeHdCameraIdsRef.current.has(camera.id)) {
          activeHdCameraIdsRef.current.delete(camera.id);
          activeHdTargetsRef.current.delete(camera.id);
          await viewerHdLease
            .stop('user_selected_sd', {
              agentId: camera.agentId?.trim(),
              cameraId: resolveHdCameraId(camera),
            })
            .catch(() => false);
        }
        if (hdRequestGenerationRef.current.get(camera.id) !== generation) return false;
        invalidateHdRequest(camera.id);
        setCameraQuality(camera.id, 'sd');
        return true;
      }
    },
    [setCameraQuality, viewerHdLease, t],
  );

  const handleViewportDemandChange = useCallback(
    (camera: LiveCamera, active: boolean) => {
      if (active) {
        viewportVisibleCameraIdsRef.current.add(camera.id);
        return;
      }
      viewportVisibleCameraIdsRef.current.delete(camera.id);
      if (!activeHdCameraIdsRef.current.has(camera.id)) {
        return;
      }
      invalidateHdRequest(camera.id);
      activeHdCameraIdsRef.current.delete(camera.id);
      activeHdTargetsRef.current.delete(camera.id);
      setCameraQuality(camera.id, 'sd');
      void viewerHdLease
        .stop('camera_changed', {
          agentId: camera.agentId?.trim(),
          cameraId: resolveHdCameraId(camera),
        })
        .catch(() => false);
    },
    [setCameraQuality, viewerHdLease],
  );

  const handleCameraHdPlaybackFailure = useCallback(
    async (camera: LiveCamera) => {
      invalidateHdRequest(camera.id);
      activeHdCameraIdsRef.current.delete(camera.id);
      activeHdTargetsRef.current.delete(camera.id);
      setCameraQuality(camera.id, 'sd');
      setHdErrorsByCamera((current) => ({
        ...current,
        [camera.id]: 'HD failed. SD playback resumed.',
      }));
      await viewerHdLease
        .stop('playback_failed', {
          agentId: camera.agentId?.trim(),
          cameraId: resolveHdCameraId(camera),
        })
        .catch(() => false);
    },
    [setCameraQuality, viewerHdLease],
  );

  const handleFullscreenClose = useCallback(() => {
    const camera = cameras.find((item) => item.id === fullscreenCameraId);
    const fullscreenOwnsActiveHd =
      Boolean(camera) && activeHdCameraIdsRef.current.has(camera?.id ?? '');
    if (camera && (fullscreenOwnsActiveHd || (qualityByCamera[camera.id] ?? 'sd') === 'hd')) {
      if (activeHdCameraIdsRef.current.has(camera.id)) {
        invalidateHdRequest(camera.id);
        activeHdCameraIdsRef.current.delete(camera.id);
        activeHdTargetsRef.current.delete(camera.id);
        void viewerHdLease.stop('fullscreen_closed', {
          agentId: camera.agentId?.trim(),
          cameraId: resolveHdCameraId(camera),
        });
      }
      setCameraQuality(camera.id, 'sd');
    }
    setFullscreenCamera(null);
  }, [
    cameras,
    fullscreenCameraId,
    qualityByCamera,
    setCameraQuality,
    setFullscreenCamera,
    viewerHdLease,
  ]);

  const changePage = (direction: 'next' | 'previous') => {
    if (direction === 'next' ? !page.canNext : !page.canPrevious) return;
    currentAllowed.current.clear();
    hdRequestGenerationRef.current.clear();
    setFullscreenCamera(null);
    for (const [cameraId, target] of activeHdTargetsRef.current) {
      invalidateHdRequest(cameraId);
      setCameraQuality(cameraId, 'sd');
      void viewerHdLease.stop('camera_changed', target).catch(() => false);
    }
    activeHdTargetsRef.current.clear();
    activeHdCameraIdsRef.current.clear();
    setFocusedIndex(0);
    setAgentFilter('all');
    setZoneFilter('all');
    setCollapsedSites(new Set());
    if (direction === 'next') page.next(); else page.previous();
  };

  useEffect(() => {
    if (
      fullscreenCameraId &&
      fullscreenCameraId !== linkedCamera?.id &&
      !filteredCameras.some((camera) => camera.id === fullscreenCameraId)
    ) {
      setFullscreenCamera(null);
    }
  }, [filteredCameras, fullscreenCameraId, linkedCamera?.id, setFullscreenCamera]);

  useEffect(() => {
    const activeHdCameraIds = activeHdCameraIdsRef.current;
    return () => {
      hdRequestGenerationRef.current.clear();
      activeHdCameraIds.clear();
      activeHdTargetsRef.current.clear();
      resetLiveGrid();
    };
  }, [resetLiveGrid]);

  useEffect(() => {
    const visibleCameraIds = new Set(filteredCameras.map((camera) => camera.id));
    for (const cameraId of hdRequestGenerationRef.current.keys()) {
      if (!visibleCameraIds.has(cameraId)) invalidateHdRequest(cameraId);
    }
    for (const activeHdCameraId of Array.from(activeHdCameraIdsRef.current)) {
      if (visibleCameraIds.has(activeHdCameraId)) {
        continue;
      }
      const target = activeHdTargetsRef.current.get(activeHdCameraId);
      invalidateHdRequest(activeHdCameraId);
      activeHdCameraIdsRef.current.delete(activeHdCameraId);
      activeHdTargetsRef.current.delete(activeHdCameraId);
      setCameraQuality(activeHdCameraId, 'sd');
      if (target) void viewerHdLease.stop('camera_changed', target).catch(() => false);
    }
  }, [cameras, filteredCameras, setCameraQuality, viewerHdLease]);

  // focusedIndex walks the flat filteredCameras array, not the rendered grouped rows, so it is
  // clamped rather than mapped back onto the virtualised layout.
  useEffect(() => {
    if (filteredCameras.length === 0) {
      setFocusedIndex(0);
      return;
    }
    if (focusedIndex > filteredCameras.length - 1) {
      setFocusedIndex(filteredCameras.length - 1);
    }
  }, [filteredCameras.length, focusedIndex, setFocusedIndex]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!filteredCameras.length) return;
      const activeElement = document.activeElement as HTMLElement | null;
      const isInsideGrid = activeElement?.closest('[data-live-grid="true"]');
      if (!isInsideGrid) return;

      // Arrow keys walk the flat camera array rather than the rendered grouped layout, and do
      // not scroll the focused tile into view: the grouped virtual list has no cheap index →
      // scroll-offset mapping. Keyboard focus can therefore land off-screen in a long list.
      const goToIndex = (index: number) => {
        const nextIndex = Math.max(0, Math.min(filteredCameras.length - 1, index));
        setFocusedIndex(nextIndex);
      };

      switch (event.key) {
        case 'ArrowRight':
          event.preventDefault();
          goToIndex(focusedIndex + 1);
          break;
        case 'ArrowLeft':
          event.preventDefault();
          goToIndex(focusedIndex - 1);
          break;
        case 'ArrowDown':
          event.preventDefault();
          goToIndex(focusedIndex + columns);
          break;
        case 'ArrowUp':
          event.preventDefault();
          goToIndex(focusedIndex - columns);
          break;
        case 'f':
          event.preventDefault();
          setFullscreenCamera(filteredCameras[focusedIndex]?.id ?? null);
          break;
        case 'h':
          event.preventDefault();
          if (filteredCameras[focusedIndex]) {
            void handleCameraQualityChange(filteredCameras[focusedIndex], 'hd', 'user_selected_hd');
          }
          break;
        case 's':
          event.preventDefault();
          if (filteredCameras[focusedIndex]) {
            void handleCameraQualityChange(filteredCameras[focusedIndex], 'sd');
          }
          break;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [
    filteredCameras,
    columns,
    focusedIndex,
    handleCameraQualityChange,
    setCameraQuality,
    setFocusedIndex,
    setFullscreenCamera,
  ]);

  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, index) => (
          <div
            key={index}
            className="border-border/50 bg-muted/30 h-[260px] animate-pulse rounded-xl border"
          />
        ))}
      </div>
    );
  }

  if (isForbiddenErrorMessage(error)) {
    return <AccessDeniedState title={t('accessDeniedTitle')} message={t('accessDeniedMessage')} />;
  }

  const virtualRows = rowVirtualizer.getVirtualItems();
  const totalSize = rowVirtualizer.getTotalSize();
  const errorBanner = error ? (
    <div className="border-destructive/40 bg-destructive/10 text-destructive mb-4 rounded-lg border px-4 py-2 text-sm">
      {t('dataUnavailable')}
    </div>
  ) : null;
  const noMatches = filteredCameras.length === 0;

  return (
    <div ref={shellRef} className="relative flex h-full flex-col" data-live-grid="true">
      {errorBanner}
      {!error && renderCurrentPage?.(filteredCameras)}
      <div className="mb-3 flex items-center gap-3 text-sm" aria-label={locale.startsWith('ar') ? 'صفحات الكاميرات' : 'Camera pages'}>
        <Button type="button" variant="outline" disabled={!page.canPrevious} onClick={() => changePage('previous')}>
          {locale.startsWith('ar') ? 'السابق' : 'Previous'}
        </Button>
        <span>{locale.startsWith('ar') ? `الصفحة ${page.index + 1} · ${cameras.length} كاميرا في هذه الصفحة` : `Page ${page.index + 1} · ${cameras.length} cameras on this page`}</span>
        <span>{locale.startsWith('ar') ? 'تطبق المرشحات على هذه الصفحة.' : 'Filters apply to this page.'}</span>
        <Button type="button" variant="outline" disabled={!page.canNext} onClick={() => changePage('next')}>
          {locale.startsWith('ar') ? 'التالي' : 'Next'}
        </Button>
        {error && <Button type="button" variant="outline" onClick={page.retry}>{locale.startsWith('ar') ? 'البدء من الصفحة الأولى' : 'Restart from first page'}</Button>}
        {page.pageLimitReached && <span role="status">{locale.startsWith('ar') ? 'تعذر عرض المزيد من الصفحات.' : 'More pages cannot be displayed.'}</span>}
      </div>
      <section className="mb-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div className="space-y-2">
          <Label className="text-muted-foreground text-xs uppercase">{t('floorAgent')}</Label>
          <Select value={agentFilter} onValueChange={(value) => setAgentFilter(value)}>
            <SelectTrigger className="h-10">
              <SelectValue placeholder={t('allFloors')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('allFloors')}</SelectItem>
              {agentOptions.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label className="text-muted-foreground text-xs uppercase">{t('zone')}</Label>
          <Select
            value={zoneFilter}
            onValueChange={(value) => setZoneFilter(value)}
            disabled={zoneOptions.length === 0}
          >
            <SelectTrigger className="h-10">
              <SelectValue placeholder={t('allZones')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('allZones')}</SelectItem>
              {zoneOptions.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>
      <div
        ref={parentRef}
        onScroll={() => { hasScrolled.current = true; }}
        role="grid"
        aria-label={t('cameraGrid')}
        className="border-border/60 bg-card/40 relative h-full overflow-y-auto rounded-xl border p-4 sm:p-6"
        tabIndex={0}
      >
        {noMatches ? (
          <div className="text-muted-foreground grid h-full place-items-center text-sm">
            {locale.startsWith('ar')
              ? 'لا توجد كاميرات مطابقة في هذه الصفحة.'
              : 'No cameras match on this page.'}
          </div>
        ) : (
          <div style={{ height: totalSize, position: 'relative' }}>
            {virtualRows.map((virtualItem) => {
              const item = gridItems[virtualItem.index];
              const style: CSSProperties = {
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${virtualItem.start}px)`,
              };

              if (item.type === 'header') {
                const isCollapsed = collapsedSites.has(item.siteKey!);
                return (
                  <div
                    key={virtualItem.key}
                    data-index={virtualItem.index}
                    ref={rowVirtualizer.measureElement}
                    style={style}
                    className="flex items-center px-1 pb-2 pt-2"
                  >
                    <button
                      onClick={() => toggleSite(item.siteKey!)}
                      className="border-border/40 hover:bg-muted/10 focus-visible:ring-primary/20 group flex w-full items-center gap-3 rounded-sm border-b pb-2 outline-none transition-colors focus-visible:ring-2"
                    >
                      <div className="bg-primary/10 text-primary group-hover:bg-primary/20 rounded-md p-1 transition-colors">
                        {isCollapsed ? (
                          <ChevronRight className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </div>
                      <h2 className="text-muted-foreground/80 flex items-center gap-3 text-lg font-bold uppercase tracking-wider">
                        <span className="bg-primary/10 text-primary rounded px-2 py-0.5 font-mono text-xs">
                          SITE
                        </span>
                        {item.label}
                      </h2>
                    </button>
                  </div>
                );
              }

              return (
                <div
                  key={virtualItem.key}
                  data-index={virtualItem.index}
                  ref={rowVirtualizer.measureElement}
                  style={style}
                  role="row"
                >
                  <div
                    className="grid gap-x-6 gap-y-6"
                    style={{
                      gridTemplateColumns: `repeat(${columns}, minmax(${size.width < 640 ? COMPACT_CARD_MIN_WIDTH : CARD_MIN_WIDTH}px, 1fr))`,
                    }}
                  >
                    {item.cameras?.map((camera) => {
                      const quality: StreamQuality = qualityByCamera[camera.id] ?? 'sd';

                      const floorLabel = camera.agentId
                        ? agentNameMap.get(camera.agentId)
                        : undefined;
                      const cameraWithLabel = { ...camera, floorLabel: floorLabel ?? camera.floorLabel,
                        zoneLabel: zoneNameMap.get(camera.zoneId ?? '') ?? zoneNameMap.get(normalizeId(camera.zoneId)) ?? camera.zoneLabel };

                      return (
                        <CameraCard
                          key={camera.id}
                          role="gridcell"
                          camera={cameraWithLabel}
                          quality={quality}
                          canStartViewportImmediately={canStartViewportImmediately}
                          // The grid container is the single tab stop; arrow keys move
                          // focusedIndex inside it, so the tiles are not individually tabbable.
                          tabIndex={-1}
                          // No tile ever draws the keyboard focus ring. `isFocused` also feeds
                          // CameraCard's forceActive, which demands a stream even off-screen, so
                          // wiring it to focusedIndex would open a stream on every arrow keypress.
                          isFocused={false}
                          onFocus={() => {
                            const absIndex = filteredCameras.findIndex((c) => c.id === camera.id);
                            if (absIndex !== -1) setFocusedIndex(absIndex);
                          }}
                          onQualityChange={(next) =>
                            handleCameraQualityChange(camera, next, 'user_selected_hd')
                          }
                          onHdPlaybackFailure={() => handleCameraHdPlaybackFailure(camera)}
                          onFullscreen={() => setFullscreenCamera(camera.id)}
                          hdError={hdErrorsByCamera[camera.id] ?? null}
                          onViewportDemandChange={(_cameraId, active) =>
                            handleViewportDemandChange(camera, active)
                          }
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <LiveFullscreenDialog
        camera={cameras.find((item) => item.id === fullscreenCameraId) ?? null}
        onClose={handleFullscreenClose}
        onQualityChange={handleCameraQualityChange}
      />
    </div>
  );
}

function formatFromSlug(value: string) {
  return value
    .split(/[-_]/)
    .filter(Boolean)
    .map((chunk) => chunk.charAt(0).toUpperCase() + chunk.slice(1))
    .join(' ');
}

function normalizeId(value?: string | null) {
  if (!value) return '';
  return value.trim().toLowerCase().replace(/\s+/g, '-');
}

function resolveHdCameraId(camera: LiveCamera) {
  const candidate = camera.cameraId?.trim();
  if (candidate) return candidate;
  if (camera.agentId && camera.id.startsWith(`${camera.agentId}-`)) {
    return camera.id.slice(camera.agentId.length + 1);
  }
  return camera.id;
}

function StreamUnavailableSurface({ label, className }: { label: string; className?: string }) {
  const t = useTranslations('live.grid');
  return (
    <div
      className={cn('flex items-center justify-center bg-black text-center text-white', className)}
    >
      <div>
        <p className="text-sm font-medium">{t('streamUnavailable', { label })}</p>
        <p className="text-xs opacity-70">{t('cameraOffline')}</p>
      </div>
    </div>
  );
}

function LiveFullscreenDialog({
  camera,
  onClose,
  onQualityChange,
}: {
  camera: LiveCamera | null;
  onClose: () => void;
  onQualityChange: (
    camera: LiveCamera,
    next: StreamQuality,
    reason?: ViewerHdStartReason,
  ) => void | boolean | Promise<void | boolean>;
}) {
  const t = useTranslations('live.grid');
  const healthT = useTranslations('live.cameraCard.health');
  const { access } = useEffectiveAccess();
  const quality = useLiveGridStore((state) =>
    camera ? (state.qualityByCamera[camera.id] ?? 'sd') : 'sd',
  );
  const agentId = camera?.agentId;
  const canControlPtz = hasAccess(access, LIVE_PTZ_ACCESS);
  // Which panel is expanded: null = normal, 'hd' = HD expanded, 'sd' = SD expanded
  const [expandedPanel, setExpandedPanel] = useState<'hd' | 'sd' | null>(null);
  const scope = useAuthenticatedScope();
  const playbackScope = JSON.stringify([scope, camera?.id, quality, expandedPanel]);
  const [connectedScope, setConnectedScope] = useState<string | null>(null);
  const isCameraOnline = camera?.readinessStatus !== 'unavailable' && camera?.status === 'online';
  const playing = isCameraOnline && connectedScope === playbackScope;
  const handlePlaybackStateChange = useCallback((state: WebRTCPlaybackState) => {
    setConnectedScope((current) => state === 'connected' ? playbackScope :
      current === playbackScope ? null : current);
  }, [playbackScope]);
  const notifyPtz = (ok: boolean) =>
    toast({
      description: ok ? t('ptzSent') : t('ptzFailed'),
    });

  // Use SD or HD stream based on quality selection
  const streamUrl = camera
    ? quality === 'sd'
      ? camera.streams?.sd
      : camera.streams?.hd
    : undefined;
  const streamPathSuffix = quality === 'sd' ? 'sd' : 'hd_hevc';
  const streamLabelOverride = quality === 'sd' ? 'SD' : undefined;
  const hdCameraId = camera ? resolveHdCameraId(camera) : '';
  const hdAgentId = camera?.agentId?.trim();
  const sdCameraId = camera ? resolveHdCameraId(camera) : '';
  const sdAgentId = camera?.agentId?.trim();

  useEffect(() => {
    if (!camera || quality !== 'hd') {
      return;
    }
    void onQualityChange(camera, 'hd', 'fullscreen_open');
  }, [camera, hdAgentId, hdCameraId, quality, onQualityChange]);

  const handleClose = () => {
    onClose();
    setExpandedPanel(null);
  };

  const handleQualityChange = (next: StreamQuality) => {
    if (!camera) {
      return;
    }
    void onQualityChange(camera, next, 'user_selected_hd');
  };

  return (
    <Dialog
      open={!!camera}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogContent
        className={
          expandedPanel
            ? 'fixed inset-0 !left-0 !top-0 flex h-screen max-h-screen w-screen max-w-none !translate-x-0 !translate-y-0 flex-col overflow-hidden rounded-none p-4'
            : 'max-h-[90vh] max-w-5xl space-y-4 overflow-y-auto p-4 sm:p-6'
        }
      >
        {camera && (
          <>
            <DialogHeader className="flex-shrink-0 space-y-1">
              <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-semibold sm:text-xl">
                <StatusDot status={camera.readinessStatus === 'unavailable' ? 'unknown' : camera.status} />
                {camera.name}
                <Badge variant="outline" className="uppercase tracking-wide sm:ml-2">
                  {camera.site}
                </Badge>
              </DialogTitle>
              <DialogDescription className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm sm:gap-4">
                <span>
                  {typeof camera.activeIncidentCountToday === 'number'
                    ? t('activeIncidentsToday', {
                        count: camera.activeIncidentCountToday,
                      })
                    : t('incidentCountUnavailable')}
                </span>
                <span>
                  {healthT(
                    playing ? 'streaming' : camera.readinessStatus === 'unavailable' ? 'status_unavailable' : camera.healthState ??
                      (camera.status === 'offline'
                        ? 'offline'
                        : camera.status === 'error'
                          ? 'stream_fault'
                          : 'status_unavailable'),
                  )}
                </span>
                <span className="bg-muted text-muted-foreground rounded-md px-2 py-1 text-xs sm:ml-auto">
                  {t('quality', { quality: quality.toUpperCase() })}
                </span>
              </DialogDescription>
            </DialogHeader>

            {/* Expanded HD panel */}
            {expandedPanel === 'hd' && (
              <div className="relative min-h-0 flex-1">
                {isCameraOnline && quality === 'sd' ? (
                  <SdPlaybackSurface
                    camera={camera}
                    cameraId={sdCameraId}
                    agentId={sdAgentId}
                    whepUrl={camera.streams?.sd}
                    labelOverride="SD"
                    className="relative h-full w-full"
                    fallbackSurface="fullscreen"
                    fallbackPriority="focused"
                    onPlaybackStateChange={handlePlaybackStateChange}
                  />
                ) : isCameraOnline ? (
                  <WebRTCPlayer
                    cameraId={hdCameraId}
                    agentId={hdAgentId}
                    whepUrl={streamUrl}
                    streamPathSuffix={streamPathSuffix}
                    autoPlay
                    skipHdControl
                    labelOverride={streamLabelOverride}
                    onPlaybackStateChange={handlePlaybackStateChange}
                    className="relative h-full w-full"
                  />
                ) : (
                  <StreamUnavailableSurface
                    label={quality === 'sd' ? 'SD' : 'HD'}
                    className="relative h-full w-full"
                  />
                )}
                <button
                  type="button"
                  onClick={() => setExpandedPanel(null)}
                  className="absolute right-2 top-2 z-20 rounded-md bg-black/60 p-1.5 text-white transition-colors hover:bg-black/80"
                  title={t('minimize')}
                >
                  <Minimize2 className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Expanded SD panel */}
            {expandedPanel === 'sd' && (
              <div className="relative min-h-0 flex-1">
                {isCameraOnline ? (
                  <SdPlaybackSurface
                    camera={camera}
                    className="h-full w-full"
                    cameraId={sdCameraId}
                    agentId={sdAgentId}
                    whepUrl={camera.streams?.sd}
                    labelOverride="SD"
                    fallbackSurface="fullscreen"
                    fallbackPriority="focused"
                    onPlaybackStateChange={handlePlaybackStateChange}
                  />
                ) : (
                  <StreamUnavailableSurface label="SD" className="h-full w-full" />
                )}
                <button
                  type="button"
                  onClick={() => setExpandedPanel(null)}
                  className="absolute right-2 top-2 z-20 rounded-md bg-black/60 p-1.5 text-white transition-colors hover:bg-black/80"
                  title={t('minimize')}
                >
                  <Minimize2 className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Normal layout: HD left, PTZ+SD right */}
            {!expandedPanel && (
              <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
                <div className="space-y-4">
                  <div className="relative">
                    {isCameraOnline && quality === 'sd' ? (
                      <SdPlaybackSurface
                        camera={camera}
                        cameraId={sdCameraId}
                        agentId={sdAgentId}
                        whepUrl={camera.streams?.sd}
                        labelOverride="SD"
                        fallbackSurface="camera_detail"
                        fallbackPriority="focused"
                    onPlaybackStateChange={handlePlaybackStateChange}
                      />
                    ) : isCameraOnline ? (
                      <WebRTCPlayer
                        cameraId={hdCameraId}
                        agentId={hdAgentId}
                        whepUrl={streamUrl}
                        streamPathSuffix={streamPathSuffix}
                        autoPlay
                        skipHdControl
                        labelOverride={streamLabelOverride}
                    onPlaybackStateChange={handlePlaybackStateChange}
                      />
                    ) : (
                      <StreamUnavailableSurface
                        label={quality === 'sd' ? 'SD' : 'HD'}
                        className="aspect-video w-full rounded-xl"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedPanel(quality)}
                      className="absolute right-2 top-2 z-20 rounded-md bg-black/60 p-1.5 text-white transition-colors hover:bg-black/80"
                      title={quality === 'sd' ? t('expandSd') : t('expandHd')}
                    >
                      <Maximize2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant={quality === 'hd' ? 'default' : 'secondary'}
                      className="flex-1 sm:flex-none"
                      onClick={() => handleQualityChange('hd')}
                    >
                      HD
                    </Button>
                    <Button
                      size="sm"
                      variant={quality === 'sd' ? 'default' : 'secondary'}
                      className="flex-1 sm:flex-none"
                      onClick={() => handleQualityChange('sd')}
                    >
                      SD
                    </Button>
                  </div>
                </div>
                <div className="flex flex-col gap-4">
                  {canControlPtz ? (
                    <section className="border-border/60 bg-muted/10 rounded-xl border p-4">
                      <h3 className="text-muted-foreground mb-3 text-sm font-semibold">
                        {t('ptzControls')}
                      </h3>
                      {agentId ? (
                        <PTZPad agentId={agentId} cameraId={camera.id} onSent={notifyPtz} />
                      ) : (
                        <p className="text-muted-foreground text-sm">
                          {t('ptzUnavailableMissingAgent')}
                        </p>
                      )}
                    </section>
                  ) : null}
                  {quality === 'hd' ? (
                    <section className="border-border/60 bg-muted/10 rounded-xl border p-4">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-muted-foreground text-sm font-semibold">
                          {t('sdStreamPreview')}
                        </h3>
                        <button
                          type="button"
                          onClick={() => setExpandedPanel('sd')}
                          className="bg-muted/40 hover:bg-muted/80 rounded-md p-1 transition-colors"
                          title={t('expandSd')}
                        >
                          <Maximize2 className="text-muted-foreground h-3.5 w-3.5" />
                        </button>
                      </div>
                      {isCameraOnline ? (
                        <SdPlaybackSurface
                          camera={camera}
                          className="h-36 w-full"
                          cameraId={sdCameraId}
                          agentId={sdAgentId}
                          whepUrl={camera.streams?.sd}
                          labelOverride="SD"
                          fallbackSurface="camera_detail"
                          fallbackPriority="visible"
                        />
                      ) : (
                        <StreamUnavailableSurface label="SD" className="h-36 w-full rounded-xl" />
                      )}
                    </section>
                  ) : null}
                </div>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
