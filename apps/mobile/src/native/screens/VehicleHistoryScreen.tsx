import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import { IconButton, MaterialIcon, VeyvizText } from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';

export interface VehicleHistorySighting {
  readonly id: string;
  readonly location: string;
  readonly timestamp: string;
  readonly cameraLabel?: string;
  readonly directionLabel?: string;
  readonly dispositionLabel?: string;
  readonly imageUri?: string;
  readonly imageAccessibilityLabel?: string;
}

export interface VehicleHistoryScreenProps {
  readonly plate: string;
  readonly scopeLabel?: string;
  readonly sightings: readonly VehicleHistorySighting[];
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
  readonly hasMore?: boolean;
  readonly onBack?: () => void;
  readonly onRetry?: () => void;
  readonly onRefresh?: () => void;
  readonly onOpenSighting?: (sighting: VehicleHistorySighting) => void;
  readonly onLoadMore?: () => void;
}

export function VehicleHistoryScreen(props: VehicleHistoryScreenProps) {
  const { width, fontScale } = useWindowDimensions();
  const columns = width >= 768 && fontScale < 1.5 ? 2 : 1;
  const state = props.resultState ?? (props.sightings.length > 0 ? 'ready' : 'empty');
  const totalLabel =
    typeof props.totalCount === 'number'
      ? `${props.sightings.length} of ${props.totalCount} sightings loaded`
      : `${props.sightings.length} sightings loaded`;
  const showInlineState =
    props.sightings.length > 0 &&
    ['refreshing', 'partial', 'unavailable', 'offline', 'error'].includes(state);

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        {props.onBack ? (
          <IconButton
            accessibilityLabel="Back from vehicle history"
            icon={<MaterialIcon name="arrow-back" tone="primary" />}
            onPress={props.onBack}
          />
        ) : null}
        <View style={styles.headerCopy}>
          <VeyvizText variant="headlineMd" color="primary" weight="700">
            Vehicle history
          </VeyvizText>
          {props.scopeLabel ? (
            <VeyvizText variant="micro" color="textSecondary" uppercase numberOfLines={2}>
              {props.scopeLabel}
            </VeyvizText>
          ) : null}
        </View>
      </View>
      <FlatList
        key={`vehicle-history-${columns}`}
        data={props.sightings}
        numColumns={columns}
        keyExtractor={(item) => item.id}
        columnWrapperStyle={columns > 1 ? styles.column : undefined}
        contentContainerStyle={styles.content}
        refreshControl={
          props.onRefresh ? (
            <RefreshControl
              refreshing={state === 'refreshing'}
              onRefresh={props.onRefresh}
              tintColor={colors.primary}
            />
          ) : undefined
        }
        ListHeaderComponent={
          <View style={styles.identity}>
            <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
              License plate
            </VeyvizText>
            <View style={styles.plate}>
              <VeyvizText variant="headlineLg" color="surfaceContainerLowest" weight="700">
                {props.plate}
              </VeyvizText>
            </View>
            <VeyvizText variant="monoLabelSm" color="textSecondary">
              {totalLabel}
            </VeyvizText>
            <View style={styles.historyFilters}>
              <View
                accessibilityRole="tab"
                accessibilityState={{ selected: true }}
                style={[styles.historyFilter, styles.historyFilterSelected]}
              >
                <VeyvizText variant="micro" color="onPrimaryContainer" weight="700" uppercase>
                  All Events
                </VeyvizText>
              </View>
              <View
                accessibilityRole="tab"
                accessibilityState={{ disabled: true, selected: false }}
                style={styles.historyFilter}
              >
                <VeyvizText variant="micro" color="textSecondary" uppercase>
                  Entries Only
                </VeyvizText>
              </View>
              <View
                accessibilityRole="tab"
                accessibilityState={{ disabled: true, selected: false }}
                style={styles.historyFilter}
              >
                <VeyvizText variant="micro" color="textSecondary" uppercase>
                  Alerts Only
                </VeyvizText>
              </View>
            </View>
            <View style={styles.activityHeading}>
              <VeyvizText variant="headlineMd" color="textPrimary" weight="700">
                Activity Log
              </VeyvizText>
              <VeyvizText variant="micro" color="textSecondary" uppercase>
                Showing authorized history
              </VeyvizText>
            </View>
            {showInlineState ? (
              <View
                accessibilityLiveRegion="polite"
                style={[
                  styles.inlineState,
                  state === 'offline' || state === 'error' ? styles.inlineStateCritical : undefined,
                ]}
              >
                {state === 'refreshing' ? (
                  <ActivityIndicator color={colors.primary} size="small" />
                ) : (
                  <MaterialIcon
                    name={
                      state === 'offline' ? 'cloud-off' : state === 'partial' ? 'info' : 'warning'
                    }
                    tone={state === 'error' ? 'critical' : 'textSecondary'}
                  />
                )}
                <VeyvizText color="textSecondary" style={styles.flex}>
                  {props.stateMessage ?? 'Loaded sightings remain visible while history refreshes.'}
                </VeyvizText>
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <HistorySightingCard sighting={item} onOpen={props.onOpenSighting} />
        )}
        ListEmptyComponent={
          <HistoryStatePanel state={state} message={props.stateMessage} onRetry={props.onRetry} />
        }
        ListFooterComponent={
          props.loadingMore ? (
            <View accessibilityLiveRegion="polite" style={styles.loadingMore}>
              <ActivityIndicator color={colors.primary} />
              <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
                Loading more sightings
              </VeyvizText>
            </View>
          ) : props.hasMore && props.onLoadMore ? (
            <Pressable
              accessibilityLabel="Load previous 7 days of vehicle sightings"
              accessibilityRole="button"
              onPress={props.onLoadMore}
              style={styles.loadMore}
            >
              <VeyvizText variant="monoLabelSm" color="primary" weight="700" uppercase>
                Load Previous 7 Days
              </VeyvizText>
            </Pressable>
          ) : null
        }
      />
    </View>
  );
}

