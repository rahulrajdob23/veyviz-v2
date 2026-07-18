import { Pressable, StyleSheet, View } from 'react-native';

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
  const activeStep = props.status === 'running' ? 1 : 0;

  if (props.status === 'setup') {
    return (
      <AdditionalScreenLayout
        title="Export Setup"
        subtitle={props.cameraLabel}
        onBack={props.onBack}
      >
        <VeyvizText color="onSurfaceVariant">
          Configure the supported secure video extraction.
        </VeyvizText>
        <ScreenCard>
          <ScreenSectionTitle title="1. Authorized source" icon="description" />
          <KeyValue label="Recording" value={props.recordingId} />
          <KeyValue label="Camera" value={props.cameraLabel} />
          <VeyvizText color="textSecondary">
            Export audit identity and policy remain owned by the recording service; the mobile client
            does not invent local-only case metadata.
          </VeyvizText>
        </ScreenCard>
        <ScreenCard>
          <ScreenSectionTitle title="2. Format" icon="movie" />
          <View style={styles.optionSelected}>
            <MaterialIcon name="radio-button-checked" size={22} tone="primary" />
            <View style={styles.optionCopy}>
              <VeyvizText color="textPrimary" weight="700">
                Standard MP4
              </VeyvizText>
              <VeyvizText color="textSecondary">
                Authenticated export proxy and native protected download
              </VeyvizText>
            </View>
          </View>
          <View style={styles.optionDisabled}>
            <MaterialIcon name="lock" size={20} tone="warning" />
            <View style={styles.optionCopy}>
              <VeyvizText color="warning" weight="700">
                Native signed package unavailable
              </VeyvizText>
              <VeyvizText color="textSecondary">
                The owner API currently accepts non-watermarked MP4 only.
              </VeyvizText>
            </View>
          </View>
        </ScreenCard>
        <ScreenCard>
          <ScreenSectionTitle title="3. Export policy" icon="security" />
          <VeyvizText color="textSecondary">
            The server binds this request to the current tenant, principal, recording, camera scope,
            and idempotency key. The downloaded file remains in protected temporary storage.
          </VeyvizText>
        </ScreenCard>
        <View style={styles.actions}>
          <ActionButton label="Cancel" variant="secondary" fullWidth onPress={props.onBack} />
          <ActionButton
            label="Initiate export"
            fullWidth
            loading={props.busy}
            onPress={props.onInitiate}
            leadingIcon={<MaterialIcon name="download" tone="onPrimaryContainer" />}
          />
        </View>
      </AdditionalScreenLayout>
    );
  }

  if (props.status === 'downloaded' || props.status === 'shared') {
    return (
      <AdditionalScreenLayout
        title="Export Complete"
        subtitle={props.recordingId}
        onBack={props.onBack}
      >
        <ScreenCard accent="success">
          <View style={styles.completeHeading}>
            <MaterialIcon name="check-circle" size={30} tone="success" />
            <View style={styles.optionCopy}>
              <VeyvizText variant="monoLabelLg" color="success" weight="700" uppercase>
                Export package ready
              </VeyvizText>
              <VeyvizText color="textPrimary">
                The requested video segment is ready in protected temporary storage.
              </VeyvizText>
            </View>
          </View>
        </ScreenCard>
        <ScreenCard>
          <ScreenSectionTitle title="Package details" icon="folder-zip" />
          <KeyValue label="Recording" value={props.recordingId} />
          <KeyValue label="Camera" value={props.cameraLabel} />
          <KeyValue label="Filename" value={props.fileName || 'Protected MP4 export'} />
          <KeyValue
            label="Status"
            value={props.status === 'shared' ? 'Shared through native sheet' : 'Downloaded'}
          />
        </ScreenCard>
        <ActionButton
          label="Download again"
          fullWidth
          loading={props.busy}
          onPress={props.onDownloadAgain}
          leadingIcon={<MaterialIcon name="download" tone="onPrimaryContainer" />}
        />
        <ActionButton
          label="Share"
          variant="secondary"
          fullWidth
          loading={props.busy}
          onPress={props.onShare}
          leadingIcon={<MaterialIcon name="share" tone="primary" />}
        />
        <ScreenCard>
          <VeyvizText color="textSecondary">
            Protected temporary exports are removed on backgrounding, navigation cleanup, logout, or
            expiry.
          </VeyvizText>
        </ScreenCard>
      </AdditionalScreenLayout>
    );
  }

  const failed = props.status === 'failed';
  return (
    <AdditionalScreenLayout
      title="Export Progress"
      subtitle={props.recordingId}
      onBack={props.onBack}
    >
      <ScreenCard accent={failed ? 'critical' : 'warning'}>
        <View style={styles.progressHeader}>
          <VeyvizText variant="headlineLgMobile" color={failed ? 'error' : 'warning'} weight="700">
            {failed
              ? 'Export failed'
              : props.status === 'monitoring_paused'
                ? 'Status monitoring paused'
                : props.status === 'queued' ? 'Queued' : 'Preparing secure MP4'}
          </VeyvizText>
          <VeyvizText variant="monoLabelLg" color="textSecondary">
            {props.cameraLabel}
          </VeyvizText>
        </View>
        <VeyvizText color="textSecondary">
          {props.message ||
            (failed
              ? 'The recording export could not be completed.'
              : 'The export continues on the server if you leave this screen.')}
        </VeyvizText>
      </ScreenCard>
      <ScreenCard>
        <ScreenSectionTitle title="Pipeline" icon="account-tree" />
        <View style={styles.pipeline}>
          {['Queued', 'Preparing', 'Ready'].map((step, index) => (
            <View key={step} style={styles.pipelineStep}>
              <View
                style={[styles.pipelineDot, activeStep >= index && styles.pipelineDotActive]}
              />
              <VeyvizText
                variant="monoLabelSm"
                color={activeStep >= index ? 'textPrimary' : 'textSecondary'}
                uppercase
              >
                {step}
              </VeyvizText>
            </View>
          ))}
        </View>
      </ScreenCard>
      <ActionButton
        label={failed ? 'Retry export' : props.status === 'monitoring_paused' ? 'Check status' : 'Refresh status'}
        variant="secondary"
        fullWidth
        loading={props.busy}
        onPress={props.onRefresh}
        leadingIcon={<MaterialIcon name="refresh" tone="primary" />}
      />
    </AdditionalScreenLayout>
  );
}

