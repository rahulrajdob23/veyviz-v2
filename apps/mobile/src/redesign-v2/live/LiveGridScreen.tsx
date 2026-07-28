// apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, Text, useWindowDimensions, View } from 'react-native';

import { RawLiveVideoView } from '../../native/media/NativeLiveVideoSurface';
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
  isLiveFilterActive,
  LiveFilterSheet,
  matchesLiveFilter,
  NO_LIVE_FILTER,
  type LiveFilter,
} from './components/LiveFilterSheet';
import {
  buildLiveTree,
  filterLiveCameras,
  type LiveCamera,
  type LiveFloor,
  type LiveSite,
  type LiveZone,
} from './liveProjection';
import { decidePreview } from './previewPolicy';
import { useLiveVideoSession } from './useLiveVideoSession';

// A phone gets two columns, wide enough to read a name over a live preview without
// shrinking it to a thumbnail; a tablet's extra width earns four (the design's --lcols,
// markup line 1148) rather than four stretched tiles.
const TABLET_MIN_WIDTH = 600;

// The design's own nesting ratios: each level sits further in than its parent so depth
// reads at a glance instead of requiring the owner to count carets. These are paddingLeft
// on the row's own container, not marginLeft on the row - padding keeps the site card's
// left/right border flush with the header above it; margin would pull the border inward
// with the content and break the "one card" look the border is there to create.
const INDENT_FLOOR = 8;
const INDENT_ZONE = 16;
const INDENT_TILES = 20;

// The design's own containment ratios: a real gap between one site and the next, and a
// much smaller one between the levels inside a single site - never the same number for
// both, which is what made the tree read as one undifferentiated column.
const SITE_GAP = 10;
const FLOOR_TOP_GAP = 4;
const ZONE_TOP_GAP = 6;
const TILES_TOP_GAP = 4;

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

// The one line on this screen an owner acts on, so it has four phrasings rather than one
// template. "5 cameras · 0 offline" is true and reads like a warning; the design says
// "3 cameras · all online" instead (prototype line 1214). And a site whose cameras never
// reported a status claims neither - it just counts what it has.
//
// The degraded phrasing exists because without it a site whose cameras were ALL
// malfunctioning read "all online", directly underneath a header that said otherwise.
// It is warning rather than danger: a camera that is present but struggling is not a
// camera the owner has lost, and colouring it the same would be crying wolf.
function siteVerdict(site: LiveSite): { text: string; tone: 'danger' | 'warning' | 'muted' } {
  const cameras = plural(site.cameraCount, 'camera', 'cameras');
  if (site.offlineCount > 0) {
    return { text: `${cameras} · ${site.offlineCount} offline`, tone: 'danger' };
  }
  if (site.degradedCount > 0) {
    return { text: `${cameras} · ${site.degradedCount} not working properly`, tone: 'warning' };
  }
  if (site.healthKnown) return { text: `${cameras} · all online`, tone: 'muted' };
  return { text: cameras, tone: 'muted' };
}

// A flattened tree row. One list item is a heading or a run of up to `columns` tiles, so
// every level rides in the same FlatList and viewability resolves at the granularity of
// a single row of tiles - which is what genuine viewport membership means here.
// `last` marks the final row of a site's expanded subtree - the one that closes the
// card's bottom edge. A site row never carries it: a site is always the thing being
// closed, never the thing closing.
type TreeRow =
  | { kind: 'site'; key: string; site: LiveSite }
  | { kind: 'floor'; key: string; floor: LiveFloor; last: boolean }
  | { kind: 'zone'; key: string; zone: LiveZone; last: boolean }
  | { kind: 'tiles'; key: string; cameras: LiveCamera[]; last: boolean };

