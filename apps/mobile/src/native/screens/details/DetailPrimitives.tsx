import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {
  ActionButton,
  IconButton,
  MaterialIcon,
  StatusIndicator,
  VeyvizText,
} from '../../components';
import {
  borders,
  colors,
  dimensions,
  radii,
  spacing,
  typography,
  type ThemeColor,
} from '../../theme';
import type { DetailField, DetailTimelineItem, DetailViewState } from './types';

interface DetailScreenLayoutProps {
  readonly title: string;
  readonly eyebrow?: string;
  readonly badge?: {
    readonly label: string;
    readonly tone: 'primary' | 'success' | 'warning' | 'critical' | 'textSecondary';
  };
  readonly state: DetailViewState;
  readonly emptyTitle: string;
  readonly emptyMessage: string;
  readonly onBack?: () => void;
  readonly onStateAction?: () => void;
  readonly children: ReactNode;
}

const stateDefaults = {
  empty: {
    icon: 'history',
    title: 'Nothing to show',
    message: 'No detail is available for this item.',
    actionLabel: 'Refresh',
    tone: 'textSecondary',
  },
  denied: {
    icon: 'lock',
    title: 'Access restricted',
    message: 'Your current permissions do not allow access to this detail.',
    actionLabel: 'Request access',
    tone: 'textSecondary',
  },
  offline: {
    icon: 'cloud-off',
    title: 'Connection lost',
    message: 'Check your network connection and try again.',
    actionLabel: 'Retry connection',
    tone: 'critical',
  },
  error: {
    icon: 'error-outline',
    title: 'Unable to load detail',
    message: 'The detail service returned an unexpected error.',
    actionLabel: 'Try again',
    tone: 'critical',
  },
} as const;

export function DetailScreenLayout({
  title,
  eyebrow,
  badge,
  state,
  emptyTitle,
  emptyMessage,
  onBack,
  onStateAction,
  children,
}: DetailScreenLayoutProps) {
  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.headerIdentity}>
          <IconButton
            icon={<MaterialIcon name="arrow-back" tone="primary" />}
            accessibilityLabel="Go back"
            onPress={onBack}
          />
          <View style={styles.headerText}>
            <VeyvizText variant="headlineMd" color="primary" weight="700" numberOfLines={2}>
              {title}
            </VeyvizText>
            {eyebrow ? (
              <VeyvizText variant="micro" color="textSecondary" uppercase numberOfLines={1}>
                {eyebrow}
              </VeyvizText>
            ) : null}
          </View>
        </View>
        {badge ? <StatusIndicator label={badge.label} tone={badge.tone} uppercase /> : null}
      </View>
      {state.status === 'ready' ? (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {children}
        </ScrollView>
      ) : state.status === 'loading' ? (
        <View
          accessibilityLabel="Loading detail"
          accessibilityRole="progressbar"
          style={styles.loading}
        >
          <ActivityIndicator color={colors.primary} size="large" />
          <VeyvizText color="textSecondary">{state.message ?? 'Loading detail...'}</VeyvizText>
        </View>
      ) : (
        <DetailStatePanel
          state={state}
          title={state.status === 'empty' ? (state.title ?? emptyTitle) : state.title}
          message={state.status === 'empty' ? (state.message ?? emptyMessage) : state.message}
          onAction={onStateAction}
        />
      )}
    </View>
  );
}

function DetailStatePanel({
  state,
  title,
  message,
  onAction,
}: {
  readonly state: Exclude<
    DetailViewState,
    { readonly status: 'ready' } | { readonly status: 'loading' }
  >;
  readonly title?: string;
  readonly message?: string;
  readonly onAction?: () => void;
}) {
  const defaults = stateDefaults[state.status];
  const tone = defaults.tone as Extract<ThemeColor, 'textSecondary' | 'critical'>;
  return (
    <View style={styles.stateWrap}>
      <View
        accessibilityLiveRegion="polite"
        style={[
          styles.statePanel,
          state.status === 'offline' || state.status === 'error' ? styles.stateCritical : undefined,
        ]}
      >
        <View style={styles.stateIcon}>
          <MaterialIcon name={defaults.icon} size={32} tone={tone} />
        </View>
        <VeyvizText variant="headlineMd" color="textPrimary" weight="700" style={styles.centerText}>
          {title ?? defaults.title}
        </VeyvizText>
        <VeyvizText variant="bodyLg" color="textSecondary" style={styles.centerText}>
          {message ?? defaults.message}
        </VeyvizText>
        {onAction && state.status !== 'denied' ? (
          <ActionButton
            label={state.actionLabel ?? defaults.actionLabel}
            variant={
              state.status === 'offline' || state.status === 'error' ? 'primary' : 'secondary'
            }
            leadingIcon={
              <MaterialIcon
                name="refresh"
                size={18}
                tone={
                  state.status === 'offline' || state.status === 'error'
                    ? 'onPrimaryContainer'
                    : 'textSecondary'
                }
              />
            }
            onPress={onAction}
          />
        ) : null}
      </View>
    </View>
  );
}

