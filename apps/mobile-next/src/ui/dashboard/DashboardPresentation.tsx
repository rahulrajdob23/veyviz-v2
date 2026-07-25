import type { ComponentProps, ReactNode } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import type { MobileDashboardResponse, MobileLiveTarget } from '@veyviz/mobile-runtime';
import { LiveVideoSurface } from '../../features/live/LiveVideoSurface';
import {
  dashboardSectionSummary,
  dashboardTileCaption,
  dashboardTotalLabel,
} from '../../features/dashboard/dashboardPolicy';
import { ActionButton } from '../ActionButton';
import {
  MetricTile,
  OutlinedCard,
  SectionHeader,
  StatusBadge,
  StatusStrip,
  type OperationalTone,
} from '../OperationalPrimitives';
import { VeyvizText } from '../VeyvizText';
import { colors, dimensions, radii, spacing } from '../theme';

type DashboardSection = MobileDashboardResponse['cameras'];
type IconName = ComponentProps<typeof MaterialIcons>['name'];

/** Semantic accent colours for the few places an icon needs a raw tone colour. */
const toneIconColor: Record<OperationalTone, string> = {
  neutral: colors.onSurfaceVariant,
  info: colors.primaryContainer,
  success: colors.success,
  warning: colors.warning,
  critical: colors.critical,
};

export interface DashboardWorkspaceProps {
  readonly data: MobileDashboardResponse;
  readonly siteLabel: string;
  readonly preview?: MobileLiveTarget;
  readonly onOpenAnalytics: () => void;
  readonly onOpenNotifications: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenLivePreview: () => void;
  readonly onOpenOnlineCameras: () => void;
  readonly onOpenAttentionCameras: () => void;
  readonly onOpenIncidents: () => void;
  readonly onOpenRecordings: () => void;
}

export function DashboardWorkspace(props: DashboardWorkspaceProps) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 600 || fontScale >= 1.2;
  const incidentSection = props.data.incidents ?? props.data.alerts;
  const incidentTotal = props.data.incidents?.total;
  const incidentTone: OperationalTone =
    incidentTotal === undefined ? 'warning' : incidentTotal > 0 ? 'critical' : 'success';
  return (
    <View style={styles.screen}>
      <DashboardHeader
        onOpenNotifications={props.onOpenNotifications}
        onOpenSettings={props.onOpenSettings}
        siteLabel={props.siteLabel}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        <SnapshotStatus data={props.data} />

        <View style={styles.section}>
          <HeadingRow
            title="Critical Now"
            trailing={
              <StatusBadge
                label={
                  incidentTotal === undefined ? 'TOTAL UNAVAILABLE' : `${incidentTotal} ACTIVE`
                }
                solid={incidentTotal !== undefined && incidentTotal > 0}
                tone={incidentTone}
              />
            }
          />
          <OutlinedCard accent={incidentTone} style={styles.stackedCard}>
            <View style={styles.cardHeader}>
              <MaterialIcons
                color={toneIconColor[incidentTone]}
                name={incidentTone === 'success' ? 'verified-user' : 'warning-amber'}
                size={20}
              />
              <VeyvizText numberOfLines={2} style={styles.cardHeaderTitle} variant="subtitle">
                {incidentTotal === undefined
                  ? 'Incident status is incomplete'
                  : incidentTotal > 0
                    ? `${incidentTotal} active ${incidentTotal === 1 ? 'incident' : 'incidents'}`
                    : 'No active incidents'}
              </VeyvizText>
            </View>
            <VeyvizText tone="secondary" variant="label">
              {dashboardSectionSummary(incidentSection)}
            </VeyvizText>
            {incidentTotal === 0 ? null : (
              <ActionButton
                label="Review active incidents"
                onPress={props.onOpenIncidents}
                variant={incidentTotal === undefined ? 'secondary' : 'danger'}
              />
            )}
          </OutlinedCard>
        </View>

        <DashboardMetricGrid
          compact={compact}
          items={[
            { label: 'Cameras', section: props.data.cameras, tone: 'neutral' },
            ...(props.data.onlineCameras
              ? [
                  {
                    label: 'Online',
                    section: props.data.onlineCameras,
                    tone: 'success' as const,
                    onPress: props.onOpenOnlineCameras,
                  },
                ]
              : []),
            ...(props.data.needsAttention
              ? [
                  {
                    label: 'Needs Attention',
                    section: props.data.needsAttention,
                    tone: 'warning' as const,
                    onPress: props.onOpenAttentionCameras,
                  },
                ]
              : []),
            {
              label: 'Alerts',
              section: props.data.alerts,
              tone: 'neutral',
              onPress: props.onOpenIncidents,
            },
            {
              label: 'Recordings',
              section: props.data.recordings,
              tone: 'neutral',
              onPress: props.onOpenRecordings,
            },
          ]}
        />

        <View style={styles.section}>
          {props.data.onlineCameras ? (
            <SectionHeader
              actionLabel="View all"
              onPressAction={props.onOpenOnlineCameras}
              title="Active Feeds"
            />
          ) : (
            <SectionHeader title="Active Feeds" />
          )}
          {props.preview ? (
            <DashboardCameraPreview camera={props.preview} onOpen={props.onOpenLivePreview} />
          ) : (
            <OutlinedCard style={styles.stackedCard}>
              <View style={styles.cardHeader}>
                <MaterialIcons color={colors.warning} name="videocam-off" size={20} />
                <VeyvizText style={styles.cardHeaderTitle} variant="subtitle">
                  No eligible preview
                </VeyvizText>
              </View>
              <VeyvizText tone="secondary">
                The current owner response did not include a camera that can open Live preview.
              </VeyvizText>
              <ActionButton
                label="Open Live grid"
                onPress={props.onOpenOnlineCameras}
                variant="secondary"
              />
            </OutlinedCard>
          )}
        </View>

        <OutlinedCard style={styles.stackedCard}>
          <HeadingRow
            icon="list-alt"
            title="Active Incidents"
            trailing={<StatusBadge label={dashboardTotalLabel(incidentSection)} tone="neutral" />}
          />
          <VeyvizText tone="secondary">{dashboardSectionSummary(incidentSection)}</VeyvizText>
          <ActionButton label="Open Alerts" onPress={props.onOpenIncidents} variant="secondary" />
        </OutlinedCard>

        <View style={styles.section}>
          <SectionHeader title="OPERATIONAL ANALYTICS" />
          <OutlinedCard
            accessibilityLabel="Open Analytics overview"
            onPress={props.onOpenAnalytics}
            style={styles.analyticsCard}
          >
            <MaterialIcons color={colors.primaryContainer} name="insights" size={24} />
            <View style={styles.analyticsCopy}>
              <VeyvizText style={styles.analyticsTitle} variant="bodyLarge">
                Overview
              </VeyvizText>
              <VeyvizText tone="secondary" variant="label">
                Owner-backed operational sections and time windows
              </VeyvizText>
            </View>
            <MaterialIcons color={colors.primaryContainer} name="chevron-right" size={20} />
          </OutlinedCard>
        </View>
      </ScrollView>
    </View>
  );
}

