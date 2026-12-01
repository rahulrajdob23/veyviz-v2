import { Controller, UseFilters } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { HttpRpcExceptionFilter } from '../http-rpc-exception.filter';
import { requireInternalServiceToken } from '../auth/internal-auth';
import { LprReadService } from './lpr-read.service';
import type {
  LprScopedReadMessage,
  LprVehiclePolicyListMessage,
  LprVisitSessionMessage,
  LprVisitSessionsMessage,
  LprVisitSnapshotMediaMessage,
} from './lpr-read.types';

@Controller()
export class LprReadController {
  static readonly nativeReadCommands = [
    'lpr.lnpr_events',
    'lpr.lnpr_stats',
    'lpr.visit_sessions',
    'lpr.visit_session',
    'lpr.visit_summary',
    'lpr.vehicle_policies.list',
    'lpr.purposes.list',
  ] as const;

  constructor(private readonly lprReadService: LprReadService) {}

  @MessagePattern({ cmd: 'lpr.lnpr_events' })
  lnprEvents(@Payload() payload: LprScopedReadMessage) {
    this.requireInternal(payload);
    return this.lprReadService.getLnprEvents(payload);
  }

  @MessagePattern({ cmd: 'lpr.lnpr_stats' })
  lnprStats(@Payload() payload: LprScopedReadMessage) {
    this.requireInternal(payload);
    return this.lprReadService.getLnprStats(payload);
  }

  @MessagePattern({ cmd: 'lpr.visit_sessions' })
  lprVisitSessions(@Payload() payload: LprVisitSessionsMessage) {
    this.requireInternal(payload);
    return this.lprReadService.getLprVisitSessions(payload);
  }

  @UseFilters(HttpRpcExceptionFilter)
  @MessagePattern({ cmd: 'lpr.visit_session' })
  lprVisitSession(@Payload() payload: LprVisitSessionMessage) {
    this.requireInternal(payload);
    return this.lprReadService.getLprVisitSession(payload);
  }

  @UseFilters(HttpRpcExceptionFilter)
  @MessagePattern({ cmd: 'lpr.lnpr_event.media_metadata' })
  lprRecognitionSnapshotMedia(@Payload() payload: LprVisitSnapshotMediaMessage) {
    this.requireInternal(payload);
    return this.lprReadService.getLnprEventSnapshotMediaMetadata(payload);
  }

  @UseFilters(HttpRpcExceptionFilter)
  @MessagePattern({ cmd: 'lpr.visit_session.media_metadata' })
  lprVisitSnapshotMedia(@Payload() payload: LprVisitSnapshotMediaMessage) {
    this.requireInternal(payload);
    return this.lprReadService.getLprVisitSnapshotMediaMetadata(payload);
  }

  @MessagePattern({ cmd: 'lpr.visit_summary' })
  lprVisitSummary(@Payload() payload: LprScopedReadMessage) {
    this.requireInternal(payload);
    return this.lprReadService.getLprVisitSummary(payload);
  }

  @MessagePattern({ cmd: 'lpr.report_summary' })
  reportSummary(@Payload() payload: { tenantId: string; internalToken?: string }) {
    this.requireInternal(payload);
    return this.lprReadService.getReportSummary(payload);
  }

  @MessagePattern({ cmd: 'lpr.vehicle_policies.list' })
  lprVehiclePolicies(@Payload() payload: LprVehiclePolicyListMessage) {
    this.requireInternal(payload);
    return this.lprReadService.listLprVehiclePolicies(payload);
  }

  @MessagePattern({ cmd: 'lpr.purposes.list' })
  lprPurposes(@Payload() payload: { tenantId: string; internalToken?: string }) {
    this.requireInternal(payload);
    return this.lprReadService.listLprPurposes(payload);
  }

  private requireInternal(payload: { tenantId?: string; internalToken?: string }) {
    requireInternalServiceToken(payload, 'lpr service');
  }
}