export function DetailSection({
  title,
  icon,
  children,
  style,
}: {
  readonly title?: string;
  readonly icon?: string;
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.section, style]}>
      {title ? (
        <View style={styles.sectionHeader}>
          {icon ? <MaterialIcon name={icon} size={22} tone="primary" /> : null}
          <VeyvizText variant="headlineMd" color="textPrimary" weight="600">
            {title}
          </VeyvizText>
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function DetailMedia({
  imageUri,
  imageAccessibilityLabel,
  badge,
  actionLabel,
  onPress,
}: {
  readonly imageUri?: string;
  readonly imageAccessibilityLabel: string;
  readonly badge?: string;
  readonly actionLabel?: string;
  readonly onPress?: () => void;
}) {
  return (
    <View style={styles.media}>
      {imageUri ? (
        <Image
          source={{ uri: imageUri }}
          accessibilityLabel={imageAccessibilityLabel}
          resizeMode="cover"
          style={styles.mediaImage}
        />
      ) : (
        <View style={styles.mediaFallback}>
          <MaterialIcon name="videocam-off" size={40} tone="textSecondary" />
          <VeyvizText color="textSecondary">Preview unavailable</VeyvizText>
        </View>
      )}
      {badge ? (
        <View style={styles.mediaBadge}>
          <StatusIndicator label={badge} tone="success" uppercase />
        </View>
      ) : null}
      {actionLabel && onPress ? (
        <Pressable
          accessibilityLabel={actionLabel}
          accessibilityRole="button"
          onPress={onPress}
          style={({ pressed }) => [styles.mediaAction, pressed ? styles.pressed : undefined]}
        >
          <MaterialIcon name="play-arrow" size={28} tone="onPrimaryContainer" />
          <VeyvizText variant="bodyLg" color="onPrimaryContainer" weight="700">
            {actionLabel}
          </VeyvizText>
        </Pressable>
      ) : null}
    </View>
  );
}

const fieldTone: Record<NonNullable<DetailField['tone']>, ThemeColor> = {
  default: 'textPrimary',
  primary: 'primary',
  success: 'success',
  warning: 'warning',
  critical: 'critical',
};

export function DetailFieldGrid({ fields }: { readonly fields: readonly DetailField[] }) {
  return (
    <View style={styles.fieldGrid}>
      {fields.map((field) => (
        <View key={field.label} style={styles.field}>
          <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
            {field.label}
          </VeyvizText>
          <VeyvizText variant="bodyLg" color={fieldTone[field.tone ?? 'default']} weight="600">
            {field.value}
          </VeyvizText>
        </View>
      ))}
    </View>
  );
}

export function DetailActions({ children }: { readonly children: ReactNode }) {
  return <View style={styles.actions}>{children}</View>;
}

export function DetailTimeline({ items }: { readonly items: readonly DetailTimelineItem[] }) {
  return (
    <View style={styles.timeline}>
      {items.map((item) => (
        <View key={item.id} style={[styles.timelineItem, item.muted ? styles.muted : undefined]}>
          <View style={styles.timelineDot} />
          <View style={styles.timelineBody}>
            <VeyvizText variant="monoLabelSm" color="textSecondary">
              {item.timestamp}
            </VeyvizText>
            <VeyvizText variant="bodyLg" color="textPrimary" weight="600">
              {item.title}
            </VeyvizText>
            {item.description ? (
              <VeyvizText color="onSurfaceVariant">{item.description}</VeyvizText>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  header: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderBottomColor: colors.outlineVariant,
    borderBottomWidth: borders.hairline,
    flexDirection: 'row',
    minHeight: dimensions.appBarHeight,
    paddingHorizontal: spacing.stackSm,
    justifyContent: 'space-between',
  },
  headerIdentity: { alignItems: 'center', flex: 1, flexDirection: 'row', minWidth: 0 },
  headerText: { flex: 1, minWidth: 0 },
  content: { gap: spacing.stackMd, padding: spacing.gutterMobile, paddingBottom: spacing.xl },
  loading: {
    alignItems: 'center',
    flex: 1,
    gap: spacing.stackMd,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  stateWrap: { flex: 1, justifyContent: 'center', padding: spacing.gutterMobile },
  statePanel: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.outlineVariant,
    borderRadius: radii.xl,
    borderWidth: borders.hairline,
    gap: spacing.stackMd,
    padding: spacing.lg,
  },
  stateCritical: { borderLeftColor: colors.critical, borderLeftWidth: borders.critical },
  stateIcon: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radii.xl,
    height: 72,
    justifyContent: 'center',
    width: 72,
  },
  centerText: { textAlign: 'center' },
  section: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: borders.hairline,
    gap: spacing.stackMd,
    overflow: 'hidden',
    padding: spacing.stackMd,
  },
  sectionHeader: {
    alignItems: 'center',
    borderBottomColor: colors.borderMuted,
    borderBottomWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    paddingBottom: spacing.sm,
  },
  media: {
    aspectRatio: 16 / 9,
    backgroundColor: colors.black,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: borders.hairline,
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  mediaImage: { height: '100%', width: '100%' },
  mediaFallback: {
    alignItems: 'center',
    gap: spacing.stackSm,
    justifyContent: 'center',
    ...StyleSheet.absoluteFillObject,
  },
  mediaBadge: {
    backgroundColor: colors.scrim,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.stackSm,
    paddingVertical: spacing.unit,
    position: 'absolute',
    right: spacing.sm,
    top: spacing.sm,
  },
  mediaAction: {
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: colors.primaryContainer,
    borderRadius: radii.xl,
    flexDirection: 'row',
    gap: spacing.stackSm,
    paddingHorizontal: spacing.stackLg,
    paddingVertical: spacing.sm,
    position: 'absolute',
  },
  pressed: { opacity: 0.82 },
  fieldGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.stackMd },
  field: { gap: spacing.unit, minWidth: '50%', paddingRight: spacing.stackSm, width: '50%' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackSm },
  timeline: { gap: spacing.stackLg, paddingVertical: spacing.stackSm },
  timelineItem: { flexDirection: 'row', gap: spacing.stackMd },
  timelineDot: {
    backgroundColor: colors.primary,
    borderColor: colors.surfaceContainerLowest,
    borderRadius: radii.circle,
    borderWidth: 2,
    height: 12,
    marginTop: spacing.unit,
    width: 12,
  },
  timelineBody: { flex: 1, gap: spacing.unit, minWidth: 0 },
  muted: { opacity: 0.4 },
});
