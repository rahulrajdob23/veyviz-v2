import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  RecordingExportJobsService,
  type ClaimRecordingExportInput,
  type CompleteRecordingExportInput,
  type ExpireRecordingExportsInput,
  type FailRecordingExportInput,
  type OpenRecordingExportDownloadInput,
  type ReadRecordingExportInput,
  type RenewRecordingExportInput,
  type RequestRecordingExportInput,
} from '../../services/recording-export-jobs.service';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';

type RecordingExportRequestMessage = InternalMessage &
  Omit<RequestRecordingExportInput, 'tenantId'>;

type RecordingExportReadMessage = InternalMessage & Omit<ReadRecordingExportInput, 'tenantId'>;

type RecordingExportDownloadMessage = InternalMessage &
  Omit<OpenRecordingExportDownloadInput, 'tenantId'>;

type RecordingExportClaimMessage = InternalMessage & Omit<ClaimRecordingExportInput, 'tenantId'>;

type RecordingExportCompleteMessage = InternalMessage &
  Omit<CompleteRecordingExportInput, 'tenantId'>;

type RecordingExportRenewMessage = InternalMessage & Omit<RenewRecordingExportInput, 'tenantId'>;

type RecordingExportFailMessage = InternalMessage & Omit<FailRecordingExportInput, 'tenantId'>;

type RecordingExportExpireMessage = InternalMessage & Omit<ExpireRecordingExportsInput, 'tenantId'>;

@Injectable()
export class RecordingExportsDomainService {
  constructor(private readonly exports: RecordingExportJobsService) {}

  request(payload: RecordingExportRequestMessage) {
    this.authorize(payload);
    return this.exports.request({
      tenantId: this.requireTenant(payload),
      principalId: payload.principalId,
      recordingId: payload.recordingId,
      selectedInterval: payload.selectedInterval,
      idempotencyKey: payload.idempotencyKey,
      allowedCameraIds: this.cameraScope(payload.allowedCameraIds),
    });
  }

  read(payload: RecordingExportReadMessage) {
    this.authorize(payload);
    return this.exports.read({
      tenantId: this.requireTenant(payload),
      principalId: payload.principalId,
      jobId: payload.jobId,
      allowedCameraIds: this.cameraScope(payload.allowedCameraIds),
    });
  }

  status(payload: RecordingExportReadMessage) {
    return this.read(payload);
  }

  download(payload: RecordingExportDownloadMessage) {
    this.authorize(payload);
    return this.exports.openDownload({
      tenantId: this.requireTenant(payload),
      principalId: payload.principalId,
      jobId: payload.jobId,
      allowedCameraIds: this.cameraScope(payload.allowedCameraIds),
      rangeHeader: payload.rangeHeader,
    });
  }

  claim(payload: RecordingExportClaimMessage) {
    this.authorize(payload);
    return this.exports.claim({
      tenantId: this.requireTenant(payload),
      workerId: payload.workerId,
    });
  }

  complete(payload: RecordingExportCompleteMessage) {
    this.authorize(payload);
    return this.exports.complete({
      tenantId: this.requireTenant(payload),
      workerId: payload.workerId,
      jobId: payload.jobId,
      claimToken: payload.claimToken,
      sizeBytes: payload.sizeBytes,
      nativeWriteState: payload.nativeWriteState,
      checksumSha256: payload.checksumSha256,
      actualFrameBounds: payload.actualFrameBounds,
      durationMs: payload.durationMs,
    });
  }

  renew(payload: RecordingExportRenewMessage) {
    this.authorize(payload);
    return this.exports.renew({
      tenantId: this.requireTenant(payload),
      workerId: payload.workerId,
      jobId: payload.jobId,
      claimToken: payload.claimToken,
    });
  }

  fail(payload: RecordingExportFailMessage) {
    this.authorize(payload);
    return this.exports.fail({
      tenantId: this.requireTenant(payload),
      workerId: payload.workerId,
      jobId: payload.jobId,
      claimToken: payload.claimToken,
      retryable: payload.retryable,
      nativeWriteState: payload.nativeWriteState,
      code: payload.code,
      message: payload.message,
    });
  }

  expire(payload: RecordingExportExpireMessage) {
    this.authorize(payload);
    return this.exports.expire({
      tenantId: this.requireTenant(payload),
      workerId: payload.workerId,
      limit: payload.limit,
    });
  }

  private authorize(payload: InternalMessage) {
    requireInternalServiceToken(payload, 'recordings service');
  }

  private requireTenant(payload: InternalMessage) {
    const tenantId = payload.tenantId?.trim();
    if (!tenantId) throw new BadRequestException('tenantId is required');
    return tenantId;
  }

  private cameraScope(value: unknown) {
    const allowedCameraIds = Array.isArray(value)
      ? value
          .filter((cameraId): cameraId is string => typeof cameraId === 'string')
          .map((cameraId) => cameraId.trim())
          .filter(Boolean)
      : [];
    if (allowedCameraIds.length === 0) {
      throw new NotFoundException('recording export job not found');
    }
    return allowedCameraIds;
  }
}
