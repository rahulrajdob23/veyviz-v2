import { useTranslation } from 'react-i18next';
import { getAppLocale } from '../i18n/translate';
import { liveData, liveText } from './copy';
import { streamingHealthLabel } from './records';
// apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { FlatList, Keyboard, Pressable, Text, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';

import { RawLiveVideoView } from '../../native/media/NativeLiveVideoSurface';
import { RetainedLivePreview, supportsRetainedPreview } from './RetainedLivePreview';
import { DEFAULT_MAX_SESSIONS } from '../../native/media/nativeLiveGridPlaybackPool';
import {
  AppShell,
  Icon,
  IconButton,
  ResourceBoundary,
  SecondaryButton,
  TextField,
} from '../design-system/components';
import { AppShellScopeRow } from '../design-system/components/AppShell';
import { InsightsButton } from '../insights/InsightsOverlay';
import { useTheme, type Theme } from '../design-system/theme';
import { useServices } from '../state/ServicesContext';
import { useScope } from '../state/ScopeContext';
import type { ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import { CameraPreviewCard } from './components/CameraPreviewCard';
import { FavouriteCameraButton } from './components/FavouriteCameraButton';
import { usePins } from './usePins';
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

const SHORT_WINDOW_HEIGHT = 440;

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

// Two answers to "is the owner looking at this?", because no single number could be both
// honest and cheap. A card more than half on screen is one they are watching, and it gets
// a picture first. A card only peeking over the top or bottom edge is still a card they
// can plainly see - saying "Live view paused" over it tells them the app stopped something
// they are looking at, which is not what happened - so it is asked for too, but only out
// of whatever the phone has left once the cards in front of it are served.
//
// One number used to do both jobs, and it did the second one badly: at 60% a card showing
// two fifths of itself at the bottom of the screen was treated as though it were not there.
//
// The quarter-second hold is on both tiers, and it is the part that matters for cost: it
// is what stops one flick opening and cancelling a live session for every row it flashes
// past. Module-level because FlatList keeps the first pairs it is given for the life of
// the list and warns if they change.
const WATCHING = { itemVisiblePercentThreshold: 60, minimumViewTime: 250 };
const PEEKING = { itemVisiblePercentThreshold: 10, minimumViewTime: 250 };

// Turns one of FlatList's viewability reports into the set of row keys it named. Zero is
// deliberately not the peeking threshold: FlatList counts a mounted-but-offscreen row as
// nought per cent visible, and nought clears a threshold of nought - every row it keeps in
// memory would have come back as "on screen".
function reportViewable(store: Dispatch<SetStateAction<ReadonlySet<string> | null>>) {
  return ({ viewableItems }: { viewableItems: Array<{ key?: string | null; item: TreeRow }> }) => {
    const keys = new Set<string>();
    for (const { key, item } of viewableItems) {
      if (key && item.kind === 'tiles') keys.add(key);
    }
    store((previous) => {
      if (previous?.size === keys.size && Array.from(keys).every((key) => previous.has(key))) return previous;
      return keys;
    });
  };
}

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
function countLabel(count: number): string {
  return new Intl.NumberFormat(getAppLocale()).format(count);
}

function cameraCount(count: number): string {
  return liveText('cameraCount', { count, countLabel: countLabel(count) });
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
  const cameras = cameraCount(site.cameraCount);
  if (site.offlineCount > 0) {
    return { text: liveText('siteOffline', { cameras, countLabel: countLabel(site.offlineCount) }), tone: 'danger' };
  }
  if (site.degradedCount > 0) {
    return { text: liveText('siteDegraded', { cameras, countLabel: countLabel(site.degradedCount) }), tone: 'warning' };
  }
  if (site.healthKnown) return { text: liveText('siteOnline', { cameras }), tone: 'muted' };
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
  | { kind: 'tiles'; key: string; cameras: LiveCamera[]; columns: number; last: boolean };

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
    paddingStart: indent,
    paddingEnd: theme.spacing.sm,
    paddingTop: topGap,
  };
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size)
    rows.push(items.slice(index, index + size));
  return rows;
}

