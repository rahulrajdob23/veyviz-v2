import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import type { CanonicalCamera, CanonicalSite, CanonicalZone } from '@veyviz/mobile-runtime';
import { api } from '../../../app/runtime';
import { useMobileSession } from '../../providers/SessionProvider';
import { useSelectedScope } from '../../providers/ScopeProvider';
import {
  DEFAULT_LNPR_FILTERS,
  LNPR_PAGE_SIZE,
  activeLnprFilterCount,
  boundedPlateSearch,
  buildLnprLocationIndex,
  humanizeLnpr,
  lnprFailureMessage,
  lnprVisitDestination,
  presentLnprVisit,
  toOwnerLnprFilters,
  type LnprFilterState,
  type LnprVisitPresentation,
} from '../../features/lnpr/lnprPolicy';
import { StatusBadge, type OperationalTone } from '../OperationalPrimitives';
import { colors, dimensions, radii, spacing, typography } from '../theme';

type References = {
  site: CanonicalSite | undefined;
  cameras: CanonicalCamera[];
  zones: CanonicalZone[];
};

type State =
  | { status: 'loading'; rows: LnprVisitPresentation[]; page: number }
  | {
      status: 'ready';
      rows: LnprVisitPresentation[];
      page: number;
      hasMore: boolean;
      total?: number;
      rejected: number;
      references: References;
    }
  | { status: 'error'; rows: LnprVisitPresentation[]; page: number; message: string };

