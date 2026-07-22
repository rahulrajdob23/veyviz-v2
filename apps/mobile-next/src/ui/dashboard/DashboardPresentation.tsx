import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { MobileDashboardResponse, MobileLiveTarget } from '@veyviz/mobile-runtime';
import { LiveVideoSurface } from '../../features/live/LiveVideoSurface';
import {
  dashboardSectionSummary,
  dashboardTotalLabel,
} from '../../features/dashboard/dashboardPolicy';
import { ActionButton } from '../ActionButton';
import { ScreenCard } from '../ScreenPrimitives';
import { VeyvizText } from '../VeyvizText';
import { colors, dimensions, radii, spacing } from '../theme';

type DashboardSection = MobileDashboardResponse['cameras'];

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
  const incidentTotal = props.data.incidents?.total;
  return (
    <View style={styles.screen}>
      <DashboardHeader
        compact={compact}
        onOpenNotifications={props.onOpenNotifications}
        onOpenSettings={props.onOpenSettings}
        siteLabel={props.siteLabel}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        <StatusStrip data={props.data} />

        {incidentTotal === undefined || incidentTotal > 0 ? (
          <DashboardSectionHeading
            title="Critical Now"
            trailing={
              <VeyvizText
                variant="label"
                tone={incidentTotal === undefined ? 'warning' : 'critical'}
              >
                {incidentTotal === undefined ? 'TOTAL UNAVAILABLE' : `${incidentTotal} ACTIVE`}
              </VeyvizText>
            }
          />
        ) : null}
        {incidentTotal === undefined || incidentTotal > 0 ? (
          <ScreenCard accent={incidentTotal === undefined ? 'warning' : 'critical'}>
            <VeyvizText variant="title">
              {incidentTotal === undefined
                ? 'Incident status is incomplete'
                : `${incidentTotal} active ${incidentTotal === 1 ? 'incident' : 'incidents'}`}
            </VeyvizText>
            <VeyvizText tone="secondary">
              {dashboardSectionSummary(props.data.incidents ?? props.data.alerts)}
            </VeyvizText>
            <ActionButton label="Review active incidents" onPress={props.onOpenIncidents} />
          </ScreenCard>
        ) : null}

        <DashboardMetricGrid
          compact={compact}
          items={[
            { label: 'Cameras', section: props.data.cameras },
            ...(props.data.onlineCameras
              ? [
                  {
                    label: 'Online',
                    section: props.data.onlineCameras,
                    onPress: props.onOpenOnlineCameras,
                  },
                ]
              : []),
            ...(props.data.needsAttention
              ? [
                  {
                    label: 'Needs Attention',
                    section: props.data.needsAttention,
                    onPress: props.onOpenAttentionCameras,
                  },
                ]
              : []),
            { label: 'Alerts', section: props.data.alerts, onPress: props.onOpenIncidents },
            {
              label: 'Recordings',
              section: props.data.recordings,
              onPress: props.onOpenRecordings,
            },
          ]}
        />

        <DashboardSectionHeading
          title="Active Feeds"
          trailing={
            props.data.onlineCameras ? (
              <HeaderLink label="View all" onPress={props.onOpenOnlineCameras} />
            ) : undefined
          }
        />
        {props.preview ? (
          <DashboardCameraPreview camera={props.preview} onOpen={props.onOpenLivePreview} />
        ) : (
          <ScreenCard>
            <VeyvizText variant="title">No eligible preview</VeyvizText>
            <VeyvizText tone="secondary">
              The current owner response did not include a camera that can open Live preview.
            </VeyvizText>
            <ActionButton
              label="Open Live grid"
              onPress={props.onOpenOnlineCameras}
              variant="secondary"
            />
          </ScreenCard>
        )}

        <ScreenCard>
          <DashboardSectionHeading
            title="Active Incidents"
            trailing={
              <VeyvizText variant="label" tone="secondary">
                {dashboardTotalLabel(props.data.incidents ?? props.data.alerts)}
              </VeyvizText>
            }
          />
          <VeyvizText tone="secondary">
            {dashboardSectionSummary(props.data.incidents ?? props.data.alerts)}
          </VeyvizText>
          <ActionButton label="Open Alerts" onPress={props.onOpenIncidents} variant="secondary" />
        </ScreenCard>

        <View style={styles.analyticsSection}>
          <VeyvizText variant="label" tone="secondary" style={styles.sectionKicker}>
            OPERATIONAL ANALYTICS
          </VeyvizText>
          <Pressable
            accessibilityLabel="Open Analytics overview"
            accessibilityRole="button"
            onPress={props.onOpenAnalytics}
            style={({ pressed }) => [styles.analyticsCard, pressed && styles.pressed]}
          >
            <View style={styles.analyticsMark}>
              <VeyvizText variant="title" tone="accent">
                A
              </VeyvizText>
            </View>
            <View style={styles.analyticsCopy}>
              <VeyvizText variant="bodyLarge" style={styles.analyticsTitle}>
                Overview
              </VeyvizText>
              <VeyvizText tone="secondary">
                Owner-backed operational sections and time windows
              </VeyvizText>
            </View>
            <VeyvizText variant="label" tone="accent">
              OPEN
            </VeyvizText>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

export function DashboardLoadingState() {
  return (
    <View accessibilityLabel="Loading Dashboard" style={styles.stateCanvas}>
      <ScreenCard accent="primary" style={styles.stateCard}>
        <View style={styles.loadingMark} />
        <VeyvizText variant="title" style={styles.centerText}>
          Loading Dashboard
        </VeyvizText>
        <VeyvizText tone="secondary" style={styles.centerText}>
          Loading the current owner-backed operational snapshot.
        </VeyvizText>
      </ScreenCard>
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
      <ScreenCard accent="critical" style={styles.stateCard}>
        <VeyvizText
          accessibilityLiveRegion="assertive"
          accessibilityRole="alert"
          variant="title"
          style={styles.centerText}
        >
          Dashboard unavailable
        </VeyvizText>
        <VeyvizText tone="secondary" style={styles.centerText}>
          {message}
        </VeyvizText>
        <ActionButton label="Retry Dashboard" onPress={onRetry} />
      </ScreenCard>
    </View>
  );
}

function DashboardHeader({
  compact,
  siteLabel,
  onOpenNotifications,
  onOpenSettings,
}: {
  readonly compact: boolean;
  readonly siteLabel: string;
  readonly onOpenNotifications: () => void;
  readonly onOpenSettings: () => void;
}) {
  return (
    <View style={[styles.header, compact && styles.headerCompact]}>
      <View style={styles.headerCopy}>
        <VeyvizText variant="label" tone="accent" style={styles.sectionKicker}>
          OPERATIONS
        </VeyvizText>
        <VeyvizText variant="title" numberOfLines={2}>
          {siteLabel}
        </VeyvizText>
      </View>
      <View style={[styles.headerActions, compact && styles.headerActionsCompact]}>
        <HeaderLink label="Notifications" onPress={onOpenNotifications} />
        <HeaderLink label="Settings" onPress={onOpenSettings} />
      </View>
    </View>
  );
}

function StatusStrip({ data }: { readonly data: MobileDashboardResponse }) {
  const current = data.cameras.completeness === 'complete';
  return (
    <View accessibilityLabel="Dashboard snapshot status" style={styles.statusStrip}>
      <View style={[styles.statusDot, !current && styles.statusDotWarning]} />
      <VeyvizText variant="label" tone={current ? 'success' : 'warning'} style={styles.statusCopy}>
        OWNER SNAPSHOT: {current ? 'CURRENT' : data.cameras.completeness.toUpperCase()}
      </VeyvizText>
      <VeyvizText variant="label" tone="secondary">
        UPDATED {new Date(data.generatedAt).toLocaleString().toUpperCase()}
      </VeyvizText>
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
    readonly onPress?: () => void;
  }[];
}) {
  return (
    <View accessibilityLabel="Operational totals" style={styles.metricGrid}>
      {items.map((item) => {
        const content = (
          <>
            <VeyvizText variant="headline">{dashboardTotalLabel(item.section)}</VeyvizText>
            <VeyvizText variant="label" tone="secondary" style={styles.metricLabel}>
              {item.label}
            </VeyvizText>
            <VeyvizText tone="secondary">{dashboardSectionSummary(item.section)}</VeyvizText>
          </>
        );
        return item.onPress ? (
          <Pressable
            accessibilityLabel={`${item.label}. ${dashboardTotalLabel(item.section)}. ${dashboardSectionSummary(item.section)}`}
            accessibilityRole="button"
            key={item.label}
            onPress={item.onPress}
            style={({ pressed }) => [
              styles.metricCard,
              compact && styles.metricCardCompact,
              pressed && styles.pressed,
            ]}
          >
            {content}
          </Pressable>
        ) : (
          <View key={item.label} style={[styles.metricCard, compact && styles.metricCardCompact]}>
            {content}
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
    <ScreenCard style={styles.previewCard}>
      <View style={styles.previewHeader}>
        <View style={styles.previewCopy}>
          <VeyvizText variant="label" tone="success">
            LIVE CAMERA
          </VeyvizText>
          <VeyvizText variant="title" numberOfLines={2}>
            {camera.location.cameraName}
          </VeyvizText>
          {location ? (
            <VeyvizText tone="secondary" numberOfLines={2}>
              {location}
            </VeyvizText>
          ) : null}
        </View>
        <HeaderLink label="Open Live" onPress={onOpen} />
      </View>
      <LiveVideoSurface
        cameraName={camera.location.cameraName}
        cameraResourceId={camera.identity.resourceId}
        style={styles.previewVideo}
      />
    </ScreenCard>
  );
}

function DashboardSectionHeading({
  title,
  trailing,
}: {
  readonly title: string;
  readonly trailing?: ReactNode;
}) {
  return (
    <View style={styles.sectionHeading}>
      <VeyvizText variant="title" style={styles.sectionTitle}>
        {title}
      </VeyvizText>
      {trailing}
    </View>
  );
}

function HeaderLink({ label, onPress }: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.headerLink, pressed && styles.pressed]}
    >
      <VeyvizText variant="label" tone="accent">
        {label.toUpperCase()}
      </VeyvizText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  scroll: { flex: 1 },
  content: {
    alignSelf: 'center',
    gap: spacing.md,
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
    gap: spacing.md,
    justifyContent: 'space-between',
    minHeight: 64,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  headerCompact: { alignItems: 'flex-start', flexDirection: 'column' },
  headerCopy: { flex: 1, gap: 2, minWidth: 0 },
  headerActions: { flexDirection: 'row', gap: spacing.sm },
  headerActionsCompact: { alignSelf: 'stretch', flexWrap: 'wrap' },
  headerLink: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  sectionKicker: { letterSpacing: 1, textTransform: 'uppercase' },
  statusStrip: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  statusDot: { backgroundColor: colors.success, borderRadius: radii.circle, height: 8, width: 8 },
  statusDotWarning: { backgroundColor: colors.warning },
  statusCopy: { flexGrow: 1 },
  sectionHeading: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
    minHeight: dimensions.minimumTouchTarget,
  },
  sectionTitle: { flex: 1 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  metricCard: {
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexBasis: '30%',
    flexGrow: 1,
    gap: spacing.xs,
    minHeight: 132,
    minWidth: 180,
    padding: spacing.md,
  },
  metricCardCompact: { flexBasis: '46%', minWidth: 140 },
  metricLabel: { letterSpacing: 0.7, textTransform: 'uppercase' },
  previewCard: { overflow: 'hidden', padding: 0 },
  previewHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
    padding: spacing.md,
  },
  previewCopy: { flex: 1, gap: spacing.xs, minWidth: 0 },
  previewVideo: { aspectRatio: 16 / 9, minHeight: 0 },
  analyticsSection: { gap: spacing.sm },
  analyticsCard: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.outlineVariant,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.md,
    minHeight: 76,
    padding: spacing.md,
  },
  analyticsMark: {
    alignItems: 'center',
    borderColor: colors.primary,
    borderRadius: radii.lg,
    borderWidth: 1,
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  analyticsCopy: { flex: 1, gap: spacing.xs, minWidth: 0 },
  analyticsTitle: { fontWeight: '600' },
  stateCanvas: {
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
    justifyContent: 'center',
    padding: spacing.md,
  },
  stateCard: {
    alignItems: 'stretch',
    alignSelf: 'center',
    maxWidth: 560,
    paddingVertical: spacing.lg,
    width: '100%',
  },
  centerText: { textAlign: 'center' },
  loadingMark: {
    alignSelf: 'center',
    backgroundColor: colors.primary,
    borderRadius: radii.circle,
    height: 12,
    width: 12,
  },
  pressed: { opacity: 0.82 },
});
