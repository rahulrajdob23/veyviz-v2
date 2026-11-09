import type { RecordingExportSelectedInterval } from '@veyviz/contracts/dist/recording-export-interval';
import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import type {
  MobileV1ListQuery,
  MobileV1RecordingQuery,
  MobileV1AlertQuery,
  MobileV1AlertAggregateQuery,
  MobileV1AnalyticsQuery,
  MobileV1LprQuery,
  MobileV1LprSearchInput,
  MobileV1LprHistoryInput,
  MobileV1LprPlateHistoryInput,
  MobileV1LprTriageInput,
  MobileV1NotificationListQuery,
  MobileV1NotificationResolveInput,
  MobileV1NotificationsReadAllInput,
  MobileV1NotificationsReadInput,
  MobileV1PushDeviceInput,
  MobileV1PreferencesUpdateInput,
  MobileV1SelectedSiteUpdateInput,
} from '@veyviz/contracts';
import type { RequestUser } from '../../auth/types';
import { MobileExperienceClient } from './mobile-experience.client';
import { RecordingsService } from '../recordings/recordings.service';
import { tenantDisplayName } from './tenant-labels';

@Injectable()
export class MobileReadService {
  constructor(private readonly experience: MobileExperienceClient,
    @Optional() private readonly recordingActions?: RecordingsService) {}

  deleteRecording(tenantId: string, id: string, user?: RequestUser, sourceIp?: string, idempotencyKey?: string) {
    if (!this.recordingActions) throw new ServiceUnavailableException('Recording actions unavailable');
    return this.recordingActions.delete(id, tenantId, user, sourceIp, idempotencyKey);
  }

  async me(user?: RequestUser, sourceIp?: string, requestId?: string) {
    const me = await this.experience.me(user, sourceIp, requestId);
    // Additive under mobile.v1.p0: the owner composes /me, the gateway only
    // annotates it with the operator-facing tenant label when one is
    // configured. Omitted entirely when it is not, so clients keep falling
    // back to the realm slug.
    const displayName = tenantDisplayName(user?.tenantId);
    if (!displayName || !me || typeof me !== 'object') {
      return me;
    }
    return {
      ...(me as Record<string, unknown>),
      tenantDisplayName: displayName,
    };
  }

  sites(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.sites(tenantId, user, sourceIp, requestId);
  }

  preferences(
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.preferences(tenantId, user, sourceIp, requestId);
  }

  updatePreferences(
    tenantId: string,
    input: MobileV1PreferencesUpdateInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.updatePreferences(
      tenantId,
      input,
      user,
      sourceIp,
      requestId,
    );
  }

  selectPreferenceSite(
    tenantId: string,
    input: MobileV1SelectedSiteUpdateInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.selectPreferenceSite(
      tenantId,
      input,
      user,
      sourceIp,
      requestId,
    );
  }

  cameras(
    tenantId: string,
    query: MobileV1ListQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.cameras(tenantId, query, user, sourceIp, requestId);
  }

  alerts(
    tenantId: string,
    query: MobileV1AlertQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.alerts(tenantId, query, user, sourceIp, requestId);
  }

  analytics(
    tenantId: string,
    query: MobileV1AnalyticsQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.analytics(
      tenantId,
      query,
      user,
      sourceIp,
      requestId,
    );
  }

  alertAggregate(
    tenantId: string,
    query: MobileV1AlertAggregateQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.alertAggregate(
      tenantId,
      query,
      user,
      sourceIp,
      requestId,
    );
  }

  alertDetail(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.alertDetail(tenantId, id, user, sourceIp, requestId);
  }

  acknowledgeAlert(
    tenantId: string,
    id: string,
    input: { idempotencyKey: string; note?: string },
    user?: RequestUser,
    context?: { sourceIp?: string; requestId?: string; userAgent?: string },
  ) {
    return this.experience.acknowledgeAlert(tenantId, id, input, user, context);
  }

  recordings(
    tenantId: string,
    query: MobileV1RecordingQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.recordings(
      tenantId,
      query,
      user,
      sourceIp,
      requestId,
    );
  }

  recordingDetail(
    tenantId: string,
    recordingId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.recordingDetail(
      tenantId,
      recordingId,
      user,
      sourceIp,
      requestId,
    );
  }

  requestRecordingExport(
    tenantId: string,
    recordingId: string,
    idempotencyKey: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
    selectedInterval?: RecordingExportSelectedInterval,
  ) {
    return this.experience.requestRecordingExport(
      tenantId,
      recordingId,
      idempotencyKey,
      user,
      sourceIp,
      requestId,
      selectedInterval,
    );
  }

  recordingExport(
    tenantId: string,
    jobId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.recordingExport(
      tenantId,
      jobId,
      user,
      sourceIp,
      requestId,
    );
  }

  lprVisits(
    tenantId: string,
    query: MobileV1LprQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.lprVisits(
      tenantId,
      query,
      user,
      sourceIp,
      requestId,
    );
  }

  lprVisit(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.lprVisit(tenantId, id, user, sourceIp, requestId);
  }

  lprVisitHistory(
    tenantId: string,
    id: string,
    query: MobileV1LprHistoryInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.lprVisitHistory(
      tenantId,
      id,
      query,
      user,
      sourceIp,
      requestId,
    );
  }

  lprSearch(
    tenantId: string,
    query: MobileV1LprSearchInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.lprVisits(
      tenantId,
      query,
      user,
      sourceIp,
      requestId,
    );
  }

  lprPlateHistory(
    tenantId: string,
    query: MobileV1LprPlateHistoryInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.lprPlateHistory(
      tenantId,
      query,
      user,
      sourceIp,
      requestId,
    );
  }

  lprTriage(
    tenantId: string,
    id: string,
    input: MobileV1LprTriageInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.lprTriage(
      tenantId,
      id,
      input,
      user,
      sourceIp,
      requestId,
    );
  }

  dashboard(
    tenantId: string,
    query: MobileV1ListQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.dashboard(
      tenantId,
      query,
      user,
      sourceIp,
      requestId,
    );
  }

  notifications(
    tenantId: string,
    query: MobileV1NotificationListQuery,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.notifications(
      tenantId,
      query,
      user,
      sourceIp,
      requestId,
    );
  }

  markNotificationsRead(
    tenantId: string,
    input: MobileV1NotificationsReadInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.markNotificationsRead(
      tenantId,
      input,
      user,
      sourceIp,
      requestId,
    );
  }

  markAllNotificationsRead(
    tenantId: string,
    input: MobileV1NotificationsReadAllInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.markAllNotificationsRead(
      tenantId,
      input,
      user,
      sourceIp,
      requestId,
    );
  }

  resolveNotification(
    tenantId: string,
    input: MobileV1NotificationResolveInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.resolveNotification(
      tenantId,
      input,
      user,
      sourceIp,
      requestId,
    );
  }

  listPushDevices(
    tenantId: string,
    limit: number,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.listPushDevices(
      tenantId,
      limit,
      user,
      sourceIp,
      requestId,
    );
  }

  registerPushDevice(
    tenantId: string,
    device: MobileV1PushDeviceInput,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.registerPushDevice(
      tenantId,
      device,
      user,
      sourceIp,
      requestId,
    );
  }

  unregisterPushDevice(
    tenantId: string,
    deviceId: string,
    user?: RequestUser,
    sourceIp?: string,
    requestId?: string,
  ) {
    return this.experience.unregisterPushDevice(
      tenantId,
      deviceId,
      user,
      sourceIp,
      requestId,
    );
  }
}