export function LnprListExperience() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 360 || fontScale >= 1.35;
  const [filters, setFilters] = React.useState<LnprFilterState>(DEFAULT_LNPR_FILTERS);
  const [draft, setDraft] = React.useState<LnprFilterState>(DEFAULT_LNPR_FILTERS);
  const [searchText, setSearchText] = React.useState('');
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [state, setState] = React.useState<State>({ status: 'loading', rows: [], page: 1 });
  const rowsRef = React.useRef<LnprVisitPresentation[]>([]);
  const requestSequence = React.useRef(0);

  const load = React.useCallback(
    async (page = 1, append = false) => {
      if (session.status !== 'authenticated' || !scope.siteId) {
        rowsRef.current = [];
        setState({
          status: 'error',
          rows: [],
          page: 1,
          message: 'Select an available site to view license plate activity.',
        });
        return;
      }
      const sequence = ++requestSequence.current;
      const previous = append ? rowsRef.current : [];
      setState({ status: 'loading', rows: previous, page });
      const [visitsResult, camerasResult, zonesResult] = await Promise.all([
        api.getLnprVisits(session.session, scope.siteId, page, toOwnerLnprFilters(filters)),
        api.getCameras(session.session, scope.siteId),
        api.listZones(session.session),
      ]);
      if (sequence !== requestSequence.current) return;
      if (!visitsResult.ok) {
        setState({
          status: 'error',
          rows: previous,
          page,
          message: lnprFailureMessage(visitsResult.error),
        });
        return;
      }
      const references: References = {
        site: scope.sites.find((site) => site.id === scope.siteId),
        cameras: camerasResult.ok ? camerasResult.data : [],
        zones: zonesResult.ok
          ? zonesResult.data.filter((zone) => !zone.siteId || zone.siteId === scope.siteId)
          : [],
      };
      const index = buildLnprLocationIndex(references);
      const accepted = visitsResult.data.flatMap((visit) => {
        const row = presentLnprVisit(visit, index);
        return row ? [row] : [];
      });
      const rows = distinctVisits([...previous, ...accepted]);
      rowsRef.current = rows;
      const total =
        typeof visitsResult.meta.total === 'number' && visitsResult.meta.total >= 0
          ? Math.floor(visitsResult.meta.total)
          : undefined;
      setState({
        status: 'ready',
        rows,
        page,
        hasMore:
          total === undefined ? visitsResult.data.length === LNPR_PAGE_SIZE : rows.length < total,
        total,
        rejected: visitsResult.data.length - accepted.length,
        references,
      });
    },
    [filters, scope.siteId, scope.sites, session],
  );

  React.useEffect(() => {
    rowsRef.current = [];
    void load();
    return () => {
      requestSequence.current += 1;
    };
  }, [load]);

  const references = state.status === 'ready' ? state.references : undefined;
  const activeCount = activeLnprFilterCount(filters);
  const selectedSite = scope.sites.find((site) => site.id === scope.siteId);
  const totalLabel =
    state.status === 'ready' && state.total !== undefined
      ? `${state.rows.length} of ${state.total} loaded`
      : `${state.rows.length} ${state.rows.length === 1 ? 'visit' : 'visits'}`;

  return (
    <View style={styles.screen}>
      <FlatList
        contentContainerStyle={styles.content}
        data={state.rows}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={state.status === 'loading' && state.rows.length > 0}
            onRefresh={() => void load(1)}
            tintColor={colors.primary}
          />
        }
        ListHeaderComponent={
          <View style={styles.headerContent}>
            <View style={styles.titleRow}>
              <View style={styles.titleCopy}>
                <Text style={styles.title}>LNPR VISIT LIST</Text>
                <Text style={styles.scope}>{humanName(selectedSite?.name) ?? 'Selected site'}</Text>
                <Text accessibilityLabel={`Visit results. ${totalLabel}`} style={styles.total}>
                  TOTAL DETECTIONS · {totalLabel.toUpperCase()}
                </Text>
              </View>
              <Pressable
                accessibilityLabel={`Filter plate visits${activeCount ? `, ${activeCount} active` : ''}`}
                accessibilityRole="button"
                onPress={() => {
                  setDraft(filters);
                  setFiltersOpen(true);
                }}
                style={styles.iconButton}
              >
                <MaterialIcons color={colors.onSurface} name="filter-list" size={22} />
                {activeCount ? <Text style={styles.filterBadge}>{activeCount}</Text> : null}
              </Pressable>
            </View>

            <View style={[styles.toolbar, compact && styles.toolbarCompact]}>
              <View style={styles.searchField}>
                <MaterialIcons color={colors.onSurfaceVariant} name="search" size={20} />
                <TextInput
                  accessibilityLabel="Search plate visits"
                  autoCapitalize="characters"
                  onChangeText={(value) => setSearchText(boundedPlateSearch(value))}
                  onSubmitEditing={() =>
                    setFilters((current) => ({ ...current, search: searchText.trim() }))
                  }
                  placeholder="Search plates…"
                  placeholderTextColor={colors.outline}
                  returnKeyType="search"
                  style={styles.searchInput}
                  value={searchText}
                />
              </View>
              <Pressable
                accessibilityLabel={
                  filters.order === 'occurredAt_desc'
                    ? 'Sort oldest visits first'
                    : 'Sort newest visits first'
                }
                accessibilityRole="button"
                onPress={() =>
                  setFilters((current) => ({
                    ...current,
                    order:
                      current.order === 'occurredAt_desc' ? 'occurredAt_asc' : 'occurredAt_desc',
                  }))
                }
                style={styles.sortButton}
              >
                <MaterialIcons color={colors.onSurfaceVariant} name="swap-vert" size={20} />
                <Text style={styles.sortText}>
                  {filters.order === 'occurredAt_desc' ? 'LATEST' : 'OLDEST'}
                </Text>
              </Pressable>
            </View>

            {state.status === 'error' && state.rows.length ? (
              <InlineState message={state.message} onRetry={() => void load(state.page, true)} />
            ) : null}
            {state.status === 'ready' && state.rejected ? (
              <InlineState message="Some protected visits could not be represented safely." />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          state.status === 'loading' ? (
            <StatePanel
              busy
              title="Loading plate visits"
              copy="Fetching authorized site activity."
            />
          ) : state.status === 'error' ? (
            <StatePanel
              title="Plate visits unavailable"
              copy={state.message}
              onRetry={() => void load()}
            />
          ) : (
            <StatePanel
              title="No matching visits"
              copy="Try changing the current search or filters."
            />
          )
        }
        ListFooterComponent={
          state.status === 'ready' && state.hasMore ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void load(state.page + 1, true)}
              style={styles.loadMore}
            >
              <Text style={styles.loadMoreText}>LOAD MORE VISITS</Text>
            </Pressable>
          ) : null
        }
        renderItem={({ item }) => (
          <VisitCard
            compact={compact}
            item={item}
            onPress={() => router.push(lnprVisitDestination(item.id))}
          />
        )}
      />

      <FilterSheet
        cameras={humanCameraOptions(references?.cameras ?? [])}
        draft={draft}
        onApply={() => {
          rowsRef.current = [];
          setFilters(draft);
          setFiltersOpen(false);
        }}
        onChange={setDraft}
        onClear={() => {
          rowsRef.current = [];
          setDraft(DEFAULT_LNPR_FILTERS);
          setFilters(DEFAULT_LNPR_FILTERS);
          setSearchText('');
          setFiltersOpen(false);
        }}
        onClose={() => setFiltersOpen(false)}
        visible={filtersOpen}
        zones={humanZoneOptions(references?.zones ?? [])}
      />
    </View>
  );
}