export function DashboardLoadingState() {
  return (
    <View accessibilityLabel="Loading Dashboard" style={styles.stateCanvas}>
      <OutlinedCard style={styles.stateCard}>
        <ActivityIndicator color={colors.primaryContainer} size="large" />
        <VeyvizText style={styles.centerText} variant="title">
          Loading Dashboard
        </VeyvizText>
        <VeyvizText style={styles.centerText} tone="secondary">
          Loading the current owner-backed operational snapshot.
        </VeyvizText>
      </OutlinedCard>
    </View>
  );
}

export function DashboardErrorState({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: () => void;
}) {
  return (
    <View accessibilityLabel="Dashboard unavailable" style={styles.stateCanvas}>
      <OutlinedCard accent="critical" style={styles.stateCard}>
        <MaterialIcons
          color={colors.critical}
          name="error-outline"
          size={28}
          style={styles.centerText}
        />
        <VeyvizText
          accessibilityLiveRegion="assertive"
          accessibilityRole="alert"
          style={styles.centerText}
          variant="title"
        >
          Dashboard unavailable
        </VeyvizText>
        <VeyvizText style={styles.centerText} tone="secondary">
          {message}
        </VeyvizText>
        <ActionButton label="Retry Dashboard" onPress={onRetry} />
      </OutlinedCard>
    </View>
  );
}

function DashboardHeader({
  siteLabel,
  onOpenNotifications,
  onOpenSettings,
}: {
  readonly siteLabel: string;
  readonly onOpenNotifications: () => void;
  readonly onOpenSettings: () => void;
}) {
  return (
    <View style={styles.header}>
      <MaterialIcons color={colors.primary} name="shield" size={22} />
      <VeyvizText numberOfLines={2} style={styles.headerTitle} tone="accent" variant="title">
        {siteLabel}
      </VeyvizText>
      <IconAction icon="notifications" label="Notifications" onPress={onOpenNotifications} />
      <IconAction icon="settings" label="Settings" onPress={onOpenSettings} />
    </View>
  );
}

function SnapshotStatus({ data }: { readonly data: MobileDashboardResponse }) {
  const current = data.cameras.completeness === 'complete';
  return (
    <View accessibilityLabel="Dashboard snapshot status">
      <StatusStrip
        detail={`UPDATED ${new Date(data.generatedAt).toLocaleTimeString().toUpperCase()}`}
        icon="sensors"
        label={current ? 'ALL DATA CURRENT' : 'SOME DATA MISSING'}
        tone={current ? 'success' : 'warning'}
      />
    </View>
  );
}

