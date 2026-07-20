import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { MaterialIcon, OperatorHeader } from '../components';
import { colors, dimensions } from '../theme';
import type { MobileLnprQueryIntent } from '../presenters/mobileLnprQueryIntent';

export type PlateDisposition = 'watchlist' | 'restricted' | 'logged';
export interface LnprVisit {
  readonly id: string;
  readonly plate: string;
  readonly disposition: PlateDisposition;
  readonly statusLabel: string;
  readonly cameraLabel: string;
  readonly matchLabel?: string;
  readonly vehicleLabel: string;
  readonly entryTime: string;
  readonly exitTime?: string;
  readonly imageUri?: string;
  readonly imageAccessibilityLabel?: string;
  readonly plateMasked?: boolean;
}
export interface LnprScreenProps {
  readonly embedded?: boolean;
  readonly scopeLabel: string;
  readonly totalDetectionsLabel: string;
  readonly visits: readonly LnprVisit[];
  readonly searchValue: string;
  readonly totalCount?: number;
  readonly resultState?:
    | 'loading'
    | 'refreshing'
    | 'ready'
    | 'partial'
    | 'empty'
    | 'unavailable'
    | 'offline'
    | 'denied'
    | 'error';
  readonly stateMessage?: string;
  readonly loadingMore?: boolean;
  readonly selectedDisposition?: 'all' | PlateDisposition;
  readonly order?: 'occurredAt_desc' | 'occurredAt_asc';
  readonly onRetry?: () => void;
  readonly onRefresh?: () => void;
  readonly onSearchChange?: (value: string) => void;
  readonly onDispositionChange?: (value: 'all' | PlateDisposition) => void;
  readonly onOrderChange?: (value: 'occurredAt_desc' | 'occurredAt_asc') => void;
  readonly filterIntent?: MobileLnprQueryIntent;
  readonly onFilterPress?: (intent: MobileLnprQueryIntent) => void;
  readonly onAnalyticsPress?: () => void;
  readonly onVisitPress?: (visit: LnprVisit) => void;
  readonly onPrimaryAction?: (visit: LnprVisit) => void;
  readonly onSecondaryAction?: (visit: LnprVisit) => void;
  readonly onLoadArchived?: () => void;
  readonly onLoadMore?: () => void;
  readonly onTabPress?: (tab: string) => void;
}
const colorMap: Readonly<Record<string, string>> = {
  'border-muted': colors.borderMuted,
  'on-primary-container': colors.onPrimaryContainer,
  'on-surface': colors.onSurface,
  'on-surface-variant': colors.onSurfaceVariant,
  'outline-variant': colors.outlineVariant,
  'surface-container': colors.surfaceContainer,
  'surface-container-high': colors.surfaceContainerHigh,
  'surface-container-highest': colors.surfaceContainerHighest,
  'surface-container-lowest': colors.surfaceContainerLowest,
  'text-primary': colors.textPrimary,
  'text-secondary': colors.textSecondary,
  critical: colors.critical,
  primary: colors.primary,
  warning: colors.warning,
};
const color = (n: string, _f?: string) => colorMap[n] ?? colors.transparent;
const tabs = ['Live', 'Alerts', 'Dashboard', 'LPR', 'Recordings'] as const;
const dispositions = [
  { key: 'all', label: 'All visits' },
  { key: 'watchlist', label: 'Watchlist' },
  { key: 'restricted', label: 'Restricted' },
  { key: 'logged', label: 'Logged' },
] as const;