function KeyValue(props: { label: string; value: string }) {
  return (
    <View style={styles.keyValue}>
      <VeyvizText variant="monoLabelSm" color="textSecondary" uppercase>
        {props.label}
      </VeyvizText>
      <VeyvizText color="textPrimary" weight="600" style={styles.optionCopy}>
        {props.value}
      </VeyvizText>
    </View>
  );
}

const styles = StyleSheet.create({
  optionSelected: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.primaryContainer,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    padding: spacing.stackMd,
  },
  optionDisabled: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    opacity: 0.78,
    padding: spacing.stackMd,
  },
  optionCopy: { flex: 1, minWidth: 0 },
  actions: { gap: spacing.stackSm },
  completeHeading: { alignItems: 'flex-start', flexDirection: 'row', gap: spacing.stackSm },
  keyValue: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: borders.hairline,
    flexDirection: 'row',
    gap: spacing.stackSm,
    justifyContent: 'space-between',
    paddingTop: spacing.stackSm,
  },
  progressHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.stackSm,
    justifyContent: 'space-between',
  },
  pipeline: { flexDirection: 'row', justifyContent: 'space-between' },
  pipelineStep: { alignItems: 'center', flex: 1, gap: spacing.stackSm },
  pipelineDot: {
    backgroundColor: colors.surfaceContainerHighest,
    borderColor: colors.borderMuted,
    borderRadius: 999,
    borderWidth: 2,
    height: 28,
    width: 28,
  },
  pipelineDotActive: { backgroundColor: colors.warning, borderColor: colors.warning },
});
