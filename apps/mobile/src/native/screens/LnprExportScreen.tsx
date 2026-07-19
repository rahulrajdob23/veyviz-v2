import { Image, Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';

import { ActionButton, MaterialIcon, VeyvizText } from '../components';
import { borders, colors, dimensions, radii, spacing } from '../theme';
import {
  AdditionalScreenLayout,
  ScreenCard,
  ScreenSectionTitle,
} from './AdditionalScreenPrimitives';

export interface LnprExportScreenProps {
  readonly eventId: string;
  readonly cameraLabel: string;
  readonly plate: string;
  readonly evidenceImageUri?: string;
  readonly timestamp: string;
  readonly confidenceLabel?: string;
  readonly zoneLabel?: string;
  readonly reason: string;
  readonly includeSnapshots: boolean;
  readonly includeConfidenceScores: boolean;
  readonly includeRelatedSightings: boolean;
  readonly redactMetadata: boolean;
  readonly busy?: boolean;
  readonly onBack: () => void;
  readonly onReasonChange: (value: string) => void;
  readonly onToggleSnapshots: () => void;
  readonly onToggleConfidenceScores: () => void;
  readonly onToggleRelatedSightings: () => void;
  readonly onToggleRedactMetadata: () => void;
  readonly onExport?: () => void;
}

export function LnprExportScreen(props: LnprExportScreenProps) {
  const ready = Boolean(props.onExport && props.reason.trim());
  return (
    <AdditionalScreenLayout
      title="Export LNPR Evidence"
      onBack={props.onBack}
      headerAction={
        <Pressable
          accessibilityLabel="More export actions unavailable"
          accessibilityRole="button"
          accessibilityState={{ disabled: true }}
          disabled
          style={styles.headerAction}
        >
          <MaterialIcon name="more-vert" tone="textSecondary" />
        </Pressable>
      }
    >
      <View style={styles.evidenceFrame}>
        {props.evidenceImageUri ? (
          <Image
            accessibilityLabel={`LNPR evidence for ${props.plate}`}
            resizeMode="cover"
            source={{ uri: props.evidenceImageUri }}
            style={styles.evidenceImage}
          />
        ) : (
          <View
            accessibilityLabel="LNPR evidence preview unavailable"
            accessible
            style={styles.evidencePlaceholder}
          >
            <MaterialIcon name="image-not-supported" size={30} tone="textSecondary" />
            <VeyvizText variant="monoLabelSm" color="textSecondary">
              EVIDENCE PREVIEW UNAVAILABLE
            </VeyvizText>
          </View>
        )}
        <View style={styles.evidenceFooter}>
          <VeyvizText variant="monoLabelSm" color="primary" weight="700">
            {props.cameraLabel}
          </VeyvizText>
          <VeyvizText variant="monoLabelSm" color="textSecondary">
            SECURE LNPR CAPTURE
          </VeyvizText>
        </View>
      </View>
      <ScreenCard accent="primary">
        <View style={styles.identityRow}>
          <View style={styles.identityCopy}>
            <VeyvizText variant="micro" color="textSecondary" uppercase>
              Plate
            </VeyvizText>
            <VeyvizText variant="headlineLg" color="textPrimary" weight="700">
              {props.plate}
            </VeyvizText>
          </View>
          <View style={styles.matchBadge}>
            <VeyvizText variant="micro" color="primary" weight="700" uppercase>
              {props.confidenceLabel || 'Confidence unavailable'}
            </VeyvizText>
          </View>
        </View>
        <KeyValue label="Timestamp" value={props.timestamp} />
        <KeyValue label="Zone" value={props.zoneLabel || 'Unavailable'} />
      </ScreenCard>

      <ScreenCard>
        <ScreenSectionTitle icon="tune" title="Export Configuration" />
        <ToggleRow
          checked={props.includeSnapshots}
          label="Include Snapshots"
          detail="Attach high-res overview and plate crop"
          onPress={props.onToggleSnapshots}
        />
        <ToggleRow
          checked={props.includeConfidenceScores}
          label="Include Confidence Scores"
          detail="Embed ML model confidence metrics"
          onPress={props.onToggleConfidenceScores}
        />
        <ToggleRow
          checked={props.includeRelatedSightings}
          label="Related Sightings (24h)"
          detail="Append recent detections for this plate"
          onPress={props.onToggleRelatedSightings}
        />
        <ToggleRow
          checked={props.redactMetadata}
          label="Redact Metadata"
          detail="Remove location and camera names"
          onPress={props.onToggleRedactMetadata}
        />
      </ScreenCard>

      <View style={styles.fieldGroup}>
        <VeyvizText variant="monoLabelSm" color="textPrimary" weight="700">
          Reason for Export (Required) *
        </VeyvizText>
        <TextInput
          accessibilityLabel="Reason for LNPR evidence export"
          multiline
          onChangeText={props.onReasonChange}
          placeholder="Enter justification for forensic log..."
          placeholderTextColor={colors.textSecondary}
          style={styles.reasonInput}
          value={props.reason}
        />
        <VeyvizText variant="monoLabelSm" color="textSecondary">
          Share Recipient
        </VeyvizText>
        <View
          accessibilityLabel="Direct sharing unavailable"
          accessibilityState={{ disabled: true }}
          style={styles.disabledRecipient}
        >
          <MaterialIcon name="mail-outline" tone="textSecondary" />
          <VeyvizText color="textSecondary">Direct sharing disabled via mobile</VeyvizText>
        </View>
      </View>

      <ScreenCard>
        <ScreenSectionTitle icon="data-object" title="Content Preview" />
        <VeyvizText variant="monoLabelSm" color="textSecondary">
          {`{\n  "event_id": "${props.eventId}",\n  "timestamp": "${props.timestamp}",\n  "plate_data": {\n    "text": "${props.plate}",\n    "confidence": "${props.confidenceLabel || 'unavailable'}"\n  },\n  "context": {\n    "camera_id": "${props.cameraLabel}",\n    "zone": "${props.redactMetadata ? 'redacted' : props.zoneLabel || 'unavailable'}"\n  },\n  "attachments": ${props.includeSnapshots ? '["overview", "plate_crop"]' : '[]'}\n}`}
        </VeyvizText>
      </ScreenCard>

      <ActionButton
        accessibilityLabel={ready ? 'Export LNPR evidence' : 'Export backend pending'}
        disabled={!ready}
        fullWidth
        label={ready ? 'Export Evidence' : 'Export Backend Pending'}
        leadingIcon={<MaterialIcon name="download" tone="onPrimaryContainer" />}
        loading={props.busy}
        onPress={ready ? props.onExport : undefined}
      />
      {!props.onExport ? (
        <VeyvizText color="warning" style={styles.centered}>
          Awaiting connection to reporting service.
        </VeyvizText>
      ) : null}
    </AdditionalScreenLayout>
  );
}

function ToggleRow(props: {
  checked: boolean;
  label: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="switch"
      accessibilityState={{ checked: props.checked }}
      onPress={props.onPress}
      style={styles.toggleRow}
    >
      <View style={styles.identityCopy}>
        <VeyvizText color="textPrimary" weight="700">
          {props.label}
        </VeyvizText>
        <VeyvizText variant="micro" color="textSecondary">
          {props.detail}
        </VeyvizText>
      </View>
      <View importantForAccessibility="no-hide-descendants" pointerEvents="none">
        <Switch
          accessible={false}
          trackColor={{ false: colors.surfaceContainerHighest, true: colors.primaryContainer }}
          thumbColor={props.checked ? colors.primary : colors.textSecondary}
          value={props.checked}
        />
      </View>
    </Pressable>
  );
}
function KeyValue(props: { label: string; value: string }) {
  return (
    <View style={styles.keyValue}>
      <VeyvizText variant="micro" color="textSecondary" uppercase>
        {props.label}
      </VeyvizText>
      <VeyvizText variant="monoLabelSm" color="textPrimary" weight="700">
        {props.value}
      </VeyvizText>
    </View>
  );
}

const styles = StyleSheet.create({
  headerAction: {
    alignItems: 'center',
    height: dimensions.minimumTouchTarget,
    justifyContent: 'center',
    width: dimensions.minimumTouchTarget,
  },
  evidenceFrame: {
    aspectRatio: 16 / 9,
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    overflow: 'hidden',
  },
  evidenceImage: { height: '100%', width: '100%' },
  evidencePlaceholder: {
    alignItems: 'center',
    flex: 1,
    gap: spacing.stackSm,
    justifyContent: 'center',
  },
  evidenceFooter: {
    alignItems: 'center',
    backgroundColor: 'rgba(11,14,17,0.88)',
    bottom: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: 0,
    padding: spacing.stackSm,
    position: 'absolute',
    right: 0,
  },
  disabledRecipient: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: dimensions.minimumTouchTarget,
    opacity: 0.58,
    paddingHorizontal: spacing.stackMd,
  },
  identityRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'space-between',
  },
  identityCopy: { flex: 1, gap: spacing.xs, minWidth: 0 },
  matchBadge: {
    borderColor: colors.primary,
    borderRadius: radii.full,
    borderWidth: borders.hairline,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  keyValue: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
  },
  toggleRow: {
    alignItems: 'center',
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: dimensions.minimumTouchTarget,
    paddingVertical: spacing.sm,
  },
  fieldGroup: { gap: spacing.sm },
  reasonInput: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    color: colors.textPrimary,
    minHeight: 104,
    padding: spacing.stackMd,
    textAlignVertical: 'top',
  },
  centered: { textAlign: 'center' },
});