export function VisitCard({
  item,
  compact,
  onPress,
}: {
  item: LnprVisitPresentation;
  compact: boolean;
  onPress(): void;
}) {
  const tone = dispositionTone(item.disposition ?? item.status);
  return (
    <Pressable
      accessibilityLabel={`Open plate visit ${item.plate}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        tone === 'critical' ? styles.cardCritical : tone === 'warning' ? styles.cardWarning : null,
        pressed && styles.pressed,
      ]}
    >
      <View style={[styles.cardTop, compact && styles.stack]}>
        <View style={styles.plateColumn}>
          <StatusBadge
            label={humanizeLnpr(item.disposition ?? item.status, 'VISIT RECORDED').toUpperCase()}
            tone={tone}
          />
          <View style={[styles.plateBox, tone === 'critical' && styles.plateBoxCritical]}>
            <Text style={[styles.plate, !item.plateAvailable && styles.plateUnavailable]}>
              {item.plate}
            </Text>
          </View>
        </View>
        {item.location.cameraName ? (
          <View style={styles.cameraPill}>
            <MaterialIcons color={colors.onSurfaceVariant} name="videocam" size={14} />
            <Text numberOfLines={2} style={styles.cameraText}>
              {item.location.cameraName}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={[styles.metadataGrid, compact && styles.stack]}>
        <Metadata label="LOCATION" value={locationLabel(item)} />
        <Metadata label="DETECTED" value={formatTime(item.occurredAt)} />
        {item.direction ? (
          <Metadata label="DIRECTION" value={humanizeLnpr(item.direction)} />
        ) : null}
      </View>
      <View style={styles.openRow}>
        <Text style={styles.openText}>OPEN VISIT DETAILS</Text>
        <MaterialIcons color={colors.primary} name="chevron-right" size={20} />
      </View>
    </Pressable>
  );
}

function Metadata({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metadataItem}>
      <Text style={styles.metadataLabel}>{label}</Text>
      <Text style={styles.metadataValue}>{value}</Text>
    </View>
  );
}

function InlineState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.inlineState}>
      <MaterialIcons color={colors.warning} name="info-outline" size={20} />
      <Text style={styles.inlineText}>{message}</Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry}>
          <Text style={styles.inlineAction}>RETRY</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function StatePanel({
  busy,
  title,
  copy,
  onRetry,
}: {
  busy?: boolean;
  title: string;
  copy: string;
  onRetry?: () => void;
}) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.statePanel}>
      {busy ? <ActivityIndicator color={colors.primary} /> : null}
      <Text style={styles.stateTitle}>{title}</Text>
      <Text style={styles.stateCopy}>{copy}</Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retryButton}>
          <Text style={styles.retryText}>RETRY</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function FilterSheet(props: {
  visible: boolean;
  draft: LnprFilterState;
  cameras: { id: string; name: string }[];
  zones: { id: string; name: string }[];
  onChange(value: LnprFilterState): void;
  onClose(): void;
  onClear(): void;
  onApply(): void;
}) {
  return (
    <Modal animationType="slide" onRequestClose={props.onClose} transparent visible={props.visible}>
      <View style={styles.sheetBackdrop}>
        <Pressable
          accessibilityLabel="Close filters"
          accessibilityRole="button"
          onPress={props.onClose}
          style={styles.sheetDismiss}
        />
        <View style={styles.sheet}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>FILTER PLATE VISITS</Text>
            <Pressable
              accessibilityLabel="Close filters"
              accessibilityRole="button"
              onPress={props.onClose}
              style={styles.sheetClose}
            >
              <MaterialIcons color={colors.onSurfaceVariant} name="close" size={24} />
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={styles.sheetContent}
            showsVerticalScrollIndicator={false}
          >
            <FilterGroup label="DISPOSITION">
              {['unreviewed', 'escalated', 'resolved'].map((value) => (
                <Choice
                  key={value}
                  label={humanizeLnpr(value)}
                  selected={props.draft.disposition === value}
                  onPress={() =>
                    props.onChange({
                      ...props.draft,
                      disposition: props.draft.disposition === value ? undefined : value,
                    })
                  }
                />
              ))}
            </FilterGroup>
            <FilterGroup label="TIME">
              {(['24h', '7d', '30d', 'all'] as const).map((value) => (
                <Choice
                  key={value}
                  label={value === 'all' ? 'All available' : value.toUpperCase()}
                  selected={props.draft.period === value}
                  onPress={() => props.onChange({ ...props.draft, period: value })}
                />
              ))}
            </FilterGroup>
            {props.cameras.length ? (
              <FilterGroup label="CAMERA">
                {props.cameras.map((camera) => (
                  <Choice
                    key={camera.id}
                    label={camera.name}
                    selected={props.draft.cameraResourceId === camera.id}
                    onPress={() =>
                      props.onChange({
                        ...props.draft,
                        cameraResourceId:
                          props.draft.cameraResourceId === camera.id ? undefined : camera.id,
                      })
                    }
                  />
                ))}
              </FilterGroup>
            ) : null}
            {props.zones.length ? (
              <FilterGroup label="ZONE">
                {props.zones.map((zone) => (
                  <Choice
                    key={zone.id}
                    label={zone.name}
                    selected={props.draft.zoneId === zone.id}
                    onPress={() =>
                      props.onChange({
                        ...props.draft,
                        zoneId: props.draft.zoneId === zone.id ? undefined : zone.id,
                      })
                    }
                  />
                ))}
              </FilterGroup>
            ) : null}
          </ScrollView>
          <View style={styles.sheetActions}>
            <Pressable
              accessibilityRole="button"
              onPress={props.onClear}
              style={styles.clearButton}
            >
              <Text style={styles.clearText}>CLEAR</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={props.onApply}
              style={styles.applyButton}
            >
              <Text style={styles.applyText}>APPLY FILTERS</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.filterGroup}>
      <Text style={styles.filterLabel}>{label}</Text>
      <View style={styles.choiceRow}>{children}</View>
    </View>
  );
}

function Choice({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[styles.choice, selected && styles.choiceSelected]}
    >
      <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{label}</Text>
    </Pressable>
  );
}

/**
 * Red is reserved for watchlist hits and active threats, amber for anything
 * pending review, blue for an ordinary verified visit. A standard visit must
 * never read as a hit.
 */
function dispositionTone(value?: string): OperationalTone {
  const normalized = value?.toLowerCase() ?? '';
  if (normalized.includes('restricted') || normalized.includes('denied')) return 'critical';
  if (normalized.includes('watch') || normalized.includes('escalat')) return 'warning';
  return 'info';
}

function distinctVisits(rows: LnprVisitPresentation[]) {
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

function humanCameraOptions(cameras: CanonicalCamera[]) {
  return cameras.flatMap((camera) => {
    const p0 = asRecord(camera.mobileP0);
    const identity = asRecord(p0?.identity);
    const location = asRecord(p0?.location);
    const id = text(identity?.resourceId) ?? text(camera.id);
    const name = humanName(location?.cameraName) ?? humanName(camera.name);
    return id && name && name !== id && name !== camera.cameraId ? [{ id, name }] : [];
  });
}

function humanZoneOptions(zones: CanonicalZone[]) {
  return zones.flatMap((zone) => {
    const name = humanName(zone.name);
    return name && name !== zone.id ? [{ id: zone.id, name }] : [];
  });
}

function locationLabel(item: LnprVisitPresentation) {
  return (
    [
      item.location.cameraName,
      item.location.zoneName,
      item.location.floorName,
      item.location.siteName,
    ]
      .filter(Boolean)
      .join(' · ') || 'Location unavailable'
  );
}

function formatTime(value?: string) {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function humanName(value: unknown) {
  const label = text(value);
  return label && !label.includes('://') ? label : undefined;
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  content: { gap: spacing.md, padding: spacing.md, paddingBottom: 96 },
  headerContent: { gap: spacing.md },
  titleRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
  },
  titleCopy: { flex: 1 },
  title: { ...typography.headline, color: colors.onSurface, fontSize: 22, letterSpacing: 0.7 },
  scope: { ...typography.body, color: colors.onSurfaceVariant, marginTop: 2 },
  total: { ...typography.label, color: colors.onSurfaceVariant, marginTop: spacing.xs },
  iconButton: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  filterBadge: { ...typography.label, color: colors.primary, marginLeft: 4 },
  toolbar: { flexDirection: 'row', gap: spacing.sm },
  toolbarCompact: { flexDirection: 'column' },
  searchField: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  searchInput: {
    ...typography.body,
    color: colors.onSurface,
    flex: 1,
    minHeight: dimensions.minimumTouchTarget,
    paddingVertical: 0,
  },
  sortButton: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  sortText: { ...typography.label, color: colors.onSurfaceVariant },
  inlineState: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.warning,
    borderLeftWidth: 3,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.sm,
  },
  inlineText: { ...typography.body, color: colors.onSurfaceVariant, flex: 1 },
  inlineAction: { ...typography.label, color: colors.primary },
  card: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderLeftColor: colors.primaryContainer,
    borderLeftWidth: 4,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.md,
    padding: spacing.md,
  },
  cardWarning: { borderLeftColor: colors.warning },
  cardCritical: { borderLeftColor: colors.critical },
  pressed: { opacity: 0.78 },
  cardTop: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
  },
  stack: { flexDirection: 'column' },
  plateColumn: { alignItems: 'flex-start', flex: 1, gap: spacing.xs },
  plateBox: {
    alignSelf: 'flex-start',
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  plateBoxCritical: { borderColor: colors.critical },
  /**
   * Plates are operational metadata: monospaced so characters align vertically
   * when an operator scans a column of them. The theme's mono face is the
   * platform's own, because no font file is bundled.
   */
  plate: {
    color: colors.onSurface,
    fontFamily: typography.metadata.fontFamily,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: 1.6,
    lineHeight: 30,
  },
  plateUnavailable: {
    ...typography.body,
    color: colors.outline,
    fontStyle: 'italic',
    letterSpacing: 0,
  },
  cameraPill: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderColor: colors.outlineVariant,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    maxWidth: 150,
    paddingHorizontal: spacing.xs,
    paddingVertical: 5,
  },
  cameraText: { ...typography.label, color: colors.onSurfaceVariant, flexShrink: 1, fontSize: 10 },
  metadataGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  metadataItem: { flexGrow: 1, minWidth: 110 },
  metadataLabel: { ...typography.label, color: colors.outline, fontSize: 10 },
  metadataValue: { ...typography.body, color: colors.onSurface, marginTop: 2 },
  openRow: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
  },
  openText: { ...typography.label, color: colors.primary },
  statePanel: {
    alignItems: 'center',
    gap: spacing.sm,
    justifyContent: 'center',
    minHeight: 220,
    padding: spacing.lg,
  },
  stateTitle: { ...typography.title, color: colors.onSurface, textAlign: 'center' },
  stateCopy: { ...typography.body, color: colors.onSurfaceVariant, textAlign: 'center' },
  retryButton: {
    borderColor: colors.primary,
    borderRadius: radii.lg,
    borderWidth: 1,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
  },
  retryText: { ...typography.label, color: colors.primary },
  loadMore: { alignItems: 'center', minHeight: dimensions.minimumTouchTarget, padding: spacing.md },
  loadMoreText: { ...typography.label, color: colors.primary },
  sheetBackdrop: { backgroundColor: colors.scrimStrong, flex: 1, justifyContent: 'flex-end' },
  sheetDismiss: { flex: 1 },
  sheet: {
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.outlineVariant,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    maxHeight: '82%',
    paddingBottom: spacing.md,
  },
  sheetHandle: {
    alignSelf: 'center',
    backgroundColor: colors.outline,
    borderRadius: radii.circle,
    height: 4,
    marginTop: spacing.sm,
    width: 42,
  },
  sheetHeader: {
    alignItems: 'center',
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: spacing.md,
  },
  sheetTitle: { ...typography.title, color: colors.onSurface, fontSize: 18 },
  sheetClose: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
  },
  sheetContent: { gap: spacing.lg, padding: spacing.md },
  filterGroup: { gap: spacing.sm },
  filterLabel: { ...typography.label, color: colors.onSurfaceVariant },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  choice: {
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    minHeight: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  choiceSelected: { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.primary },
  choiceText: { ...typography.body, color: colors.onSurfaceVariant },
  choiceTextSelected: { color: colors.primary, fontWeight: '700' },
  sheetActions: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.md,
  },
  clearButton: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: dimensions.largeActionHeight,
  },
  clearText: { ...typography.label, color: colors.onSurfaceVariant },
  applyButton: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.lg,
    flex: 2,
    justifyContent: 'center',
    minHeight: dimensions.largeActionHeight,
  },
  applyText: { ...typography.label, color: colors.onPrimaryContainer, fontWeight: '700' },
});
