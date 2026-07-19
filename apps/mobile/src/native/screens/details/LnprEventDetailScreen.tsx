import { Image, Pressable, StyleSheet, View } from 'react-native';

import { ActionButton, MaterialIcon, VeyvizText } from '../../components';
import { borders, colors, radii, spacing } from '../../theme';
import {
  DetailActions,
  DetailFieldGrid,
  DetailScreenLayout,
  DetailSection,
} from './DetailPrimitives';
import type { DetailCapture, DetailField, DetailViewState } from './types';

export interface LnprEventDetailModel {
  readonly id: string;
  readonly cameraId?: string;
  readonly plate: string;
  readonly statusLabel: string;
  readonly statusMessage: string;
  readonly variant?: 'standard' | 'critical';
  readonly matchLabel?: string;
  readonly location: string;
  readonly fields: readonly DetailField[];
  readonly captures: readonly DetailCapture[];
  readonly evidence?: {
    readonly state: 'available' | 'restricted' | 'missing' | 'processing';
    readonly message: string;
    /** Opaque reference passed only to the authenticated mobile media proxy. */
    readonly ownerRef?: string;
    readonly alertRef?: string;
    readonly evidenceRef?: string;
  };
  readonly sightings?: readonly {
    readonly id: string;
    readonly location: string;
    readonly timestamp: string;
  }[];
}

export interface LnprEventDetailScreenProps {
  readonly state: DetailViewState;
  readonly event?: LnprEventDetailModel;
  readonly onBack?: () => void;
  readonly onRetry?: () => void;
  readonly onShare?: () => void;
  readonly onHistory?: () => void;
  readonly onLive?: () => void;
  readonly onFlag?: () => void;
  readonly onReviewEvidence?: () => void;
  readonly onViewProfile?: () => void;
  readonly onDismissMatch?: () => void;
  readonly onSightingPress?: (sightingId: string) => void;
}

