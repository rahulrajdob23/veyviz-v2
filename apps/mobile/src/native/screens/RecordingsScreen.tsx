import React from 'react';
import {
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { MaterialIcon, OperatorHeader } from '../components';
import { colors } from '../theme';

export type RecordingStatus = 'live' | 'motion' | 'offline';
export interface RecordingCamera {
  readonly id: string;
  readonly cameraLabel: string;
  readonly locationLabel: string;
  readonly status: RecordingStatus;
  readonly timestampLabel: string;
  readonly detailLabel: string;
  readonly imageUri?: string;
}
export interface RecordingsScreenProps {
  readonly embedded?: boolean;
  readonly scopeLabel: string;
  readonly searchValue: string;
  readonly selectedFilter: string;
  readonly filters: readonly string[];
  readonly breadcrumb: readonly string[];
  readonly recordings: readonly RecordingCamera[];
  readonly emptyMessage?: string;
  readonly connectionErrorMessage?: string;
  readonly expiredRecordingId?: string;
  readonly accessRestrictedMessage?: string;
  readonly onSearchChange?: (value: string) => void;
  readonly onFilterPress?: (filter: string) => void;
  readonly onScopePress?: () => void;
  readonly onRecordingPress?: (recording: RecordingCamera) => void;
  readonly onLoadMore?: () => void;
  readonly onClearFilters?: () => void;
  readonly onRetry?: () => void;
  readonly onRequestAccess?: () => void;
  readonly onTabPress?: (tab: string) => void;
}

const tabs = ['Live', 'Alerts', 'Dashboard', 'LNPR', 'Recordings'] as const;

function statusColor(status: RecordingStatus) {
  return status === 'live'
    ? colors.success
    : status === 'motion'
      ? colors.warning
      : colors.critical;
}

function statusLabel(status: RecordingStatus) {
  return status === 'live' ? 'RECORDINGS' : status === 'motion' ? 'MOTION EVENT' : 'OFFLINE';
}

export function RecordingsScreen(props: RecordingsScreenProps) {
  const { width } = useWindowDimensions();
  const columns = width >= 768 ? 2 : 1;
  const phone = width < 768;

  const header = (
    <View style={styles.headerContent}>
      <View style={styles.searchField}>
        <MaterialIcon name="search" size={21} tone="textSecondary" />
        <TextInput
          accessibilityLabel="Search recordings"
          placeholder="Search recordings, cameras, or events..."
          placeholderTextColor={colors.textSecondary}
          value={props.searchValue}
          onChangeText={props.onSearchChange}
          style={styles.searchInput}
        />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filters}
        accessibilityRole="tablist"
      >
        {props.filters.map((filter) => {
          const selected = filter === props.selectedFilter;
          return (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={`Filter ${filter}`}
              key={filter}
              onPress={() => props.onFilterPress?.(filter)}
              style={({ pressed }) => [
                styles.filter,
                selected && styles.filterActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.filterText, selected && styles.filterTextActive]}>{filter}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {props.onScopePress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change recording scope"
          onPress={props.onScopePress}
          style={({ pressed }) => [styles.scope, pressed && styles.pressed]}
        >
          <View style={styles.scopeTextRow}>
            <MaterialIcon name="corporate-fare" size={20} tone="textSecondary" />
            <Text numberOfLines={2} style={styles.scopeText}>
              {props.breadcrumb.join('  /  ').toUpperCase()}
            </Text>
          </View>
          <MaterialIcon name="expand-more" size={22} tone="textSecondary" />
        </Pressable>
      ) : (
        <View accessibilityLabel="Recording scope" style={styles.scope}>
          <View style={styles.scopeTextRow}>
            <MaterialIcon name="corporate-fare" size={20} tone="textSecondary" />
            <Text numberOfLines={2} style={styles.scopeText}>
              {props.breadcrumb.join('  /  ').toUpperCase()}
            </Text>
          </View>
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.screen}>
      {!props.embedded ? <OperatorHeader title={props.scopeLabel} /> : null}
      <FlatList
        key={`recordings-${columns}`}
        data={props.recordings}
        numColumns={columns}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        columnWrapperStyle={columns > 1 ? styles.columns : undefined}
        ListHeaderComponent={header}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open recordings for ${item.cameraLabel}`}
            onPress={() => props.onRecordingPress?.(item)}
            style={({ pressed }) => [
              styles.card,
              { borderLeftColor: statusColor(item.status) },
              columns > 1 && styles.cardColumn,
              pressed && styles.pressed,
            ]}
          >
            <View style={phone ? styles.cardBodyPhone : undefined}>
              {item.imageUri ? (
                <Image
                  source={{ uri: item.imageUri }}
                  accessibilityLabel={`${item.cameraLabel} recording still`}
                  resizeMode="cover"
                  style={[styles.image, phone && styles.imagePhone]}
                />
              ) : (
                <View style={[styles.imageEmpty, phone && styles.imagePhone]}>
                  <MaterialIcon
                    name="videocam-off"
                    size={42}
                    tone={item.status === 'offline' ? 'critical' : 'textSecondary'}
                  />
                </View>
              )}
              <View style={styles.cardCopy}>
                <View style={styles.titleRow}>
                  <View style={styles.cameraName}>
                    <Text numberOfLines={1} style={styles.title}>
                      {item.cameraLabel}
                    </Text>
                    <View
                      style={[styles.statusDot, { backgroundColor: statusColor(item.status) }]}
                    />
                  </View>
                  <Text numberOfLines={1} style={styles.timestamp}>
                    {item.timestampLabel}
                  </Text>
                </View>
                <Text numberOfLines={2} style={styles.location}>
                  {item.locationLabel}
                </Text>
                <View style={styles.detail}>
                  <View style={styles.detailText}>
                    <Text style={[styles.status, { color: statusColor(item.status) }]}>
                      {statusLabel(item.status)}
                    </Text>
                    <Text numberOfLines={2} style={styles.detailLabel}>
                      {item.detailLabel}
                    </Text>
                  </View>
                  <MaterialIcon name="arrow-forward" size={22} tone="textSecondary" />
                </View>
              </View>
            </View>
          </Pressable>
        )}
        ListFooterComponent={
          <View style={columns > 1 ? styles.stateGrid : undefined}>
            {props.recordings.length === 0 && props.emptyMessage ? (
              <View style={styles.state}>
                <View style={styles.stateIcon}>
                  <MaterialIcon name="history" size={32} tone="textSecondary" />
                </View>
                <Text style={styles.stateTitle}>No recordings found</Text>
                <Text style={styles.stateBody}>{props.emptyMessage}</Text>
                {props.onClearFilters ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Clear recording filters"
                    onPress={props.onClearFilters}
                    style={({ pressed }) => [styles.stateAction, pressed && styles.pressed]}
                  >
                    <MaterialIcon name="filter-list-off" size={18} tone="textSecondary" />
                    <Text style={styles.stateActionText}>CLEAR FILTERS</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            {props.connectionErrorMessage ? (
              <View style={styles.state}>
                <View style={styles.stateIcon}>
                  <MaterialIcon name="wifi-off" size={32} tone="critical" />
                </View>
                <Text style={styles.stateTitle}>Connection lost</Text>
                <Text style={styles.stateBody}>{props.connectionErrorMessage}</Text>
                {props.onRetry ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Retry recording connection"
                    onPress={props.onRetry}
                    style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
                  >
                    <MaterialIcon name="refresh" size={18} tone="primary" />
                    <Text style={styles.retryText}>RETRY CONNECTION</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            {props.expiredRecordingId ? (
              <View style={styles.state}>
                <View style={styles.stateIcon}>
                  <MaterialIcon name="timer-off" size={32} tone="warning" />
                </View>
                <Text style={styles.stateTitle}>Recording expired</Text>
                <Text style={styles.stateBody}>
                  This recording has passed the retention policy and is no longer available.
                </Text>
                <Text style={styles.stateActionText}>{props.expiredRecordingId}</Text>
              </View>
            ) : null}
            {props.accessRestrictedMessage ? (
              <View style={styles.state}>
                <View style={styles.stateIcon}>
                  <MaterialIcon name="lock" size={32} tone="critical" />
                </View>
                <Text style={styles.stateTitle}>Access restricted</Text>
                <Text style={styles.stateBody}>{props.accessRestrictedMessage}</Text>
                <Pressable
                  accessibilityLabel={
                    props.onRequestAccess
                      ? 'Request recording access'
                      : 'Recording access request unavailable'
                  }
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !props.onRequestAccess }}
                  disabled={!props.onRequestAccess}
                  onPress={props.onRequestAccess}
                  style={({ pressed }) => [
                    styles.stateAction,
                    !props.onRequestAccess && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.stateActionText}>
                    {props.onRequestAccess ? 'REQUEST ACCESS' : 'REQUEST ACCESS (UNAVAILABLE)'}
                  </Text>
                </Pressable>
              </View>
            ) : null}
            {props.recordings.length > 0 && props.onLoadMore ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Load more recordings"
                onPress={props.onLoadMore}
                style={({ pressed }) => [styles.stateAction, pressed && styles.pressed]}
              >
                <MaterialIcon name="expand-more" size={18} tone="primary" />
                <Text style={styles.retryText}>LOAD MORE RECORDINGS</Text>
              </Pressable>
            ) : null}
          </View>
        }
      />
      {!props.embedded ? (
        <View style={styles.tabs}>
          {tabs.map((tab) => (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === 'Recordings' }}
              accessibilityLabel={`${tab} tab`}
              key={tab}
              onPress={() => props.onTabPress?.(tab)}
              style={styles.tab}
            >
              <Text style={[styles.tabText, tab === 'Recordings' && styles.filterTextActive]}>
                {tab}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surfaceContainerLowest, minWidth: 0 },
  content: { padding: 16, paddingBottom: 88, gap: 14 },
  headerContent: { gap: 10, marginBottom: 4 },
  searchField: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainerLowest,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    height: 46,
    paddingVertical: 0,
    color: colors.textPrimary,
    fontSize: 14,
  },
  filters: { gap: 8, paddingBottom: 2 },
  filter: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainerLowest,
  },
  filterActive: { backgroundColor: colors.secondaryContainer },
  filterText: {
    color: colors.textSecondary,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '500',
  },
  filterTextActive: { color: colors.primary, fontWeight: '700' },
  scope: {
    minHeight: 54,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainer,
  },
  scopeTextRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9 },
  scopeText: {
    flex: 1,
    minWidth: 0,
    color: colors.textPrimary,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
  },
  columns: { gap: 14 },
  card: {
    flex: 1,
    minWidth: 0,
    padding: 14,
    marginBottom: 14,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderColor: colors.borderMuted,
    gap: 8,
  },
  cardColumn: { maxWidth: '50%' },
  cardBodyPhone: { flexDirection: 'row', gap: 12, minWidth: 0 },
  cardCopy: { flex: 1, gap: 8, minWidth: 0 },
  image: { width: '100%', aspectRatio: 16 / 9, borderWidth: 1, borderColor: colors.borderMuted },
  imagePhone: { aspectRatio: 16 / 9, width: 128 },
  imageEmpty: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainerLowest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  cameraName: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 7 },
  title: {
    flexShrink: 1,
    color: colors.textPrimary,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '600',
  },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  timestamp: {
    maxWidth: '40%',
    color: colors.textSecondary,
    fontFamily: 'monospace',
    fontSize: 10,
  },
  location: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  detail: {
    marginTop: 6,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.borderMuted,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  detailText: { flex: 1, minWidth: 0, gap: 2 },
  status: { fontFamily: 'monospace', fontSize: 10, letterSpacing: 0.8, fontWeight: '700' },
  detailLabel: { color: colors.textPrimary, fontFamily: 'monospace', fontSize: 11, lineHeight: 16 },
  stateGrid: { flexDirection: 'row', gap: 14 },
  state: {
    flex: 1,
    minHeight: 220,
    marginTop: 2,
    padding: 24,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainer,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  stateIcon: {
    width: 58,
    height: 58,
    marginBottom: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.borderMuted,
    backgroundColor: colors.surfaceContainerHigh,
  },
  stateTitle: {
    color: colors.textPrimary,
    fontSize: 18,
    lineHeight: 26,
    fontWeight: '600',
    textAlign: 'center',
  },
  stateBody: {
    maxWidth: 330,
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  stateAction: {
    minHeight: 44,
    marginTop: 6,
    paddingHorizontal: 15,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    borderColor: colors.borderMuted,
  },
  stateActionText: {
    color: colors.textSecondary,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
  },
  retry: {
    minHeight: 44,
    marginTop: 6,
    paddingHorizontal: 15,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: colors.secondaryContainer,
  },
  retryText: { color: colors.primary, fontFamily: 'monospace', fontSize: 11, fontWeight: '700' },
  pressed: { opacity: 0.78 },
  disabled: { opacity: 0.5 },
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