export function LnprScreen(props: LnprScreenProps) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 350 || fontScale >= 1.5;
  const resultState = props.resultState ?? (props.visits.length > 0 ? 'ready' : 'empty');
  const selectedDisposition = props.selectedDisposition ?? 'all';
  const order = props.order ?? 'occurredAt_desc';
  const loadMore = props.onLoadMore ?? props.onLoadArchived;
  const authoritativeTotal = typeof props.totalCount === 'number' ? props.totalCount : undefined;
  const loadedLabel =
    authoritativeTotal === undefined
      ? props.totalDetectionsLabel
      : `${props.visits.length} of ${authoritativeTotal} results loaded`;
  const showsInlineState =
    props.visits.length > 0 &&
    ['refreshing', 'partial', 'unavailable', 'offline', 'error'].includes(resultState);
  const accent = (d: PlateDisposition) =>
    d === 'watchlist' ? styles.warning : d === 'restricted' ? styles.critical : styles.muted;
  return (
    <View style={styles.screen}>
      {!props.embedded ? <OperatorHeader title={props.scopeLabel} /> : null}
      <FlatList
        data={props.visits}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        refreshControl={
          props.onRefresh ? (
            <RefreshControl
              refreshing={resultState === 'refreshing'}
              onRefresh={props.onRefresh}
              tintColor={colors.primary}
            />
          ) : undefined
        }
        ListHeaderComponent={
          <>
            <Text style={styles.heading}>LNPR VISIT LIST</Text>
            <View style={[styles.summaryRow, compact && styles.stackColumn]}>
              <Text style={styles.summaryLabel}>TOTAL DETECTIONS</Text>
              <Text style={styles.summaryValue}>{loadedLabel}</Text>
            </View>
            {props.onAnalyticsPress ? (
              <View accessibilityRole="tablist" style={styles.modeTabs}>
                <View
                  accessibilityRole="tab"
                  accessibilityState={{ selected: true }}
                  style={[styles.modeTab, styles.modeTabSelected]}
                >
                  <Text style={styles.modeTabSelectedText}>VISITS</Text>
                </View>
                <Pressable
                  accessibilityLabel="Open LNPR analytics"
                  accessibilityRole="tab"
                  accessibilityState={{ selected: false }}
                  onPress={props.onAnalyticsPress}
                  testID="LNPR-ANALYTICS-OPEN"
                  style={styles.modeTab}
                >
                  <Text style={styles.modeTabText}>ANALYTICS</Text>
                </Pressable>
              </View>
            ) : null}
            {showsInlineState ? (
              <View
                accessibilityLiveRegion="polite"
                style={[
                  styles.inlineState,
                  resultState === 'error' || resultState === 'offline'
                    ? styles.inlineStateCritical
                    : undefined,
                ]}
              >
                {resultState === 'refreshing' ? (
                  <ActivityIndicator color={colors.primary} size="small" />
                ) : (
                  <MaterialIcon
                    name={
                      resultState === 'partial'
                        ? 'info'
                        : resultState === 'offline'
                          ? 'cloud-off'
                          : 'warning'
                    }
                    tone={resultState === 'error' ? 'critical' : 'textSecondary'}
                  />
                )}
                <View style={styles.flex}>
                  <Text style={styles.stateTitle}>
                    {resultState === 'refreshing'
                      ? 'Refreshing visits'
                      : resultState === 'partial'
                        ? 'Partial LNPR result'
                        : resultState === 'unavailable'
                          ? 'Current result unavailable'
                          : resultState === 'offline'
                            ? 'Showing loaded visits offline'
                            : 'Refresh failed'}
                  </Text>
                  <Text style={styles.stateMessage}>
                    {props.stateMessage ??
                      'Loaded rows remain visible while the current query recovers.'}
                  </Text>
                </View>
              </View>
            ) : null}
            <View style={[styles.searchRow, compact && styles.stackColumn]}>
              {props.onSearchChange ? (
                <View style={styles.searchWrap}>
                  <MaterialIcon name="search" tone="textSecondary" />
                  <TextInput
                    accessibilityLabel="Search LNPR visits"
                    autoCapitalize="characters"
                    placeholder="Search plates..."
                    placeholderTextColor={colors.textSecondary}
                    value={props.searchValue}
                    testID="LNPR-FILTER-SEARCH"
                    onChangeText={props.onSearchChange}
                    style={styles.search}
                  />
                </View>
              ) : null}
              {props.onFilterPress ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Filter plate visits"
                  onPress={() => props.onFilterPress?.(props.filterIntent ?? {})}
                  style={styles.filter}
                  testID="LNPR-FILTER-OPEN"
                >
                  <MaterialIcon name="filter-list" tone="textSecondary" />
                  <Text style={styles.text}>FILTER</Text>
                </Pressable>
              ) : null}
            </View>
            {!props.onFilterPress && props.onDispositionChange ? (
              <View accessibilityRole="radiogroup" style={styles.queryRow}>
                {dispositions.map((item) => (
                  <Pressable
                    accessibilityLabel={item.label}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selectedDisposition === item.key }}
                    key={item.key}
                    testID={`LNPR-FILTER-STATUS-${item.key.toUpperCase()}`}
                    onPress={() => props.onDispositionChange?.(item.key)}
                    style={[
                      styles.queryChip,
                      selectedDisposition === item.key ? styles.queryChipSelected : undefined,
                    ]}
                  >
                    <Text
                      style={[
                        styles.queryChipText,
                        selectedDisposition === item.key ? styles.queryChipTextSelected : undefined,
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {!props.onFilterPress && props.onOrderChange ? (
              <Pressable
                accessibilityLabel={
                  order === 'occurredAt_desc'
                    ? 'Sort oldest visits first'
                    : 'Sort latest visits first'
                }
                accessibilityRole="button"
                onPress={() =>
                  props.onOrderChange?.(
                    order === 'occurredAt_desc' ? 'occurredAt_asc' : 'occurredAt_desc',
                  )
                }
                style={styles.orderControl}
                testID="LNPR-FILTER-ORDER"
              >
                <MaterialIcon name="sort" tone="textSecondary" />
                <Text style={styles.text}>
                  {order === 'occurredAt_desc' ? 'LATEST FIRST' : 'OLDEST FIRST'}
                </Text>
              </Pressable>
            ) : null}
          </>
        }
        renderItem={({ item }) => (
          <View
            style={[
              styles.card,
              item.disposition === 'watchlist'
                ? styles.cardWarning
                : item.disposition === 'restricted'
                  ? styles.cardCritical
                  : styles.cardMuted,
            ]}
          >
            <View style={[styles.cardHead, compact && styles.stackColumn]}>
              <Text style={accent(item.disposition)}>{item.statusLabel.toUpperCase()}</Text>
              <Text style={styles.camera}>{item.cameraLabel}</Text>
            </View>
            <View style={[styles.plateRow, compact && styles.stackColumn]}>
              <Text style={styles.plate}>{item.plate}</Text>
              <Text style={accent(item.disposition)}>{item.matchLabel}</Text>
            </View>
            <View style={[styles.details, compact && styles.stackColumn]}>
              {item.imageUri ? (
                <Image
                  source={{ uri: item.imageUri }}
                  accessibilityLabel={
                    item.imageAccessibilityLabel ?? `${item.plate} protected vehicle capture`
                  }
                  style={[styles.image, compact && styles.imageCompact]}
                />
              ) : null}
              <View style={styles.flex}>
                <Text style={styles.caption}>METADATA</Text>
                <Text style={styles.title}>{item.vehicleLabel}</Text>
                <Text style={styles.caption}>ENTRY</Text>
                <Text style={styles.time}>{item.entryTime}</Text>
                <Text style={styles.caption}>EXIT</Text>
                <Text style={styles.time}>{item.exitTime ?? 'Not recorded'}</Text>
              </View>
            </View>
            {props.onVisitPress ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open plate visit ${item.plate}`}
                onPress={() => props.onVisitPress?.(item)}
                style={styles.openDetails}
              >
                <Text style={styles.text}>OPEN VISIT DETAILS</Text>
              </Pressable>
            ) : null}
            {item.disposition !== 'logged' && (props.onPrimaryAction || props.onSecondaryAction) ? (
              <View style={[styles.actions, compact && styles.stackColumn]}>
                {item.disposition === 'restricted' && props.onSecondaryAction ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`View ${item.plate} timeline`}
                    onPress={() => props.onSecondaryAction?.(item)}
                    style={styles.secondary}
                  >
                    <Text style={styles.text}>VIEW TIMELINE</Text>
                  </Pressable>
                ) : null}
                {props.onPrimaryAction ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open details for ${item.plate}`}
                    onPress={() => props.onPrimaryAction?.(item)}
                    style={[
                      styles.primaryAction,
                      item.disposition === 'watchlist' && styles.outlineWarning,
                    ]}
                  >
                    <Text
                      style={item.disposition === 'watchlist' ? styles.warning : styles.actionDark}
                    >
                      OPEN DETAILS
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        )}
        ListEmptyComponent={
          <View accessibilityLiveRegion="polite" style={styles.statePanel}>
            {resultState === 'loading' ? <ActivityIndicator color={colors.primary} /> : null}
            <Text style={styles.stateTitle}>
              {resultState === 'loading'
                ? 'Loading LNPR visits'
                : resultState === 'refreshing'
                  ? 'Refreshing LNPR visits'
                  : resultState === 'denied'
                    ? 'Access restricted'
                    : resultState === 'offline'
                      ? 'Connection lost'
                      : resultState === 'unavailable'
                        ? 'LNPR result unavailable'
                        : resultState === 'error'
                          ? 'Unable to load visits'
                          : 'No matching visits'}
            </Text>
            <Text style={styles.stateMessage}>
              {props.stateMessage ??
                (resultState === 'denied'
                  ? 'Your current role cannot view LNPR activity in this scope.'
                  : resultState === 'offline'
                    ? 'Reconnect to refresh protected LNPR activity.'
                    : resultState === 'unavailable'
                      ? 'The current LNPR query did not return an authorized result.'
                      : resultState === 'error'
                        ? 'The LNPR result could not be loaded.'
                        : resultState === 'loading' || resultState === 'refreshing'
                          ? 'Fetching the current authorized vehicle result.'
                          : 'No LNPR visits match the current query.')}
            </Text>
            {resultState !== 'loading' && props.onRetry ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry LNPR visits"
                onPress={props.onRetry}
                style={styles.retry}
              >
                <Text style={styles.text}>RETRY</Text>
              </Pressable>
            ) : null}
          </View>
        }
        ListFooterComponent={
          props.loadingMore ? (
            <View accessibilityLiveRegion="polite" style={styles.loadingMore}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.muted}>LOADING MORE VISITS</Text>
            </View>
          ) : loadMore ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Load more visits"
              onPress={loadMore}
              style={styles.archive}
            >
              <Text style={styles.muted}>LOAD MORE VISITS</Text>
            </Pressable>
          ) : null
        }
      />
      {!props.embedded ? (
        <View style={styles.tabs}>
          {tabs.map((tab) => (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === 'LPR' }}
              accessibilityLabel={`${tab} tab`}
              key={tab}
              onPress={() => props.onTabPress?.(tab)}
              style={styles.tab}
            >
              <Text style={[styles.tabText, tab === 'LPR' && styles.primary]}>{tab}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surfaceContainerLowest },
  header: {
    height: 58,
    paddingHorizontal: 16,
    backgroundColor: colors.surfaceContainer,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
  },
  scope: { color: colors.textPrimary, fontWeight: '700' },
  tools: { color: colors.textPrimary, fontSize: 18 },
  content: { padding: 16, paddingBottom: 88, gap: 16 },
  heading: { color: colors.textPrimary, fontSize: 22, fontWeight: '800' },
  muted: { color: colors.textSecondary, fontFamily: 'monospace' },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  summaryLabel: {
    color: colors.textSecondary,
    fontFamily: 'monospace',
    fontSize: 10,
    letterSpacing: 1,
  },
  summaryValue: {
    color: colors.textPrimary,
    fontFamily: 'monospace',
    fontSize: 12,
    flexShrink: 1,
    textAlign: 'right',
  },
  modeTabs: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderWidth: 1,
    flexDirection: 'row',
    padding: 4,
  },
  modeTab: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    minHeight: 40,
    paddingHorizontal: 8,
  },
  modeTabSelected: { backgroundColor: colors.primary },
  modeTabText: {
    color: colors.textSecondary,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '700',
  },
  modeTabSelectedText: {
    color: colors.onPrimaryContainer,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '800',
  },
  searchRow: { flexDirection: 'row', gap: 8 },
  stackColumn: { alignItems: 'stretch', flexDirection: 'column' },
  inlineState: {
    alignItems: 'flex-start',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderLeftColor: colors.primary,
    borderLeftWidth: 4,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 12,
  },
  inlineStateCritical: { borderLeftColor: colors.critical },
  stateTitle: { color: colors.textPrimary, fontSize: 15, fontWeight: '700' },
  stateMessage: { color: colors.textSecondary, flexShrink: 1, lineHeight: 20 },
  searchWrap: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    minHeight: 48,
    paddingLeft: 12,
  },
  search: {
    flex: 1,
    minHeight: 48,
    color: colors.textPrimary,
    paddingHorizontal: 10,
  },
  filter: {
    height: 48,
    minWidth: 48,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainer,
  },
  text: { color: colors.textPrimary, fontFamily: 'monospace' },
  queryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  queryChip: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: 4,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: 12,
  },
  queryChipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  queryChipText: { color: colors.textSecondary, fontFamily: 'monospace', fontSize: 12 },
  queryChipTextSelected: { color: colors.onPrimaryContainer, fontWeight: '800' },
  orderControl: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderColor: colors.borderMuted,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: 12,
  },
  card: {
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderColor: colors.borderMuted,
    padding: 16,
    gap: 14,
  },
  cardWarning: { borderLeftColor: colors.warning },
  cardCritical: { borderLeftColor: colors.critical },
  cardMuted: { borderLeftColor: colors.borderMuted },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, minWidth: 0 },
  warning: { color: colors.warning, fontFamily: 'monospace', fontWeight: '700' },
  critical: { color: colors.critical, fontFamily: 'monospace', fontWeight: '700' },
  camera: {
    color: colors.textPrimary,
    fontFamily: 'monospace',
    backgroundColor: colors.surfaceContainer,
    padding: 5,
  },
  plateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minWidth: 0,
  },
  plate: {
    color: colors.textPrimary,
    fontFamily: 'monospace',
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: 2,
    flexShrink: 1,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  details: { flexDirection: 'row', gap: 16 },
  image: { width: 156, aspectRatio: 1.65, borderWidth: 1, borderColor: colors.borderMuted },
  imageCompact: { width: '100%' },
  flex: { flex: 1, minWidth: 0 },
  caption: { color: colors.textPrimary, fontSize: 9, fontFamily: 'monospace', marginTop: 4 },
  title: { color: colors.textPrimary, fontSize: 14, fontWeight: '700' },
  time: { color: colors.textPrimary, fontFamily: 'monospace', fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 8 },
  secondary: {
    flex: 1,
    minHeight: 48,
    padding: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderMuted,
  },
  primaryAction: {
    flex: 1,
    minHeight: 48,
    padding: 12,
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
  },
  outlineWarning: {
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.borderMuted,
  },
  actionDark: { color: colors.textPrimary, fontFamily: 'monospace', fontWeight: '800' },
  openDetails: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: 12,
  },
  statePanel: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderWidth: 1,
    gap: 12,
    padding: 24,
  },
  retry: {
    alignItems: 'center',
    borderColor: colors.primary,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: 120,
    paddingHorizontal: 16,
  },
  loadingMore: {
    alignItems: 'center',
    gap: 8,
    minHeight: 72,
    justifyContent: 'center',
  },
  archive: {
    paddingVertical: 34,
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
  },
  primary: { color: colors.primary, fontFamily: 'monospace', fontWeight: '700' },
  tabs: {
    height: 64,
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    backgroundColor: colors.surfaceContainer,
    borderTopWidth: 1,
    borderTopColor: colors.borderMuted,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabText: { color: colors.textPrimary, fontFamily: 'monospace', fontSize: 11 },
});