export function LnprEventDetailScreen({
  state,
  event,
  onBack,
  onRetry,
  onShare,
  onHistory,
  onLive,
  onFlag,
  onReviewEvidence,
  onViewProfile,
  onDismissMatch,
  onSightingPress,
}: LnprEventDetailScreenProps) {
  const resolvedState: DetailViewState =
    state.status === 'ready' && !event ? { status: 'empty' } : state;
  const critical =
    event?.variant === 'critical' ||
    (event?.variant !== 'standard' &&
      /critical|watch|restrict|deny|hit/i.test(event?.statusLabel ?? ''));
  return (
    <DetailScreenLayout
      title={event?.location ?? 'LNPR event'}
      eyebrow={event?.id}
      badge={
        event ? { label: event.statusLabel, tone: critical ? 'critical' : 'primary' } : undefined
      }
      state={resolvedState}
      emptyTitle="LNPR event not found"
      emptyMessage="No matching vehicle event is available in the selected scope."
      onBack={onBack}
      onStateAction={onRetry}
    >
      {event ? (
        <>
          {critical ? (
            <View style={styles.criticalBanner}>
              <View style={styles.criticalIdentity}>
                <View style={[styles.plate, styles.criticalPlate]}>
                  <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
                    {event.plate}
                  </VeyvizText>
                </View>
                <View style={styles.criticalCopy}>
                  <VeyvizText
                    variant="headlineMd"
                    color="surfaceContainerLowest"
                    weight="700"
                    uppercase
                  >
                    {event.statusLabel}
                  </VeyvizText>
                  {event.matchLabel ? (
                    <VeyvizText color="surfaceContainerLowest" weight="600">
                      {event.matchLabel}
                    </VeyvizText>
                  ) : null}
                </View>
              </View>
              <VeyvizText color="surfaceContainerLowest">{event.statusMessage}</VeyvizText>
              {onViewProfile || onDismissMatch ? (
                <DetailActions>
                  {onViewProfile ? (
                    <ActionButton
                      label="View profile"
                      variant="secondary"
                      onPress={onViewProfile}
                    />
                  ) : null}
                  {onDismissMatch ? (
                    <ActionButton
                      label="Dismiss match"
                      variant="secondary"
                      onPress={onDismissMatch}
                    />
                  ) : null}
                </DetailActions>
              ) : null}
            </View>
          ) : (
            <DetailSection>
              <VeyvizText variant="monoLabelLg" color="primary" uppercase>
                {event.statusLabel}
              </VeyvizText>
              <VeyvizText color="textSecondary">{event.statusMessage}</VeyvizText>
              <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
                License plate
              </VeyvizText>
              <View style={styles.plate}>
                <VeyvizText variant="headlineLg" color="surfaceContainerLowest" weight="700">
                  {event.plate}
                </VeyvizText>
              </View>
            </DetailSection>
          )}
          <DetailSection title={critical ? 'Triage data' : 'Visit data'}>
            <DetailFieldGrid fields={event.fields} />
          </DetailSection>
          <DetailActions>
            {!critical && onShare ? (
              <ActionButton
                label="Share"
                variant="secondary"
                leadingIcon={<MaterialIcon name="share" tone="textSecondary" />}
                onPress={onShare}
              />
            ) : null}
            {onHistory ? (
              <ActionButton
                label="Vehicle history"
                variant="secondary"
                leadingIcon={<MaterialIcon name="history" tone="textSecondary" />}
                onPress={onHistory}
              />
            ) : null}
            {onReviewEvidence && event.evidence?.state === 'available' ? (
              <ActionButton
                label="Review evidence"
                variant="primary"
                leadingIcon={<MaterialIcon name="visibility" tone="onPrimaryContainer" />}
                onPress={onReviewEvidence}
              />
            ) : null}
            {onLive ? (
              <ActionButton
                label="Live feed"
                variant="ghost"
                leadingIcon={<MaterialIcon name="videocam" tone="primary" />}
                onPress={onLive}
              />
            ) : null}
            {critical && onFlag ? (
              <ActionButton
                label="Escalate"
                variant="secondary"
                leadingIcon={<MaterialIcon name="flag" tone="textSecondary" />}
                onPress={onFlag}
              />
            ) : null}
          </DetailActions>
          {event.captures.length ? (
            <VeyvizText variant="monoLabelSm" color="textSecondary" weight="700" uppercase>
              {critical ? 'Evidence Feed' : 'Entry and Exit Evidence'}
            </VeyvizText>
          ) : null}
          {event.captures.map((capture) => (
            <DetailSection
              key={capture.id}
              title={`${capture.label}  ${capture.timestamp}`}
              icon={capture.label.toLowerCase().includes('entry') ? 'login' : 'logout'}
            >
              {capture.imageUri ? (
                <Image
                  source={{ uri: capture.imageUri }}
                  accessibilityLabel={capture.imageAccessibilityLabel}
                  resizeMode="cover"
                  style={styles.capture}
                />
              ) : (
                <View style={[styles.capture, styles.captureFallback]}>
                  <MaterialIcon name="image-not-supported" size={36} tone="textSecondary" />
                </View>
              )}
              {capture.metadata ? (
                <VeyvizText variant="monoLabelSm" color="textSecondary">
                  {capture.metadata}
                </VeyvizText>
              ) : null}
            </DetailSection>
          ))}
          {event.sightings?.length ? (
            <DetailSection
              title={critical ? 'Related sightings' : 'Recent sightings'}
              icon="location-on"
            >
              {event.sightings.map((sighting) =>
                onSightingPress ? (
                  <Pressable
                    accessibilityLabel={`Open sighting at ${sighting.location}`}
                    accessibilityRole="button"
                    key={sighting.id}
                    onPress={() => onSightingPress(sighting.id)}
                    style={({ pressed }) => [
                      styles.sighting,
                      pressed ? styles.sightingPressed : undefined,
                    ]}
                  >
                    <SightingCopy location={sighting.location} timestamp={sighting.timestamp} />
                    <MaterialIcon name="chevron-right" tone="textSecondary" />
                  </Pressable>
                ) : (
                  <View key={sighting.id} style={styles.sighting}>
                    <SightingCopy location={sighting.location} timestamp={sighting.timestamp} />
                  </View>
                ),
              )}
            </DetailSection>
          ) : null}
        </>
      ) : null}
    </DetailScreenLayout>
  );
}

function SightingCopy({
  location,
  timestamp,
}: {
  readonly location: string;
  readonly timestamp: string;
}) {
  return (
    <View style={styles.sightingCopy}>
      <VeyvizText variant="bodyLg" color="textPrimary" weight="600">
        {location}
      </VeyvizText>
      <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
        {timestamp}
      </VeyvizText>
    </View>
  );
}

const styles = StyleSheet.create({
  criticalBanner: {
    backgroundColor: colors.critical,
    borderColor: colors.critical,
    borderRadius: radii.xl,
    borderWidth: borders.hairline,
    gap: spacing.stackMd,
    padding: spacing.stackMd,
  },
  criticalIdentity: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  criticalCopy: { flex: 1, gap: spacing.unit, minWidth: 140 },
  plate: {
    alignSelf: 'flex-start',
    backgroundColor: colors.onSurface,
    borderColor: colors.outline,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    minWidth: 160,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.stackSm,
  },
  criticalPlate: {
    backgroundColor: colors.white,
    borderColor: colors.white,
    maxWidth: '100%',
    minWidth: 140,
  },
  capture: {
    aspectRatio: 16 / 9,
    backgroundColor: colors.black,
    borderRadius: radii.lg,
    width: '100%',
  },
  captureFallback: { alignItems: 'center', justifyContent: 'center' },
  sighting: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 52,
    paddingVertical: spacing.sm,
  },
  sightingCopy: { flex: 1, minWidth: 0 },
  sightingPressed: { backgroundColor: colors.surfaceContainerHigh },
});
