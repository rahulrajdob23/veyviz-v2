import { StyleSheet, View } from 'react-native';

import { ActionButton, MaterialIcon, VeyvizText } from '../components';
import { borders, colors, radii, spacing } from '../theme';
import {
  AdditionalScreenLayout,
  ScreenCard,
  ScreenSectionTitle,
} from './AdditionalScreenPrimitives';

export type ExportWorkflowStatus =
  | 'setup'
  | 'queued'
  | 'running'
  | 'monitoring_paused'
  | 'downloaded'
  | 'shared'
  | 'failed';

export interface ExportWorkflowScreenProps {
  readonly recordingId: string;
  readonly recordingTitle: string;
  readonly cameraLabel: string;
  readonly status: ExportWorkflowStatus;
  readonly progressPercent: number;
  readonly message?: string;
  readonly fileName?: string;
  readonly exportTitle?: string;
  readonly reason?: string;
  readonly busy?: boolean;
  readonly onBack: () => void;
  readonly onInitiate: () => void;
  readonly onRefresh: () => void;
  readonly onDownloadAgain: () => void;
  readonly onShare: () => void;
}

export function ExportWorkflowScreen(props: ExportWorkflowScreenProps) {
  if (props.status === 'setup') return <ExportSetup {...props} />;
  if (props.status === 'downloaded' || props.status === 'shared')
    return <ExportComplete {...props} />;
  return <ExportProgress {...props} />;
}

function ExportSetup(props: ExportWorkflowScreenProps) {
  return (
    <AdditionalScreenLayout title="Export Setup" subtitle={props.cameraLabel} onBack={props.onBack}>
      <VeyvizText color="textSecondary">
        Configure parameters for secure video extraction.
      </VeyvizText>
      <ScreenCard>
        <ScreenSectionTitle title="1. Metadata" icon="description" />
        <ReadOnlyField
          label="Export Title (Required)"
          value={props.exportTitle || props.recordingTitle || 'Not supplied by recording owner'}
        />
        <ReadOnlyField
          label="Export Reason (Required for Audit)"
          value={props.reason || 'Not supplied by recording owner'}
          warning={!props.reason}
        />
      </ScreenCard>
      <ScreenCard>
        <ScreenSectionTitle title="2. Format" icon="movie" />
        <Option checked title="Standard (MP4)" detail="Universal playback, lower fidelity" />
        <Option
          title="Native (SEC) — Unavailable"
          detail="Cryptographically signed; requires proprietary player."
          disabled
        />
      </ScreenCard>
      <ScreenCard>
        <ScreenSectionTitle title="3. Redaction" icon="security" />
        <Option
          title="Auto-blur Faces — Unavailable"
          detail="Redaction is not exposed by the current recording export owner."
          disabled
        />
        <Option
          title="Auto-blur License Plates — Unavailable"
          detail="Redaction is not exposed by the current recording export owner."
          disabled
        />
        <VeyvizText variant="micro" color="warning">
          Auto-redaction increases processing time. Manual review is recommended before
          dissemination.
        </VeyvizText>
      </ScreenCard>
      <View style={styles.actions}>
        <ActionButton label="Cancel" variant="secondary" fullWidth onPress={props.onBack} />
        <ActionButton
          label="Initiate Export"
          fullWidth
          loading={props.busy}
          onPress={props.onInitiate}
          leadingIcon={<MaterialIcon name="download" tone="onPrimaryContainer" />}
        />
      </View>
    </AdditionalScreenLayout>
  );
}

function ExportProgress(props: ExportWorkflowScreenProps) {
  const failed = props.status === 'failed';
  const progress = Math.max(0, Math.min(100, Math.round(props.progressPercent)));
  const active =
    progress >= 100 ? 4 : progress >= 75 ? 3 : progress >= 50 ? 2 : progress > 0 ? 1 : 0;
  const labels = ['Queued', 'Rendering', 'Watermarking', 'Packaging', 'Ready'];
  return (
    <AdditionalScreenLayout
      title="Export Progress"
      subtitle={props.recordingTitle}
      onBack={props.onBack}
    >
      <View style={styles.statusRow}>
        <VeyvizText variant="micro" color={failed ? 'error' : 'warning'} weight="700" uppercase>
          {failed
            ? 'Failed'
            : props.status === 'monitoring_paused'
              ? 'Monitoring Paused'
              : 'In Progress'}
        </VeyvizText>
        <VeyvizText variant="monoLabelSm" color="textSecondary">
          ID: {props.recordingId}
        </VeyvizText>
      </View>
      <ScreenCard accent={failed ? 'critical' : 'primary'}>
        <View style={styles.metrics}>
          <ReadOnlyField label="Format" value="MP4 (H.264)" />
          <ReadOnlyField label="Source" value={props.cameraLabel} />
        </View>
        <View style={styles.progressHeading}>
          <VeyvizText variant="headlineMd" color="textPrimary" weight="700">
            {failed ? 'Export Failed' : 'Rendering'}
          </VeyvizText>
          <VeyvizText variant="headlineLg" color={failed ? 'error' : 'primary'} weight="700">
            {progress}%
          </VeyvizText>
        </View>
        <View
          accessibilityLabel={`Export progress ${progress}%`}
          accessibilityRole="progressbar"
          style={styles.progressTrack}
        >
          <View style={[styles.progressFill, { width: `${progress}%` }]} />
        </View>
        <VeyvizText color="textSecondary">
          {props.message ||
            (failed
              ? 'The recording export could not be completed.'
              : 'The export continues securely on the server.')}
        </VeyvizText>
      </ScreenCard>
      <View style={styles.pipeline}>
        {labels.map((label, index) => (
          <View key={label} style={styles.pipelineStep}>
            <View style={[styles.pipelineDot, index <= active && styles.pipelineDotActive]} />
            <VeyvizText
              variant="micro"
              color={index <= active ? 'textPrimary' : 'textSecondary'}
              uppercase
            >
              {label}
            </VeyvizText>
          </View>
        ))}
      </View>
      <ScreenCard>
        <VeyvizText color="textSecondary">
          You can leave this screen safely. The export process will continue in the background. A
          notification will be sent when the file is ready for download.
        </VeyvizText>
      </ScreenCard>
      <ActionButton
        label={
          failed
            ? 'Retry Export'
            : props.status === 'monitoring_paused'
              ? 'Check Status'
              : 'Refresh Status'
        }
        variant="secondary"
        fullWidth
        loading={props.busy}
        onPress={props.onRefresh}
        leadingIcon={<MaterialIcon name="refresh" tone="primary" />}
      />
    </AdditionalScreenLayout>
  );
}

