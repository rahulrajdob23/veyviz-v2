import { getRandomValues } from 'expo-crypto';

import type { MobileApiResult } from '../../services/mobileApiClient';
import {
  NativeMobileMediaHandoffRuntime,
  type SafeRecordingExportState,
} from '../../services/mobileMediaHandoffRuntime';
import { NativeMediaSelectionRuntime } from '../../services/mobileMediaSelectionRuntime';
import { createReactNativeWebRtcVideoAdapter } from '../../services/mobileReactNativeWebRtcAdapter';
import { createExpoRecordingExportDownloadRuntimeFromEnv } from '../../services/mobileRecordingExportDownloadRuntime';
import {
  createExpoRecordingPlaybackRuntimeFromEnv,
  type PrivateRecordingVideoSource,
} from '../../services/mobileRecordingPlaybackRuntime';
import type {
  NativeMobileSessionRuntime,
  NativeSecureStorage,
} from '../../services/mobileSessionRuntime';
import {
  createNativeWhepSessionRuntimeFromEnv,
  type MobileCompatibilityLeaseRenewalEvent,
  type MobileWhepStage,
  type MobileWhepStopReason,
} from '../../services/mobileWhepSessionRuntime';
import type { MobileLiveCameraTarget, VeyvizApiPorts } from '../../services/veyvizPorts';

export type NativeMediaActionState = {
  status: 'connected' | 'buffered' | 'exporting' | 'downloaded' | 'shared' | 'unavailable';
  message: string;
  progressPercent?: number;
  phase?: 'queued' | 'running' | 'completed';
  fileName?: string;
  bytesWritten?: number;
};

type NativeMediaRuntimePort = Pick<
  NativeMobileMediaHandoffRuntime,
  | 'prepareLivePlayback'
  | 'prepareRecordingPlayback'
  | 'startRecordingExport'
  | 'getRecordingExportStatus'
  | 'downloadCompletedRecordingExport'
  | 'shareCompletedRecordingExport'
  | 'shareOriginalRecordingClip'
  | 'handleAppStateChange'
  | 'handleNavigationAway'
  | 'dispose'
>;

type NativeSelectionRuntimePort = Pick<
  NativeMediaSelectionRuntime,
  'replaceOrderedBffState' | 'createSelectionHandle' | 'clear'
>;

type ActiveExport = { recordingId: string; exportId: string };
type ExportRecovery = {
  tenantId: string;
  principalId: string;
  recordingId: string;
  idempotencyKey: string;
  exportId?: string;
};
type ExportRecoveryPort = {
  sessions: Pick<NativeMobileSessionRuntime, 'loadSession'>;
  storage: NativeSecureStorage;
};
const EXPORT_RECOVERY_KEY = 'veyviz.mobile.export-recovery.v1';

export class NativeMediaCoordinator {
  private readonly orderedRecordings: string[] = [];
  private activeExport?: ActiveExport;
  private readonly pendingExportKeys = new Map<string, string>();

  constructor(
    private readonly media: NativeMediaRuntimePort,
    private readonly selections: NativeSelectionRuntimePort,
    private readonly recovery?: ExportRecoveryPort,
  ) {}

  async bindOperationalState(input: {
    cameraIds: readonly string[];
    recordingIds: readonly string[];
  }): Promise<MobileApiResult<{ bound: true }>> {
    const cameraIds = uniqueSafeIds(input.cameraIds);
    const recordingIds = uniqueSafeIds(input.recordingIds);
    if (
      cameraIds.length !== input.cameraIds.length ||
      recordingIds.length !== input.recordingIds.length
    ) {
      return validationError('Native media state contains invalid or duplicate resources.');
    }

    this.selections.clear();
    this.orderedRecordings.splice(0, this.orderedRecordings.length, ...recordingIds);
    for (const [resourceType, ids] of [
      ['camera', cameraIds],
      ['recording', recordingIds],
    ] as const) {
      if (!ids.length) continue;
      const result = await this.selections.replaceOrderedBffState(resourceType, ids);
      if (!result.ok) {
        this.selections.clear();
        this.orderedRecordings.length = 0;
        return result;
      }
    }
    return { ok: true, data: { bound: true }, meta: {} };
  }

  async startLive(
    target: string | MobileLiveCameraTarget,
    surfaceId?: string,
  ): Promise<MobileApiResult<NativeMediaActionState>> {
    const cameraId = typeof target === 'string' ? target.trim() : target.cameraId.trim();
    if (!safeId(cameraId)) return validationError('Select an authorized camera first.');
    const exact = typeof target === 'string' ? undefined : target;
    if (exact && (!safeId(exact.resourceId) || !safeId(exact.agentId) || !safeId(exact.cameraId)))
      return validationError('The authorized camera transport identity is incomplete.');
    const result = await this.media.prepareLivePlayback({
      cameraId,
      resourceId: exact?.resourceId.trim(),
      agentId: exact?.agentId.trim(),
      surfaceId,
      quality: 'sd',
    });
    return result.ok ? action('connected', 'Live SD session connected.') : result;
  }

