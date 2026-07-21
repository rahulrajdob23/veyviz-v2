import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { MaterialIcon, OperatorHeader } from '../components';
import { colors, dimensions } from '../theme';

export type AlertSeverity = 'critical' | 'high' | 'medium';
export type AlertTimeRange = 'today' | '24h' | '7d' | '30d' | 'all';
export type AlertResultState = 'loading' | 'refreshing' | 'ready' | 'partial' | 'unavailable';
export interface AlertQueueItem {
  readonly id: string;
  readonly title: string;
  readonly location: string;
  readonly timestamp: string;
  readonly severity: AlertSeverity;
  readonly statusLabel: string;
  readonly secondaryLabel?: string;
  readonly imageUri?: string;
  readonly actionLabel: string;
}
export interface AlertSeverityCount {
  readonly severity: AlertSeverity;
  readonly label: string;
  readonly count?: number;
}
export interface AlertFilterOption {
  readonly key: string;
  readonly label: string;
  readonly count?: number;
}
export interface AlertsScreenProps {
  readonly embedded?: boolean;
  readonly scopeLabel: string;
  readonly counts: readonly AlertSeverityCount[];
  readonly totalCount?: number;
  readonly lastSyncLabel: string;
  readonly alerts: readonly AlertQueueItem[];
  readonly resultState: AlertResultState;
  readonly stateMessage?: string;
  readonly loadingMore?: boolean;
  readonly searchValue: string;
  readonly statusValue: string;
  readonly categoryValue: string;
  readonly categoryOptions: readonly AlertFilterOption[];
  readonly timeRange: AlertTimeRange;
  readonly order: 'occurredAt_desc' | 'occurredAt_asc';
  readonly selectedSeverity?: AlertSeverity;
  readonly onSearchChange: (value: string) => void;
  readonly onStatusChange: (value: string) => void;
  readonly onCategoryChange: (value: string) => void;
  readonly onTimeRangeChange: (value: AlertTimeRange) => void;
  readonly onOrderChange: (value: 'occurredAt_desc' | 'occurredAt_asc') => void;
  readonly onRefresh: () => void;
  readonly onSeverityPress?: (severity: AlertSeverity) => void;
  readonly onAlertPress?: (alert: AlertQueueItem) => void;
  readonly onAlertAction?: (alert: AlertQueueItem) => void;
  readonly onLoadMore?: () => void;
  readonly onTabPress?: (tab: string) => void;
}
const colorMap: Readonly<Record<string, string>> = {
  'border-muted': colors.borderMuted,
  'on-primary-container': colors.onPrimaryContainer,
  'on-surface': colors.onSurface,
  'on-surface-variant': colors.onSurfaceVariant,
  'outline-variant': colors.outlineVariant,
  'primary-container': colors.primaryContainer,
  'surface-container': colors.surfaceContainer,
  'surface-container-lowest': colors.surfaceContainerLowest,
  'surface-dim': colors.surfaceDim,
  'text-primary': colors.textPrimary,
  'text-secondary': colors.textSecondary,
  critical: colors.critical,
  primary: colors.primary,
  success: colors.success,
  warning: colors.warning,
};
const color = (n: string, _f?: string) => colorMap[n] ?? colors.transparent;
const tabs = ['Live', 'Alerts', 'Dashboard', 'LNPR', 'Recordings'] as const;
export function AlertsScreen(props: AlertsScreenProps) {
  const { width, fontScale } = useWindowDimensions();
  // Filtering controls, including Search alerts and All statuses, are owned by the shared B04 filter sheet.
  const compact = width < 320 || fontScale >= 1.5;
  const tone = (s: AlertSeverity) =>
    s === 'critical' ? styles.critical : s === 'high' ? styles.warning : styles.primary;
  const busy = props.resultState === 'loading' || props.resultState === 'refreshing';
  const totalLabel =
    props.totalCount === undefined
      ? props.alerts.length + ' results loaded; complete total unavailable'
      : props.alerts.length + ' of ' + props.totalCount + ' results loaded';
  return (
    <View style={styles.screen}>
      {!props.embedded ? (
        <OperatorHeader
          title={props.scopeLabel}
          leading={<MaterialIcon name="shield" size={21} tone="primary" />}
          actions={
            <>
              <HeaderAction
                accessibilityLabel="Open analytics"
                icon="bar-chart"
                onPress={() => props.onTabPress?.('Analytics')}
              />
              <HeaderAction
                accessibilityLabel="Alert search is available in filters"
                icon="search"
              />
              <HeaderAction
                accessibilityLabel="Alert filters are available from the shared filter control"
                icon="filter-list"
              />
            </>
          }
        />
      ) : null}
      <FlatList
        accessibilityLabel="Authorized alert results"
        data={props.alerts}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            accessibilityLabel="Refresh alerts"
            onRefresh={props.onRefresh}
            refreshing={props.resultState === 'refreshing'}
            tintColor={colors.primary}
          />
        }
        ListEmptyComponent={
          <View accessibilityLiveRegion="polite" style={styles.emptyState}>
            {busy ? <ActivityIndicator color={colors.primary} size="large" /> : null}
            <Text style={styles.emptyTitle}>
              {busy
                ? 'Loading alert results'
                : props.resultState === 'unavailable'
                  ? 'Alerts unavailable'
                  : 'No matching alerts'}
            </Text>
            {!busy ? (
              <Text style={styles.emptyBody}>
                {props.stateMessage ??
                  'Try a different status, severity, category, time range, or search.'}
              </Text>
            ) : null}
          </View>
        }
        ListHeaderComponent={
          <>
            <View style={[styles.counts, compact && styles.stackColumn]}>
              {props.counts.map((item) =>
                props.onSeverityPress ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Filter ${item.label} alerts`}
                    key={item.severity}
                    accessibilityState={{ selected: props.selectedSeverity === item.severity }}
                    onPress={() => props.onSeverityPress?.(item.severity)}
                    style={[
                      styles.countCard,
                      props.selectedSeverity === item.severity && styles.countCardSelected,
                    ]}
                  >
                    <Text style={styles.muted}>{item.label}</Text>
                    <Text style={[styles.count, tone(item.severity)]}>{item.count ?? '—'}</Text>
                  </Pressable>
                ) : (
                  <View key={item.severity} style={styles.countCard}>
                    <Text style={styles.muted}>{item.label}</Text>
                    <Text style={[styles.count, tone(item.severity)]}>{item.count ?? '—'}</Text>
                  </View>
                ),
              )}
            </View>
            <View style={styles.queueHead}>
              <View style={styles.resultHeading}>
                <Text style={styles.queue}>ALERT RESULTS</Text>
                <Text accessibilityLiveRegion="polite" style={styles.resultCount}>
                  {totalLabel}
                </Text>
              </View>
              <Pressable
                accessibilityLabel={
                  props.order === 'occurredAt_desc'
                    ? 'Sort oldest alerts first'
                    : 'Sort newest alerts first'
                }
                accessibilityRole="button"
                onPress={() =>
                  props.onOrderChange(
                    props.order === 'occurredAt_desc' ? 'occurredAt_asc' : 'occurredAt_desc',
                  )
                }
                style={styles.sortButton}
              >
                <MaterialIcon name="sort" size={18} tone="primary" />
                <Text style={styles.primary}>
                  {props.order === 'occurredAt_desc' ? 'NEWEST' : 'OLDEST'}
                </Text>
              </Pressable>
              <Text numberOfLines={1} style={styles.sync}>
                LAST SYNC: {props.lastSyncLabel}
              </Text>
            </View>
            {props.resultState === 'partial' && props.stateMessage ? (
              <Text accessibilityLiveRegion="polite" style={styles.partialText}>
                {props.stateMessage}
              </Text>
            ) : null}
          </>
        }
        renderItem={({ item }) => (
          <View
            style={[
              styles.card,
              {
                borderLeftColor:
                  item.severity === 'critical'
                    ? colors.critical
                    : item.severity === 'high'
                      ? colors.warning
                      : colors.primaryContainer,
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.title}, ${item.severity} severity, ${item.statusLabel}, at ${item.location}`}
              onPress={() => props.onAlertPress?.(item)}
              style={({ pressed }) => pressed && styles.pressed}
            >
              <View style={[styles.cardBody, compact && styles.stackColumn]}>
                {item.imageUri ? (
                  <Image
                    source={{ uri: item.imageUri }}
                    accessibilityLabel={`${item.title} alert still`}
                    style={[styles.image, compact && styles.imageCompact]}
                  />
                ) : (
                  <View
                    accessibilityLabel={`${item.title} has no still evidence`}
                    style={[styles.image, styles.imageEmpty, compact && styles.imageCompact]}
                  >
                    <MaterialIcon name="image-not-supported" size={28} tone="textSecondary" />
                    <Text style={styles.imageEmptyText}>NO STILL</Text>
                  </View>
                )}
                <View style={styles.flex}>
                  <View style={[styles.titleRow, compact && styles.stackColumn]}>
                    <Text style={styles.title}>{item.title}</Text>
                    <Text style={tone(item.severity)}>{item.statusLabel}</Text>
                  </View>
                  <Text style={styles.muted}>{item.location}</Text>
                  <View style={[styles.meta, compact && styles.wrapRow]}>
                    <View>
                      <Text style={styles.caption}>TIMESTAMP</Text>
                      <Text style={styles.text}>{item.timestamp}</Text>
                    </View>
                    {item.secondaryLabel ? (
                      <View>
                        <Text style={styles.caption}>STATUS</Text>
                        <Text style={tone(item.severity)}>{item.secondaryLabel}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            </Pressable>
            {props.onAlertAction && item.actionLabel !== 'Acknowledged' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${item.actionLabel} for ${item.title}`}
                onPress={() => props.onAlertAction?.(item)}
                style={[styles.action, item.severity === 'critical' && styles.actionPrimary]}
              >
                <Text style={item.severity === 'critical' ? styles.actionDark : styles.primary}>
                  {item.actionLabel.toUpperCase()}
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}
        ListFooterComponent={
          props.loadingMore ? (
            <View accessibilityLiveRegion="polite" style={styles.loadMore}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.primary}>LOADING MORE ALERTS</Text>
            </View>
          ) : props.onLoadMore ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Load more alerts"
              onPress={props.onLoadMore}
              style={styles.loadMore}
            >
              <MaterialIcon name="expand-more" size={20} tone="primary" />
              <Text style={styles.primary}>LOAD MORE ALERTS</Text>
            </Pressable>
          ) : null
        }
      />
      {!props.embedded ? (
        <View style={styles.tabs}>
          {tabs.map((tab) => (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === 'Alerts' }}
              accessibilityLabel={`${tab} tab`}
              key={tab}
              onPress={() => props.onTabPress?.(tab)}
              style={styles.tab}
            >
              <Text style={[styles.tabText, tab === 'Alerts' && styles.primary]}>{tab}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
function HeaderAction(props: {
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
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surfaceContainerLowest },
  headerAction: {
    alignItems: 'center',
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    opacity: 0.9,
    width: dimensions.minimumTouchTarget,
  },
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
  content: { padding: 16, paddingBottom: 88, gap: 10 },
  emptyState: { alignItems: 'center', gap: 10, minHeight: 280, justifyContent: 'center' },
  emptyTitle: { color: colors.textPrimary, fontSize: 18, fontWeight: '700' },
  emptyBody: { color: colors.textSecondary, fontSize: 13, lineHeight: 20, textAlign: 'center' },
  searchBox: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: 12,
  },
  searchInput: {
    color: colors.textPrimary,
    flex: 1,
    fontSize: 15,
    minHeight: dimensions.minimumTouchTarget,
  },
  counts: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  stackColumn: { alignItems: 'stretch', flexDirection: 'column' },
  wrapRow: { flexWrap: 'wrap' },
  countCard: {
    flex: 1,
    minHeight: dimensions.minimumTouchTarget,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainer,
    padding: 12,
  },
  countCardSelected: { borderColor: colors.primary, borderWidth: 2 },
  count: { fontSize: 25, fontWeight: '700' },
  muted: { color: colors.textSecondary, fontFamily: 'monospace', fontSize: 11 },
  critical: { color: colors.critical, fontFamily: 'monospace', fontWeight: '700' },
  warning: { color: colors.warning, fontFamily: 'monospace', fontWeight: '700' },
  primary: { color: colors.primary, fontFamily: 'monospace', fontWeight: '700' },
  filterGroup: { gap: 5 },
  filterLabel: {
    color: colors.textSecondary,
    fontFamily: 'monospace',
    fontSize: 10,
    textTransform: 'uppercase',
  },
  filterRow: { gap: 8, paddingRight: 16 },
  filterChip: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: 18,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: 14,
  },
  filterChipSelected: { backgroundColor: colors.primaryContainer, borderColor: colors.primary },
  filterChipText: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  filterChipTextSelected: { color: colors.onPrimaryContainer },
  queueHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
  },
  queue: { color: colors.textPrimary, fontFamily: 'monospace', fontSize: 12, flexShrink: 0 },
  resultHeading: { flexGrow: 1, flexShrink: 1, gap: 3, minWidth: 160 },
  resultCount: { color: colors.textSecondary, fontSize: 11, lineHeight: 17 },
  sortButton: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: 12,
  },
  partialText: { color: colors.warning, fontSize: 12, lineHeight: 18, paddingVertical: 8 },
  sync: { color: colors.textSecondary, fontFamily: 'monospace', fontSize: 10, flexShrink: 1 },
  card: {
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderColor: colors.borderMuted,
    padding: 16,
    gap: 14,
  },
  pressed: { opacity: 0.82 },
  cardBody: { flexDirection: 'row', gap: 14, minWidth: 0 },
  image: {
    width: 96,
    height: 96,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.borderMuted,
  },
  imageCompact: { aspectRatio: 16 / 9, height: undefined, width: '100%' },
  imageEmpty: { alignItems: 'center', gap: 4, justifyContent: 'center' },
  imageEmptyText: { color: colors.textSecondary, fontSize: 9, fontWeight: '700' },
  flex: { flex: 1, minWidth: 0 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, minWidth: 0 },
  title: { flex: 1, color: colors.textPrimary, fontSize: 17, fontWeight: '600' },
  meta: { flexDirection: 'row', gap: 20, marginTop: 12 },
  caption: { color: colors.textPrimary, fontSize: 9 },
  text: { color: colors.textPrimary, fontFamily: 'monospace', fontSize: 12 },
  action: {
    minHeight: dimensions.minimumTouchTarget,
    padding: 13,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.borderMuted,
  },
  loadMore: {
    minHeight: 48,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.borderMuted,
  },
  actionPrimary: { backgroundColor: colors.surfaceContainer, borderColor: colors.borderMuted },
  actionDark: { color: colors.textPrimary, fontWeight: '800' },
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