// Gives a floor/zone/tiles row the site's own left/right edge and fill, so it reads as
// still inside the card above it rather than a second box stacked underneath. Only the
// last row before the next site (or the end of the tree) closes the bottom - every row
// before it stays open on the bottom so the next row's identical background touches it
// with no seam. `topGap` is padding, not margin, for the same reason as INDENT_*: margin
// would show the page background through a gap in the card; padding pushes the content
// down while the fill and border stay continuous.
function childBoxStyle(theme: Theme, indent: number, topGap: number, last: boolean) {
  return {
    backgroundColor: theme.color.surface,
    borderColor: theme.color.border,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderBottomWidth: last ? 1 : 0,
    borderBottomLeftRadius: last ? theme.radius.lg : 0,
    borderBottomRightRadius: last ? theme.radius.lg : 0,
    paddingBottom: last ? theme.spacing.sm : 0,
    paddingLeft: indent,
    paddingRight: theme.spacing.sm,
    paddingTop: topGap,
  };
}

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
//
// `shown` is the set of cameras that survived the search box and the filter sheet, or
// null when neither is narrowing anything. It decides what is DRAWN and nothing else:
// the tree itself is always built from every camera, so a site's "5 cameras · 1 offline"
// keeps describing the site. Building the tree from the filtered list instead meant that
// typing one letter quietly rewrote how many cameras the owner was told each site had.
function flattenTree(
  sites: readonly LiveSite[],
  expanded: ReadonlySet<string>,
  columns: number,
  shown: ReadonlySet<string> | null,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const surviving = (zone: LiveZone) =>
    shown === null ? zone.cameras : zone.cameras.filter((camera) => shown.has(camera.id));

  for (const site of sites) {
    // A site with nothing left after narrowing is dropped rather than shown as an
    // empty heading - but when it IS shown, its verdict counts every camera it has.
    const floors = site.floors
      .map((floor) => ({
        floor,
        zones: floor.zones
          .map((zone) => ({ zone, cameras: surviving(zone) }))
          .filter((entry) => entry.cameras.length > 0),
      }))
      .filter((entry) => entry.zones.length > 0);
    if (floors.length === 0) continue;

    rows.push({ kind: 'site', key: site.key, site });
    if (!expanded.has(site.key)) continue;

    // Collected separately from `rows` so the very last one pushed for this site - and
    // only that one - can be marked as the row that closes the card's bottom edge.
    const siteRows: TreeRow[] = [];
    for (const { floor, zones } of floors) {
      const namedFloor = floor.name !== null;
      if (namedFloor) siteRows.push({ kind: 'floor', key: floor.key, floor, last: false });
      if (namedFloor && !expanded.has(floor.key)) continue;
      for (const { zone, cameras } of zones) {
        const namedZone = zone.name !== null;
        if (namedZone) siteRows.push({ kind: 'zone', key: zone.key, zone, last: false });
        if (namedZone && !expanded.has(zone.key)) continue;
        for (const [index, run] of Array.from(chunk(cameras, columns).entries())) {
          siteRows.push({ kind: 'tiles', key: `${zone.key}#${index}`, cameras: run, last: false });
        }
      }
    }
    const closingRow = siteRows[siteRows.length - 1];
    if (closingRow && closingRow.kind !== 'site') closingRow.last = true;
    rows.push(...siteRows);
  }
  return rows;
}

// One tile, one video session, and the session exists only while the tile is genuinely on
// screen. Everything the tile says about the feed comes from that session, never from an
// assumption about it - except an offline camera, which is reported offline instead of
// being dialled for fifteen seconds so it can say "Connecting" and then fail.
// Memoised, and taking the camera plus a stable `onOpenCamera` rather than a fresh
// `onPress` closure per row, so a scroll tick that only changes which rows are visible
// does not force every mounted tile to re-render - just the ones whose own `visible`
// prop actually changed.
const LiveTile = React.memo(function LiveTile({
  camera,
  visible,
  measured,
  screenFocused,
  appActive,
  onOpenCamera,
}: {
  camera: LiveCamera;
  visible: boolean;
  // False until the list has reported which rows are genuinely on screen.
  measured: boolean;
  screenFocused: boolean;
  appActive: boolean;
  onOpenCamera: (camera: LiveCamera) => void;
}) {
  const offline = camera.health === 'offline';
  const decision = decidePreview({
    visible,
    screenFocused,
    appActive,
    liveEnabled: true,
    streamable: camera.streamable,
  });

  // Nothing starts until the list has said which rows are really on screen. The pool
  // serves six sessions at once, and on first paint a list mounts a whole windowful:
  // every one of those tiles would race for the six, and the losers would be told they
  // could not connect when the truth is that nothing ever tried. While unmeasured the
  // tile reads Connecting, which is what it is - not paused, which it is not.
  //
  // ponytail: this bounds the race, it does not remove it. More than six tiles genuinely
  // on screen at once - a tablet's four columns - still leaves the extras reading "Unable
  // to connect right now". Fix by choosing the first six in reading order here, or by
  // raising maxSessions where the pool is built (RedesignV2App.tsx).
  const session = useLiveVideoSession({
    camera,
    active: decision.active && !offline && measured,
  });

  return (
    <CameraPreviewCard
      // Only the camera's own reported outage blames the camera. A session of ours
      // that failed says so about itself instead.
      cameraKnownOffline={offline}
      decision={decision}
      feedStatus={offline ? 'unavailable' : session.status}
      location={camera.location}
      name={camera.name}
      onPress={() => onOpenCamera(camera)}
    >
      {session.streamUrl ? (
        <RawLiveVideoView streamUrl={session.streamUrl} style={{ height: '100%', width: '100%' }} />
      ) : undefined}
    </CameraPreviewCard>
  );
});

