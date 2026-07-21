import React, { useMemo, useRef, useState } from 'react';
import {
  Pressable,
  SectionList,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  type ViewToken,
  View,
} from 'react-native';

import type { MobileApiResult } from '../../services/mobileApiClient';
import type { MobileSdPreviewTicket } from '../../services/veyvizPorts';
import {
  LivePreviewCard,
  MaterialIcon,
  OperationalFilterSheet,
  OperatorHeader,
  VeyvizText,
} from '../components';
import type { LivePreviewMode } from '../components';
import { borders, colors, dimensions, radii, spacing, typography } from '../theme';
import { mobileTestIds } from '../testIds';

export interface LiveCamera {
  /** Canonical camera resource identity used for keys, details, pins, and navigation. */
  readonly id: string;
  /** Agent-scoped transport identity used only for stream authorization. */
  readonly cameraId: string;
  readonly agentId?: string;
  /** Canonical operator-defined order. Status changes never mutate this order. */
  readonly displayOrder?: number;
  readonly label: string;
  readonly status: 'live' | 'offline' | 'motion' | 'degraded';
}

export interface LiveZone {
  readonly id: string;
  readonly displayOrder?: number;
  readonly floorId?: string;
  readonly floorLabel?: string;
  readonly title: string;
  readonly statusLabel: string;
  readonly cameras: readonly LiveCamera[];
}

export interface LiveScreenProps {
  readonly apiBaseUrl?: string;
  readonly embedded?: boolean;
  readonly scopeLabel: string;
  readonly zones: readonly LiveZone[];
  readonly onCameraPress?: (camera: LiveCamera) => void;
  readonly onRequestPreviewTicket?: (
    camera: LiveCamera,
  ) => Promise<MobileApiResult<MobileSdPreviewTicket>>;
  readonly onRetryCamera?: (camera: LiveCamera) => void;
  readonly onStartStreamPreview?: (
    camera: LiveCamera,
    onRemoteStreamUrl: (streamUrl: string | undefined) => void,
    ownerId?: string,
  ) => Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>>;
  readonly onStopStreamPreview?: (camera: LiveCamera, ownerId?: string) => Promise<void> | void;
  readonly onTabPress?: (tab: string) => void;
  /** Controlled preview policy. The selector is rendered only when onPreviewModeChange is supplied. */
  readonly previewMode?: LivePreviewMode;
  readonly onPreviewModeChange?: (mode: LivePreviewMode) => void;
  readonly previewEnabled?: boolean;
  readonly playbackEvents?: Readonly<
    Record<
      string,
      {
        readonly state:
          | 'requesting'
          | 'connecting'
          | 'playing'
          | 'recovering'
          | 'paused'
          | 'offline'
          | 'unavailable'
          | 'idle';
        readonly reason?: string;
      }
    >
  >;
  readonly remoteStreamUrls?: Readonly<Record<string, string>>;
}

type CameraRow = LiveCamera | readonly LiveCamera[];
const tabs = ['Live', 'Alerts', 'Dashboard', 'LNPR', 'Recordings'] as const;
const PHONE_PREVIEW_BUDGET = 4;
const TABLET_PREVIEW_BUDGET = 6;
const GRID_GAP = spacing.stackMd;

export interface LiveGridLayout {
  readonly cardWidth: number;
  readonly columnCount: number;
  readonly contentWidth: number;
}

export function calculateLiveGridLayout(width: number, fontScale = 1): LiveGridLayout {
  const contentWidth = Math.max(0, width - spacing.gutterMobile * 2);
  const maximumColumns = width >= 1100 ? 4 : width >= 600 ? 3 : 2;
  const minimumReadableCardWidth = fontScale >= 1.5 ? 264 : fontScale >= 1.3 ? 216 : 152;
  const fittingColumns = Math.max(
    1,
    Math.floor((contentWidth + GRID_GAP) / (minimumReadableCardWidth + GRID_GAP)),
  );
  const columnCount = Math.min(maximumColumns, fittingColumns);
  const cardWidth = Math.max(
    1,
    Math.floor((contentWidth - GRID_GAP * (columnCount - 1)) / columnCount),
  );
  return { cardWidth, columnCount, contentWidth };
}