  async prepareRecordingPlayback(
    recordingId: string,
  ): Promise<MobileApiResult<NativeMediaActionState>> {
    const selection = await this.recordingSelection(recordingId);
    if (!selection.ok) return selection;
    const result = await this.media.prepareRecordingPlayback({
      selectionHandle: selection.data,
    });
    return result.ok ? action('connected', 'Secure recording playback opened.') : result;
  }

  async exportOrDownloadRecording(
    recordingId: string,
  ): Promise<MobileApiResult<NativeMediaActionState>> {
    if (!safeId(recordingId)) return validationError('Select an authorized recording first.');
    const normalizedId = recordingId.trim();
    await this.restoreExportRecovery(normalizedId);
    if (!this.activeExport || this.activeExport.recordingId !== normalizedId) {
      let idempotencyKey = this.pendingExportKeys.get(normalizedId);
      if (!idempotencyKey) {
        idempotencyKey = `mobile-export:${normalizedId}:${nativeNonce()}`;
        this.pendingExportKeys.set(normalizedId, idempotencyKey);
      }
      if (!(await this.persistExportRecovery({ recordingId: normalizedId, idempotencyKey }))) {
        return validationError(
          'Secure export recovery could not be initialized. Retry before starting the export.',
        );
      }
      const started = await this.media.startRecordingExport({
        recordingId: normalizedId,
        format: 'mp4',
        includeWatermark: false,
        idempotencyKey,
      });
      if (!started.ok) return started;
      const exportId = started.data.exportId?.trim();
      if (!exportId || !safeId(exportId)) {
        return validationError('The recording export response was invalid.');
      }
      this.activeExport = { recordingId: normalizedId, exportId };
      if (
        !(await this.persistExportRecovery({ recordingId: normalizedId, idempotencyKey, exportId }))
      ) {
        return validationError(
          'The export started, but secure recovery could not be saved. Keep this screen open and retry status.',
        );
      }
      this.pendingExportKeys.delete(normalizedId);
      return this.finishOrReportExport(started.data);
    }

    const status = await this.media.getRecordingExportStatus(this.activeExport);
    if (!status.ok) return status;
    return this.finishOrReportExport(status.data);
  }

  async shareRecording(recordingId: string): Promise<MobileApiResult<NativeMediaActionState>> {
    if (!safeId(recordingId)) return validationError('Select an authorized recording first.');
    const normalizedId = recordingId.trim();
    if (this.activeExport?.recordingId === normalizedId) {
      const status = await this.media.getRecordingExportStatus(this.activeExport);
      if (!status.ok) return status;
      if (status.data.status === 'completed') {
        const shared = await this.media.shareCompletedRecordingExport(this.activeExport);
        if (!shared.ok) return shared;
        return shared.data.status === 'shared'
          ? action('shared', 'Recording export opened in the native share sheet.', {
              phase: 'completed',
              progressPercent: 100,
              fileName: shared.data.fileName,
            })
          : action('unavailable', 'Native sharing is unavailable on this device.');
      }
    }

    return validationError('Complete the authorized recording export before sharing this footage.');
  }

  handleAppStateChange(state: 'active' | 'background' | 'inactive') {
    return this.media.handleAppStateChange(state);
  }

  handleNavigationAway() {
    return this.media.handleNavigationAway();
  }

  async clearSession() {
    this.activeExport = undefined;
    this.pendingExportKeys.clear();
    await this.clearExportRecovery();
    this.orderedRecordings.length = 0;
    this.selections.clear();
    await this.media.dispose();
  }

  private async exportScope() {
    if (!this.recovery) return undefined;
    const session = await this.recovery.sessions.loadSession();
    const tenantId = session?.tenantId?.trim();
    const principalId = session?.principalId?.trim() || session?.sessionId?.trim();
    return tenantId && principalId ? { tenantId, principalId } : undefined;
  }

  private async persistExportRecovery(input: {
    recordingId: string;
    idempotencyKey: string;
    exportId?: string;
  }) {
    if (!this.recovery) return true;
    const scope = await this.exportScope();
    if (
      !scope ||
      !safeId(input.recordingId) ||
      !safeRecoveryKey(input.idempotencyKey) ||
      (input.exportId !== undefined && !safeId(input.exportId))
    )
      return false;
    try {
      await this.recovery.storage.setItemAsync(
        EXPORT_RECOVERY_KEY,
        JSON.stringify({ ...scope, ...input } satisfies ExportRecovery),
      );
      return true;
    } catch {
      return false;
    }
  }