function HistorySightingCard({
  sighting,
  onOpen,
}: {
  readonly sighting: VehicleHistorySighting;
  readonly onOpen?: (sighting: VehicleHistorySighting) => void;
}) {
  const content = (
    <>
      <View style={styles.media}>
        {sighting.imageUri ? (
          <Image
            accessibilityLabel={
              sighting.imageAccessibilityLabel ?? `Vehicle sighting at ${sighting.location}`
            }
            accessibilityRole="image"
            resizeMode="cover"
            source={{ uri: sighting.imageUri }}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View accessibilityLabel="No sighting image available" style={styles.mediaFallback}>
            <MaterialIcon name="directions-car" tone="textSecondary" size={32} />
            <VeyvizText variant="micro" color="textSecondary" uppercase>
              Image unavailable
            </VeyvizText>
          </View>
        )}
      </View>
      <View style={styles.cardCopy}>
        <View style={styles.cardHeader}>
          <VeyvizText color="textPrimary" weight="700" style={styles.flex}>
            {sighting.location}
          </VeyvizText>
          {onOpen ? <MaterialIcon name="chevron-right" tone="primary" /> : null}
        </View>
        <VeyvizText variant="monoLabelSm" color="textSecondary">
          {sighting.timestamp}
        </VeyvizText>
        {sighting.cameraLabel ? (
          <VeyvizText variant="micro" color="textSecondary" numberOfLines={2}>
            {sighting.cameraLabel}
          </VeyvizText>
        ) : null}
        <View style={styles.metadata}>
          {sighting.directionLabel ? (
            <VeyvizText variant="micro" color="textSecondary">
              {sighting.directionLabel}
            </VeyvizText>
          ) : null}
          {sighting.dispositionLabel ? (
            <VeyvizText variant="micro" color="critical" weight="700">
              {sighting.dispositionLabel}
            </VeyvizText>
          ) : null}
        </View>
      </View>
    </>
  );

  return onOpen ? (
    <Pressable
      accessibilityLabel={`Open vehicle sighting at ${sighting.location}`}
      accessibilityRole="button"
      onPress={() => onOpen(sighting)}
      style={({ pressed }) => [styles.card, pressed ? styles.cardPressed : undefined]}
    >
      {content}
    </Pressable>
  ) : (
    <View style={styles.card}>{content}</View>
  );
}