export function reduceLiveViewablePreviewKeys(
  current: ReadonlySet<string>,
  next: ReadonlySet<string>,
  eligiblePreviewKeyCount: number,
): ReadonlySet<string> {
  if (next.size === 0 && eligiblePreviewKeyCount > 0) return current;
  if (next.size !== current.size) return next;
  let changed = false;
  next.forEach((key) => {
    if (!current.has(key)) changed = true;
  });
  if (changed) return next;
  return current;
}

export function LiveScreen(props: LiveScreenProps) {
  const { fontScale, width } = useWindowDimensions();
  const { cardWidth, columnCount } = calculateLiveGridLayout(width, fontScale);
  const compactText = width < 360 || fontScale >= 1.3;
  const previewMode: LivePreviewMode =
    props.previewEnabled === false ? 'off' : (props.previewMode ?? 'live');
  const [query, setQuery] = useState('');
  const [selectedZoneId, setSelectedZoneId] = useState('all');
  const [selectedFloorId, setSelectedFloorId] = useState('all');
  const [zoneSheetOpen, setZoneSheetOpen] = useState(false);
  const [floorSheetOpen, setFloorSheetOpen] = useState(false);
  const [activePreviewKeys, setActivePreviewKeys] = useState<ReadonlySet<string>>(() => new Set());
  const previewBudget = width >= 600 ? TABLET_PREVIEW_BUDGET : PHONE_PREVIEW_BUDGET;
  const previewBudgetRef = useRef(previewBudget);
  previewBudgetRef.current = previewBudget;
  const eligiblePreviewKeyCountRef = useRef(0);
  const viewabilityConfig = useRef({
    // Measure coverage of the viewport, not percentage of the row. RTC first-frame
    // layout growth can make a still-visible sole row less than 60% visible and
    // must not be interpreted as an offscreen eviction.
    viewAreaCoveragePercentThreshold: 1,
    minimumViewTime: 350,
  }).current;
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken<CameraRow>[] }) => {
      const next = new Set<string>();
      for (const row of viewableItems) {
        if (!row.isViewable) continue;
        for (const camera of camerasFromRow(row.item)) {
          if (camera.status === 'offline' || !camera.agentId) continue;
          next.add(previewKey(camera));
          if (next.size >= previewBudgetRef.current) break;
        }
        if (next.size >= previewBudgetRef.current) break;
      }
      setActivePreviewKeys((current) =>
        reduceLiveViewablePreviewKeys(current, next, eligiblePreviewKeyCountRef.current),
      );
    },
  ).current;

  const stableZones = useMemo(
    () =>
      props.zones
        .map((zone) => ({
          ...zone,
          cameras: [...zone.cameras].sort(compareCameras),
        }))
        .sort(compareZones),
    [props.zones],
  );
  const floorOptions = useMemo(() => {
    const rows = new Map<string, string>();
    for (const zone of stableZones) {
      if (zone.floorId) rows.set(zone.floorId, zone.floorLabel || zone.floorId);
    }
    return [{ key: 'all', label: 'All floors' }].concat(
      Array.from(rows, ([key, label]) => ({ key, label })),
    );
  }, [stableZones]);
  const selectedFloorLabel =
    floorOptions.find((option) => option.key === selectedFloorId)?.label || 'All floors';
  const zoneOptions = useMemo(
    () => [
      { key: 'all', label: 'All zones' },
      ...stableZones
        .filter((zone) => selectedFloorId === 'all' || zone.floorId === selectedFloorId)
        .map((zone) => ({ key: zone.id, label: zone.title })),
    ],
    [stableZones, selectedFloorId],
  );
  const selectedZoneLabel =
    zoneOptions.find((option) => option.key === selectedZoneId)?.label || 'All zones';
  const normalizedQuery = query.trim().toLowerCase();
  const visibleZones = stableZones
    .filter((zone) => selectedFloorId === 'all' || zone.floorId === selectedFloorId)
    .filter((zone) => selectedZoneId === 'all' || zone.id === selectedZoneId)
    .map((zone) => ({
      ...zone,
      cameras: zone.cameras.filter(
        (camera) =>
          !normalizedQuery ||
          camera.label.toLowerCase().includes(normalizedQuery) ||
          zone.title.toLowerCase().includes(normalizedQuery),
      ),
    }))
    .filter((zone) => zone.cameras.length > 0);
  const sections = visibleZones.map((zone) => ({
    id: zone.id,
    title: zone.title,
    statusLabel: zoneStatusLabel(zone.cameras),
    data: chunk(zone.cameras, columnCount),
  }));
  const pinnedSolePreviewKey = soleEligiblePreviewKey(sections);
  eligiblePreviewKeyCountRef.current = sections.reduce(
    (count, section) =>
      count +
      section.data
        .flatMap(camerasFromRow)
        .filter((camera) => camera.status !== 'offline' && Boolean(camera.agentId?.trim())).length,
    0,
  );
  return (
    <View style={styles.screen}>
      {!props.embedded ? (
        <OperatorHeader
          title={props.scopeLabel}
          leading={<MaterialIcon name="shield" size={21} tone="primary" />}
          actions={
            <>
              <LiveHeaderAction
                accessibilityLabel="Filter live cameras"
                icon="filter-list"
                onPress={() => setZoneSheetOpen(true)}
              />
              <LiveHeaderAction
                accessibilityLabel="Live notifications unavailable"
                icon="notifications"
              />
              <LiveHeaderAction
                accessibilityLabel="Operator account is available from settings"
                icon="account-circle"
              />
            </>
          }
        />
      ) : null}
      <View style={styles.healthStrip} />
      <SectionList<CameraRow, (typeof sections)[number]>
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        key={`live-grid-${columnCount}`}
        keyExtractor={(row) =>
          camerasFromRow(row)
            .map((camera) => camera.id)
            .join(':')
        }
        onViewableItemsChanged={onViewableItemsChanged}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <MaterialIcon name="videocam-off" size={42} tone="textSecondary" />
            <VeyvizText color="textPrimary" variant="headlineMd">
              No cameras match these filters
            </VeyvizText>
            <VeyvizText color="onSurfaceVariant" variant="bodyMd">
              Change the floor, zone, or search text to restore the authorized live feeds.
            </VeyvizText>
          </View>
        }
        ListHeaderComponent={
          <View style={styles.headerControls}>
            <View style={styles.searchField}>
              <MaterialIcon name="search" size={20} tone="textSecondary" />
              <TextInput
                accessibilityLabel="Search live cameras"
                testID={mobileTestIds.live.searchInput}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setQuery}
                placeholder="Search cameras or zones"
                placeholderTextColor={colors.textSecondary}
                style={styles.searchInput}
                value={query}
              />
              {query ? (
                <Pressable
                  accessibilityLabel="Clear live camera search"
                  testID={mobileTestIds.live.searchClear}
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => setQuery('')}
                  style={styles.clearSearch}
                >
                  <MaterialIcon name="close" size={18} tone="textSecondary" />
                </Pressable>
              ) : null}
            </View>
            <View style={styles.controls}>
              <FilterButton
                compact={compactText}
                icon="expand-more"
                label={selectedFloorLabel}
                onPress={() => setFloorSheetOpen(true)}
              />
              <FilterButton
                compact={compactText}
                icon="filter-list"
                label={selectedZoneLabel}
                onPress={() => setZoneSheetOpen(true)}
              />
            </View>
          </View>
        }
        renderItem={({ item }) => {
          const cameras = camerasFromRow(item);
          return (
            <View style={styles.cameraRow}>
              {cameras.map((camera) => (
                <LivePreviewCard
                  activePreview={
                    previewMode !== 'off' &&
                    (pinnedSolePreviewKey === previewKey(camera) ||
                      activePreviewKeys.has(previewKey(camera)))
                  }
                  apiBaseUrl={props.apiBaseUrl}
                  cardWidth={cardWidth}
                  camera={camera}
                  key={camera.id}
                  onOpen={props.onCameraPress}
                  onRequestPreviewTicket={props.onRequestPreviewTicket}
                  onRetry={props.onRetryCamera}
                  onStartStreamPreview={props.onStartStreamPreview}
                  onStopStreamPreview={props.onStopStreamPreview}
                  playbackEvent={props.playbackEvents?.[camera.id]}
                  previewMode={previewMode}
                  externalStreamUrl={props.remoteStreamUrls?.[camera.id]}
                />
              ))}
              {cameras.length < columnCount
                ? Array.from({ length: columnCount - cameras.length }, (_, index) => (
                    <View
                      key={`spacer-${index}`}
                      style={[styles.cameraSpacer, { width: cardWidth }]}
                    />
                  ))
                : null}
            </View>
          );
        }}
        renderSectionHeader={({ section }) => {
          const offline = section.statusLabel.includes('OFFLINE');
          return (
            <View style={[styles.zoneHead, compactText && styles.zoneHeadCompact]}>
              <VeyvizText color="textPrimary" variant="headlineMd" style={styles.zoneTitle}>
                Zone: {section.title}
              </VeyvizText>
              <View style={styles.zoneStatus}>
                <View
                  style={[styles.statusDot, offline ? styles.criticalDot : styles.successDot]}
                />
                <VeyvizText color={offline ? 'critical' : 'success'} variant="monoLabelSm">
                  {section.statusLabel}
                </VeyvizText>
              </View>
            </View>
          );
        }}
        sections={sections}
        stickySectionHeadersEnabled={false}
        viewabilityConfig={viewabilityConfig}
      />
      {!props.embedded ? (
        <View style={styles.tabs}>
          {tabs.map((tab) => (
            <Pressable
              accessibilityLabel={`${tab} tab`}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === 'Live' }}
              key={tab}
              onPress={() => props.onTabPress?.(tab)}
              style={styles.tab}
            >
              <VeyvizText
                color={tab === 'Live' ? 'primary' : 'textSecondary'}
                variant="monoLabelSm"
              >
                {tab}
              </VeyvizText>
            </Pressable>
          ))}
        </View>
      ) : null}
      <OperationalFilterSheet
        onApply={(key) => {
          setSelectedFloorId(key);
          if (
            key !== 'all' &&
            !stableZones.some((zone) => zone.id === selectedZoneId && zone.floorId === key)
          ) {
            setSelectedZoneId('all');
          }
        }}
        onClose={() => setFloorSheetOpen(false)}
        options={floorOptions.map((option) => ({ ...option, icon: 'layers' }))}
        sectionLabel="Floor"
        selectedKey={selectedFloorId}
        title="Select floor"
        visible={floorSheetOpen}
      />
      <OperationalFilterSheet
        onApply={setSelectedZoneId}
        onClose={() => setZoneSheetOpen(false)}
        options={zoneOptions.map((option) => ({ ...option, icon: 'grid-view' }))}
        sectionLabel="Zone"
        selectedKey={
          zoneOptions.some((option) => option.key === selectedZoneId) ? selectedZoneId : 'all'
        }
        title="Filter live cameras"
        visible={zoneSheetOpen}
      />
    </View>
  );
}