// A heading row. The caret is the affordance that says "there is more inside this", and
// its direction is the only thing that says whether the inside is already showing.
//
// Takes `rowKey` plus a stable `onToggle` rather than a fresh `onPress` closure per row,
// and is memoised, so a row whose own props did not change survives a sibling's re-render
// instead of being rebuilt on every scroll tick.
const TreeRowButton = React.memo(function TreeRowButton({
  theme,
  open,
  title,
  detail,
  detailTone = 'muted',
  level,
  onToggle,
  rowKey,
}: {
  theme: Theme;
  open: boolean;
  title: string;
  detail: string;
  detailTone?: 'danger' | 'warning' | 'muted';
  level: 'site' | 'floor' | 'zone';
  onToggle: (key: string) => void;
  rowKey: string;
}) {
  const site = level === 'site';
  const zone = level === 'zone';
  const handlePress = useCallback(() => onToggle(rowKey), [onToggle, rowKey]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${title}. ${detail}.`}
      onPress={handlePress}
      style={{
        alignItems: 'center',
        backgroundColor: site
          ? theme.color.surface
          : level === 'floor'
            ? theme.color.surface2
            : 'transparent',
        borderColor: theme.color.border,
        // An open site loses its bottom edge and radius: the childBoxStyle row right
        // below it shares the same left/right border and fill, so the two read as one
        // card rather than two boxes stacked with a seam between them.
        borderTopLeftRadius: site ? theme.radius.lg : theme.radius.md,
        borderTopRightRadius: site ? theme.radius.lg : theme.radius.md,
        borderBottomLeftRadius: site ? (open ? 0 : theme.radius.lg) : theme.radius.md,
        borderBottomRightRadius: site ? (open ? 0 : theme.radius.lg) : theme.radius.md,
        borderTopWidth: site ? 1 : 0,
        borderLeftWidth: site ? 1 : 0,
        borderRightWidth: site ? 1 : 0,
        borderBottomWidth: site ? (open ? 0 : 1) : 0,
        flexDirection: 'row',
        gap: theme.spacing.sm,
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
      {zone ? (
        // The one mark that says "this heading is a zone, not a floor" without making
        // the owner read the words to tell the two levels apart.
        <View
          style={{
            backgroundColor: theme.color.primary,
            borderRadius: 3,
            height: 6,
            width: 6,
          }}
        />
      ) : null}
      <View style={{ flex: 1 }}>
        <Text
          style={{
            color: zone ? theme.color.text2 : theme.color.text,
            fontFamily: theme.fontFamily.bold,
            fontSize: site
              ? theme.fontSize.body
              : zone
                ? theme.fontSize.caption
                : theme.fontSize.label,
            fontWeight: theme.fontWeight.bold,
            letterSpacing: zone ? 0.4 : 0,
          }}
        >
          {zone ? title.toUpperCase() : title}
        </Text>
        {site ? (
          <Text
            style={{
              color:
                detailTone === 'danger'
                  ? theme.color.danger
                  : detailTone === 'warning'
                    ? theme.color.warning
                    : theme.color.text2,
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
});

export function LiveGridScreen({
  state,
  search,
  onSearchChange,
  onOpenCamera,
  onRetry,
  onReauthenticate,
  screenFocused = true,
  appActive = true,
}: {
  state: ResourceState<LiveCamera[]> & { refreshing?: boolean };
  search: string;
  onSearchChange: (next: string) => void;
  onOpenCamera: (camera: LiveCamera) => void;
  onRetry: () => void;
  onReauthenticate?: () => void;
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

  // The filter sheet is screen D4 and its state belongs to this screen, next to
  // `expanded`: it narrows what is drawn and nothing outside this screen reads it.
  const [filter, setFilter] = useState<LiveFilter>(NO_LIVE_FILTER);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterActive = isLiveFilterActive(filter);

  // Built from every camera, always. The narrowing below decides what is drawn; it
  // must never decide what a site is said to contain.
  const sites = useMemo(() => buildLiveTree(cameras), [cameras]);
  const shown = useMemo(() => {
    if (!search.trim() && !filterActive) return null;
    return new Set(
      filterLiveCameras(cameras, search)
        .filter((camera) => matchesLiveFilter(camera, filter))
        .map((camera) => camera.id),
    );
  }, [cameras, filter, filterActive, search]);
  const rows = useMemo(
    () => flattenTree(sites, expanded, columns, shown),
    [sites, expanded, columns, shown],
  );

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
            onPress={() => setFilterOpen(true)}
          />
        </View>
      </View>

      <LiveFilterSheet
        cameras={cameras}
        filter={filter}
        onChange={setFilter}
        onClose={() => setFilterOpen(false)}
        visible={filterOpen}
      />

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
                    detailTone={verdict.tone}
                    level="site"
                    onToggle={toggle}
                    open={expanded.has(item.key)}
                    rowKey={item.key}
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
                    onToggle={toggle}
                    open={expanded.has(item.key)}
                    rowKey={item.key}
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
                    onToggle={toggle}
                    open={expanded.has(item.key)}
                    rowKey={item.key}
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
                        appActive={appActive}
                        camera={camera}
                        measured={viewport !== null}
                        onOpenCamera={onOpenCamera}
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
              search.trim() || filterActive ? (
                <Text
                  style={{
                    color: theme.color.text2,
                    fontFamily: theme.fontFamily.regular,
                    fontSize: theme.fontSize.body,
                  }}
                >
                  {search.trim()
                    ? `No cameras or sites match "${search.trim()}".`
                    : 'No cameras match this filter.'}
                </Text>
              ) : null
            }
          />
        )}
      </ResourceBoundary>
    </AppShell>
  );
}