function ExportComplete(props: ExportWorkflowScreenProps) {
  return (
    <AdditionalScreenLayout
      title="Export Complete"
      subtitle={props.recordingId}
      onBack={props.onBack}
    >
      <ScreenCard accent="success">
        <View style={styles.completeHeading}>
          <MaterialIcon name="check-circle" size={38} tone="success" />
          <View style={styles.flex}>
            <VeyvizText variant="monoLabelSm" color="success" weight="700">
              EXPORT_PACKAGE_READY
            </VeyvizText>
            <VeyvizText color="textPrimary">
              The requested video segment has been processed and is ready for secure download or
              sharing.
            </VeyvizText>
          </View>
        </View>
      </ScreenCard>
      <ScreenCard>
        <ScreenSectionTitle title="Package Details" icon="folder-zip" />
        <ReadOnlyField label="Filename" value={props.fileName || 'Protected MP4 export'} />
        <ReadOnlyField label="Recording" value={props.recordingId} />
        <ReadOnlyField label="Source" value={props.cameraLabel} />
        <ReadOnlyField
          label="Status"
          value={props.status === 'shared' ? 'Shared through native sheet' : 'Downloaded'}
        />
      </ScreenCard>
      <ScreenCard>
        <ScreenSectionTitle title="Evidence Metadata" icon="verified" />
        <ReadOnlyField label="SHA-256 Hash" value="Provided by secure download receipt" />
        <ReadOnlyField label="Operator ID" value="Bound by export service" />
      </ScreenCard>
      <ActionButton
        label="Download Package"
        fullWidth
        loading={props.busy}
        onPress={props.onDownloadAgain}
        leadingIcon={<MaterialIcon name="download" tone="onPrimaryContainer" />}
      />
      <ActionButton label="View Evidence (Unavailable)" variant="secondary" fullWidth disabled />
      <ActionButton
        label="Share Package"
        variant="secondary"
        fullWidth
        loading={props.busy}
        onPress={props.onShare}
        leadingIcon={<MaterialIcon name="share" tone="primary" />}
      />
      <ActionButton label="Copy Link (Pending)" variant="secondary" fullWidth disabled />
      <ScreenCard>
        <VeyvizText variant="micro" color="textSecondary">
          Exports remain on the secure server according to the tenant retention policy. Protected
          temporary copies on this device are removed on backgrounding, navigation cleanup, logout,
          or expiry.
        </VeyvizText>
      </ScreenCard>
    </AdditionalScreenLayout>
  );
}

function ReadOnlyField(props: { label: string; value: string; warning?: boolean }) {
  return (
    <View style={styles.field}>
      <VeyvizText variant="micro" color="textSecondary" uppercase>
        {props.label}
      </VeyvizText>
      <VeyvizText color={props.warning ? 'warning' : 'textPrimary'} weight="600">
        {props.value}
      </VeyvizText>
    </View>
  );
}
function Option(props: { checked?: boolean; title: string; detail: string; disabled?: boolean }) {
  return (
    <View
      accessibilityState={{ checked: props.checked, disabled: props.disabled }}
      style={[styles.option, props.disabled && styles.disabled]}
    >
      <MaterialIcon
        name={
          props.checked
            ? 'radio-button-checked'
            : props.disabled
              ? 'lock'
              : 'radio-button-unchecked'
        }
        tone={props.checked ? 'primary' : props.disabled ? 'warning' : 'textSecondary'}
      />
      <View style={styles.flex}>
        <VeyvizText color={props.disabled ? 'warning' : 'textPrimary'} weight="700">
          {props.title}
        </VeyvizText>
        <VeyvizText variant="micro" color="textSecondary">
          {props.detail}
        </VeyvizText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.stackSm },
  field: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    gap: spacing.xs,
    paddingTop: spacing.sm,
  },
  option: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.stackMd,
  },
  disabled: { opacity: 0.65 },
  flex: { flex: 1, minWidth: 0 },
  statusRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    justifyContent: 'space-between',
  },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.stackMd },
  progressHeading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  progressTrack: {
    backgroundColor: colors.surfaceContainerHighest,
    borderRadius: radii.full,
    height: 12,
    overflow: 'hidden',
  },
  progressFill: { backgroundColor: colors.primary, height: '100%' },
  pipeline: { flexDirection: 'row', justifyContent: 'space-between' },
  pipelineStep: { alignItems: 'center', flex: 1, gap: spacing.xs },
  pipelineDot: {
    backgroundColor: colors.surfaceContainerHighest,
    borderColor: colors.borderMuted,
    borderRadius: 999,
    borderWidth: 2,
    height: 24,
    width: 24,
  },
  pipelineDotActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  completeHeading: { alignItems: 'center', flexDirection: 'row', gap: spacing.sm },
  centered: { textAlign: 'center' },
});