function DashboardMetricGrid({
  compact,
  items,
}: {
  readonly compact: boolean;
  readonly items: readonly {
    readonly label: string;
    readonly section: DashboardSection;
    readonly tone: OperationalTone;
    readonly onPress?: () => void;
  }[];
}) {
  return (
    <View accessibilityLabel="Operational totals" style={styles.metricGrid}>
      {items.map((item) => {
        const total = dashboardTotalLabel(item.section);
        const caption = dashboardTileCaption(item.section);
        const tone = item.section.total === undefined ? 'warning' : item.tone;
        return (
          <View key={item.label} style={[styles.metricCell, compact && styles.metricCellCompact]}>
            <OutlinedCard
              accessibilityLabel={[item.label, total, caption].filter(Boolean).join('. ')}
              onPress={item.onPress}
              style={styles.metricCard}
            >
              <MetricTile caption={item.label} tone={tone} value={total} />
              {caption ? (
                <VeyvizText style={styles.metricSummary} tone="secondary" variant="label">
                  {caption}
                </VeyvizText>
              ) : null}
            </OutlinedCard>
          </View>
        );
      })}
    </View>
  );
}

function DashboardCameraPreview({
  camera,
  onOpen,
}: {
  readonly camera: MobileLiveTarget;
  readonly onOpen: () => void;
}) {
  const location = [camera.location.floorName, camera.location.zoneName]
    .filter(Boolean)
    .join(' / ');
  return (
    <OutlinedCard style={styles.previewCard}>
      <View style={styles.previewFrame}>
        <LiveVideoSurface
          cameraName={camera.location.cameraName}
          cameraResourceId={camera.identity.resourceId}
          style={styles.previewVideo}
        />
        <View style={styles.previewOverlay}>
          <StatusBadge label="LIVE CAMERA" tone="success" />
        </View>
      </View>
      <View style={styles.previewFooter}>
        <View style={styles.previewCopy}>
          <VeyvizText numberOfLines={2} variant="subtitle">
            {camera.location.cameraName}
          </VeyvizText>
          {location ? (
            <VeyvizText numberOfLines={2} tone="secondary" variant="label">
              {location}
            </VeyvizText>
          ) : null}
        </View>
        <Pressable
          accessibilityLabel="Open Live"
          accessibilityRole="button"
          onPress={onOpen}
          style={({ pressed }) => [styles.previewAction, pressed && styles.pressed]}
        >
          <VeyvizText tone="accent" variant="label">
            OPEN LIVE
          </VeyvizText>
          <MaterialIcons color={colors.primaryContainer} name="chevron-right" size={16} />
        </Pressable>
      </View>
    </OutlinedCard>
  );
}

/** Section label with a trailing status chip; `SectionHeader` alone has no chip slot. */
function HeadingRow({
  icon,
  title,
  trailing,
}: {
  readonly icon?: IconName;
  readonly title: string;
  readonly trailing?: ReactNode;
}) {
  return (
    <View style={styles.headingRow}>
      {icon ? <MaterialIcons color={colors.textSecondary} name={icon} size={18} /> : null}
      <View style={styles.headingMain}>
        <SectionHeader title={title} />
      </View>
      {trailing}
    </View>
  );
}

function IconAction({
  icon,
  label,
  onPress,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.iconAction, pressed && styles.pressed]}
    >
      <MaterialIcons color={colors.onSurfaceVariant} name={icon} size={22} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  scroll: { flex: 1 },
  content: {
    alignSelf: 'center',
    gap: spacing.lg,
    maxWidth: 980,
    padding: spacing.md,
    paddingBottom: spacing.xl,
    width: '100%',
  },
  header: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderBottomColor: colors.outlineVariant,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 56,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  headerTitle: { flex: 1, minWidth: 0 },
  iconAction: {
    alignItems: 'center',
    borderRadius: radii.lg,
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  section: { gap: spacing.sm },
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 24,
  },
  headingMain: { flex: 1, minWidth: 0 },
  stackedCard: { gap: spacing.sm, padding: spacing.md },
  cardHeader: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm },
  cardHeaderTitle: { flex: 1, minWidth: 0 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  metricCell: { flexBasis: '30%', flexGrow: 1, minWidth: 150 },
  metricCard: { minHeight: 116, paddingBottom: spacing.sm },
  metricSummary: { textAlign: 'center' },
  metricCellCompact: { flexBasis: '46%', minWidth: 132 },
  previewCard: { padding: 0 },
  previewFrame: { position: 'relative' },
  previewVideo: { aspectRatio: 16 / 9, minHeight: 0 },
  previewOverlay: { left: spacing.sm, position: 'absolute', top: spacing.sm },
  previewFooter: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.sm,
  },
  previewCopy: { flex: 1, gap: 2, minWidth: 0 },
  previewAction: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    minWidth: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.xs,
  },
  analyticsCard: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.md,
    minHeight: 72,
    padding: spacing.md,
  },
  analyticsCopy: { flex: 1, gap: 2, minWidth: 0 },
  analyticsTitle: { fontWeight: '600' },
  stateCanvas: {
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    justifyContent: 'center',
    padding: spacing.md,
  },
  stateCard: {
    alignSelf: 'center',
    gap: spacing.md,
    maxWidth: dimensions.contentMaxWidth,
    padding: spacing.lg,
    width: '100%',
  },
  centerText: { textAlign: 'center' },
  pressed: { opacity: 0.82 },
});
