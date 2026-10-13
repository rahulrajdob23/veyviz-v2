import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { MOBILE_EXPERIENCE_INTERNAL_COMMANDS } from '@veyviz/contracts';
import {
  mobileAlertAcknowledgeRequestSchema,
  mobileAnalyticsRequestSchema,
  mobileAlertsRequestSchema,
  mobileAlertAggregateRequestSchema,
  mobileRecordingsRequestSchema,
  mobileBaseRequestSchema,
  mobileCapabilityRequestSchema,
  mobileListRequestSchema,
  mobileLprListRequestSchema,
  mobileLprHistoryRequestSchema,
  mobileLprPlateHistoryRequestSchema,
  mobileLprTriageRequestSchema,
  mobileObjectRequestSchema,
  mobileNotificationIngestRequestSchema,
  mobileNotificationsListRequestSchema,
  mobileNotificationsReadAllRequestSchema,
  mobileNotificationsReadRequestSchema,
  mobileNotificationResolveRequestSchema,
  mobilePreferencesGetRequestSchema,
  mobilePreferencesUpdateRequestSchema,
  mobilePreferencesSelectSiteRequestSchema,
  mobilePushDeviceRegisterRequestSchema,
  mobilePushDevicesListRequestSchema,
  mobilePushDeviceUnregisterRequestSchema,
  mobileRecordingExportRequestSchema,
  mobileTenantPurgeRequestSchema,
  parseRequest,
} from './contracts';
import { requireInternalServiceToken } from './internal-auth';
import { MobileExperienceService } from './mobile-experience.service';
import { MobileExperiencePolicy } from './policy.service';
import { MobileExperienceTenantPurgeService } from './services/tenant-purge.service';

