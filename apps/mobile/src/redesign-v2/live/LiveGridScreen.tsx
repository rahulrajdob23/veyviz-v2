// apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { FlatList, Image, Pressable, Text, useWindowDimensions, View } from 'react-native';

import { useNativeSdPreview } from '../../native/hooks/useNativeSdPreview';
import type { MobileApiResult } from '../../services/mobileApiClient';
import type { MobileSdPreviewTicket } from '../../services/veyvizPorts';
import {
  AppShell,
  Icon,
  IconButton,
  ResourceBoundary,
  TextField,
} from '../design-system/components';
import { InsightsButton } from '../insights/InsightsOverlay';
import { useTheme, type Theme } from '../design-system/theme';
import { scopeLabel, useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { formatCountLabel, type ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import { CameraPreviewCard } from './components/CameraPreviewCard';
import {
  buildLiveTree,
  filterLiveCameras,
  type LiveCamera,
  type LiveFloor,
  type LiveSite,
  type LiveZone,
} from './liveProjection';
import { decidePreview } from './previewPolicy';

// A phone gets two columns, wide enough to read a name over a live preview without
// shrinking it to a thumbnail; a tablet's extra width earns four (the design's --lcols,
// markup line 1148) rather than four stretched tiles.
const TABLET_MIN_WIDTH = 600;

// Unknown is never zero: an empty list is truly zero cameras online, but a list where no
// row's status could be read at all is unknown, not zero.
function countOnline(cameras: readonly LiveCamera[]): number | null {
  if (cameras.length === 0) return 0;
  return cameras.some((camera) => camera.health !== null)
    ? cameras.filter((camera) => camera.health === 'online').length
    : null;
}

// The prototype writes `zl.length+' zones'` and `cams.length+' cams'` with no plural
// handling, and live-tree.png ships the result ("Level 1 … 1 zones"). That is a
// prototype defect, not a design decision.
function plural(count: number, singular: string, prefix: string): string {
  return `${count} ${count === 1 ? singular : prefix}`;
}

// The one line on this screen an owner acts on, so it has two phrasings rather than one
// template. "5 cameras · 0 offline" is true and reads like a warning; the design says
// "3 cameras · all online" instead (prototype line 1214). And a site whose cameras never
// reported a status claims neither - it just counts what it has.
function siteVerdict(site: LiveSite): { text: string; alarming: boolean } {
  const cameras = plural(site.cameraCount, 'camera', 'cameras');
  if (site.offlineCount > 0) {
    return { text: `${cameras} · ${site.offlineCount} offline`, alarming: true };
  }
  if (site.healthKnown) return { text: `${cameras} · all online`, alarming: false };
  return { text: cameras, alarming: false };
}

// A flattened tree row. One list item is a heading or a run of up to `columns` tiles, so
// every level rides in the same FlatList and viewability resolves at the granularity of
// a single row of tiles - which is what genuine viewport membership means here.
type TreeRow =
  | { kind: 'site'; key: string; site: LiveSite }
  | { kind: 'floor'; key: string; floor: LiveFloor }
  | { kind: 'zone'; key: string; zone: LiveZone }
  | { kind: 'tiles'; key: string; cameras: LiveCamera[] };

function chunk<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size)
    rows.push(items.slice(index, index + size));
  return rows;
}

// A collapsed node contributes no descendant rows at all. That is what keeps a
// 210-camera tenant at zero open preview sockets until the owner opens a zone, and it is
// the same property that makes the screen answer "which of my places can I not see?"
// before it shows any video.
//
// A level with no resolvable name contributes no heading either - its children rise to
// the parent and open with it, because a heading that reads as an identifier is worse
// than no heading. Floor is that case on every tenant today (see records.ts).
function flattenTree(
  sites: readonly LiveSite[],
  expanded: ReadonlySet<string>,
  columns: number,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const pushZone = (zone: LiveZone, parentOpen: boolean) => {
    const named = zone.name !== null;
    if (named) rows.push({ kind: 'zone', key: zone.key, zone });
    if (named && !expanded.has(zone.key)) return;
    if (!named && !parentOpen) return;
    for (const [index, run] of Array.from(chunk(zone.cameras, columns).entries())) {
      rows.push({ kind: 'tiles', key: `${zone.key}#${index}`, cameras: run });
    }
  };

  for (const site of sites) {
    rows.push({ kind: 'site', key: site.key, site });
    if (!expanded.has(site.key)) continue;
    for (const floor of site.floors) {
      const named = floor.name !== null;
      if (named) rows.push({ kind: 'floor', key: floor.key, floor });
      const open = named ? expanded.has(floor.key) : true;
      if (!open) continue;
      for (const zone of floor.zones) pushZone(zone, open);
    }
  }
  return rows;
}