  private async restoreExportRecovery(recordingId: string) {
    if (!this.recovery || this.activeExport?.recordingId === recordingId) return;
    const scope = await this.exportScope();
    if (!scope) return;
    try {
      const raw = await this.recovery.storage.getItemAsync(EXPORT_RECOVERY_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<ExportRecovery>;
      const idempotencyKey = parsed.idempotencyKey;
      if (
        parsed.tenantId !== scope.tenantId ||
        parsed.principalId !== scope.principalId ||
        parsed.recordingId !== recordingId ||
        !safeId(parsed.recordingId || '') ||
        !safeRecoveryKey(idempotencyKey || '') ||
        (parsed.exportId !== undefined && !safeId(parsed.exportId))
      ) {
        await this.clearExportRecovery();
        return;
      }
      this.pendingExportKeys.set(recordingId, idempotencyKey as string);
      if (parsed.exportId) this.activeExport = { recordingId, exportId: parsed.exportId };
    } catch {
      await this.clearExportRecovery();
    }
  }

  private async clearExportRecovery() {
    if (!this.recovery) return;
    await this.recovery.storage.deleteItemAsync(EXPORT_RECOVERY_KEY);
  }

  private async recordingSelection(recordingId: string): Promise<MobileApiResult<string>> {
    const normalizedId = recordingId?.trim();
    const index = this.orderedRecordings.indexOf(normalizedId);
    if (!safeId(normalizedId) || index < 0) {
      return validationError('Recording selection is no longer in the current authorized view.');
    }
    const selected = await this.selections.createSelectionHandle('recording', index);
    return selected.ok
      ? { ok: true, data: selected.data.selectionHandle, meta: selected.meta }
      : selected;
  }

  private async finishOrReportExport(
    state: SafeRecordingExportState,
  ): Promise<MobileApiResult<NativeMediaActionState>> {
    if (!this.activeExport) return validationError('No active recording export is available.');
    if (state.status === 'completed') {
      const downloaded = await this.media.downloadCompletedRecordingExport(this.activeExport);
      if (!downloaded.ok) return downloaded;
      return action('downloaded', 'Recording export downloaded to protected temporary storage.', {
        phase: 'completed',
        progressPercent: 100,
        fileName: downloaded.data.fileName,
        bytesWritten: downloaded.data.bytesWritten,
      });
    }
    if (state.status === 'failed' || state.status === 'expired') {
      this.activeExport = undefined;
      await this.clearExportRecovery();
      return validationError(
        state.status === 'expired'
          ? 'The recording export expired.'
          : 'The recording export failed.',
      );
    }
    const percent = Number.isFinite(state.progress?.percent)
      ? Math.max(0, Math.min(100, Math.round(state.progress.percent)))
      : 0;
    return action('exporting', `Recording export ${state.status} (${percent}%).`, {
      phase: state.status === 'running' ? 'running' : 'queued',
      progressPercent: percent,
    });
  }
}

export function createNativeMediaCoordinator(input: {
  api: VeyvizApiPorts;
  sessions: NativeMobileSessionRuntime;
  onRemoteStreamUrl(streamUrl: string | undefined): void;
  onRecordingPlaybackSource(source: PrivateRecordingVideoSource | undefined): void;
  onLiveStage?(stage: MobileWhepStage): void;
  onLiveStopReason?(reason: MobileWhepStopReason): void;
  onLiveCompatibilityLeaseRenewal?(event: MobileCompatibilityLeaseRenewalEvent): void;
  secureStorage: NativeSecureStorage;
}) {
  const selections = new NativeMediaSelectionRuntime({ nonceFactory: nativeNonce });
  const exportDownloads = createExpoRecordingExportDownloadRuntimeFromEnv();
  const liveWhep = createNativeWhepSessionRuntimeFromEnv({
    mediaAdapter: createReactNativeWebRtcVideoAdapter({
      onRemoteStreamUrl: input.onRemoteStreamUrl,
    }),
    onStage: input.onLiveStage,
    onStopReason: input.onLiveStopReason,
    onCompatibilityLeaseRenewal: input.onLiveCompatibilityLeaseRenewal,
  });
  const media = new NativeMobileMediaHandoffRuntime({
    api: input.api,
    sessionRuntime: input.sessions,
    selectionRuntime: selections,
    liveWhepRuntime: liveWhep,
    recordingPlaybackRuntime: createExpoRecordingPlaybackRuntimeFromEnv(
      input.onRecordingPlaybackSource,
    ),
    exportDownloadRuntime: exportDownloads,
  });
  return new NativeMediaCoordinator(media, selections, {
    sessions: input.sessions,
    storage: input.secureStorage,
  });
}

function nativeNonce() {
  const bytes = getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

function uniqueSafeIds(values: readonly string[]) {
  const normalized = values.map((value) => value?.trim());
  return normalized.filter((value, index) => safeId(value) && normalized.indexOf(value) === index);
}

function safeId(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value || '');
}

function safeRecoveryKey(value: string) {
  return value.length <= 512 && /^[A-Za-z0-9][A-Za-z0-9._:-]+$/.test(value || '');
}

function action(
  status: NativeMediaActionState['status'],
  message: string,
  details: Omit<NativeMediaActionState, 'status' | 'message'> = {},
): MobileApiResult<NativeMediaActionState> {
  return { ok: true, data: { status, message, ...details }, meta: {} };
}

function validationError(message: string): MobileApiResult<never> {
  return {
    ok: false,
    error: { code: 'MOBILE_VALIDATION_FAILED', message, retryable: false },
    meta: {},
  };
}