function HistoryStatePanel({
  state,
  message,
  onRetry,
}: {
  readonly state: NonNullable<VehicleHistoryScreenProps['resultState']>;
  readonly message?: string;
  readonly onRetry?: () => void;
}) {
  const loading = state === 'loading' || state === 'refreshing';
  const denied = state === 'denied';
  const title = loading
    ? 'Loading vehicle history'
    : denied
      ? 'Access restricted'
      : state === 'offline'
        ? 'Connection lost'
        : state === 'unavailable'
          ? 'History unavailable'
          : state === 'error'
            ? 'Unable to load history'
            : 'No sightings found';
  const fallback = denied
    ? 'Your current role cannot view this vehicle history.'
    : state === 'offline'
      ? 'Reconnect to load vehicle sightings.'
      : state === 'unavailable'
        ? 'Vehicle history is temporarily unavailable.'
        : state === 'error'
          ? 'Vehicle history could not be loaded. Try again.'
          : 'No sightings match this vehicle and scope.';

  return (
    <View accessibilityLiveRegion="polite" style={styles.statePanel}>
      {loading ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <MaterialIcon
          name={denied ? 'lock' : state === 'offline' ? 'cloud-off' : 'search-off'}
          tone={denied || state === 'error' ? 'critical' : 'textSecondary'}
          size={32}
        />
      )}
      <VeyvizText variant="headlineMd" color="textPrimary" weight="700" style={styles.stateText}>
        {title}
      </VeyvizText>
      <VeyvizText color="textSecondary" style={styles.stateText}>
        {message ?? fallback}
      </VeyvizText>
      {!loading && !denied && onRetry ? (
        <Pressable
          accessibilityLabel="Retry vehicle history"
          accessibilityRole="button"
          onPress={onRetry}
          style={styles.retry}
        >
          <VeyvizText color="primary" weight="700">
            Retry
          </VeyvizText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  header: {
    alignItems: 'center',
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    paddingHorizontal: spacing.marginScreen,
    paddingVertical: spacing.stackSm,
  },
  headerCopy: { flex: 1, minWidth: 0 },
  content: {
    flexGrow: 1,
    gap: spacing.stackMd,
    padding: spacing.marginScreen,
    paddingBottom: spacing.lg,
  },
  column: { gap: spacing.stackMd },
  identity: { gap: spacing.stackSm, marginBottom: spacing.stackSm },
  plate: {
    alignSelf: 'flex-start',
    backgroundColor: colors.textPrimary,
    borderRadius: radii.lg,
    maxWidth: '100%',
    paddingHorizontal: spacing.stackMd,
    paddingVertical: spacing.stackSm,
  },
  historyFilters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  historyFilter: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  historyFilterSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  activityHeading: {
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: borders.hairline,
    gap: spacing.xs,
    paddingBottom: spacing.sm,
  },
  inlineState: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    padding: spacing.stackMd,
  },
  inlineStateCritical: { borderColor: colors.critical },
  flex: { flex: 1, minWidth: 0 },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flex: 1,
    marginBottom: spacing.stackMd,
    minHeight: dimensions.minimumTouchTarget,
    minWidth: 0,
    overflow: 'hidden',
  },
  cardPressed: { opacity: 0.82 },
  media: {
    aspectRatio: 16 / 9,
    backgroundColor: colors.surfaceContainer,
    overflow: 'hidden',
    position: 'relative',
  },
  mediaFallback: {
    alignItems: 'center',
    flex: 1,
    gap: spacing.stackSm,
    justifyContent: 'center',
  },
  cardCopy: { gap: spacing.xs, padding: spacing.stackMd },
  cardHeader: { alignItems: 'center', flexDirection: 'row', gap: spacing.stackSm },
  metadata: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackSm },
  statePanel: {
    alignItems: 'center',
    gap: spacing.stackSm,
    justifyContent: 'center',
    minHeight: 260,
    padding: spacing.lg,
  },
  stateText: { maxWidth: 420, textAlign: 'center' },
  retry: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackLg,
  },
  loadingMore: { alignItems: 'center', gap: spacing.stackSm, padding: spacing.stackMd },
  loadMore: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.stackLg,
  },
});