// One tile, one preview socket, and the socket exists only while the tile is genuinely on
// screen. Everything the tile says about the feed comes from that socket, never from an
// assumption about it - except an offline camera, which is reported offline instead of
// being dialled for fifteen seconds so it can say "Connecting" and then fail.
function LiveTile({
  camera,
  visible,
  screenFocused,
  appActive,
  apiBaseUrl,
  requestTicket,
  onPress,
}: {
  camera: LiveCamera;
  visible: boolean;
  screenFocused: boolean;
  appActive: boolean;
  apiBaseUrl?: string;
  requestTicket?: (camera: LiveCamera) => Promise<MobileApiResult<MobileSdPreviewTicket>>;
  onPress: () => void;
}) {
  const offline = camera.health === 'offline';
  const decision = decidePreview({
    visible,
    screenFocused,
    appActive,
    liveEnabled: true,
    streamable: camera.streamable,
  });

  // The hook tears its socket down and rebuilds it whenever this callback's identity
  // changes, so it is memoised per camera. An inline arrow here would restart every
  // preview on every render of the list.
  const ticket = useMemo(
    () => (requestTicket ? () => requestTicket(camera) : undefined),
    [requestTicket, camera],
  );

  const preview = useNativeSdPreview({
    active: decision.active && !offline,
    agentId: camera.agentId ?? undefined,
    apiBaseUrl,
    cameraId: camera.cameraId,
    requestTicket: ticket,
  });

  return (
    <CameraPreviewCard
      decision={decision}
      feedStatus={offline ? 'unavailable' : preview.status}
      location={camera.location}
      name={camera.name}
      onPress={onPress}
    >
      {preview.imageUri ? (
        <Image
          accessibilityIgnoresInvertColors
          resizeMode="cover"
          source={{ uri: preview.imageUri }}
          style={{ height: '100%', width: '100%' }}
        />
      ) : undefined}
    </CameraPreviewCard>
  );
}