// A collapsed node contributes no descendant rows at all - so closing a site is how an
// owner with many places puts one of them away. While a search or filter is narrowing,
// the caller passes an `isOpen` that answers yes to everything, because a match the owner
// asked for by name must not stay hidden behind a fold they made ten minutes ago.
//
// Nothing arrives closed any more; what keeps a 210-camera tenant from opening 210
// sockets is that a tile only streams while its row is genuinely on screen and inside
// the phone's six-stream budget, which is a separate rule from this one.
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
  isOpen: (key: string) => boolean,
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
    if (!isOpen(site.key)) continue;

    // Collected separately from `rows` so the very last one pushed for this site - and
    // only that one - can be marked as the row that closes the card's bottom edge.
    const siteRows: TreeRow[] = [];
    for (const { floor, zones } of floors) {
      const namedFloor = floor.name !== null;
      if (namedFloor) siteRows.push({ kind: 'floor', key: floor.key, floor, last: false });
      if (namedFloor && !isOpen(floor.key)) continue;
      for (const { zone, cameras } of zones) {
        const namedZone = zone.name !== null;
        if (namedZone) siteRows.push({ kind: 'zone', key: zone.key, zone, last: false });
        if (namedZone && !isOpen(zone.key)) continue;
        const zoneColumns = Math.min(columns, cameras.length);
        chunk(cameras, zoneColumns).forEach((run, index) => {
          siteRows.push({ kind: 'tiles', key: `${zone.key}#${index}`, cameras: run, columns: zoneColumns, last: false });
        });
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
  overBudget,
  measured,
  screenFocused,
  appActive,
  onOpenCamera,
  favouriteSelected,
  favouriteLoading,
  favouritePending,
  favouriteDisabled,
  onFavourite,
  maxMediaHeight,
}: {
  favouriteSelected: boolean | null;
  favouriteLoading: boolean;
  favouritePending: boolean;
  favouriteDisabled: boolean;
  onFavourite: (id: string) => void;
  maxMediaHeight?: number;
  camera: LiveCamera;
  visible: boolean;
  // On screen, but queueing behind the six streams the phone will run. Told apart from
  // a tile that is merely scrolled away so the card can say which of the two it is.
  overBudget: boolean;
  // False until the list has reported which rows are genuinely on screen.
  measured: boolean;
  screenFocused: boolean;
  appActive: boolean;
  onOpenCamera: (camera: LiveCamera) => void;
}) {
  const offline = camera.health === 'offline';
  const decision = decidePreview({
    visible,
    overBudget,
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
  // `visible` now means "on screen AND inside the six the phone can serve" - the caller
  // hands the budget out in reading order (see `streaming` below), so no tile ever asks
  // for a stream that would be refused.
  const session = useLiveVideoSession({
    camera,
    active: decision.active && !offline && measured,
  });

  return (
    <CameraPreviewCard
      // Only the camera's own reported outage blames the camera. A session of ours
      // that failed says so about itself instead.
      favourite={<FavouriteCameraButton compact name={camera.name} selected={favouriteSelected} loading={favouriteLoading} pending={favouritePending} disabled={favouriteDisabled} onPress={() => onFavourite(camera.resourceId)} />}
      cameraKnownOffline={offline}
      healthLabel={camera.healthState ? streamingHealthLabel(camera.healthState) : undefined}
      decision={decision}
      feedStatus={offline ? 'unavailable' : session.status}
      location={[camera.site, camera.floor, camera.zone].filter(Boolean).join(' · ')}
      captionLocation={[camera.floor, camera.zone, camera.site].filter(Boolean).join(' · ')}
      startupSlow={session.startupSlow}
      maxMediaHeight={maxMediaHeight}
      retainMedia={supportsRetainedPreview}
      name={camera.name}
      onPress={() => onOpenCamera(camera)}
    >
      {supportsRetainedPreview ? <RetainedLivePreview camera={camera} session={session} decision={decision} /> : session.streamUrl ? (
        <RawLiveVideoView
          streamUrl={session.streamUrl}
          objectFit="contain"
          showConnectionBadge={false}
          style={{ height: '100%', width: '100%' }}
        />
      ) : null}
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
  // Absent while a search or filter is narrowing the tree. Everything with a match in it
  // is forced open then, so this heading is a label rather than a control: offering a
  // caret that cannot close anything, and quietly rewriting a fold whose effect the owner
  // will not see until they clear the box, is worse than offering nothing.
  onToggle?: (key: string) => void;
  rowKey: string;
}) {
  const site = level === 'site';
  const zone = level === 'zone';
  const handlePress = useCallback(() => onToggle?.(rowKey), [onToggle, rowKey]);
  return (
    <Pressable
      accessibilityRole={onToggle ? 'button' : 'header'}
      accessibilityState={onToggle ? { expanded: open } : undefined}
      accessibilityLabel={`${liveData(title)}. ${detail}.`}
      onPress={onToggle ? handlePress : undefined}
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
          {liveData(zone ? title.toLocaleUpperCase(getAppLocale()) : title)}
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
  cameraHealth,
  onClearCameraHealth,
}: {
  state: ResourceState<LiveCamera[]> & { refreshing?: boolean };
  search: string;
  onSearchChange: (next: string) => void;
  onOpenCamera: (camera: LiveCamera) => void;
  onRetry: () => void;
  onReauthenticate?: () => void;
  screenFocused?: boolean;
  appActive?: boolean;
  cameraHealth?: 'online';
  onClearCameraHealth?: () => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation('live');
  const refreshControl = useRefreshControl(state.refreshing, onRetry);
  const { workspaces, activeWorkspaceId, checkingForegroundAccess } = useServices();
  const { scope } = useScope();
  const pins = usePins(screenFocused && appActive);
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [searchRequested, setSearchRequested] = useState(false);
  const { width, height, fontScale } = useWindowDimensions();
  const [listHeight, setListHeight] = useState<number>();
  const measureList = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    if (nativeEvent.layout.height > 0) setListHeight(nativeEvent.layout.height);
  }, []);

  const tileGap = theme.spacing.xs;
  const gridWidth = width - theme.spacing.md * 2 - INDENT_TILES - theme.spacing.sm - 2;
  // Wide windows prioritize readable previews before adding another column.
  const minimumTileWidth = 320 * Math.min(Math.max(fontScale, 1), 1.5);
  const columns = Math.max(1, Math.min(4, Math.floor((gridWidth + tileGap) / (minimumTileWidth + tileGap))));
  const scrollControls = height < SHORT_WINDOW_HEIGHT &&
    (state.status === 'ready' || state.status === 'partial' || state.status === 'stale');
  const maxMediaHeight = scrollControls ? Math.min(height, listHeight ?? height) : undefined;

  // The design's subtitle leads with the business name ("Mehta Group · All businesses ·
  // 198 of 210 online"). It comes from discovery, via the same lookup the sibling
  // useCameraDetail already uses. A server that was never handed the realm->name map
  // sends the tenant id back as the label, and useAuthController drops blank ones, so the
  // segment is omitted entirely rather than printing an id or a fabricated name.
  //
  // The middle segment the design shows there is deliberately NOT reproduced. The design
  // has no scope control on Live, so its subtitle is the only thing naming the scope; this
  // build puts a tappable scope selector in the top bar on every tab root, one line above.
  // Printing the scope again underneath it gave the owner the same setting twice in two
  // different words - "All sites" in the control, "All businesses" in the line below it -
  // with only one of them tappable and neither agreeing with the other. The scope is still
  // on screen and still says which places these cameras come from; it is now said once, by
  // the control that can change it.
  const label =
    workspaces.find((workspace) => workspace.tenantId === activeWorkspaceId)?.displayLabel ?? null;
  const business = label && label !== activeWorkspaceId ? label : null;

  const cameras = useMemo(() => (state.data ?? []).map((camera) => ({
    ...camera, name: camera.unnamed ? t('unnamedCamera') : camera.name,
  })), [state.data, t]);
  // null while loading/failed: the header must not claim "0 of 0 online" for a grid it
  // never actually read.
  const total = state.data === null ? null : cameras.length;
  const online = state.data === null ? null : countOnline(cameras);

  // Nothing is folded when the tab opens: every camera the owner has is on screen, and
  // reaching one costs a scroll rather than three taps through site, floor and zone. The
  // screen used to open with everything shut, on the reasoning that closed tiles cost
  // nothing - but the owner overruled that, and the cost was never really there:
  // streaming is gated on whether a row is *visible* (the FlatList's own viewability
  // report, read by `visible` on each tile below), not on whether its heading is open.
  // Revealing everything therefore starts no stream that was not already going to start.
  //
  // Tracked as what the owner has closed rather than what they have opened, because the
  // camera tree arrives from the server after this state is created - there are no keys
  // to pre-fill an "expanded" set with at that point, and an effect that filled one in
  // later would visibly snap the tree open a frame after it drew.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);
  const isOpen = useCallback((key: string) => !collapsed.has(key), [collapsed]);

  // The filter sheet is screen D4 and its state belongs to this screen, next to
  // `collapsed`: it narrows what is drawn and nothing outside this screen reads it.
  const [filter, setFilter] = useState<LiveFilter>(NO_LIVE_FILTER);
  const [filterOpen, setFilterOpen] = useState(false);
  useEffect(() => {
    if (checkingForegroundAccess) setFilterOpen(false);
  }, [checkingForegroundAccess]);
  const filterActive = isLiveFilterActive(filter);

  // Built from every camera, always. The narrowing below decides what is drawn; it
  // must never decide what a site is said to contain.
  const sites = useMemo(() => buildLiveTree(cameras), [cameras]);
  const shown = useMemo(() => {
    if (!search.trim() && !filterActive && !cameraHealth && !favouritesOnly) return null;
    return new Set(
      filterLiveCameras(cameras, search)
        .filter((camera) => matchesLiveFilter(camera, filter))
        .filter((camera) => !cameraHealth || camera.health === cameraHealth)
        .filter((camera) => !favouritesOnly || pins.ids?.has(camera.resourceId))
        .map((camera) => camera.id),
    );
  }, [cameras, filter, filterActive, search, cameraHealth, favouritesOnly, pins.ids]);
  // While the owner is narrowing, every place opens. Typing the name of a camera that
  // happens to sit inside a zone they folded earlier used to return nothing at all - no
  // tile, and no "nothing matched" line either, because the folded site still drew its
  // own heading and so the list was never empty. The screen looked broken rather than
  // empty. Searching is a request to be shown the thing, so it wins over the fold.
  //
  // The fold itself is left exactly as they left it: `collapsed` is untouched here, so
  // clearing the search box puts their places back the way they had them rather than
  // leaving the whole tree flung open.
  //
  // One answer, used by both the tree builder and the heading it draws. Splitting them -
  // building the tree forced open while the heading still read the stored fold - left a
  // caret pointing "closed" over cameras plainly on screen and a screen reader announcing
  // "collapsed" over them.
  const narrowing = shown !== null;
  const rowOpen = useCallback((key: string) => narrowing || isOpen(key), [narrowing, isOpen]);
  const rowToggle = narrowing ? undefined : toggle;
  const rows = useMemo(
    () => flattenTree(sites, rowOpen, columns, shown),
    [sites, rowOpen, columns, shown],
  );

  // null in both means the list has not measured itself yet. Treating that as "nothing is
  // visible" would paint "Live view paused" over every tile on first paint - a pause the
  // user never asked for, reported as though they had. FlatList only mounts a windowful
  // of rows to begin with, so the exposure before the first report is bounded, and the
  // first report trims it to what is genuinely on screen.
  const [watching, setWatching] = useState<ReadonlySet<string> | null>(null);
  const [peeking, setPeeking] = useState<ReadonlySet<string> | null>(null);
  const measured = watching !== null || peeking !== null;
  // FlatList keeps these for the life of the list and warns if they change, so they are
  // held in a ref rather than rebuilt each render.
  const viewabilityPairs = useRef([
    { viewabilityConfig: WATCHING, onViewableItemsChanged: reportViewable(setWatching) },
    { viewabilityConfig: PEEKING, onViewableItemsChanged: reportViewable(setPeeking) },
  ]).current;

  // Which tiles are allowed to ask for a picture. Being on screen is no longer enough:
  // the phone runs six live streams at once, and a dense zone or a tablet's four columns
  // can easily put eight or ten tiles in front of the owner. Every tile past the sixth
  // used to ask anyway, be turned away, and report "Unable to connect right now" - which
  // was never true. Nothing failed; the phone will not run a seventh stream. The first
  // six in reading order get the pictures, and the ones below them stay still and say the
  // app's own word for a preview it chose not to start.
  //
  // null until the list has measured itself: nothing may start before the list has said
  // what is genuinely on screen.
  //
  // ponytail: first six in reading order, not least-recently-visible eviction in the
  // pool. With eight tiles all on screen, eviction would have them take turns stealing
  // each other's stream forever - a wall of flickering, which is worse than a still tile.
  // Upgrade path if the lower tiles should ever come alive: evict in the pool, and only
  // for tiles that have actually scrolled away.
  const streaming = useMemo(() => {
    if (!measured) return null;
    const allowed = new Set<string>();
    // The ones on screen that the budget turned away. Held apart from the tiles that are
    // simply scrolled off, because the two deserve different words: one is a preview this
    // screen chose to stop, the other is a camera queueing behind the six in front of it.
    const waiting = new Set<string>();
    let budget = DEFAULT_MAX_SESSIONS;
    const serve = (onScreen: ReadonlySet<string> | null) => {
      if (onScreen === null) return;
      for (const row of rows) {
        if (row.kind !== 'tiles' || !onScreen.has(row.key)) continue;
        for (const camera of row.cameras) {
          // Already answered by the pass before this one. A camera the owner is squarely
          // looking at is also, trivially, a camera peeking onto the screen.
          if (allowed.has(camera.id) || waiting.has(camera.id)) continue;
          // A camera that will never be dialled costs no slot. A camera the owner's own
          // site reported offline is not asked (LiveTile's `active`), and one with no
          // agent cannot be asked at all (decidePreview's 'no-agent'). Counting those
          // against the six was how a working camera further down sat paused behind a
          // dead one holding a stream it never used - the older Live screen already skips
          // them the same way (native/screens/LiveScreen.tsx). They still go in the set,
          // so each keeps reporting its own state rather than a pause this screen never
          // chose.
          if (camera.streamable && camera.health !== 'offline') {
            if (budget === 0) {
              waiting.add(camera.id);
              continue;
            }
            budget -= 1;
          }
          allowed.add(camera.id);
        }
      }
    };
    // Order is the whole point of the two passes. The cards the owner is squarely looking
    // at are served before the ones peeking over an edge, so a card nine tenths scrolled
    // off the top can never hold a picture while a card in the middle of the screen sits
    // still. Reading order still decides it inside each pass.
    serve(watching);
    serve(peeking);
    return { allowed, waiting };
  }, [measured, peeking, rows, watching]);

  // Hoisted out of the FlatList's own JSX. As an inline arrow it was a brand-new function
  // on every scroll tick, which is React's signal to rebuild every mounted row - a full
  // square of video tiles among them - many times a second while the thumb is moving.
  //
  // Every non-site row is wrapped in the site card's own edges (childBoxStyle) and stepped
  // in by its level, so an expanded site's floors, zones and cameras read as being inside
  // that site rather than as loose rows stacked under it. Before this, two open sites made
  // one undifferentiated grey column and the owner had to scroll back up and count carets
  // to work out which building they were looking at.
  const renderRow = useCallback(
    ({ item, index }: { item: TreeRow; index: number }) => {
      if (item.kind === 'site') {
        const verdict = siteVerdict(item.site);
        return (
          // The only gap on this screen. Rows inside a site touch the row above them so
          // the site reads as one card; a real gap appears only where the next site
          // starts. The first site needs none - there is nothing above it to separate
          // from, and a leading gap just pushes the tree away from the search box.
          <View style={{ marginTop: index === 0 ? 0 : SITE_GAP }} testID="live-row-site">
            <TreeRowButton
              detail={narrowing ? t('siteTotal', { verdict: verdict.text }) : verdict.text}
              detailTone={verdict.tone}
              level="site"
              onToggle={rowToggle}
              open={rowOpen(item.key)}
              rowKey={item.key}
              theme={theme}
              title={item.site.name}
            />
          </View>
        );
      }
      if (item.kind === 'floor') {
        return (
          <View
            style={childBoxStyle(theme, INDENT_FLOOR, FLOOR_TOP_GAP, item.last)}
            testID="live-row-floor"
          >
            <TreeRowButton
              detail={t('zoneCount', { count: item.floor.zoneCount, countLabel: countLabel(item.floor.zoneCount) })}
              level="floor"
              onToggle={rowToggle}
              open={rowOpen(item.key)}
              rowKey={item.key}
              theme={theme}
              title={item.floor.name ?? ''}
            />
          </View>
        );
      }
      if (item.kind === 'zone') {
        return (
          <View
            style={childBoxStyle(theme, INDENT_ZONE, ZONE_TOP_GAP, item.last)}
            testID="live-row-zone"
          >
            <TreeRowButton
              // "2 cams" is the design's own abbreviation at 11px; only the singular is
              // corrected, because "1 cams" is a defect rather than a register.
              detail={cameraCount(item.zone.cameraCount)}
              level="zone"
              onToggle={rowToggle}
              open={rowOpen(item.key)}
              rowKey={item.key}
              theme={theme}
              title={item.zone.name ?? ''}
            />
          </View>
        );
      }
      return (
        <View
          style={childBoxStyle(theme, INDENT_TILES, TILES_TOP_GAP, item.last)}
          testID="live-row-tiles"
        >
          <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
            {item.cameras.map((camera) => {
              const visible = streaming === null || streaming.allowed.has(camera.id);
              const overBudget = streaming?.waiting.has(camera.id) ?? false;
              const onScreen = visible || overBudget;
              return (
                <View key={camera.id} style={{ flex: 1, minWidth: 0 }}>
                  <LiveTile
                    appActive={!onScreen || appActive}
                    camera={camera}
                    favouriteSelected={pins.ids ? pins.ids.has(camera.resourceId) : null}
                    favouriteLoading={pins.ids === null && !pins.error}
                    favouritePending={pins.pending === camera.resourceId}
                    favouriteDisabled={pins.pending !== null || (onScreen && (!screenFocused || !appActive))}
                    onFavourite={pins.toggle}
                    measured={measured}
                    onOpenCamera={onOpenCamera}
                    maxMediaHeight={maxMediaHeight}
                    screenFocused={onScreen && screenFocused}
                    overBudget={overBudget}
                    visible={visible}
                  />
                </View>
              );
            })}
            {/* Keep the last row consistent with other rows in the same zone. */}
            {Array.from({ length: item.columns - item.cameras.length }).map((_, spacer) => (
              <View key={`${item.key}-spacer-${spacer}`} style={{ flex: 1 }} />
            ))}
          </View>
        </View>
      );
    },
    [
      appActive,
      maxMediaHeight,
      measured,
      narrowing,
      onOpenCamera,
      pins.ids,
      pins.error,
      pins.pending,
      pins.toggle,
      rowOpen,
      rowToggle,
      screenFocused,
      streaming,
      theme,
      t,
    ],
  );

  const searchOpen = searchRequested || Boolean(search.trim());
  const showFilterDot = filterActive || favouritesOnly;
  const summary = [business ? liveData(business) : null, t('onlineTotal', {
    online: online === null ? '—' : countLabel(online),
    total: total === null ? '—' : countLabel(total),
  })].filter(Boolean).join(' · ');

  const controls = (
    <View style={{ paddingHorizontal: theme.spacing.md, paddingBottom: theme.spacing.xs }}>
      <View
        testID="live-camera-toolbar"
        style={{ alignItems: 'center', flexDirection: 'row', gap: theme.spacing.xs }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={searchOpen ? t('clearSearch') : t('searchCameras')}
          accessibilityHint={summary}
          accessibilityState={{ expanded: searchOpen }}
          onPress={() => {
            setSearchRequested(!searchOpen);
            if (searchOpen) {
              onSearchChange('');
              Keyboard.dismiss();
            }
          }}
          style={({ pressed }) => ({
            minHeight: 48,
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.spacing.xs,
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <Icon name={searchOpen ? 'close' : 'search'} size={20} color={theme.color.text2} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: theme.color.text, fontFamily: theme.fontFamily.semibold, fontSize: theme.fontSize.label }}>
              {searchOpen ? t('clearSearch') : t('searchCameras')}
            </Text>
            <Text numberOfLines={1} style={{ color: theme.color.text2, fontFamily: theme.fontFamily.regular, fontSize: theme.fontSize.caption }}>
              {summary}
            </Text>
          </View>
        </Pressable>
        <InsightsButton minimumSize={48} />
        <View>
          <IconButton
            accessibilityLabel={showFilterDot ? t('filterActive') : t('filterCameras')}
            icon="filter"
            minimumSize={48}
            onPress={() => setFilterOpen(true)}
          />
          {showFilterDot ? (
            <View
              pointerEvents="none"
              style={{
                backgroundColor: theme.color.primary,
                borderColor: theme.color.surface,
                borderRadius: 6,
                borderWidth: 2,
                height: 12,
                position: 'absolute',
                end: 6,
                top: 7,
                width: 12,
              }}
              testID="live-filter-active-dot"
            />
          ) : null}
        </View>
      </View>
      {searchOpen ? (
        <TextField
          label={t('searchCameras')}
          onChangeText={onSearchChange}
          value={search}
          autoFocus={searchRequested}
          autoComplete="off"
        />
      ) : null}
      {cameraHealth ? <SecondaryButton label={t('allCameras')} onPress={onClearCameraHealth ?? (() => {})} /> : null}
      {pins.error ? (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: theme.color.danger }}>{pins.error}</Text>
          <SecondaryButton label={t('retryFavourites')} onPress={pins.retry} />
        </>
      ) : null}
    </View>
  );

  return (
    <AppShell title={t('title')} scopeRowInContent={scrollControls}>
      {scrollControls ? null : controls}

      {!checkingForegroundAccess && <LiveFilterSheet
        cameras={cameras}
        filter={filter}
        favourites={{ checked: favouritesOnly, disabled: pins.ids === null, onChange: setFavouritesOnly }}
        onChange={setFilter}
        onClose={() => setFilterOpen(false)}
        visible={filterOpen}
      />}

      {/* `flex: 1` is what gives the list a real scroll viewport. Without it the boundary
          is only as tall as its content wants to be, so the tree below the fold could not
          be reached at all - the owner scrolled and nothing moved, and cameras in the
          zones further down were simply unreachable. ResourceBoundary's own note names
          this screen as one of the callers that has to pass it. */}
      <ResourceBoundary
        state={state}
        emptyTitle={t('camerasEmpty')}
        emptyBody={scope.kind === 'site'
          ? t('siteEmpty')
          : t('businessEmpty')}
        onRetry={onRetry}
        onReauthenticate={onReauthenticate}
        style={{ flex: 1 }}
      >
        {() => (
          <FlatList
            contentContainerStyle={{
              paddingBottom: theme.spacing.md,
              paddingHorizontal: theme.spacing.md,
            }}
            refreshControl={refreshControl}
            data={rows}
            ListHeaderComponent={scrollControls ? <><AppShellScopeRow />{controls}</> : undefined}
            onLayout={scrollControls ? measureList : undefined}
            // Keep the initial viewport filled, then yield between subsequent batches of tiles.
            initialNumToRender={8}
            maxToRenderPerBatch={4}
            windowSize={5}
            // With the keyboard up, the first tap on a search result used to be spent
            // closing the keyboard instead of opening the thing tapped, so the owner had
            // to tap twice. And the keyboard covered the bottom half of the results the
            // whole time they were scanning them, with no way to get rid of it but the
            // back gesture.
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            keyExtractor={(row) => row.key}
            viewabilityConfigCallbackPairs={viewabilityPairs}
            renderItem={renderRow}
            // The search field is the build's own addition - the prototype draws it as a
            // styled span with no handler and no results state - so this is the build's
            // copy for the hole it left.
            ListEmptyComponent={
              search.trim() || filterActive || cameraHealth || favouritesOnly ? (
                <Text
                  style={{
                    color: theme.color.text2,
                    fontFamily: theme.fontFamily.regular,
                    fontSize: theme.fontSize.body,
                  }}
                >
                  {favouritesOnly && pins.ids === null ? (pins.error ? t('favouritesUnconfirmed') : t('favouritesLoading')) : favouritesOnly && !search.trim() && !filterActive && !cameraHealth ? t('favouritesEmpty') : search.trim()
                    ? t('searchEmpty', { query: liveData(search.trim()) })
                    : t('filterEmpty')}
                </Text>
              ) : null
            }
          />
        )}
      </ResourceBoundary>
    </AppShell>
  );
}
