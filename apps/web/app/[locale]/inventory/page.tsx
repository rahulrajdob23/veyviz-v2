'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useLocale, useMessages, useTranslations } from 'next-intl';
import type { Route } from 'next';
import { useSession } from 'next-auth/react';
import { z } from 'zod';
import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';
import { camerasWithoutVisibleAgent, inventoryCameraName } from './inventory-presentation';
import type {
  AnalyticsCalibrationCorrelation,
  CameraAiRuleIntent,
  InventoryAgent,
  InventoryCamera,
  SiteNode,
  ZoneRegistryItem,
  ZoneBounds,
} from '@veyviz/shared';
import {
  useAgents,
  useInventoryCameras,
  useSites,
  useZonesRegistry,
  type SiteNodeWithReportingTime,
} from '@/hooks/use-mock-data';
import { CameraPolicyHistory } from '@/components/inventory/camera-policy-history';
import { AccessDeniedState } from '@/components/access-denied-state';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { INVENTORY_NAV_ACCESS, canAccessAdminDrawingTools, hasAccess } from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import type { InventoryMessages } from '@/i18n/messages/inventory';
import {
  getEnabledInventoryTabs,
  parseInventoryTabHash,
  resolveInventoryTab,
  type InventoryTabId,
} from '@/lib/menu-config';
import {
  Trash2,
  Pencil,
  ChevronDown,
  ChevronRight,
  Eye,
  Camera,
  Cpu,
  Activity,
  Laptop,
  Maximize2,
  Minimize2,
  BarChart2,
  Layers,
  ArrowLeftRight,
  Zap,
} from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import {
  DIRECT_FEED_MAX_CLIENTS,
  resolveCameraInventoryPresentationState,
  resolveDirectFeedAuthorization,
  resolveDirectFeedStatus,
  readCameraAiHdClients,
  resolveCameraPolicyApplication,
  type DirectFeedAuthorizationClient,
  updateCameraAiHdPolicy,
  type CameraAiHdDelivery,
  type DirectFeedAuthorization,
} from '@/lib/camera-stream-policy';
import { buildSiteReportingTimeInput, siteSaveErrorKey } from '@/lib/site-reporting-time';
import { getSiteTimezoneOptions } from '@/lib/site-timezone-options';
import {
  formatInventoryAnalyticsValue,
  isCurrentInventoryDirectReading,
} from '@/lib/inventory-analytics-value';

const agentSchema = z.object({
  name: z.string().min(2),
  siteId: z.string().min(1),
  version: z.string().min(1).optional(),
  capacity: z.coerce.number().int().nonnegative().optional(),
});

const cameraSchema = z.object({
  name: z.string().min(2),
  agentId: z.string().min(1),
  cameraId: z.string().min(1),
  zoneId: z.string().min(1).optional(),
  site: z.string().min(1),
  streamStatus: z.enum(['up', 'down']),
  rtspUrl: z.string().min(5, 'RTSP URL is required'),
  lnprEnabled: z.boolean().default(false),
  gateControlEnabled: z.boolean().default(false),
  enabledAiRuleIntents: z
    .array(
      z.enum([
        'entry_line',
        'exit_line',
        'passage_line',
        'count_zone',
        'queue_zone',
        'dwell_zone',
        'restricted_zone',
        'lpr_gate',
      ]),
    )
    .default([]),
});

const AI_RULE_INTENT_OPTIONS: Array<{ value: CameraAiRuleIntent; label: string }> = [
  { value: 'entry_line', label: 'Entry line' },
  { value: 'exit_line', label: 'Exit line' },
  { value: 'passage_line', label: 'Passage line' },
  { value: 'count_zone', label: 'Count zone' },
  { value: 'queue_zone', label: 'Queue zone' },
  { value: 'dwell_zone', label: 'Dwell zone' },
  { value: 'restricted_zone', label: 'Restricted zone' },
  { value: 'lpr_gate', label: 'LPR gate' },
];

function normalizeAiRuleIntents(value?: CameraAiRuleIntent[] | null) {
  const allowed = new Set(AI_RULE_INTENT_OPTIONS.map((option) => option.value));
  return Array.from(new Set((value ?? []).filter((intent) => allowed.has(intent)))).sort();
}

const REGISTER_ZONE_URL = '/inventory#zones';
const ADMIN_DRAWING_TOOL_URL = '/admin/tools/drawing';
const normalizeIdValue = (value?: string | null) =>
  value ? value.trim().toLowerCase().replace(/\s+/g, '-') : '';

function useInventoryCopy(): InventoryMessages {
  const messages = useMessages() as { inventory: InventoryMessages };
  return messages.inventory;
}

function formatInventoryText(template: string, values: Record<string, string | number> = {}) {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
}

function formatCapabilityAudit(updatedAt?: number, updatedBy?: string) {
  if (!updatedAt && !updatedBy) {
    return null;
  }
  return {
    updatedBy: updatedBy || 'system',
    updatedAt: updatedAt ? new Date(updatedAt).toLocaleString() : 'unknown time',
  };
}

export default function InventoryPage() {
  const copy = useInventoryCopy();
  const { status } = useSession();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canAccessInventory = hasAccess(access, INVENTORY_NAV_ACCESS);

  if (status === 'loading' || accessLoading) {
    return null;
  }

  if (status === 'authenticated' && !canAccessInventory) {
    return (
      <MenuRouteGate menuId="siteTopology">
        <AccessDeniedState
          title={copy.accessDenied.title}
          message={copy.accessDenied.message}
          actionLabel={copy.accessDenied.action}
          actionHref="/"
        />
      </MenuRouteGate>
    );
  }

  return (
    <MenuRouteGate menuId="siteTopology">
      <AuthorizedInventoryPage access={access} />
    </MenuRouteGate>
  );
}