// A heading row. The caret is the affordance that says "there is more inside this", and
// its direction is the only thing that says whether the inside is already showing.
function TreeRowButton({
  theme,
  open,
  title,
  detail,
  detailAlarming,
  level,
  onPress,
}: {
  theme: Theme;
  open: boolean;
  title: string;
  detail: string;
  detailAlarming?: boolean;
  level: 'site' | 'floor' | 'zone';
  onPress: () => void;
}) {
  const site = level === 'site';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${title}. ${detail}.`}
      onPress={onPress}
      style={{
        alignItems: 'center',
        backgroundColor: site ? theme.color.surface : theme.color.surface2,
        borderColor: theme.color.border,
        borderRadius: site ? theme.radius.lg : theme.radius.md,
        borderWidth: site ? 1 : 0,
        flexDirection: 'row',
        gap: theme.spacing.sm,
        marginLeft: level === 'zone' ? theme.spacing.md : 0,
        minHeight: 44,
        paddingHorizontal: theme.spacing.sm,
        paddingVertical: theme.spacing.sm,
      }}
    >
      <Icon color={theme.color.text3} name={open ? 'expand' : 'forward'} size={site ? 18 : 16} />
      {site ? (
        <View
          style={{
            alignItems: 'center',
            backgroundColor: theme.color.primarySoft,
            borderRadius: theme.radius.sm,
            height: 34,
            justifyContent: 'center',
            width: 34,
          }}
        >
          <Icon color={theme.color.primary} name="site" size={18} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text
          style={{
            color: level === 'zone' ? theme.color.text2 : theme.color.text,
            fontFamily: theme.fontFamily.bold,
            fontSize: site ? theme.fontSize.body : theme.fontSize.label,
            fontWeight: theme.fontWeight.bold,
            letterSpacing: level === 'zone' ? 0.4 : 0,
          }}
        >
          {level === 'zone' ? title.toUpperCase() : title}
        </Text>
        {site ? (
          <Text
            style={{
              color: detailAlarming ? theme.color.danger : theme.color.text2,
              fontFamily: theme.fontFamily.medium,
              fontSize: theme.fontSize.caption,
            }}
          >
            {detail}
          </Text>
        ) : null}
      </View>
      {site ? null : (
        <Text
          style={{
            color: theme.color.text3,
            fontFamily: theme.fontFamily.medium,
            fontSize: theme.fontSize.caption,
          }}
        >
          {detail}
        </Text>
      )}
    </Pressable>
  );
}

export function LiveGridScreen({
  state,
  search,
  onSearchChange,
  onOpenCamera,
  onOpenFilter,
  filterActive,
  onRetry,
  onReauthenticate,
  apiBaseUrl,
  requestTicket,
  screenFocused = true,
  appActive = true,
}: {
  state: ResourceState<LiveCamera[]> & { refreshing?: boolean };
  search: string;
  onSearchChange: (next: string) => void;
  onOpenCamera: (camera: LiveCamera) => void;
  onOpenFilter: () => void;
  filterActive: boolean;
  onRetry: () => void;
  onReauthenticate?: () => void;
  apiBaseUrl?: string;
  requestTicket?: (camera: LiveCamera) => Promise<MobileApiResult<MobileSdPreviewTicket>>;
  screenFocused?: boolean;
  appActive?: boolean;
}) {
  const theme = useTheme();
  const refreshControl = useRefreshControl(state.refreshing, onRetry);
  const { scope } = useScope();
  const { workspaces, activeWorkspaceId } = useServices();
  const { width } = useWindowDimensions();

  const columns = width >= TABLET_MIN_WIDTH ? 4 : 2;

  // The design's subtitle leads with the business name ("Mehta Group · All businesses ·
  // 198 of 210 online"). It comes from discovery, via the same lookup the sibling
  // useCameraDetail already uses. A server that was never handed the realm->name map
  // sends the tenant id back as the label, and useAuthController drops blank ones, so the
  // segment is omitted entirely rather than printing an id or a fabricated name.
  const label =
    workspaces.find((workspace) => workspace.tenantId === activeWorkspaceId)?.displayLabel ?? null;
  const business = label && label !== activeWorkspaceId ? label : null;

  const cameras = state.data ?? [];
  // null while loading/failed: the header must not claim "0 of 0 online" for a grid it
  // never actually read.
  const total = state.data === null ? null : cameras.length;
  const online = state.data === null ? null : countOnline(cameras);

  // Empty on mount: everything is collapsed, which is both the design and the reason the
  // screen costs nothing to open.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  const sites = useMemo(() => buildLiveTree(filterLiveCameras(cameras, search)), [cameras, search]);
  const rows = useMemo(() => flattenTree(sites, expanded, columns), [sites, expanded, columns]);

  // null means the list has not measured itself yet. Treating that as "nothing is
  // visible" would paint "Live view paused" over every tile on first paint - a pause the
  // user never asked for, reported as though they had. FlatList only mounts a windowful
  // of rows to begin with, so the exposure before the first report is bounded, and the
  // first report trims it to what is genuinely on screen.
  const [viewport, setViewport] = useState<ReadonlySet<string> | null>(null);
  // FlatList keeps this callback for the life of the list and warns if it changes, so it
  // is held in a ref rather than recreated.
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: Array<{ key?: string | null }> }) => {
      setViewport(
        new Set(viewableItems.map((item) => item.key).filter((key): key is string => Boolean(key))),
      );
    },
  ).current;

  return (
    <AppShell title="Live">
      {/* The search field and the filter stay put while the tree scrolls: they are how
          an owner narrows a long list, and a control that scrolls away is a control they
          have to hunt for. */}
      <View style={{ gap: theme.spacing.md, padding: theme.spacing.md }}>
        <Text
          style={{
            color: theme.color.text2,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.label,
          }}
        >
          {[
            business,
            scopeLabel(scope, 'All businesses'),
            `${formatCountLabel(online)} of ${formatCountLabel(total)} online`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>

        <View style={{ alignItems: 'center', flexDirection: 'row', gap: theme.spacing.xs }}>
          <View style={{ flex: 1 }}>
            <TextField
              label="Search cameras or sites"
              onChangeText={onSearchChange}
              value={search}
            />
          </View>
          <InsightsButton />
          <IconButton
            accessibilityLabel={
              filterActive ? 'Filter cameras. Filter is active' : 'Filter cameras'
            }
            icon="filter"
            onPress={onOpenFilter}
          />
        </View>
      </View>

      <ResourceBoundary
        state={state}
        emptyTitle="No cameras yet"
        emptyBody="Once cameras are added to this workspace, they will appear here."
        onRetry={onRetry}
        onReauthenticate={onReauthenticate}
      >
        {() => (
          <FlatList
            contentContainerStyle={{
              gap: theme.spacing.xs,
              paddingBottom: theme.spacing.md,
              paddingHorizontal: theme.spacing.md,
            }}
            refreshControl={refreshControl}
            data={rows}
            keyExtractor={(row) => row.key}
            onViewableItemsChanged={onViewableItemsChanged}
            renderItem={({ item }) => {
              if (item.kind === 'site') {
                const verdict = siteVerdict(item.site);
                return (
                  <TreeRowButton
                    detail={verdict.text}
                    detailAlarming={verdict.alarming}
                    level="site"
                    onPress={() => toggle(item.key)}
                    open={expanded.has(item.key)}
                    theme={theme}
                    title={item.site.name}
                  />
                );
              }
              if (item.kind === 'floor') {
                return (
                  <TreeRowButton
                    detail={plural(item.floor.zoneCount, 'zone', 'zones')}
                    level="floor"
                    onPress={() => toggle(item.key)}
                    open={expanded.has(item.key)}
                    theme={theme}
                    title={item.floor.name ?? ''}
                  />
                );
              }
              if (item.kind === 'zone') {
                return (
                  <TreeRowButton
                    // "2 cams" is the design's own abbreviation at 11px; only the singular is
                    // corrected, because "1 cams" is a defect rather than a register.
                    detail={plural(item.zone.cameraCount, 'camera', 'cams')}
                    level="zone"
                    onPress={() => toggle(item.key)}
                    open={expanded.has(item.key)}
                    theme={theme}
                    title={item.zone.name ?? ''}
                  />
                );
              }
              return (
                <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
                  {item.cameras.map((camera) => (
                    <View key={camera.id} style={{ flex: 1 }}>
                      <LiveTile
                        apiBaseUrl={apiBaseUrl}
                        appActive={appActive}
                        camera={camera}
                        onPress={() => onOpenCamera(camera)}
                        requestTicket={requestTicket}
                        screenFocused={screenFocused}
                        visible={viewport === null || viewport.has(item.key)}
                      />
                    </View>
                  ))}
                  {/* Keeps a short final run the same tile width as a full one. */}
                  {/* Spacers have no identity of their own; the row's own key makes
                      these unique across rows. No disable comment: this repo does not
                      configure react/no-array-index-key, and naming an unconfigured
                      rule is itself a lint failure. */}
                  {Array.from({ length: columns - item.cameras.length }).map((_, index) => (
                    <View key={`${item.key}-spacer-${index}`} style={{ flex: 1 }} />
                  ))}
                </View>
              );
            }}
            // The search field is the build's own addition - the prototype draws it as a
            // styled span with no handler and no results state - so this is the build's
            // copy for the hole it left.
            ListEmptyComponent={
              search.trim() ? (
                <Text
                  style={{
                    color: theme.color.text2,
                    fontFamily: theme.fontFamily.regular,
                    fontSize: theme.fontSize.body,
                  }}
                >
                  {`No cameras or sites match "${search.trim()}".`}
                </Text>
              ) : null
            }
          />
        )}
      </ResourceBoundary>
    </AppShell>
  );
}