@Controller()
export class MobileExperienceController {
  constructor(
    private readonly experience: MobileExperienceService,
    private readonly policy: MobileExperiencePolicy,
    private readonly tenantPurge: MobileExperienceTenantPurgeService,
  ) {}

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.me })
  me(@Payload() payload: unknown) {
    const request = authenticated(mobileBaseRequestSchema, payload);
    return this.experience.me(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.sites })
  sites(@Payload() payload: unknown) {
    const request = authenticated(mobileBaseRequestSchema, payload);
    return this.experience.sites(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.cameras })
  cameras(@Payload() payload: unknown) {
    const request = authenticated(mobileListRequestSchema, payload);
    return this.experience.cameras(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alerts })
  alerts(@Payload() payload: unknown) {
    const request = authenticated(mobileAlertsRequestSchema, payload);
    return this.experience.alerts(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAggregate })
  alertAggregate(@Payload() payload: unknown) {
    const request = authenticated(mobileAlertAggregateRequestSchema, payload);
    return this.experience.alertAggregate(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertDetail })
  alertDetail(@Payload() payload: unknown) {
    const request = authenticated(mobileObjectRequestSchema, payload);
    return this.experience.alertDetail(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAcknowledge })
  alertAcknowledge(@Payload() payload: unknown) {
    const request = authenticated(mobileAlertAcknowledgeRequestSchema, payload);
    return this.experience.acknowledgeAlert(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordings })
  recordings(@Payload() payload: unknown) {
    const request = authenticated(mobileRecordingsRequestSchema, payload);
    return this.experience.recordings(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingDetail })
  recordingDetail(@Payload() payload: unknown) {
    const request = authenticated(mobileObjectRequestSchema, payload);
    return this.experience.recordingDetail(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingExportRequest })
  recordingExportRequest(@Payload() payload: unknown) {
    const request = authenticated(mobileRecordingExportRequestSchema, payload);
    return this.experience.requestRecordingExport(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingExportRead })
  recordingExportRead(@Payload() payload: unknown) {
    const request = authenticated(mobileObjectRequestSchema, payload);
    return this.experience.recordingExport(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisits })
  lprVisits(@Payload() payload: unknown) {
    const request = authenticated(mobileLprListRequestSchema, payload);
    return this.experience.lprVisits(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisit })
  lprVisit(@Payload() payload: unknown) {
    const request = authenticated(mobileObjectRequestSchema, payload);
    return this.experience.lprVisit(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisitHistory })
  lprVisitHistory(@Payload() payload: unknown) {
    const request = authenticated(mobileLprHistoryRequestSchema, payload);
    return this.experience.lprVisitHistory(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprPlateHistory })
  lprPlateHistory(@Payload() payload: unknown) {
    return this.experience.lprPlateHistory(
      authenticated(mobileLprPlateHistoryRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprTriage })
  lprTriage(@Payload() payload: unknown) {
    return this.experience.lprTriage(authenticated(mobileLprTriageRequestSchema, payload));
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.dashboard })
  dashboard(@Payload() payload: unknown) {
    const request = authenticated(mobileListRequestSchema, payload);
    return this.experience.dashboard(request);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.analytics })
  analytics(@Payload() payload: unknown) {
    return this.experience.analytics(authenticated(mobileAnalyticsRequestSchema, payload));
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDevicesList })
  pushDevicesList(@Payload() payload: unknown) {
    return this.experience.listPushDevices(
      authenticated(mobilePushDevicesListRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDeviceRegister })
  pushDeviceRegister(@Payload() payload: unknown) {
    return this.experience.registerPushDevice(
      authenticated(mobilePushDeviceRegisterRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDeviceUnregister })
  pushDeviceUnregister(@Payload() payload: unknown) {
    return this.experience.unregisterPushDevice(
      authenticated(mobilePushDeviceUnregisterRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsIngest })
  notificationsIngest(@Payload() payload: unknown) {
    return this.experience.ingestNotification(
      authenticated(mobileNotificationIngestRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsList })
  notificationsList(@Payload() payload: unknown) {
    return this.experience.listNotifications(
      authenticated(mobileNotificationsListRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsRead })
  notificationsRead(@Payload() payload: unknown) {
    return this.experience.markNotificationsRead(
      authenticated(mobileNotificationsReadRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsReadAll })
  notificationsReadAll(@Payload() payload: unknown) {
    return this.experience.markAllNotificationsRead(
      authenticated(mobileNotificationsReadAllRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsResolve })
  notificationsResolve(@Payload() payload: unknown) {
    return this.experience.resolveNotification(
      authenticated(mobileNotificationResolveRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesGet })
  preferencesGet(@Payload() payload: unknown) {
    return this.experience.preferences(authenticated(mobilePreferencesGetRequestSchema, payload));
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesUpdate })
  preferencesUpdate(@Payload() payload: unknown) {
    return this.experience.updatePreferences(
      authenticated(mobilePreferencesUpdateRequestSchema, payload),
    );
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesSelectSite })
  preferencesSelectSite(@Payload() payload: unknown) {
    return this.experience.selectPreferenceSite(
      authenticated(mobilePreferencesSelectSiteRequestSchema, payload),
    );
  }

  // tenancy's purge driver, not the mobile app's own command catalog — literal `cmd` on purpose, so
  // `tools/contracts/generate-internal-command-catalog.mjs` can resolve it by static text.
  @MessagePattern({ cmd: 'mobile-experience.tenant.purge' })
  purgeTenant(@Payload() payload: unknown) {
    const request = authenticated(mobileTenantPurgeRequestSchema, payload);
    return this.tenantPurge.purgeTenant(request.tenantId);
  }

  @MessagePattern({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.capabilityAuthorize })
  async capabilityAuthorize(@Payload() payload: unknown) {
    const request = authenticated(mobileCapabilityRequestSchema, payload);
    await this.policy.assertCapability(request.tenantId, request.principal, request.capability);
    return {
      authorized: true,
      tenantId: request.tenantId,
      capability: request.capability,
    };
  }
}

function authenticated<T extends { internalToken: string }>(
  schema: { parse(value: unknown): T },
  payload: unknown,
): T {
  const request = parseRequest(schema, payload);
  requireInternalServiceToken(request.internalToken);
  return request;
}