function AuthorizedInventoryPage({
  access,
}: {
  access: ReturnType<typeof useEffectiveAccess>['access'];
}) {
  const copy = useInventoryCopy();
  const locale = useLocale();
  const tCameras = useTranslations('inventory.cameras');
  const { siteId, requestSiteId } = useGlobalSiteScope();
  const menuConfig = useMenuConfig();
  const { data: session } = useSession();
  const canDrawOnSite = canAccessAdminDrawingTools(access, session?.roles);
  const canWriteSites = hasAccess(access, { any: ['topology.sites.write'] });
  const canArchiveSites = hasAccess(access, { any: ['topology.sites.delete'] });
  const canWriteCameraPolicy =
    session?.roles?.includes('admin') === true &&
    hasAccess(access, { any: ['camera.registry.write'] });
  const canDeleteCameras =
    session?.roles?.includes('admin') === true &&
    hasAccess(access, { any: ['camera.registry.delete'] });
  const authHeaders = useMemo<Record<string, string>>(() => ({}), []);
  const jsonHeaders = useMemo<Record<string, string>>(
    () => ({ 'Content-Type': 'application/json' }),
    [],
  );
  const { agents: initialAgents, refetch: refetchAgents } = useAgents();
  const {
    cameras: initialCameras,
    loading: camerasLoading,
    error: camerasError,
    refetch: refetchCameras,
  } = useInventoryCameras();
  const { sites, loading: sitesLoading, refetch: refetchSites } = useSites();
  const { zones: allRegisteredZones, refetch: refetchZones } = useZonesRegistry();

  const [allAgents, setAgents] = useState<InventoryAgent[]>([]);
  const [allCameras, setCameras] = useState<InventoryCamera[]>([]);
  const agents = useMemo(() => allAgents.filter((agent) => !requestSiteId || agent.siteId === requestSiteId), [allAgents, requestSiteId]);
  const cameras = useMemo(() => allCameras.filter((camera) => !requestSiteId || camera.site === requestSiteId), [allCameras, requestSiteId]);
  const registeredZones = useMemo(() => allRegisteredZones.filter((zone) => !requestSiteId || agents.some((agent) => agent.id === zone.floorId)), [allRegisteredZones, agents, requestSiteId]);
  const cameraPresentationState = resolveCameraInventoryPresentationState({
    loading: camerasLoading,
    error: camerasError,
    count: cameras.length,
  });

  useEffect(() => {
    setAgents(initialAgents);
  }, [initialAgents]);

  useEffect(() => {
    setCameras(initialCameras);
  }, [initialCameras]);

  const [editingAgent, setEditingAgent] = useState<InventoryAgent | null>(null);
  const [editingCamera, setEditingCamera] = useState<InventoryCamera | null>(null);
  const [editingSiteId, setEditingSiteId] = useState<string | null>(null);
  const [newSiteId, setNewSiteId] = useState('');
  const [newSiteName, setNewSiteName] = useState('');
  const [siteTimezone, setSiteTimezone] = useState('');
  const siteTimezoneOptions = useMemo(() => getSiteTimezoneOptions(locale), [locale]);
  const [siteBusinessDayStart, setSiteBusinessDayStart] = useState('07:00');
  const [sitePolicyVersion, setSitePolicyVersion] = useState(0);
  const [siteSubmitting, setSiteSubmitting] = useState(false);
  const [siteError, setSiteError] = useState<string | null>(null);
  const editingSite = useMemo(
    () => sites.find((site) => site.id === editingSiteId) ?? null,
    [editingSiteId, sites],
  );
  const enabledInventoryTabs = useMemo(
    () => getEnabledInventoryTabs(menuConfig, access),
    [access, menuConfig],
  );
  const [activeTab, setActiveTab] = useState<InventoryTabId | null>(null);

  // ─── Analytics Data (perimeters & lines) ──────────────────────────
  type AnalyticsItem = AnalyticsCalibrationCorrelation & {
    id: string;
    label: string;
    slug: string;
    type: string;
    cameraId: string;
    agentId: string;
    zoneId?: string;
    zoneName?: string;
    category: string;
    is_mall_entry?: boolean;
    is_floor_entry?: boolean;
    is_stall_entry?: boolean;
    is_stall?: boolean;
    is_passage?: boolean;
    totalIn?: number;
    totalOut?: number;
    latestCount?: number;
    lastUpdated?: number;
  };
  const [allAnalyticsItems, setAnalyticsItems] = useState<AnalyticsItem[]>([]);
  const analyticsItems = useMemo(() => allAnalyticsItems.filter((item) => !requestSiteId || cameras.some((camera) => camera.id === item.cameraId || camera.cameraId === item.cameraId)), [allAnalyticsItems, cameras, requestSiteId]);
  useEffect(() => {
    setEditingAgent(null);
    setEditingCamera(null);
    setEditingSiteId(null);
  }, [siteId]);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  // Without this, a failed read renders as "No perimeters or lines found in the database.",
  // which tells the operator their configuration is gone when the request simply did not answer.
  const [analyticsFailed, setAnalyticsFailed] = useState(false);
  const [hasLoadedAnalyticsItems, setHasLoadedAnalyticsItems] = useState(false);

  const syncInventoryHash = useCallback((tabId: InventoryTabId | null) => {
    if (typeof window === 'undefined') {
      return;
    }

    const nextHash = tabId ? `#${tabId}` : '';
    if (window.location.hash === nextHash) {
      return;
    }

    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${window.location.search}${nextHash}`,
    );
  }, []);

  const fetchAnalyticsItems = useCallback(async () => {
    try {
      setAnalyticsLoading(true);
      setAnalyticsFailed(false);
      const resp = await fetch(`/web-api/analytics/perimeters`, { headers: authHeaders });
      if (!resp.ok) throw new Error(`${resp.status}`);
      const data = await resp.json();
      setAnalyticsItems(data.items ?? []);
    } catch (err) {
      setAnalyticsItems([]);
      setAnalyticsFailed(true);
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[Analytics Data] fetch failed', err);
      }
    } finally {
      setAnalyticsLoading(false);
    }
  }, [authHeaders]);

  const handleDeleteAnalyticsItem = async (item: AnalyticsItem) => {
    if (
      !window.confirm(
        formatInventoryText(copy.analytics.deleteConfirm, {
          label: item.label,
          type:
            item.type === 'perimeter'
              ? copy.analytics.itemType.perimeter
              : copy.analytics.itemType.tripwire,
        }),
      )
    )
      return;
    try {
      const resp = await fetch(`/web-api/analytics/perimeters/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!resp.ok) throw new Error(`${resp.status}`);
      toast({
        title: copy.common.delete,
        description: formatInventoryText(copy.analytics.deleteToast, { label: item.label }),
      });
      await fetchAnalyticsItems();
    } catch (err) {
      console.error('[Analytics Data] delete failed', err);
      window.alert(copy.analytics.deleteFailed);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const syncFromHash = () => {
      const nextTab = resolveInventoryTab(
        parseInventoryTabHash(window.location.hash),
        enabledInventoryTabs,
      );
      setActiveTab((currentTab) => (currentTab === nextTab ? currentTab : nextTab));
      syncInventoryHash(nextTab);
    };

    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => {
      window.removeEventListener('hashchange', syncFromHash);
    };
  }, [enabledInventoryTabs, syncInventoryHash]);

  useEffect(() => {
    if (activeTab !== 'analyticsData' || hasLoadedAnalyticsItems) {
      return;
    }

    setHasLoadedAnalyticsItems(true);
    void fetchAnalyticsItems();
  }, [activeTab, fetchAnalyticsItems, hasLoadedAnalyticsItems]);

  const handleInventoryTabChange = useCallback(
    (value: string) => {
      const nextTab = resolveInventoryTab(value as InventoryTabId, enabledInventoryTabs);
      setActiveTab(nextTab);
      syncInventoryHash(nextTab);
    },
    [enabledInventoryTabs, syncInventoryHash],
  );

  const siteNameMap = useMemo(() => new Map(sites.map((site) => [site.id, site.name])), [sites]);
  const agentNameMap = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent.name])),
    [agents],
  );
  const zoneNameMap = useMemo(
    () => new Map(registeredZones.map((zone) => [zone.id, zone.name])),
    [registeredZones],
  );

  const [expandedFloors, setExpandedFloors] = useState<Record<string, boolean>>({});
  const toggleFloor = (floorId: string) => {
    setExpandedFloors((prev) => ({ ...prev, [floorId]: !prev[floorId] }));
  };

  const agentModalOpen = editingAgent !== null;
  const cameraModalOpen = editingCamera !== null;

  const camerasWithUnavailableFloor = useMemo(() => camerasWithoutVisibleAgent(cameras, agents), [cameras, agents]);

  // Group cameras by Floor -> Zone
  const groupedCameras = useMemo(() => {
    const groups = new Map<
      string,
      {
        agent: InventoryAgent;
        zones: Map<string, { name: string; cameras: InventoryCamera[] }>;
        unassigned: InventoryCamera[];
      }
    >();

    // Initialize groups for all agents to ensure empty floors show up
    agents.forEach((agent) => {
      groups.set(agent.id, {
        agent,
        zones: new Map(),
        unassigned: [],
      });
    });

    cameras.forEach((camera) => {
      const agentId = camera.agentId;
      const group = groups.get(agentId);
      if (!group) return; // Should not happen if data is consistent

      if (camera.zoneId) {
        if (!group.zones.has(camera.zoneId)) {
          const zoneName = displayResourceName(zoneNameMap.get(camera.zoneId), 'zone', locale);
          group.zones.set(camera.zoneId, { name: zoneName, cameras: [] });
        }
        group.zones.get(camera.zoneId)!.cameras.push(camera);
      } else {
        group.unassigned.push(camera);
      }
    });

    // Sort everything
    const sortedGroups = Array.from(groups.values()).sort((a, b) =>
      displayResourceName(a.agent.name, 'floor', locale).localeCompare(
        displayResourceName(b.agent.name, 'floor', locale),
      ),
    );

    sortedGroups.forEach((group) => {
      // Sort zones
      group.zones = new Map(
        Array.from(group.zones.entries()).sort((a, b) => a[1].name.localeCompare(b[1].name)),
      );
      // Sort cameras in zones
      group.zones.forEach((zone) => {
        zone.cameras.sort((a, b) =>
          displayResourceName(a.name, 'camera', locale).localeCompare(displayResourceName(b.name, 'camera', locale)),
        );
      });
      // Sort unassigned cameras
      group.unassigned.sort((a, b) =>
        displayResourceName(a.name, 'camera', locale).localeCompare(displayResourceName(b.name, 'camera', locale)),
      );
    });

    return sortedGroups;
  }, [agents, cameras, zoneNameMap, locale]);

  // Set all floors expanded by default on first load
  useEffect(() => {
    if (agents.length > 0 && Object.keys(expandedFloors).length === 0) {
      const initial: Record<string, boolean> = {};
      agents.forEach((a) => (initial[a.id] = true));
      setExpandedFloors(initial);
    }
  }, [agents.length, expandedFloors, agents]);

  const handleDeleteSite = async (siteId: string) => {
    if (!siteId) return;
    if (!window.confirm(formatInventoryText(copy.site.deleteConfirm, { siteId }))) {
      return;
    }
    try {
      const response = await fetch(`/web-api/sites/${encodeURIComponent(siteId)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!response.ok) {
        throw new Error(`Failed to archive site (${response.status})`);
      }
      await Promise.all([refetchSites(), refetchAgents(), refetchCameras(), refetchZones()]);
    } catch (error) {
      console.error('Failed to archive site', error);
      window.alert(copy.site.archiveFailed);
    }
  };

  const handleDeleteCamera = async (cameraId: string) => {
    if (!canDeleteCameras) return;
    if (!cameraId) return;
    if (!window.confirm(formatInventoryText(copy.cameras.deleteConfirm, { cameraId }))) {
      return;
    }
    try {
      const response = await fetch(`/web-api/cameras/${encodeURIComponent(cameraId)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!response.ok) {
        throw new Error(`Failed to remove camera (${response.status})`);
      }
      await refetchCameras();
    } catch (error) {
      console.error('Failed to delete camera', error);
      window.alert(copy.analytics.deleteFailed);
    }
  };

  const handleToggleAiHd = async (
    camera: InventoryCamera,
    enabled: boolean,
    directFeed?: Extract<DirectFeedAuthorization, { ok: true }>,
    sdMode?: 'always' | 'on_demand',
    expectedVersion?: number,
  ) => {
    // Optimistic update. Delivery mode is never claimed optimistically: it is applied only
    // from the authoritative readback, because a direct feed has no fallback.
    setCameras((prev) =>
      prev.map((c) =>
        c.id === camera.id
          ? { ...c, streamPolicy: { ...c.streamPolicy, aiHdEnabled: enabled } }
          : c,
      ),
    );
    try {
      const readback = await updateCameraAiHdPolicy({
        cameraResourceId: camera.id,
        enabled,
        fetcher: fetch,
        directFeed,
        sdMode,
        expectedVersion,
      });
      setCameras((prev) =>
        prev.map((item) =>
          item.id === camera.id
            ? {
                ...item,
                streamPolicy: {
                  ...item.streamPolicy,
                  aiHdEnabled: readback.aiHdEnabled,
                  sdMode: readback.sdMode,
                  aiHdDelivery: readback.aiHdDelivery,
                  aiHdAllowedClients: readback.aiHdAllowedClients,
                  version: readback.version,
                  publication: readback.publication,
                },
              }
            : item,
        ),
      );
      await refetchCameras();
      toast({
        title: directFeed ? copy.cameras.directFeedUpdated : copy.cameras.aiHdUpdated,
        description:
          readback.publication?.status === 'published'
            ? copy.cameras.aiHdPublished
            : readback.publication?.failureCode
              ? copy.cameras.aiHdPublicationFailed
              : readback.publication?.status === 'pending'
                ? copy.cameras.aiHdPublicationPending
                : copy.cameras.aiHdPublicationUnknown,
      });
    } catch (error) {
      // Rollback on failure
      setCameras((prev) =>
        prev.map((c) =>
          c.id === camera.id
            ? {
                ...c,
                streamPolicy: {
                  ...c.streamPolicy,
                  aiHdEnabled: camera.streamPolicy?.aiHdEnabled === true,
                },
              }
            : c,
        ),
      );
      if (expectedVersion !== undefined) {
        try { await refetchCameras(); } catch { /* Preserve the original update error. */ }
      }
      console.error('Failed to update AI HD', error);
      toast({
        title: directFeed ? copy.cameras.directFeedUpdateFailed : copy.analytics.aiHdToggleFailed,
        variant: 'destructive',
      });
      throw error;
    }
  };

  const handleDeleteAgent = async (agentId: string) => {
    if (!agentId) return;
    if (!window.confirm(formatInventoryText(copy.agents.deleteConfirm, { agentId }))) {
      return;
    }
    try {
      const response = await fetch(`/web-api/agents/${encodeURIComponent(agentId)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!response.ok) {
        throw new Error(`Failed to remove floor (${response.status})`);
      }
      await Promise.all([refetchAgents(), refetchCameras(), refetchZones()]);
    } catch (error) {
      console.error('Failed to delete floor', error);
      window.alert(copy.analytics.deleteFailed);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{copy.page.title}</h1>
          <p className="text-muted-foreground text-sm">{copy.page.description}</p>
        </div>
        {/* THE DRAWING TOOL'S ONLY DOOR FOR A CUSTOMER. `/admin/tools/drawing` is declared as a route
            of the BASE `site-topology` pack, so every customer is meant to have it -- and the only
            links to it in the product were inside the Operations Ledger workspace, which NO
            capability pack grants, so no customer could open the page that links to it. The tool
            that draws the zones and lines every counting and alerting rule is defined against was
            reachable by nobody. It belongs beside the sites and zones it draws on. */}
        {canDrawOnSite ? (
          <Link
            href={ADMIN_DRAWING_TOOL_URL as Route}
            className="border-border hover:bg-muted/60 rounded-lg border px-3 py-2 text-sm font-medium"
          >
            {copy.page.openDrawingTool}
          </Link>
        ) : null}
      </header>

      {enabledInventoryTabs.length === 0 ? (
        <div className="grid min-h-[50vh] place-items-center px-4">
          <div className="border-border bg-card w-full max-w-xl rounded-2xl border p-8 text-center shadow-sm">
            <h2 className="mb-2 text-xl font-semibold tracking-tight">{copy.page.noTabsTitle}</h2>
            <p className="text-muted-foreground text-sm">{copy.page.noTabsDescription}</p>
          </div>
        </div>
      ) : (
        <Tabs
          value={activeTab ?? undefined}
          onValueChange={handleInventoryTabChange}
          className="flex flex-1 flex-col"
        >
          <TabsList className="bg-card dark:bg-card/50 h-auto w-full justify-start gap-2 overflow-x-auto p-1">
            {enabledInventoryTabs.includes('sites') ? (
              <TabsTrigger value="sites" className="whitespace-nowrap">
                {copy.tabs.sites}
              </TabsTrigger>
            ) : null}
            {enabledInventoryTabs.includes('agents') ? (
              <TabsTrigger value="agents" className="whitespace-nowrap">
                {copy.tabs.agents}
              </TabsTrigger>
            ) : null}
            {enabledInventoryTabs.includes('zones') ? (
              <TabsTrigger value="zones" className="whitespace-nowrap">
                {copy.tabs.zones}
              </TabsTrigger>
            ) : null}
            {enabledInventoryTabs.includes('cameras') ? (
              <TabsTrigger value="cameras" className="whitespace-nowrap">
                {copy.tabs.cameras}
              </TabsTrigger>
            ) : null}
            {enabledInventoryTabs.includes('analyticsData') ? (
              <TabsTrigger
                value="analyticsData"
                className="flex items-center gap-1.5 whitespace-nowrap"
              >
                <BarChart2 className="h-3.5 w-3.5" /> {copy.tabs.analytics}
              </TabsTrigger>
            ) : null}
          </TabsList>

          <TabsContent value="agents" className="mt-4 flex-1">
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Badge variant="outline">
                {formatInventoryText(copy.agents.countLabel, { count: agents.length })}
              </Badge>
              <Button
                onClick={() =>
                  setEditingAgent(() => {
                    if (!sites.length) {
                      window.alert(copy.agents.createSiteHint);
                      return null;
                    }
                    return {
                      id: '',
                      name: '',
                      siteId: requestSiteId ?? sites[0]?.id ?? '',
                      lastSeen: new Date().toISOString(),
                      version: '',
                      status: 'offline',
                      capacity: 0,
                    };
                  })
                }
                type="button"
              >
                {copy.agents.add}
              </Button>
            </div>
            <div className="grid gap-3">
              {agents.map((agent) => (
                <div
                  key={agent.id}
                  className="border-border/60 from-card to-card/50 hover:border-primary/20 hover:from-primary/5 group relative rounded-xl border bg-gradient-to-br p-4 transition-all duration-300 hover:to-transparent hover:shadow-lg"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-start gap-4">
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-violet-500/10 text-violet-500">
                        <Cpu className="h-6 w-6" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-foreground font-semibold tracking-tight">
                          {displayResourceName(agent.name, 'floor', locale)}
                        </h3>
                        <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-2 text-xs">
                          <span className="flex items-center gap-1 break-all">
                            <Laptop className="h-3 w-3" />
                            {displayResourceName(siteNameMap.get(agent.siteId), 'site', locale)}
                          </span>
                          <span>·</span>
                          <span className="flex items-center gap-1">
                            <Activity className="h-3 w-3" />
                            {copy.agents.lastSeen}{' '}
                            {new Date(agent.lastSeen).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
                      {agent.version?.trim() &&
                        agent.version.trim().toLowerCase() !== 'unknown' && (
                          <Badge
                            variant="outline"
                            className="bg-background/50 font-mono text-[10px]"
                          >
                            v{agent.version.trim()}
                          </Badge>
                        )}
                      <div className="ml-0 flex items-center gap-1 sm:ml-2">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="text-muted-foreground hover:text-foreground h-8 w-8"
                          onClick={() => setEditingAgent(agent)}
                          aria-label={`${copy.common.edit} ${displayResourceName(agent.name, 'floor', locale)}`}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive h-8 w-8"
                          onClick={() => handleDeleteAgent(agent.id)}
                          aria-label={`${copy.common.delete} ${displayResourceName(agent.name, 'floor', locale)}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="cameras" className="mt-4 flex-1">
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Badge variant="outline">
                {tCameras('countLabel', { count: cameras.length })}
              </Badge>
              <Button
                type="button"
                disabled={!canWriteCameraPolicy}
                onClick={() => {
                  if (!canWriteCameraPolicy) return;
                  if (!agents.length) {
                    window.alert(copy.cameras.registerFloorHint);
                    return;
                  }
                  if (!sites.length) {
                    window.alert(copy.cameras.registerSiteHint);
                    return;
                  }
                  const defaultAgent = agents[0];
                  const defaultSite =
                    sites.find((site) => site.id === defaultAgent.siteId) ?? sites[0];
                  setEditingCamera({
                    id: '',
                    name: '',
                    agentId: defaultAgent.id,
                    cameraId: `cam-${cameras.length + 1}`,
                    zoneId: undefined,
                    site: defaultSite.id,
                    streamStatus: 'down',
                    rtspUrl: 'rtsp://',
                    lnprEnabled: false,
                    gateControlEnabled: false,
                    enabledAiRuleIntents: [],
                  });
                }}
              >
                {copy.cameras.add}
              </Button>
            </div>
            <div className="space-y-4">
              {cameraPresentationState === 'loading' ? (
                <div className="text-muted-foreground rounded-lg border p-4 text-sm">
                  {copy.cameras.loading}
                </div>
              ) : cameraPresentationState === 'denied' ? (
                <div
                  role="alert"
                  className="border-destructive/40 text-destructive rounded-lg border p-4 text-sm"
                >
                  {copy.cameras.accessDenied}
                </div>
              ) : cameraPresentationState === 'unavailable' ? (
                <div
                  role="alert"
                  className="border-destructive/40 text-destructive rounded-lg border p-4 text-sm"
                >
                  {copy.cameras.unavailable} {camerasError}
                </div>
              ) : cameraPresentationState === 'empty' ? (
                <div className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">
                  {copy.cameras.empty}
                </div>
              ) : null}
              {cameraPresentationState === 'stale' ? (
                <div
                  role="status"
                  className="rounded-lg border border-amber-500/40 p-4 text-sm text-amber-700 dark:text-amber-300"
                >
                  {camerasError}
                </div>
              ) : null}
              {(cameraPresentationState === 'loaded' || cameraPresentationState === 'stale') &&
                groupedCameras.map((group) => {
                  const { agent, zones, unassigned } = group;
                  const isExpanded = expandedFloors[agent.id] ?? true;
                  const cameraCount =
                    unassigned.length +
                    Array.from(zones.values()).reduce((acc, z) => acc + z.cameras.length, 0);

                  return (
                    <div
                      key={agent.id}
                      className="border-border/60 bg-card dark:bg-card/40 rounded-lg border shadow-sm"
                    >
                      <button
                        type="button"
                        onClick={() => toggleFloor(agent.id)}
                        className={cn(
                          'hover:bg-muted/50 flex w-full flex-col items-start justify-between gap-3 p-4 text-left transition-colors sm:flex-row sm:items-center',
                          isExpanded ? 'border-border/40 rounded-t-lg border-b' : 'rounded-lg',
                        )}
                      >
                        <div className="flex flex-wrap items-center gap-3">
                          {isExpanded ? (
                            <ChevronDown className="text-muted-foreground h-4 w-4" />
                          ) : (
                            <ChevronRight className="text-muted-foreground h-4 w-4" />
                          )}
                          <h3 className="text-foreground text-lg text-sm font-bold tracking-tight">
                            {displayResourceName(agent.name, 'floor', locale)}
                          </h3>
                          <Badge
                            variant="secondary"
                            className="ml-0 h-5 px-1.5 font-mono text-[10px] sm:ml-2"
                          >
                            {tCameras('countLabel', { count: cameraCount })}
                          </Badge>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="space-y-6 px-4 py-4">
                          {Array.from(zones.entries()).map(([zoneId, zone]) => (
                            <div key={zoneId} className="border-primary/20 border-l-2 pl-4">
                              <h4 className="text-foreground mb-3 flex flex-wrap items-center gap-2 text-sm font-bold tracking-wide">
                                <span className="bg-primary/10 text-primary rounded px-2 py-0.5 text-xs">
                                  {copy.tabs.zones}
                                </span>
                                {zone.name}
                              </h4>
                              <div className="grid gap-3 pl-2">
                                {zone.cameras.map((camera) => (
                                  <CameraRow
                                    key={camera.id}
                                    camera={camera}
                                    agentNameMap={agentNameMap}
                                    zoneNameMap={zoneNameMap}
                                    siteNameMap={siteNameMap}
                                    onEdit={canWriteCameraPolicy ? () => setEditingCamera(camera) : undefined}
                                    onDelete={canDeleteCameras ? () => handleDeleteCamera(camera.id) : undefined}
                                    onToggleAiHd={
                                      canWriteCameraPolicy
                                        ? (enabled) => handleToggleAiHd(camera, enabled)
                                        : undefined
                                    }
                                    onSaveSdMode={
                                      canWriteCameraPolicy && typeof camera.streamPolicy?.aiHdEnabled === 'boolean' && Number.isSafeInteger(camera.streamPolicy?.version) && (camera.streamPolicy?.version ?? 0) >= 1
                                        ? (mode) =>
                                            handleToggleAiHd(
                                              camera,
                                              camera.streamPolicy?.aiHdEnabled === true,
                                              undefined,
                                              mode,
                                              camera.streamPolicy?.version,
                                            )
                                        : undefined
                                    }
                                    onSaveAiHdDelivery={
                                      canWriteCameraPolicy
                                        ? (authorization) =>
                                            handleToggleAiHd(camera, true, authorization)
                                        : undefined
                                    }
                                  />
                                ))}
                              </div>
                            </div>
                          ))}

                          {unassigned.length > 0 && (
                            <div className="border-muted border-l-2 pl-4">
                              <h4 className="text-muted-foreground mb-3 flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wide">
                                <span className="bg-muted text-muted-foreground rounded px-2 py-0.5 text-xs">
                                  {copy.common.unassigned}
                                </span>
                              </h4>
                              <div className="grid gap-3 pl-2">
                                {unassigned.map((camera) => (
                                  <CameraRow
                                    key={camera.id}
                                    camera={camera}
                                    agentNameMap={agentNameMap}
                                    zoneNameMap={zoneNameMap}
                                    siteNameMap={siteNameMap}
                                    onEdit={canWriteCameraPolicy ? () => setEditingCamera(camera) : undefined}
                                    onDelete={canDeleteCameras ? () => handleDeleteCamera(camera.id) : undefined}
                                    onToggleAiHd={
                                      canWriteCameraPolicy
                                        ? (enabled) => handleToggleAiHd(camera, enabled)
                                        : undefined
                                    }
                                    onSaveSdMode={
                                      canWriteCameraPolicy && typeof camera.streamPolicy?.aiHdEnabled === 'boolean' && Number.isSafeInteger(camera.streamPolicy?.version) && (camera.streamPolicy?.version ?? 0) >= 1
                                        ? (mode) =>
                                            handleToggleAiHd(
                                              camera,
                                              camera.streamPolicy?.aiHdEnabled === true,
                                              undefined,
                                              mode,
                                              camera.streamPolicy?.version,
                                            )
                                        : undefined
                                    }
                                    onSaveAiHdDelivery={
                                      canWriteCameraPolicy
                                        ? (authorization) =>
                                            handleToggleAiHd(camera, true, authorization)
                                        : undefined
                                    }
                                  />
                                ))}
                              </div>
                            </div>
                          )}

                          {zones.size === 0 && unassigned.length === 0 && (
                            <div className="text-muted-foreground border-border/20 border-l-2 py-4 pl-6 text-sm italic">
                              {copy.cameras.noZonesForAgent}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              {(cameraPresentationState === 'loaded' || cameraPresentationState === 'stale') && camerasWithUnavailableFloor.length > 0 && (
                <section className="border-border/60 bg-card rounded-lg border p-4" aria-label={locale.startsWith('ar') ? 'كاميرات بلا طابق متاح' : 'Cameras with unavailable floor'}>
                  <h3 className="text-foreground mb-3 text-sm font-bold">{locale.startsWith('ar') ? 'الطابق غير متاح' : 'Floor unavailable'}</h3>
                  <div className="grid gap-3">
                    {camerasWithUnavailableFloor.map((camera) => (
                      <CameraRow key={camera.id} camera={camera} agentNameMap={agentNameMap} zoneNameMap={zoneNameMap} siteNameMap={siteNameMap}
                        onEdit={canWriteCameraPolicy ? () => setEditingCamera(camera) : undefined}
                        onDelete={canDeleteCameras ? () => handleDeleteCamera(camera.id) : undefined}
                        onToggleAiHd={canWriteCameraPolicy ? (enabled) => handleToggleAiHd(camera, enabled) : undefined}
                        onSaveSdMode={canWriteCameraPolicy && typeof camera.streamPolicy?.aiHdEnabled === 'boolean' && Number.isSafeInteger(camera.streamPolicy?.version) && (camera.streamPolicy?.version ?? 0) >= 1 ? (mode) => handleToggleAiHd(camera, camera.streamPolicy?.aiHdEnabled === true, undefined, mode, camera.streamPolicy?.version) : undefined}
                        onSaveAiHdDelivery={canWriteCameraPolicy ? (authorization) => handleToggleAiHd(camera, true, authorization) : undefined}
                      />
                    ))}
                  </div>
                </section>
              )}
            </div>
          </TabsContent>

          <TabsContent value="sites" className="mt-4 flex-1">
            <div className="border-border/60 bg-card dark:bg-card/40 space-y-4 rounded-lg border p-4">
              {canWriteSites ? (
                <form
                  className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 xl:items-end"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const id = newSiteId.trim();
                    const name = newSiteName.trim();
                    const timezone = siteTimezone.trim();
                    const reportingTime = buildSiteReportingTimeInput({
                      ianaTimezone: timezone,
                      businessDayStartsAt: siteBusinessDayStart,
                      expectedPolicyVersion: sitePolicyVersion,
                    });
                    if (!id || !name) {
                      setSiteError(copy.site.errorRequired);
                      return;
                    }
                    if (!reportingTime) {
                      setSiteError(copy.site.errorReportingTime);
                      return;
                    }
                    try {
                      setSiteSubmitting(true);
                      setSiteError(null);

                      const isEditing = !!editingSiteId;
                      const url = isEditing
                        ? `/web-api/sites/${encodeURIComponent(id)}`
                        : `/web-api/sites`;

                      const response = await fetch(url, {
                        method: isEditing ? 'PUT' : 'POST',
                        headers: jsonHeaders,
                        body: JSON.stringify({
                          id,
                          name,
                          ...(editingSite?.reportingTimePolicy?.ianaTimezone ===
                            reportingTime.ianaTimezone &&
                          editingSite.reportingTimePolicy.businessDayStartsAt ===
                            reportingTime.businessDayStartsAt
                            ? {}
                            : { reportingTime }),
                        }),
                      });
                      if (!response.ok) {
                        setSiteError(copy.site[siteSaveErrorKey(response.status)]);
                        return;
                      }

                      const savedSite = await response.json();
                      await refetchSites();
                      if (!isEditing) {
                        setNewSiteId('');
                        setNewSiteName('');
                        setSiteTimezone('');
                        setSiteBusinessDayStart('07:00');
                        setSitePolicyVersion(0);
                        setEditingSiteId(null);
                      } else {
                        setSitePolicyVersion(
                          savedSite.reportingTimePolicy?.version ?? sitePolicyVersion,
                        );
                      }
                    } catch (error) {
                      console.error('Failed to save site', error);
                      setSiteError(copy.site.errorSave);
                    } finally {
                      setSiteSubmitting(false);
                    }
                  }}
                >
                  <div className="flex flex-1 flex-col gap-2">
                    <Label htmlFor="site-id-input">{copy.site.idLabel}</Label>
                    <Input
                      id="site-id-input"
                      placeholder={copy.site.idPlaceholder}
                      value={newSiteId}
                      onChange={(event) => setNewSiteId(event.target.value)}
                      readOnly={!!editingSiteId}
                      className={editingSiteId ? 'bg-muted text-muted-foreground' : ''}
                      required
                    />
                  </div>
                  <div className="flex flex-1 flex-col gap-2">
                    <Label htmlFor="site-name-input">{copy.site.nameLabel}</Label>
                    <Input
                      id="site-name-input"
                      placeholder={copy.site.namePlaceholder}
                      value={newSiteName}
                      onChange={(event) => setNewSiteName(event.target.value)}
                      required
                    />
                  </div>
                  <div className="flex flex-1 flex-col gap-2">
                    <Label htmlFor="site-timezone-input">{copy.site.timezoneLabel}</Label>
                    <Input
                      id="site-timezone-input"
                      list="site-timezone-options"
                      placeholder={copy.site.timezonePlaceholder}
                      value={siteTimezone}
                      onChange={(event) => setSiteTimezone(event.target.value)}
                      aria-describedby="site-timezone-help site-reporting-time-help"
                      required
                    />
                    <datalist id="site-timezone-options">
                      {siteTimezoneOptions.map((option) => (
                        <option key={option.value} value={option.value} label={option.label} />
                      ))}
                    </datalist>
                    <p id="site-timezone-help" className="text-muted-foreground text-xs">
                      {copy.site.timezoneHelp}
                    </p>
                  </div>
                  <div className="flex flex-1 flex-col gap-2">
                    <Label htmlFor="site-day-start-input">{copy.site.dayStartLabel}</Label>
                    <Input
                      id="site-day-start-input"
                      type="time"
                      value={siteBusinessDayStart}
                      onChange={(event) => setSiteBusinessDayStart(event.target.value)}
                      aria-describedby="site-reporting-time-help"
                      required
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="submit" disabled={siteSubmitting}>
                      {siteSubmitting
                        ? copy.common.saving
                        : editingSiteId
                          ? copy.site.detailsUpdate
                          : copy.site.save}
                    </Button>
                    {editingSiteId && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setEditingSiteId(null);
                          setNewSiteId('');
                          setNewSiteName('');
                          setSiteTimezone('');
                          setSiteBusinessDayStart('07:00');
                          setSitePolicyVersion(0);
                        }}
                        disabled={siteSubmitting}
                      >
                        {copy.common.cancel}
                      </Button>
                    )}
                    {!editingSiteId && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => refetchSites()}
                        disabled={siteSubmitting}
                      >
                        {copy.common.refresh}
                      </Button>
                    )}
                  </div>
                  <p
                    id="site-reporting-time-help"
                    className="text-muted-foreground text-xs sm:col-span-2 xl:col-span-4"
                  >
                    {copy.site.reportingTimeHelp}
                  </p>
                </form>
              ) : (
                <p className="text-muted-foreground text-sm">{copy.site.readOnlyHelp}</p>
              )}
              {siteError && <p className="text-destructive text-sm">{siteError}</p>}
              <p className="text-muted-foreground text-sm">Tenant-wide site administration</p>
              <SiteTree
                sites={sites}
                loading={sitesLoading}
                onDelete={canArchiveSites ? handleDeleteSite : undefined}
                onEdit={
                  canWriteSites
                    ? (site) => {
                        setEditingSiteId(site.id);
                        setNewSiteId(site.id);
                        setNewSiteName(site.name);
                        setSiteTimezone(
                          site.reportingTimePolicy?.ianaTimezone ?? site.timezone ?? '',
                        );
                        setSiteBusinessDayStart(
                          site.reportingTimePolicy?.businessDayStartsAt ?? '07:00',
                        );
                        setSitePolicyVersion(site.reportingTimePolicy?.version ?? 0);
                      }
                    : undefined
                }
              />
            </div>
          </TabsContent>
          <TabsContent value="zones" className="mt-4 flex-1">
            <ZoneLayoutEditor
              key={siteId}
              zones={registeredZones}
              agents={agents}
              onRefresh={() => Promise.all([refetchZones(), refetchCameras()])}
              authHeaders={authHeaders}
              jsonHeaders={jsonHeaders}
            />
          </TabsContent>

          {/* ═══════════════════════════════════════════════════════ */}
          {/*  ANALYTICS DATA TAB — Perimeters & Lines Management   */}
          {/* ═══════════════════════════════════════════════════════ */}
          <TabsContent value="analyticsData" className="mt-4 flex-1">
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                {analyticsFailed ? null : (
                  <>
                    <Badge variant="outline">
                      {formatInventoryText(copy.analytics.countLabel, {
                        count: analyticsItems.length,
                      })}
                    </Badge>
                    <span className="text-muted-foreground text-xs">
                      {formatInventoryText(copy.analytics.perimeters, {
                        count: analyticsItems.filter((i) => i.type === 'perimeter').length,
                      })}{' '}
                      ·{' '}
                      {formatInventoryText(copy.analytics.lines, {
                        count: analyticsItems.filter((i) => i.type === 'footfall').length,
                      })}
                    </span>
                  </>
                )}
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void fetchAnalyticsItems()}
                disabled={analyticsLoading}
              >
                {analyticsLoading ? copy.common.loading : copy.common.refresh}
              </Button>
            </div>

            {analyticsLoading && analyticsItems.length === 0 ? (
              <p className="text-muted-foreground py-8 text-center text-sm">
                {copy.analytics.dataLoading}
              </p>
            ) : analyticsFailed ? (
              <p className="text-destructive py-8 text-center text-sm">
                {copy.analytics.loadFailed}
              </p>
            ) : analyticsItems.length === 0 ? (
              <p className="text-muted-foreground py-8 text-center text-sm">
                {copy.analytics.empty}
              </p>
            ) : (
              <div>
                {analyticsItems.some((item) => item.type === 'footfall') ? (
                  <div
                    data-testid="inventory-sampled-crossing-notice"
                    className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
                  >
                    {copy.analytics.sampledCrossingNotice}
                  </div>
                ) : null}
                <div className="border-border/60 overflow-x-auto rounded-lg border">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead>
                      <tr className="bg-muted/50 border-border/40 border-b">
                        <th className="text-muted-foreground px-4 py-2.5 text-left text-xs font-bold uppercase tracking-wider">
                          {copy.analytics.headers.name}
                        </th>
                        <th className="text-muted-foreground px-4 py-2.5 text-left text-xs font-bold uppercase tracking-wider">
                          {copy.analytics.headers.type}
                        </th>
                        <th className="text-muted-foreground px-4 py-2.5 text-left text-xs font-bold uppercase tracking-wider">
                          {copy.analytics.headers.category}
                        </th>
                        <th className="text-muted-foreground px-4 py-2.5 text-left text-xs font-bold uppercase tracking-wider">
                          {copy.analytics.headers.camera}
                        </th>
                        <th className="text-muted-foreground px-4 py-2.5 text-left text-xs font-bold uppercase tracking-wider">
                          {copy.analytics.headers.floor}
                        </th>
                        <th className="text-muted-foreground px-4 py-2.5 text-left text-xs font-bold uppercase tracking-wider">
                          {copy.analytics.headers.traffic}
                        </th>
                        <th className="text-muted-foreground px-4 py-2.5 text-right text-xs font-bold uppercase tracking-wider">
                          {copy.analytics.headers.actions}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {analyticsItems.map((item) => {
                        const categoryKey = item.is_mall_entry
                          ? 'mallEntry'
                          : item.is_floor_entry
                            ? 'floorEntry'
                            : item.is_stall_entry || item.is_stall
                              ? 'store'
                              : item.is_passage
                                ? 'passage'
                                : 'commonArea';
                        const categoryLabel = copy.analytics.category[categoryKey];
                        const categoryColor =
                          {
                            mallEntry: 'bg-blue-500/15 text-blue-400',
                            floorEntry: 'bg-violet-500/15 text-violet-400',
                            store: 'bg-emerald-500/15 text-emerald-400',
                            passage: 'bg-amber-500/15 text-amber-400',
                            commonArea: 'bg-slate-500/15 text-slate-400',
                          }[categoryKey] ?? 'bg-slate-500/15 text-slate-400';

                        return (
                          <tr
                            key={item.id}
                            className="border-border/20 hover:bg-muted/30 border-b transition-colors"
                          >
                            <td className="px-4 py-3">
                              <div className="text-foreground font-medium">{item.label}</div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-1.5">
                                {item.type === 'perimeter' ? (
                                  <Layers className="text-muted-foreground h-3.5 w-3.5" />
                                ) : (
                                  <ArrowLeftRight className="text-muted-foreground h-3.5 w-3.5" />
                                )}
                                <span className="text-foreground">
                                  {item.type === 'perimeter'
                                    ? copy.analytics.itemType.perimeter
                                    : copy.analytics.itemType.tripwire}
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={cn(
                                  'rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                                  categoryColor,
                                )}
                              >
                                {categoryLabel}
                              </span>
                            </td>
                            <td className="text-muted-foreground px-4 py-3 text-xs">
                              {inventoryCameraName(item.cameraId, item.agentId, cameras, locale)}
                            </td>
                            <td className="text-muted-foreground px-4 py-3 text-xs">
                              {displayResourceName(agentNameMap.get(item.agentId), 'floor', locale)}
                            </td>
                            <td className="px-4 py-3 text-xs">
                              {item.type === 'footfall' ? (
                                <div data-measurement-trust="sampled_non_auditable">
                                  <span className="text-foreground tabular-nums">
                                    {formatInventoryAnalyticsValue(
                                      item.totalIn,
                                      locale,
                                      copy.common.unavailable,
                                    )}{' '}
                                    {copy.common.entered} /{' '}
                                    {formatInventoryAnalyticsValue(
                                      item.totalOut,
                                      locale,
                                      copy.common.unavailable,
                                    )}{' '}
                                    {copy.common.exited}
                                  </span>
                                  <div className="mt-1 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                    {copy.analytics.sampledCrossingLabel}
                                  </div>
                                </div>
                              ) : (
                                <div data-measurement-trust="direct_observation">
                                  <span className="text-foreground tabular-nums">
                                    {isCurrentInventoryDirectReading(
                                      item.latestCount,
                                      item.lastUpdated,
                                    )
                                      ? `${formatInventoryAnalyticsValue(
                                          item.latestCount,
                                          locale,
                                          copy.common.unavailable,
                                        )} ${copy.common.inside}`
                                      : copy.common.unavailable}
                                  </span>
                                  <div className="text-muted-foreground mt-1 text-[10px] font-medium">
                                    {copy.analytics.directReadingLabel}
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 h-8 w-8"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteAnalyticsItem(item);
                                }}
                                title={formatInventoryText(copy.analytics.deleteAction, {
                                  label: item.label,
                                })}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}
      <AgentDialog
        open={agentModalOpen}
        agent={editingAgent}
        sites={sites}
        onOpenChange={(open) => !open && setEditingAgent(null)}
        onSave={async (agent) => {
          try {
            const response = await fetch(`/web-api/agents/register`, {
              method: 'POST',
              headers: jsonHeaders,
              body: JSON.stringify({
                id: agent.id || undefined,
                name: agent.name,
                siteId: agent.siteId,
                version: agent.version || undefined,
                capacity:
                  agent.capacity === undefined || agent.capacity === null
                    ? undefined
                    : Number(agent.capacity),
              }),
            });
            if (!response.ok) {
              throw new Error(`Failed to save agent (${response.status})`);
            }
            await refetchAgents();
            setEditingAgent(null);
          } catch (error) {
            console.error('Failed to save agent', error);
            window.alert(copy.agents.saveError);
          }
        }}
      />

      <CameraDialog
        open={cameraModalOpen && canWriteCameraPolicy}
        camera={editingCamera}
        agents={agents}
        sites={sites}
        zones={registeredZones}
        onOpenChange={(open) => !open && setEditingCamera(null)}
        onSave={async (camera) => {
          if (!canWriteCameraPolicy) return;
          try {
            const response = await fetch(`/web-api/cameras/register`, {
              method: 'POST',
              headers: jsonHeaders,
              body: JSON.stringify({
                id: camera.id || undefined,
                agentId: camera.agentId,
                cameraId: camera.cameraId,
                siteId: camera.site,
                zoneId: camera.zoneId ?? null,
                name: camera.name,
                rtspUrl: camera.rtspUrl,
                lnprEnabled: camera.lnprEnabled === true,
                gateControlEnabled: camera.gateControlEnabled === true,
                enabledAiRuleIntents: normalizeAiRuleIntents(camera.enabledAiRuleIntents),
                health:
                  camera.streamStatus === 'up' ? { status: 'healthy' } : { status: 'critical' },
              }),
            });
            if (!response.ok) {
              let detail = '';
              try {
                const parsed = await response.json();
                detail =
                  typeof parsed?.message === 'string'
                    ? parsed.message
                    : Array.isArray(parsed?.message)
                      ? parsed.message.join(', ')
                      : '';
              } catch {
                /* ignore */
              }
              throw new Error(
                `Failed to save camera (${response.status})${detail ? `: ${detail}` : ''}`,
              );
            }
            await refetchCameras();
            setEditingCamera(null);
          } catch (error) {
            console.error('Failed to save camera', error);
            window.alert(copy.cameras.saveError);
          }
        }}
      />
    </div>
  );
}

function SiteTree({
  sites,
  loading,
  onDelete,
  onEdit,
}: {
  sites: SiteNodeWithReportingTime[];
  loading?: boolean;
  onDelete?: (id: string) => void;
  onEdit?: (site: SiteNodeWithReportingTime) => void;
}) {
  const copy = useInventoryCopy();
  const locale = useLocale();

  if (loading && !sites.length) {
    return <p className="text-muted-foreground text-sm">{copy.site.loading}</p>;
  }

  if (!sites.length) {
    return <p className="text-muted-foreground text-sm">{copy.site.empty}</p>;
  }

  return (
    <ul className="space-y-2 text-sm">
      {sites.map((site) => (
        <li key={site.id}>
          <div className="text-foreground flex flex-wrap items-center gap-2 font-semibold">
            <Badge variant="secondary">{copy.site.badge}</Badge>
            <span>{displayResourceName(site.name, 'site', locale)}</span>
            {site.status === 'archived' && <Badge variant="outline">{copy.site.archived}</Badge>}
            <div className="ml-auto flex items-center gap-2">
              {onEdit && site.status !== 'archived' && (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground inline-flex items-center text-xs"
                  onClick={() => onEdit(site)}
                >
                  <Pencil className="mr-1 h-3 w-3" />
                  {copy.common.edit}
                </button>
              )}
              {onDelete && (site.status !== 'archived' || site.archiveRuntime?.state !== 'applied') && (
                <button
                  type="button"
                  className="text-destructive text-xs font-normal underline-offset-2 hover:underline"
                  onClick={() => onDelete(site.id)}
                >
                  {copy.site.archive}
                </button>
              )}
            </div>
          </div>
          {site.status === 'archived' && (
            <p className="text-muted-foreground mt-1 text-xs" role="status">
              {site.archiveRuntime?.state === 'applied' ? copy.site.archiveApplied : copy.site.archivePending}
            </p>
          )}
          <div
            className="text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs"
            data-testid={`site-reporting-time-${site.id}`}
          >
            {site.reportingTimePolicy ? (
              <>
                <span>
                  {copy.site.timezoneLabel}: {site.reportingTimePolicy.ianaTimezone}
                </span>
                <span>
                  {copy.site.dayStartLabel}: {site.reportingTimePolicy.businessDayStartsAt}
                </span>
              </>
            ) : (
              <span>{copy.site.reportingTimeUnavailable}</span>
            )}
          </div>
          {site.children?.length ? (
            <ul className="text-muted-foreground mt-2 space-y-1 pl-6 text-xs">
              {site.children.map((node) => (
                <li key={node.id} className="flex items-center gap-2">
                  <span className="bg-muted-foreground h-2 w-2 rounded-full" />
                  {displayResourceName(node.name, 'resource', locale)}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function AgentDialog({
  open,
  agent,
  sites,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  agent: InventoryAgent | null;
  sites: SiteNode[];
  onOpenChange: (open: boolean) => void;
  onSave: (agent: InventoryAgent) => void;
}) {
  const copy = useInventoryCopy();
  const locale = useLocale();

  const [form, setForm] = useState(agent);

  useEffect(() => {
    setForm(agent ?? null);
  }, [agent]);

  if (!form) return null;

  const submit = () => {
    const parsed = agentSchema.safeParse({
      name: form.name.trim(),
      siteId: form.siteId.trim(),
      version: form.version?.trim() || undefined,
      capacity:
        form.capacity === undefined || form.capacity === null ? undefined : Number(form.capacity),
    });
    if (!parsed.success) {
      return;
    }

    const next: InventoryAgent = {
      ...form,
      ...parsed.data,
      version: parsed.data.version ?? '',
      lastSeen: form.lastSeen ?? new Date().toISOString(),
      status: form.status ?? 'offline',
    };
    onSave(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{form.name ? copy.agents.titleEdit : copy.agents.titleCreate}</DialogTitle>
          <DialogDescription>{copy.agents.description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>{copy.agents.nameLabel}</Label>
            <Input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label>{copy.agents.idLabel}</Label>
            <Input
              value={form.id ?? ''}
              onChange={(event) => setForm({ ...form, id: event.target.value.trim() })}
              placeholder={copy.agents.idPlaceholder}
            />
            <p className="text-muted-foreground text-xs">{copy.agents.idHelp}</p>
          </div>
          <div className="space-y-2">
            <Label>{copy.agents.siteLabel}</Label>
            {sites.length > 0 ? (
              <Select value={form.siteId} onValueChange={(siteId) => setForm({ ...form, siteId })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sites.map((site) => (
                    <SelectItem key={site.id} value={site.id}>
                      {displayResourceName(site.name, 'site', locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="text-muted-foreground text-xs">{copy.agents.createHint}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label>{copy.agents.versionLabel}</Label>
            <Input
              value={form.version}
              placeholder={copy.agents.versionPlaceholder}
              onChange={(event) => setForm({ ...form, version: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label>{copy.agents.capacityLabel}</Label>
            <Input
              type="number"
              min={0}
              value={form.capacity ?? ''}
              placeholder={copy.agents.capacityPlaceholder}
              onChange={(event) =>
                setForm({
                  ...form,
                  capacity: event.target.value === '' ? undefined : Number(event.target.value),
                })
              }
            />
            <p className="text-muted-foreground text-xs">{copy.agents.capacityHint}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} type="button">
            {copy.common.cancel}
          </Button>
          <Button onClick={submit} type="button" disabled={!form.siteId}>
            {copy.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ZoneLayoutEditorProps = {
  zones: ZoneRegistryItem[];
  agents: InventoryAgent[];
  onRefresh: () => void;
  authHeaders: Record<string, string>;
  jsonHeaders: Record<string, string>;
};

function ZoneLayoutEditor({
  zones,
  agents,
  onRefresh,
  authHeaders,
  jsonHeaders,
}: ZoneLayoutEditorProps) {
  const copy = useInventoryCopy();
  const locale = useLocale();

  const DEFAULT_BOUNDS = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
  const [name, setName] = useState('');
  const [floorId, setFloorId] = useState(agents[0]?.id ?? '');
  const [bounds, setBounds] = useState(DEFAULT_BOUNDS);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expandedFloors, setExpandedFloors] = useState<Record<string, boolean>>({});

  const toggleFloor = (id: string) => {
    setExpandedFloors((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const zonesByFloor = useMemo(() => {
    const groups = new Map<string, ZoneRegistryItem[]>();
    agents.forEach((a) => groups.set(a.id, []));

    zones.forEach((zone) => {
      if (!groups.has(zone.floorId)) {
        groups.set(zone.floorId, []); // Handle zones with deleted agents if any?
      }
      groups.get(zone.floorId)?.push(zone);
    });

    // Sort zones within groups
    groups.forEach((list) => {
      list.sort((a, b) =>
        displayResourceName(a.name, 'zone', locale).localeCompare(displayResourceName(b.name, 'zone', locale)),
      );
    });

    // Convert to sorted array of groups
    return Array.from(groups.entries())
      .map(([agentId, list]) => ({
        agent: agents.find((a) => a.id === agentId) || { id: agentId, name: '', siteId: '' },
        zones: list,
      }))
      .sort((a, b) =>
        displayResourceName(a.agent.name, 'floor', locale).localeCompare(
          displayResourceName(b.agent.name, 'floor', locale),
        ),
      );
  }, [zones, agents, locale]);

  useEffect(() => {
    if (agents.length && Object.keys(expandedFloors).length === 0) {
      const initial: Record<string, boolean> = {};
      agents.forEach((a) => (initial[a.id] = true));
      setExpandedFloors(initial);
    }
  }, [agents.length, expandedFloors, agents]);

  useEffect(() => {
    if (!floorId && agents[0]) {
      setFloorId(agents[0].id);
    }
  }, [agents, floorId]);

  useEffect(() => {
    if (!editingId) return;
    const target = zones.find((zone) => zone.id === editingId);
    if (!target) return;
    setName(target.name);
    setFloorId(target.floorId);
    if (target.bounds) {
      setBounds(target.bounds);
    }
  }, [editingId, zones]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setBounds(DEFAULT_BOUNDS);
    if (agents[0]) {
      setFloorId(agents[0].id);
    }
  };

  const clamp = (value: number, min = 0, max = 1) => Math.min(Math.max(value, min), max);

  const updateBounds = (field: keyof typeof bounds, raw: string) => {
    const numeric = Number(raw);
    if (Number.isNaN(numeric)) return;
    setBounds((prev) => {
      const next = { ...prev };
      if (field === 'width') {
        const maxWidth = 1 - prev.x;
        next.width = clamp(numeric, 0.01, maxWidth || 1);
      } else if (field === 'height') {
        const maxHeight = 1 - prev.y;
        next.height = clamp(numeric, 0.01, maxHeight || 1);
      } else {
        next[field] = clamp(numeric);
        if (field === 'x') {
          next.width = Math.min(next.width, 1 - next.x);
        }
        if (field === 'y') {
          next.height = Math.min(next.height, 1 - next.y);
        }
      }
      return next;
    });
  };

  const boundsError =
    bounds.x + bounds.width > 1 || bounds.y + bounds.height > 1 ? copy.zones.boundsError : null;

  const overlappingZone = zones
    .filter((zone) => zone.floorId === floorId && zone.id !== editingId)
    .find((zone) => zone.bounds && rectanglesOverlap(zone.bounds, bounds));

  const disableSubmit =
    !name.trim() || !floorId || Boolean(boundsError) || Boolean(overlappingZone);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (disableSubmit) return;
    try {
      setSaving(true);
      const payload = {
        id: editingId ?? undefined,
        floorId,
        name: name.trim(),
        bounds,
      };
      const method = editingId ? 'PUT' : 'POST';
      const url = editingId ? `/web-api/zones/${encodeURIComponent(editingId)}` : `/web-api/zones`;
      const response = await fetch(url, {
        method,
        headers: jsonHeaders,
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(`Failed to save zone (${response.status})`);
      }
      toast({
        title: editingId ? copy.zones.updateSaved : copy.zones.registeredToast,
        description: `${payload.name} · ${displayResourceName(agents.find((agent) => agent.id === payload.floorId)?.name, 'floor', locale)}`,
      });
      resetForm();
      onRefresh();
    } catch (error) {
      console.error('Failed to save zone', error);
      toast({
        title: copy.zones.saveFailed,
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (zoneId: string) => {
    if (!window.confirm(copy.zones.deleteConfirm)) return;
    try {
      setDeletingId(zoneId);
      const response = await fetch(`/web-api/zones/${encodeURIComponent(zoneId)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!response.ok) {
        throw new Error(`Failed to delete zone (${response.status})`);
      }
      if (editingId === zoneId) {
        resetForm();
      }
      toast({ title: copy.zones.removed });
      await onRefresh();
    } catch (error) {
      console.error('Failed to delete zone', error);
      toast({
        title: copy.zones.deleteFailed,
        variant: 'destructive',
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="border-border bg-card dark:bg-card/60 space-y-4 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-foreground text-lg font-semibold">{copy.zones.title}</h3>
          <p className="text-muted-foreground text-sm">{copy.zones.description}</p>
        </div>
        <Badge variant="outline">
          {formatInventoryText(copy.zones.registered, { count: zones.length })}
        </Badge>
      </div>

      <div className="grid gap-4 lg:grid-cols-[2fr,3fr]">
        <form
          className="border-border/70 bg-card/90 dark:bg-card/70 space-y-3 rounded-lg border p-4"
          onSubmit={handleSubmit}
        >
          <div className="space-y-2">
            <Label htmlFor="zone-name-input">
              {copy.zones.nameLabel}{' '}
              {editingId && (
                <span className="text-xs text-emerald-700 dark:text-emerald-300">
                  ({copy.zones.editBadge})
                </span>
              )}
            </Label>
            <Input
              id="zone-name-input"
              placeholder={copy.zones.namePlaceholder}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="zone-floor-select">{copy.zones.floorLabel}</Label>
            <Select value={floorId} onValueChange={setFloorId}>
              <SelectTrigger id="zone-floor-select">
                <SelectValue placeholder={copy.zones.selectAgent} />
              </SelectTrigger>
              <SelectContent>
                {agents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {displayResourceName(agent.name, 'floor', locale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['x', 'y', 'width', 'height'] as Array<keyof typeof bounds>).map((field) => (
              <div key={field} className="space-y-2">
                <Label htmlFor={`zone-${field}`}>{copy.zones[field]}</Label>
                <Input
                  id={`zone-${field}`}
                  type="number"
                  step={0.01}
                  min={0}
                  max={1}
                  value={bounds[field].toString()}
                  onChange={(event) => updateBounds(field, event.target.value)}
                />
              </div>
            ))}
          </div>
          {boundsError && (
            <p className="text-xs text-amber-700 dark:text-amber-400">{boundsError}</p>
          )}
          {overlappingZone && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {formatInventoryText(copy.zones.overlaps, { name: overlappingZone.name })}
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={disableSubmit || saving}>
              {saving ? copy.common.saving : editingId ? copy.zones.update : copy.zones.register}
            </Button>
            {editingId && (
              <Button type="button" variant="secondary" onClick={resetForm}>
                {copy.zones.cancelEdit}
              </Button>
            )}
          </div>
        </form>

        <div className="border-border/70 bg-card/90 dark:bg-card/70 space-y-3 rounded-lg border p-4">
          <h4 className="text-foreground text-sm font-semibold">{copy.zones.registeredZones}</h4>
          {zones.length === 0 ? (
            <p className="text-muted-foreground text-sm">{copy.zones.empty}</p>
          ) : (
            <div className="space-y-4">
              {zonesByFloor.map((group) => {
                const { agent, zones: groupZones } = group;
                const isExpanded = expandedFloors[agent.id] ?? true;

                if (groupZones.length === 0) return null; // Or show empty state per floor if desired?

                return (
                  <div
                    key={agent.id}
                    className="border-border/60 overflow-hidden rounded-lg border"
                  >
                    <button
                      type="button"
                      onClick={() => toggleFloor(agent.id)}
                      className="bg-muted/30 hover:bg-muted/50 flex w-full items-center gap-2 p-2 text-sm font-semibold transition-colors"
                    >
                      {isExpanded ? (
                        <ChevronDown className="text-muted-foreground h-4 w-4" />
                      ) : (
                        <ChevronRight className="text-muted-foreground h-4 w-4" />
                      )}
                      <span>{displayResourceName(agent.name, 'floor', locale)}</span>
                      <Badge variant="secondary" className="ml-auto text-[10px]">
                        {formatInventoryText(copy.zones.registered, { count: groupZones.length })}
                      </Badge>
                    </button>

                    {isExpanded && (
                      <div className="space-y-2 p-3">
                        {groupZones.map((zone) => {
                          const floorLabel = displayResourceName(agent.name, 'floor', locale);
                          const isEditing = editingId === zone.id;
                          return (
                            <div
                              key={`${zone.floorId}-${zone.id}`}
                              className={cn(
                                'border-border/70 bg-card/95 text-foreground dark:bg-card/80 rounded-lg border p-3 text-sm',
                                isEditing ? 'border-emerald-400/60' : 'border-border/70',
                              )}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="font-semibold">{displayResourceName(zone.name, 'zone', locale)}</div>
                                  <div className="text-muted-foreground text-xs">
                                    {copy.zones.floor}: {floorLabel}
                                  </div>
                                  {zone.bounds ? (
                                    <div className="text-muted-foreground text-xs">
                                      {copy.zones.bounds}: {copy.zones.x} {zone.bounds.x.toFixed(2)}{' '}
                                      · {copy.zones.y} {zone.bounds.y.toFixed(2)} ·{' '}
                                      {copy.zones.width} {zone.bounds.width.toFixed(2)} ·{' '}
                                      {copy.zones.height} {zone.bounds.height.toFixed(2)}
                                    </div>
                                  ) : (
                                    <div className="text-xs text-amber-700 dark:text-amber-300">
                                      {copy.zones.boundsNotSet}
                                    </div>
                                  )}
                                </div>
                                <div className="flex gap-1">
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    onClick={() => setEditingId(zone.id)}
                                    aria-label={copy.zones.editLabel}
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    disabled={deletingId === zone.id}
                                    onClick={() => handleDelete(zone.id)}
                                    aria-label={copy.zones.deleteLabel}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function rectanglesOverlap(a: ZoneBounds, b: ZoneBounds) {
  const ax2 = a.x + a.width;
  const ay2 = a.y + a.height;
  const bx2 = b.x + b.width;
  const by2 = b.y + b.height;
  return !(ax2 <= b.x || bx2 <= a.x || ay2 <= b.y || by2 <= a.y);
}

function CameraDialog({
  open,
  camera,
  agents,
  sites,
  zones,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  camera: InventoryCamera | null;
  agents: InventoryAgent[];
  sites: SiteNode[];
  zones: ZoneRegistryItem[];
  onOpenChange: (open: boolean) => void;
  onSave: (camera: InventoryCamera) => void;
}) {
  const copy = useInventoryCopy();
  const locale = useLocale();

  const [form, setForm] = useState(camera);

  useEffect(() => {
    setForm(camera ?? null);
  }, [camera]);

  const zonesByFloor = useMemo(() => {
    const map = new Map<string, ZoneRegistryItem[]>();
    zones.forEach((zone) => {
      const key = normalizeIdValue(zone.floorId);
      const list = map.get(key);
      if (list) {
        list.push(zone);
      } else {
        map.set(key, [zone]);
      }
    });
    map.forEach((list) => list.sort((a, b) =>
      displayResourceName(a.name, 'zone', locale).localeCompare(displayResourceName(b.name, 'zone', locale)),
    ));
    return map;
  }, [zones, locale]);

  if (!form) return null;

  const zonesForAgent = zonesByFloor.get(normalizeIdValue(form.agentId)) ?? [];

  const submit = () => {
    const sanitized = {
      ...form,
      name: form.name.trim(),
      agentId: form.agentId.trim(),
      cameraId: form.cameraId.trim(),
      zoneId: form.zoneId?.trim() ? form.zoneId.trim() : undefined,
      site: form.site.trim(),
      rtspUrl: form.rtspUrl?.trim() || undefined,
      lnprEnabled: form.lnprEnabled === true,
      gateControlEnabled: form.gateControlEnabled === true,
      enabledAiRuleIntents: normalizeAiRuleIntents(form.enabledAiRuleIntents),
    };
    const parsed = cameraSchema.safeParse(sanitized);
    if (!parsed.success) {
      return;
    }
    const normalized: InventoryCamera = {
      ...form,
      ...parsed.data,
      id: camera?.id || `${parsed.data.agentId}-${parsed.data.cameraId}`,
      streamStatus: parsed.data.streamStatus,
      lnprEnabled: parsed.data.lnprEnabled,
      gateControlEnabled: parsed.data.gateControlEnabled,
      enabledAiRuleIntents: parsed.data.enabledAiRuleIntents,
    };
    onSave(normalized);
  };

  const lnprAudit = formatCapabilityAudit(form.lnprConfig?.updatedAt, form.lnprConfig?.updatedBy);
  const gateControlAudit = formatCapabilityAudit(
    form.gateControlConfig?.updatedAt,
    form.gateControlConfig?.updatedBy,
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{form.name ? copy.cameras.titleEdit : copy.cameras.titleCreate}</DialogTitle>
          <DialogDescription>{copy.cameras.description}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto px-1">
          <div className="space-y-2">
            <Label>{copy.cameras.nameLabel}</Label>
            <Input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label>{copy.cameras.agentLabel}</Label>
            <Select
              value={form.agentId}
              onValueChange={(agentId) =>
                setForm((prev) => {
                  if (!prev) return prev;
                  const candidateZones = zonesByFloor.get(normalizeIdValue(agentId)) ?? [];
                  const nextZoneId = candidateZones.some((zone) => zone.id === prev.zoneId)
                    ? prev.zoneId
                    : undefined;
                  return { ...prev, agentId, zoneId: nextZoneId };
                })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {agents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {displayResourceName(agent.name, 'floor', locale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>{copy.cameras.cameraIdLabel}</Label>
            <Input
              value={form.cameraId}
              onChange={(event) => setForm({ ...form, cameraId: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label>{copy.cameras.zoneLabel}</Label>
            {zonesForAgent.length ? (
              <Select
                value={form.zoneId ?? 'unassigned'}
                onValueChange={(zoneId) =>
                  setForm({
                    ...form,
                    zoneId: zoneId === 'unassigned' ? undefined : zoneId,
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder={copy.cameras.selectZone} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">{copy.cameras.unassigned}</SelectItem>
                  {zonesForAgent.map((zone) => (
                    <SelectItem key={zone.id} value={zone.id}>
                      {displayResourceName(zone.name, 'zone', locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="rounded-md border border-dashed border-amber-500/40 bg-amber-500/5 p-3 text-xs text-amber-200">
                {copy.cameras.noZonesForAgent}{' '}
                <Link href={REGISTER_ZONE_URL} className="underline-offset-2 hover:underline">
                  {copy.cameras.registerZones}
                </Link>
              </div>
            )}
          </div>
          <div className="space-y-2">
            <Label>{copy.cameras.siteLabel}</Label>
            {sites.length > 0 ? (
              <Select value={form.site} onValueChange={(site) => setForm({ ...form, site })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sites.map((site) => (
                    <SelectItem key={site.id} value={site.id}>
                      {displayResourceName(site.name, 'site', locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="text-muted-foreground text-xs">{copy.cameras.registerSiteHint}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label>{copy.cameras.rtspLabel}</Label>
            <Input
              value={form.rtspUrl ?? ''}
              onChange={(event) =>
                setForm({
                  ...form,
                  rtspUrl: event.target.value,
                })
              }
              placeholder={copy.cameras.rtspPlaceholder}
            />
            <p className="text-muted-foreground text-xs">{copy.cameras.rtspHint}</p>
          </div>
          <div className="space-y-2">
            <Label>{copy.cameras.streamStateLabel}</Label>
            <Select
              value={form.streamStatus}
              onValueChange={(streamStatus) =>
                setForm({ ...form, streamStatus: streamStatus as InventoryCamera['streamStatus'] })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="down">{copy.cameras.streamDown}</SelectItem>
                <SelectItem value="up">{copy.cameras.streamUp}</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">{copy.cameras.streamStatusHint}</p>
          </div>
          <div className="border-border/60 space-y-3 rounded-lg border p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <Label htmlFor="camera-lnpr-toggle">{copy.cameras.lnprLabel}</Label>
                <p className="text-muted-foreground text-xs">{copy.cameras.lnprHint}</p>
                {lnprAudit ? (
                  <p className="text-muted-foreground text-[11px]">
                    {formatInventoryText(copy.cameras.auditHint, lnprAudit)}
                  </p>
                ) : null}
              </div>
              <Switch
                id="camera-lnpr-toggle"
                checked={form.lnprEnabled === true}
                onCheckedChange={(checked) => setForm({ ...form, lnprEnabled: checked })}
              />
            </div>
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <Label htmlFor="camera-gate-toggle">{copy.cameras.gateControlLabel}</Label>
                <p className="text-muted-foreground text-xs">{copy.cameras.gateControlHint}</p>
                {gateControlAudit ? (
                  <p className="text-muted-foreground text-[11px]">
                    {formatInventoryText(copy.cameras.auditHint, gateControlAudit)}
                  </p>
                ) : null}
              </div>
              <Switch
                id="camera-gate-toggle"
                checked={form.gateControlEnabled === true}
                onCheckedChange={(checked) => setForm({ ...form, gateControlEnabled: checked })}
              />
            </div>
            <div className="border-border/60 space-y-2 border-t pt-3">
              <div className="space-y-1">
                <Label>{copy.cameras.aiRuleIntentsLabel}</Label>
                <p className="text-muted-foreground text-xs">{copy.cameras.aiRuleIntentsHint}</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {AI_RULE_INTENT_OPTIONS.map((option) => {
                  const enabled = normalizeAiRuleIntents(form.enabledAiRuleIntents).includes(
                    option.value,
                  );
                  const label = copy.cameras.aiRuleIntentOptions[option.value] ?? option.label;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className={cn(
                        'flex items-center justify-between rounded-md border px-3 py-2 text-left text-xs transition-colors',
                        enabled
                          ? 'border-primary/50 bg-primary/10 text-primary'
                          : 'border-border/60 text-muted-foreground hover:bg-muted/50',
                      )}
                      onClick={() => {
                        const current = normalizeAiRuleIntents(form.enabledAiRuleIntents);
                        setForm({
                          ...form,
                          enabledAiRuleIntents: enabled
                            ? current.filter((intent) => intent !== option.value)
                            : [...current, option.value],
                        });
                      }}
                    >
                      <span>{label}</span>
                      <span className="text-[10px]">
                        {enabled ? copy.common.enabled : copy.common.disabled}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} type="button">
            {copy.common.cancel}
          </Button>
          <Button onClick={submit} type="button" disabled={!form.agentId || !form.site}>
            {copy.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CameraRow({
  camera,
  agentNameMap,
  zoneNameMap,
  siteNameMap,
  onEdit,
  onDelete,
  onToggleAiHd,
  onSaveAiHdDelivery,
  onSaveSdMode,
}: {
  camera: InventoryCamera;
  agentNameMap: Map<string, string>;
  zoneNameMap: Map<string, string>;
  siteNameMap: Map<string, string>;
  onEdit?: () => void;
  onDelete?: () => void;
  onSaveSdMode?: (mode: 'always' | 'on_demand') => Promise<unknown>;
  onToggleAiHd?: (enabled: boolean) => void;
  onSaveAiHdDelivery?: (
    authorization: Extract<DirectFeedAuthorization, { ok: true }>,
  ) => Promise<unknown>;
}) {
  const copy = useInventoryCopy();
  const locale = useLocale();
  const cameraName = displayResourceName(camera.name, 'camera', locale);

  const isLive = camera.streamStatus === 'up';
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [aiHdPending, setAiHdPending] = useState(false);
  const [aiHdError, setAiHdError] = useState(false);
  const [sdModePending, setSdModePending] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);

  const policyApplication = resolveCameraPolicyApplication({
    policyVersion: camera.streamPolicy?.version,
    publication: camera.streamPolicy?.publication,
    runtime: camera.streamRuntime,
  });
  const aiHdEnabled = camera.streamPolicy?.aiHdEnabled === true;
  const aiHdPublication = camera.streamPolicy?.publication;
  const aiHdPublicationLabel =
    aiHdPublication?.status === 'published'
      ? copy.cameras.aiHdPublishedBadge
      : aiHdPublication?.failureCode
        ? copy.cameras.aiHdPublicationFailedBadge
        : aiHdPublication?.status === 'pending'
          ? copy.cameras.aiHdPublicationPendingBadge
          : copy.cameras.aiHdPublicationUnknownBadge;
  const aiHdPublicationClass =
    aiHdPublication?.status === 'published'
      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
      : aiHdPublication?.failureCode
        ? 'bg-red-500/15 text-red-400 border-red-500/30'
        : aiHdPublication?.status === 'pending'
          ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
          : 'bg-muted text-muted-foreground border-border/50';
  const aiHdDelivery: CameraAiHdDelivery = camera.streamPolicy?.aiHdDelivery ?? 'cloud';
  // Stable identity: the dialog re-reads the service-client registry when this changes.
  const storedAllowedClients = camera.streamPolicy?.aiHdAllowedClients;
  const aiHdAllowedClients = useMemo(() => storedAllowedClients ?? [], [storedAllowedClients]);
  const directFeedStatus = resolveDirectFeedStatus({
    aiHdEnabled,
    delivery: aiHdDelivery,
    policyVersion: camera.streamPolicy?.version,
    runtime: camera.streamRuntime,
  });
  const directFeedStatusLabel =
    directFeedStatus === 'running'
      ? copy.cameras.directFeedStatusRunningBadge
      : directFeedStatus === 'pending'
        ? copy.cameras.directFeedStatusPendingBadge
        : directFeedStatus === 'failed'
          ? copy.cameras.directFeedStatusFailedBadge
          : copy.cameras.directFeedStatusUnknownBadge;
  const directFeedStatusClass =
    directFeedStatus === 'running'
      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
      : directFeedStatus === 'pending'
        ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
        : directFeedStatus === 'failed'
          ? 'bg-red-500/15 text-red-400 border-red-500/30'
          : 'bg-muted text-muted-foreground border-border/50';
  // This is desired configuration, not a live transport action. Persist it
  // while a connector is offline so the runtime can apply it on reconnect.
  const canToggleAiHd = Boolean(onToggleAiHd);
  const canManageDelivery = Boolean(onSaveAiHdDelivery) && aiHdEnabled;
  const lnprEnabled = camera.lnprEnabled === true;
  const gateControlEnabled = camera.gateControlEnabled === true;
  const aiRuleIntentCount = normalizeAiRuleIntents(camera.enabledAiRuleIntents).length;

  const aiHdBadgeLabel = aiHdPending
    ? copy.cameras.applying
    : aiHdError
      ? copy.common.error
      : aiHdEnabled
        ? copy.common.enabled
        : copy.common.disabled;

  const aiHdBadgeClass = aiHdPending
    ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
    : aiHdError
      ? 'bg-red-500/15 text-red-400 border-red-500/30'
      : aiHdEnabled
        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
        : 'bg-muted text-muted-foreground border-border/50';

  const handleAiHdToggle = async (enabled: boolean) => {
    if (!onToggleAiHd) return;
    setAiHdPending(true);
    setAiHdError(false);
    try {
      await onToggleAiHd(enabled);
    } catch {
      setAiHdError(true);
    } finally {
      setAiHdPending(false);
    }
  };

  return (
    <>
      <div
        className={cn(
          'group relative rounded-xl border p-4 transition-all duration-300',
          'hover:scale-[1.01] hover:shadow-md',
          isLive
            ? 'border-emerald-500/20 bg-gradient-to-br from-emerald-500/10 to-emerald-500/5 hover:border-emerald-500/30'
            : 'bg-card border-border/60 hover:border-border',
        )}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <div
              className={cn(
                'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg transition-colors',
                isLive
                  ? 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/20'
                  : 'bg-muted text-muted-foreground',
              )}
            >
              <Camera className="h-5 w-5" />
            </div>

            <div className="min-w-0">
              <div className="mb-0.5 flex items-center gap-2">
                <h3 className="text-foreground truncate text-sm font-semibold">{cameraName}</h3>
                {isLive && (
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500"></span>
                  </span>
                )}
              </div>
              <div className="text-muted-foreground flex items-center gap-2 text-xs">
                <span className="truncate">{displayResourceName(siteNameMap.get(camera.site), 'site', locale)}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Badge
                  variant="outline"
                  className={cn(
                    'h-5 px-1.5 text-[10px]',
                    lnprEnabled
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                      : 'border-border/50 bg-background/60 text-muted-foreground',
                  )}
                >
                  {copy.cameras.lnprBadge}{' '}
                  {lnprEnabled ? copy.common.enabled : copy.common.disabled}
                </Badge>
                <Badge
                  variant="outline"
                  className={cn(
                    'h-5 px-1.5 text-[10px]',
                    gateControlEnabled
                      ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
                      : 'border-border/50 bg-background/60 text-muted-foreground',
                  )}
                >
                  {copy.cameras.gateControlBadge}{' '}
                  {gateControlEnabled ? copy.common.enabled : copy.common.disabled}
                </Badge>
                <Badge
                  variant="outline"
                  className={cn(
                    'h-5 px-1.5 text-[10px]',
                    aiRuleIntentCount > 0
                      ? 'border-violet-500/30 bg-violet-500/10 text-violet-300'
                      : 'border-border/50 bg-background/60 text-muted-foreground',
                  )}
                >
                  {copy.cameras.aiRuleIntentsBadge} {aiRuleIntentCount}
                </Badge>
              </div>
            </div>
          </div>

          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            {/* AI HD Toggle */}
            <div
              className="flex items-center gap-2"
              title={canToggleAiHd ? copy.cameras.aiHdInfo : copy.cameras.aiHdToggleHint}
            >
              <Zap
                className={cn(
                  'h-3.5 w-3.5',
                  aiHdEnabled ? 'text-amber-400' : 'text-muted-foreground/50',
                )}
              />
              <span className="text-muted-foreground text-[10px] font-semibold uppercase tracking-wider">
                {copy.cameras.aiHd}
              </span>
              <Switch
                checked={aiHdEnabled}
                aria-label={`${copy.cameras.aiHd} ${cameraName}`}
                onCheckedChange={handleAiHdToggle}
                disabled={!canToggleAiHd || aiHdPending}
                className={cn(aiHdEnabled && 'bg-amber-500')}
              />
              <Badge variant="outline" className={cn('h-5 px-1.5 text-[10px]', aiHdBadgeClass)}>
                {aiHdBadgeLabel}
              </Badge>
              <Badge
                variant="outline"
                className={cn('h-5 px-1.5 text-[10px]', aiHdPublicationClass)}
              >
                {aiHdPublicationLabel}
              </Badge>
            </div>

            <label className="flex items-center gap-2 text-xs">
              {copy.cameras.sdMode}
              <select
                aria-label={copy.cameras.sdMode}
                className="border-border bg-background rounded border p-1"
                value={camera.streamPolicy?.sdMode === 'always' || camera.streamPolicy?.sdMode === 'on_demand' ? camera.streamPolicy.sdMode : ''}
                disabled={!onSaveSdMode || sdModePending}
                onChange={async (event) => {
                  if (!onSaveSdMode) return;
                  const mode = event.target.value === 'always' ? 'always' : 'on_demand';
                  setSdModePending(true);
                  try {
                    await onSaveSdMode(mode);
                  } catch {
                    /* Handler displays the failure. */
                  } finally {
                    setSdModePending(false);
                  }
                }}
              >
                <option value="" disabled>{copy.cameras.sdUnknown}</option>
                <option value="on_demand">{copy.cameras.sdOnDemand}</option>
                <option value="always">{copy.cameras.sdAlways}</option>
              </select>
                {camera.streamPolicy?.sdMode === 'always' && (camera.streamPolicy.sdEnabled !== true || camera.streamPolicy.sdCloudEnabled === false) && (
                  <button type="button" disabled={!onSaveSdMode || sdModePending} onClick={async () => {
                    if (!onSaveSdMode) return;
                    setSdModePending(true);
                    try { await onSaveSdMode('always'); } catch { /* Handler displays the failure. */ }
                    finally { setSdModePending(false); }
                  }}>{copy.cameras.sdReapply}</button>
                )}
              <Badge variant="outline" role="status">
                {policyApplication === 'applied'
                  ? copy.cameras.policyApplied
                  : policyApplication === 'awaiting_connector'
                    ? copy.cameras.policyAwaiting
                    : policyApplication === 'saved'
                      ? copy.cameras.policySaved
                      : policyApplication === 'failed'
                        ? copy.cameras.policyFailed
                        : copy.cameras.policyUnknown}
              </Badge>
            </label>

            <CameraPolicyHistory cameraId={camera.id} version={camera.streamPolicy?.version} />
            {aiHdEnabled && (
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="outline"
                  className={cn(
                    'h-5 px-1.5 text-[10px]',
                    aiHdDelivery === 'direct'
                      ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
                      : 'border-border/50 bg-background/60 text-muted-foreground',
                  )}
                >
                  {aiHdDelivery === 'direct'
                    ? copy.cameras.directFeedDirectBadge
                    : copy.cameras.directFeedCloudBadge}
                </Badge>
                {aiHdDelivery === 'direct' && (
                  <>
                    <Badge
                      variant="outline"
                      className="border-border/50 bg-background/60 text-muted-foreground h-5 px-1.5 text-[10px]"
                    >
                      {formatInventoryText(copy.cameras.directFeedAuthorizedCount, {
                        count: aiHdAllowedClients.length,
                      })}
                    </Badge>
                    <Badge
                      variant="outline"
                      className={cn('h-5 px-1.5 text-[10px]', directFeedStatusClass)}
                      title={camera.streamRuntime?.lastError || undefined}
                    >
                      {directFeedStatusLabel}
                    </Badge>
                  </>
                )}
                {canManageDelivery && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => setDeliveryOpen(true)}
                    disabled={aiHdPending}
                  >
                    {copy.cameras.directFeedManage}
                  </Button>
                )}
              </div>
            )}

            {camera.rtspUrl ? (
              <Badge
                variant="outline"
                className="border-border/50 bg-background/50 text-muted-foreground hidden h-6 max-w-[100px] truncate text-[10px] sm:inline-flex"
                title={camera.rtspUrl}
              >
                {copy.cameras.linkedRtsp}
              </Badge>
            ) : (
              <Badge
                variant="secondary"
                className="text-muted-foreground/60 hidden h-6 text-[10px] sm:inline-flex"
              >
                {copy.cameras.noRtsp}
              </Badge>
            )}

            <div className="border-border/40 flex w-full items-center justify-end gap-1 pt-2 sm:w-auto sm:border-l sm:pl-2 sm:pt-0">
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold shadow-sm transition-all',
                  isLive
                    ? 'bg-emerald-500 text-white hover:bg-emerald-600 hover:shadow-emerald-500/20'
                    : 'bg-primary/10 text-primary hover:bg-primary/20',
                )}
                title={copy.cameras.preview}
              >
                <Eye className="h-3.5 w-3.5" />
                {copy.cameras.view}
              </button>

              {onEdit ? <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={onEdit}
                aria-label={`${copy.common.edit} ${cameraName}`}
              >
                <Pencil className="text-muted-foreground h-3.5 w-3.5" />
              </Button> : null}
              {onDelete ? <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 hover:bg-red-500/10 hover:text-red-500"
                onClick={onDelete}
                aria-label={`${copy.common.delete} ${cameraName}`}
              >
                <Trash2 className="text-muted-foreground/70 h-3.5 w-3.5" />
              </Button> : null}
            </div>
          </div>
        </div>
      </div>

      {onSaveAiHdDelivery && (
        <AiHdDeliveryDialog
          open={deliveryOpen}
          onOpenChange={setDeliveryOpen}
          cameraResourceId={camera.id}
          cameraName={cameraName}
          delivery={aiHdDelivery}
          allowedClients={aiHdAllowedClients}
          onSave={onSaveAiHdDelivery}
        />
      )}

      {/* SD Preview Dialog */}
      <Dialog
        open={previewOpen}
        onOpenChange={(open) => {
          setPreviewOpen(open);
          if (!open) setPreviewExpanded(false);
        }}
      >
        <DialogContent
          className={
            previewExpanded
              ? 'fixed inset-0 !left-0 !top-0 flex h-screen max-h-screen w-screen max-w-none !translate-x-0 !translate-y-0 flex-col overflow-hidden rounded-none p-4'
              : 'max-h-[90vh] w-[calc(100vw-2rem)] max-w-xl'
          }
        >
          <DialogHeader className="flex-shrink-0">
            <DialogTitle className="flex flex-wrap items-center gap-2">
              <div
                className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-md',
                  isLive ? 'bg-emerald-500 text-white' : 'bg-muted text-muted-foreground',
                )}
              >
                <Camera className="h-3.5 w-3.5" />
              </div>
              {cameraName}
              {isLive && (
                <Badge
                  variant="outline"
                  className="border-emerald-500/30 text-[10px] text-emerald-500"
                >
                  {copy.common.live}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground text-xs">
              {displayResourceName(siteNameMap.get(camera.site), 'site', locale)}
              {camera.agentId && ` · ${displayResourceName(agentNameMap.get(camera.agentId), 'floor', locale)}`}
              {camera.zoneId && ` · ${displayResourceName(zoneNameMap.get(camera.zoneId), 'zone', locale)}`}
            </DialogDescription>
          </DialogHeader>
          <div
            className={cn(
              'border-border/60 relative overflow-hidden rounded-lg border bg-black',
              previewExpanded ? 'min-h-0 flex-1' : '',
            )}
          >
            {previewOpen &&
              (isLive ? (
                <SdPlaybackSurface
                  camera={camera}
                  className={previewExpanded ? 'h-full w-full' : 'relative aspect-video w-full'}
                  cameraId={camera.cameraId}
                  agentId={camera.agentId?.trim()}
                  whepUrl={camera.streams?.sd}
                  labelOverride={copy.cameras.sdLabel}
                  fallbackSurface="inventory"
                  fallbackPriority={previewExpanded ? 'focused' : 'visible'}
                />
              ) : (
                <div
                  className={cn(
                    'flex items-center justify-center bg-black text-center text-white',
                    previewExpanded ? 'h-full w-full' : 'relative aspect-video w-full',
                  )}
                >
                  <div>
                    <p className="text-sm font-medium">{copy.cameras.previewEmptyTitle}</p>
                    <p className="text-xs opacity-70">{copy.cameras.previewEmptyDescription}</p>
                  </div>
                </div>
              ))}
            <button
              type="button"
              onClick={() => setPreviewExpanded(!previewExpanded)}
              className="absolute right-2 top-2 z-20 rounded-md bg-black/60 p-1.5 text-white transition-colors hover:bg-black/80"
              title={previewExpanded ? copy.common.minimize : copy.common.expand}
            >
              {previewExpanded ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AiHdDeliveryDialog({
  open,
  onOpenChange,
  cameraName,
  cameraResourceId,
  delivery,
  allowedClients,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cameraName: string;
  cameraResourceId: string;
  delivery: CameraAiHdDelivery;
  allowedClients: string[];
  onSave: (authorization: Extract<DirectFeedAuthorization, { ok: true }>) => Promise<unknown>;
}) {
  const copy = useInventoryCopy();
  const [mode, setMode] = useState<CameraAiHdDelivery>(delivery);
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);
  const [clients, setClients] = useState<DirectFeedAuthorizationClient[]>([]);
  const [clientsLoading, setClientsLoading] = useState(false);
  const [clientsFailed, setClientsFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode(delivery);
    setSaving(false);
  }, [open, delivery]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setClientsLoading(true);
    setClientsFailed(false);
    fetch(`/web-api/cameras/${encodeURIComponent(cameraResourceId)}/ai-hd-clients`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
      .then((response) => {
        if (!response.ok) throw new Error(`Failed to load service clients (${response.status})`);
        return response.json();
      })
      .then((payload) => {
        if (cancelled) return;
        const normalized = readCameraAiHdClients(payload);
        // Keep revoked/deleted selections visible; never silently narrow a saved list.
        const missing = allowedClients.filter(
          (id) => !normalized.some((client) => client.clientId === id),
        );
        setClients([
          ...normalized,
          ...missing.map((clientId) => ({
            clientId,
            displayName: clientId,
            eligible: false,
            ineligibilityReason: 'identity_unavailable',
          })),
        ]);
        setSelectedClientIds(allowedClients);
      })
      .catch(() => {
        if (cancelled) return;
        setClients([]);
        setClientsFailed(true);
      })
      .finally(() => {
        if (!cancelled) setClientsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, allowedClients, cameraResourceId]);

  const authorization = resolveDirectFeedAuthorization({
    delivery: mode,
    selectedClientIds,
    clients,
  });

  const blockedReason = authorization.ok
    ? null
    : authorization.reason === 'ineligible_client'
      ? copy.cameras.directFeedIneligibleSelection
      : authorization.reason === 'no_authorized_client'
        ? copy.cameras.directFeedErrorNoAuthorizedClient
        : formatInventoryText(copy.cameras.directFeedErrorTooManyClients, {
            max: DIRECT_FEED_MAX_CLIENTS,
          });

  const submit = async () => {
    if (!authorization.ok) return;
    setSaving(true);
    try {
      await onSave(authorization);
      onOpenChange(false);
    } catch {
      // handleToggleAiHd already surfaced the failure and rolled the row back.
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{copy.cameras.directFeedTitle}</DialogTitle>
          <DialogDescription className="text-xs">
            {cameraName} · {copy.cameras.directFeedDescription}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="ai-hd-delivery-mode">{copy.cameras.directFeedModeLabel}</Label>
            <Select value={mode} onValueChange={(value) => setMode(value as CameraAiHdDelivery)}>
              <SelectTrigger id="ai-hd-delivery-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cloud">{copy.cameras.directFeedModeCloud}</SelectItem>
                <SelectItem value="direct">{copy.cameras.directFeedModeDirect}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {mode === 'direct' && (
            <div className="space-y-2">
              <Label>{copy.cameras.directFeedClientsLabel}</Label>
              <p className="text-muted-foreground text-xs">{copy.cameras.directFeedClientsHint}</p>
              {clientsLoading ? (
                <p className="text-muted-foreground text-xs">
                  {copy.cameras.directFeedClientsLoading}
                </p>
              ) : clientsFailed ? (
                <p className="text-xs text-red-400">{copy.cameras.directFeedClientsFailed}</p>
              ) : clients.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  {copy.cameras.directFeedClientsEmpty}
                </p>
              ) : (
                <div className="border-border/60 divide-border/40 max-h-56 divide-y overflow-y-auto rounded-md border">
                  {clients.map((client) => (
                    <div
                      key={client.clientId}
                      className="flex items-center justify-between gap-3 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{client.displayName}</p>
                        {client.eligible !== true && (
                          <p className="text-muted-foreground text-xs">
                            {client.ineligibilityReason === 'inactive'
                              ? copy.cameras.directFeedInactive
                              : client.ineligibilityReason === 'missing_stream_permission'
                                ? copy.cameras.directFeedMissingPermission
                                : client.ineligibilityReason === 'camera_scope_denied'
                                  ? copy.cameras.directFeedCameraDenied
                                  : copy.cameras.directFeedIdentityUnavailable}
                          </p>
                        )}
                      </div>
                      <Switch
                        checked={selectedClientIds.includes(client.clientId)}
                        disabled={
                          client.eligible !== true && !selectedClientIds.includes(client.clientId)
                        }
                        onCheckedChange={(checked) =>
                          setSelectedClientIds((prev) =>
                            checked
                              ? [...new Set([...prev, client.clientId])]
                              : prev.filter((id) => id !== client.clientId),
                          )
                        }
                        aria-label={client.displayName}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {blockedReason && <p className="text-xs text-red-400">{blockedReason}</p>}
        </div>
        <DialogFooter>
          <Button variant="secondary" type="button" onClick={() => onOpenChange(false)}>
            {copy.common.cancel}
          </Button>
          <Button type="button" onClick={submit} disabled={!authorization.ok || saving}>
            {saving ? copy.cameras.applying : copy.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