function LiveHeaderAction(props: {
  readonly accessibilityLabel: string;
  readonly icon: string;
  readonly onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: !props.onPress }}
      disabled={!props.onPress}
      onPress={props.onPress}
      style={styles.headerAction}
    >
      <MaterialIcon
        name={props.icon}
        size={21}
        tone={props.onPress ? 'textPrimary' : 'textSecondary'}
      />
    </Pressable>
  );
}

function FilterButton(props: {
  readonly compact?: boolean;
  readonly icon: string;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      onPress={props.onPress}
      style={[styles.chip, props.compact && styles.chipCompact]}
    >
      <VeyvizText color="textPrimary" numberOfLines={1} variant="bodyMd">
        {props.label}
      </VeyvizText>
      <MaterialIcon name={props.icon} size={18} tone="primary" />
    </Pressable>
  );
}

function chunk<T>(rows: readonly T[], size: number): readonly (readonly T[])[] {
  const result: T[][] = [];
  for (let index = 0; index < rows.length; index += size)
    result.push(rows.slice(index, index + size));
  return result;
}
export function soleEligiblePreviewKey(
  sections: readonly { readonly data: readonly CameraRow[] }[],
) {
  const rows = sections.flatMap((section) => section.data);
  if (rows.length !== 1) return undefined;
  const eligible = camerasFromRow(rows[0]).filter(
    (camera) => camera.status !== 'offline' && Boolean(camera.agentId),
  );
  // SectionList can transiently report a still-visible RTC row as offscreen
  // while its native surface changes size. Pin only the unambiguous one-row,
  // one-camera case; multi-row grids retain viewability and budget eviction.
  return eligible.length === 1 && camerasFromRow(rows[0]).length === 1
    ? previewKey(eligible[0])
    : undefined;
}

