import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import type { TenantPurgeResult } from '@veyviz/contracts';
import type { ForensicsPublicProjection } from './forensics-owner.facade';
import { ForensicsDomainService } from './forensics.service';

@Controller()
export class ForensicsDomainController {
  constructor(private readonly forensicsService: ForensicsDomainService) {}

  @MessagePattern({ cmd: 'forensics.ai-delivery.last-job-result.v1' })
  lastCompletedClientJob(@Payload() payload: Parameters<ForensicsDomainService['readLastCompletedClientJob']>[0]) {
    return this.forensicsService.readLastCompletedClientJob(payload);
  }

  @MessagePattern({ cmd: 'forensics.photo-subject.reserve' })
  photoReserve(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'reserve'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.lookup' })
  photoLookup(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'lookup'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.initialize' })
  photoInitialize(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'initialize'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.issued' })
  photoIssued(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'issued'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.begin-complete' })
  photoBegin(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'begin-complete'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.settle' })
  photoSettle(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'settle'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.approve' })
  photoApprove(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'approve'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.ready' })
  photoReady(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'ready'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.revoke' })
  photoRevoke(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'revoke'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.begin-revoke' })
  photoBeginRevoke(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'begin-revoke'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.settle-abort' })
  photoSettleAbort(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'settle-abort'); }
  @MessagePattern({ cmd: 'forensics.photo-subject.settle-revoke' })
  photoSettleRevoke(@Payload() payload: Parameters<ForensicsDomainService['photoSubject']>[0]) { return this.forensicsService.photoSubject(payload, 'settle-revoke'); }
  @MessagePattern({ cmd: 'forensics.photo-policy.revise' })
  photoPolicyRevise(@Payload() payload: Parameters<ForensicsDomainService['revisePhotoPolicy']>[0]) { return this.forensicsService.revisePhotoPolicy(payload); }

  @MessagePattern({ cmd: 'forensics.searches.start' })
  start(
    @Payload() payload: Parameters<ForensicsDomainService['startSearch']>[0],
  ): Promise<{ data: ForensicsPublicProjection }> {
    return this.forensicsService.startSearch(payload);
  }

  @MessagePattern({ cmd: 'forensics.searches.get' })
  get(
    @Payload() payload: Parameters<ForensicsDomainService['getSearch']>[0],
  ): Promise<{ data: ForensicsPublicProjection | null }> {
    return this.forensicsService.getSearch(payload);
  }

  @MessagePattern({ cmd: 'forensics.searches.cancel' })
  cancel(@Payload() payload: Parameters<ForensicsDomainService['cancelSearch']>[0]) {
    return this.forensicsService.cancelSearch(payload);
  }

  @MessagePattern({ cmd: 'forensics.searches.retry' })
  retry(@Payload() payload: Parameters<ForensicsDomainService['retrySearch']>[0]) {
    return this.forensicsService.retrySearch(payload);
  }

  @MessagePattern({ cmd: 'forensics.callbacks.ingest' })
  ingestCallback(
    @Payload() payload: Parameters<ForensicsDomainService['ingestCallback']>[0],
  ): Promise<{ data: ForensicsPublicProjection }> {
    return this.forensicsService.ingestCallback(payload);
  }

  @MessagePattern({ cmd: 'forensics.evidence-upload.reserve' })
  reserveEvidence(@Payload() payload: Parameters<ForensicsDomainService['evidenceUpload']>[0]) {
    return this.forensicsService.evidenceUpload(payload, 'reserve');
  }

  @MessagePattern({ cmd: 'forensics.evidence-upload.lookup' })
  lookupEvidence(@Payload() payload: Parameters<ForensicsDomainService['evidenceUpload']>[0]) {
    return this.forensicsService.evidenceUpload(payload, 'lookup');
  }

  @MessagePattern({ cmd: 'forensics.evidence-upload.complete' })
  completeEvidence(@Payload() payload: Parameters<ForensicsDomainService['evidenceUpload']>[0]) {
    return this.forensicsService.evidenceUpload(payload, 'complete');
  }

  @MessagePattern({ cmd: 'forensics.evidence-upload.initialize' })
  initializeEvidenceNative(@Payload() payload: Parameters<ForensicsDomainService['evidenceUpload']>[0]) {
    return this.forensicsService.evidenceUpload(payload, 'initialize');
  }

  @MessagePattern({ cmd: 'forensics.evidence-upload.issued' })
  issueEvidenceNative(@Payload() payload: Parameters<ForensicsDomainService['evidenceUpload']>[0]) {
    return this.forensicsService.evidenceUpload(payload, 'issued');
  }

  @MessagePattern({ cmd: 'forensics.evidence-upload.begin-complete' })
  beginEvidenceNativeCompletion(@Payload() payload: Parameters<ForensicsDomainService['evidenceUpload']>[0]) {
    return this.forensicsService.evidenceUpload(payload, 'begin-complete');
  }

  @MessagePattern({ cmd: 'forensics.evidence-upload.settle' })
  settleEvidenceNative(@Payload() payload: Parameters<ForensicsDomainService['evidenceUpload']>[0]) {
    return this.forensicsService.evidenceUpload(payload, 'settle');
  }

  @MessagePattern({ cmd: 'forensics.tenant.purge' })
  purgeTenant(
    @Payload() payload: Parameters<ForensicsDomainService['purgeTenant']>[0],
  ): Promise<TenantPurgeResult> {
    return this.forensicsService.purgeTenant(payload);
  }

  @MessagePattern({ cmd: 'forensics.execution-config.current.get' })
  getAiExecutionConfig(
    @Payload() payload: Parameters<ForensicsDomainService['getAiExecutionConfig']>[0],
  ) {
    return this.forensicsService.getAiExecutionConfig(payload);
  }

  @MessagePattern({ cmd: 'forensics.execution-config.revise' })
  reviseAiExecutionConfig(
    @Payload() payload: Parameters<ForensicsDomainService['reviseAiExecutionConfig']>[0],
  ) {
    return this.forensicsService.reviseAiExecutionConfig(payload);
  }

  @MessagePattern({ cmd: 'forensics.execution-config.revoke' })
  revokeAiExecutionConfig(
    @Payload() payload: Parameters<ForensicsDomainService['revokeAiExecutionConfig']>[0],
  ) {
    return this.forensicsService.revokeAiExecutionConfig(payload);
  }

  @MessagePattern({ cmd: 'forensics.report.site-summary' })
  reportSiteSummary(
    @Payload() payload: Parameters<ForensicsDomainService['reportSiteSummary']>[0],
  ) {
    return this.forensicsService.reportSiteSummary(payload);
  }
}