function camerasFromRow(row: CameraRow): readonly LiveCamera[] {
  return Array.isArray(row) ? row : [row as LiveCamera];
}

function zoneStatusLabel(cameras: readonly LiveCamera[]) {
  const offline = cameras.filter((camera) => camera.status === 'offline').length;
  return offline ? `${offline} OFFLINE` : `${cameras.length} ONLINE`;
}

function previewKey(camera: LiveCamera) {
  return `${camera.agentId ?? ''}:${camera.id}`;
}

function compareZones(left: LiveZone, right: LiveZone) {
  return (
    compareOptionalOrder(left.displayOrder, right.displayOrder) ||
    compareStableText(
      left.floorLabel ?? left.floorId ?? '',
      right.floorLabel ?? right.floorId ?? '',
    ) ||
    compareStableText(left.title, right.title) ||
    compareStableText(left.id, right.id)
  );
}

function compareCameras(left: LiveCamera, right: LiveCamera) {
  return (
    compareOptionalOrder(left.displayOrder, right.displayOrder) ||
    compareStableText(left.label, right.label) ||
    compareStableText(left.id, right.id)
  );
}

function compareOptionalOrder(left: number | undefined, right: number | undefined) {
  if (left === right) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  return left - right;
}

function compareStableText(left: string, right: string) {
  const normalizedLeft = left.trim().toLowerCase();
  const normalizedRight = right.trim().toLowerCase();
  return normalizedLeft < normalizedRight ? -1 : normalizedLeft > normalizedRight ? 1 : 0;
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  headerAction: {
    alignItems: 'center',
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  healthStrip: { backgroundColor: colors.success, height: 2, opacity: 0.4 },
  content: {
    gap: spacing.stackMd,
    padding: spacing.gutterMobile,
    paddingBottom: spacing.stackLg,
  },
  headerControls: { gap: spacing.stackMd, marginBottom: spacing.stackSm },
  searchField: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
  searchInput: {
    color: colors.textPrimary,
    flex: 1,
    fontFamily: typography.bodyMd.fontFamily,
    fontSize: typography.bodyMd.fontSize,
    lineHeight: typography.bodyMd.lineHeight,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackSm,
    paddingVertical: 0,
  },
  clearSearch: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
  },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackSm },
  chip: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    maxWidth: '48%',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackMd,
  },
  chipCompact: { maxWidth: '100%', width: '100%' },
  previewModes: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.stackSm,
  },
  previewMode: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: dimensions.minimumTouchTarget,
    minWidth: 92,
    paddingHorizontal: spacing.stackSm,
  },
  previewModeSelected: { backgroundColor: colors.primaryMuted, borderColor: colors.primary },
  previewModeLabel: { flexShrink: 1, minWidth: 0 },
  zoneHead: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: borders.hairline,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing.stackSm,
    paddingTop: spacing.stackSm,
  },
  zoneTitle: { flex: 1, minWidth: 0, paddingRight: spacing.sm },
  zoneHeadCompact: { alignItems: 'flex-start', flexDirection: 'column', gap: spacing.stackSm },
  zoneStatus: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: spacing.xs,
    maxWidth: '100%',
  },
  statusDot: { borderRadius: 4, height: 8, width: 8 },
  criticalDot: { backgroundColor: colors.critical },
  successDot: { backgroundColor: colors.success },
  cameraRow: { alignItems: 'flex-start', flexDirection: 'row', gap: GRID_GAP },
  cameraSpacer: { flexGrow: 0, flexShrink: 0, minWidth: 0 },
  emptyState: {
    alignItems: 'center',
    gap: spacing.stackSm,
    justifyContent: 'center',
    minHeight: 280,
    padding: spacing.stackLg,
  },
  tabs: {
    backgroundColor: colors.surfaceContainer,
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    height: 64,
  },
  tab: { alignItems: 'center', flex: 1, justifyContent: 'center' },
});
