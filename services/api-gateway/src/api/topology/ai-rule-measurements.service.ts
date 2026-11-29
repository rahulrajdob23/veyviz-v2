import { MeasurementAssignedOutcomeBaseSchema } from '@veyviz/contracts/dist/measurement-assigned-outcome-v1';
import {MeasurementWorkGatewayClient} from './measurement-work-gateway.client';
import {CAPTURE_CLOCK_COMMANDS,CaptureClockChallengeRequestSchema,CaptureClockChallengeSchema,FreshAssignedFrameSchema} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {readMeasurementWorkHeader} from '../../common/measurement-work-header';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Optional, PayloadTooLargeException, ServiceUnavailableException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { MeasurementWorkFenceSchema } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';
import { DurableMeasurementOutcomeSchema, MeasurementFrameBatchItemSchema, MeasurementFrameBatchSchema, type DurableMeasurementOutcome, type MeasurementFrameBatch } from './measurement-frame-batch';
import { defaultIfEmpty, firstValueFrom } from 'rxjs';
import {
  MeasurementIngestOutcomeSchema,
  CanonicalCameraMeasurementFrameV2Schema,
  type CanonicalCameraMeasurementFrameV2,
} from '@veyviz/shared/dist/domain/measurement-v2';
import {
  ExactCrossingObservationReceiptV1Schema,
  type ExactCrossingObservationV1,
} from '@veyviz/shared/dist/domain/exact-crossing-observation';
import { MEASUREMENT_V2_INGEST_COMMANDS } from '@veyviz/contracts/dist/measurement-v2-commands';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { sendNestTcpInternalRpc, SINGLE_TRANSIENT_TCP_RETRY } from '../../common/internal-rpc-client';
import type { RequestUser } from '../../auth/types';
import { recordQueueBreachIngestion } from '../../common/production-observability';
import { extractRpcErrorCode, extractRpcStatusCode, throwRpcHttpException } from '../../common/rpc-http-error';

const SAFE_OWNER_RETRY_CODES = new Set([
  'configuration_unavailable', 'configuration_stale', 'calibration_unknown', 'binding_unknown',
  'geometry_unknown', 'binding_revision_mismatch', 'rule_unknown', 'rule_revision_mismatch',
  'capability_disabled', 'source_handover_required', 'owner_commit_unconfirmed',
]);

type InternalPayload = {
  tenantId: string;
  internalToken?: string;
  [key: string]: unknown;
};

type TopologyValidationResult =
  | {
      data: {
        accepted: true;
        event: Record<string, unknown> & { eventId: string };
        criteria: Record<string, unknown>;
      };
    }
  | {
      data: {
        accepted: false;
        reason: string;
        eventId: string;
      };
    };

@Injectable()
export class AiRuleMeasurementsService {
  private readonly topologyClient: ClientProxy;
  private readonly analyticsClient: ClientProxy;

  constructor(@Optional() private readonly measurementWork?:MeasurementWorkGatewayClient) {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
    this.analyticsClient = createInternalTcpClient({
      hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
      portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
    });
  }

  async ingest(tenantId: string, body: Record<string, unknown>) {
    if (body.tenantId !== undefined && body.tenantId !== tenantId)
      throw new ForbiddenException('AI measurement tenantId does not match authenticated tenant');
    const validation = await this.ownerResponse(firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'ai-rule-measurements.validate' },
        this.withInternalToken({ tenantId, body }),
      ),
    ));
    const result = validation as TopologyValidationResult;
    if (!result.data.accepted) {
      return result;
    }
    if (result.data.event.tenantId !== tenantId)
      throw new ForbiddenException('Validated AI measurement tenantId does not match authenticated tenant');

    const downstream = await this.ownerResponse(firstValueFrom(
      this.analyticsClient
        .send(
          { cmd: 'analytics.ai_rule_measurements.ingest' },
          this.withInternalToken({
            tenantId,
            body: result.data.event,
            criteria: result.data.criteria,
          }),
        )
        .pipe(defaultIfEmpty(undefined)),
    ));
    recordQueueBreachIngestion(result.data.event, 'accepted');

    return {
      data: {
        accepted: true,
        eventId: result.data.event.eventId,
        downstream: this.unwrapData(downstream),
      },
    };
  }

  private async ownerResponse<T>(response: Promise<T>): Promise<T> {
    try { return await response; }
    catch (error) { throwRpcHttpException(error, { fallbackMessage: 'AI measurement ingest failed' }); }
  }

  async ingestFrame(
    tenantId: string,
    body: CanonicalCameraMeasurementFrameV2,
    user?: RequestUser,
    workHeader?: unknown,
  ) {
    if (
      user?.principalType !== 'client' ||
      user.authnMethod !== 'service-client-mtls' ||
      user.tenantId !== tenantId ||
      !user.sub
    ) {
      throw new ForbiddenException('Measurement frames require an authenticated service client');
    }
    if(!this.measurementWork)throw new ServiceUnavailableException('Current measurement assignment authority unavailable');
    const authority=await this.measurementWork.authorize(tenantId,body.registryId,body.observations.map(row=>row.measurementBindingId!),user,
      readMeasurementWorkHeader(workHeader),body.sourceInstanceId);
    if (authority && (authority.calibrationVersion !== body.calibrationVersion || authority.projectionSeq !== body.projectionSeq))
      throw new ConflictException('Measurement configuration changed; fetch the current projection');
    const response = await sendNestTcpInternalRpc(
      this.analyticsClient,
      {
        command: 'analytics.measurement-frame.submit',
        tenantId,
        payload: this.withInternalToken({ tenantId, body, publisherId: user.sub,...(authority?{assignmentAuthority:authority.fence}:{}) }),
      },
      { timeoutMs: 5000 },
    );
    return { data: MeasurementIngestOutcomeSchema.parse(this.unwrapData(response)) };
  }

  async ingestFrameBatch(tenantId: string, input: MeasurementFrameBatch, user?: RequestUser, workHeader?: unknown) {
    if (workHeader !== undefined) throw new BadRequestException('Batch work claims must be supplied per item');
    if (user?.principalType !== 'client' || user.authnMethod !== 'service-client-mtls' ||
        user.tenantId !== tenantId || !user.sub?.trim())
      throw new ForbiddenException('Measurement frames require an authenticated service client');
    const batch = MeasurementFrameBatchSchema.parse(input);
    if (Buffer.byteLength(JSON.stringify(input), 'utf8') > MEASUREMENT_V2_LIMITS.maxHttpBatchBytes)
      throw new PayloadTooLargeException('Measurement batch is too large');
    const deadline = performance.now() + 20_000;
    const blocked = new Set<string>();
    const results: Array<{ index: number; eventId?: string; outcome: DurableMeasurementOutcome }> = [];
    const retry = (code: string): DurableMeasurementOutcome => ({ version: 1, disposition: 'retry', code });
    for (const [index, item] of batch.items.entries()) {
      const parsed = MeasurementFrameBatchItemSchema.safeParse(item);
      if (!parsed.success) { results.push({ index, outcome: retry('invalid_item') }); continue; }
      const { frame, workClaim } = parsed.data;
      const originalFrame = (item as { frame: CanonicalCameraMeasurementFrameV2 }).frame;
      const eventId = frame.eventId;
      if ((frame.tenantId !== undefined && frame.tenantId !== tenantId) ||
          frame.sourceInstanceId !== workClaim.sourceInstanceId ||
          Buffer.byteLength(JSON.stringify(frame), 'utf8') > MEASUREMENT_V2_LIMITS.maxFrameBytes) {
        results.push({ index, eventId, outcome: retry('invalid_item') }); continue;
      }
      const key = JSON.stringify([tenantId, user.sub, frame.registryId, workClaim.assignmentId,
        workClaim.workGeneration, workClaim.installationRef, workClaim.sessionEpoch, workClaim.sourceInstanceId]);
      if (blocked.has(key)) { results.push({ index, eventId, outcome: retry('assignment_pending') }); continue; }
      const remaining = () => Math.max(0, deadline - performance.now());
      if (remaining() <= 0) { results.push({ index, eventId, outcome: retry('deadline_exceeded') }); continue; }
      try {
        if (!this.measurementWork) throw new Error('authority unavailable');
        let timer: ReturnType<typeof setTimeout> | undefined;
        const authority = await Promise.race([
          this.measurementWork.authorize(tenantId, frame.registryId,
            frame.observations.map(row => row.measurementBindingId!), user, workClaim, frame.sourceInstanceId),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('deadline')), remaining()); }),
        ]).finally(() => { if (timer) clearTimeout(timer); });
        const fence = MeasurementWorkFenceSchema.parse(authority?.fence);
        if (!authority || authority.calibrationVersion !== frame.calibrationVersion || authority.projectionSeq !== frame.projectionSeq) {
          results.push({ index, eventId, outcome: retry('configuration_stale') });
          continue;
        }
        if (fence.tenantId !== tenantId || fence.registryId !== frame.registryId || fence.publisherId !== user.sub ||
            fence.assignmentId !== workClaim.assignmentId || fence.workGeneration !== workClaim.workGeneration ||
            fence.installationRef !== workClaim.installationRef || fence.sessionEpoch !== workClaim.sessionEpoch ||
            fence.sourceInstanceId !== frame.sourceInstanceId || fence.state !== 'active' || Date.parse(fence.expiresAt) <= Date.now() ||
            frame.observations.some(row => !row.measurementBindingId || !fence.measurementBindingIds.includes(row.measurementBindingId)))
          throw new Error('authority mismatch');
        if (remaining() <= 0) throw new Error('deadline');
        const response = await sendNestTcpInternalRpc(this.analyticsClient, {
          command: MEASUREMENT_V2_INGEST_COMMANDS.submitFrameDurable,
          tenantId,
          payload: this.withInternalToken({ tenantId, publisherId: user.sub, body: originalFrame, assignmentAuthority: fence }),
        }, { timeoutMs: Math.min(5000, remaining()) });
        if (remaining() <= 0) throw new Error('deadline');
        const outcome = DurableMeasurementOutcomeSchema.parse(response);
        if (outcome.disposition === 'retry') {
          blocked.add(key); results.push({ index, eventId, outcome: retry(SAFE_OWNER_RETRY_CODES.has(outcome.code) ? outcome.code : 'owner_retry') }); continue;
        }
        if (outcome.receipt.eventId !== eventId) throw new Error('receipt mismatch');
        results.push({ index, eventId, outcome });
      } catch {
        blocked.add(key); results.push({ index, eventId, outcome: retry('owner_commit_unconfirmed') });
      }
    }
    return { data: { version: 1, results } };
  }

  async ingestCrossingObservation(
    tenantId: string,
    body: ExactCrossingObservationV1,
    user?: RequestUser,
  ) {
    if (user?.principalType !== 'client' || user.authnMethod !== 'service-client-mtls' ||
      user.tenantId !== tenantId || !user.sub?.trim()) {
      throw new ForbiddenException('Crossing observations require an authenticated service client');
    }
    try {
      const response = await sendNestTcpInternalRpc(this.analyticsClient, {
        command: MEASUREMENT_V2_INGEST_COMMANDS.submitCrossingObservation,
        tenantId,
        payload: this.withInternalToken({ tenantId, publisherId: user.sub, body }),
      }, { ...SINGLE_TRANSIENT_TCP_RETRY, timeoutMs: 5000 });
      const parsed = ExactCrossingObservationReceiptV1Schema.safeParse(this.unwrapData(response));
      if (!parsed.success || parsed.data.sourceEventId !== body.sourceEventId ||
        parsed.data.registryId !== body.registryId || parsed.data.boundaryId !== body.boundaryId ||
        parsed.data.observationSequence !== body.observationSequence ||
        parsed.data.observedAt !== body.observedAt ||
        parsed.data.completeThrough !== body.progress.completeThrough) {
        throw new ServiceUnavailableException({ code: 'CROSSING_ACCEPTANCE_UNCONFIRMED',
          message: 'Crossing acknowledgement was not usable. Retry the same observation.' });
      }
      return { data: parsed.data };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const status = extractRpcStatusCode(error);
      if (status && status >= 400 && status < 500) {
        throw new HttpException({ code: extractRpcErrorCode(error) ?? 'CROSSING_OBSERVATION_REFUSED',
          message: 'Crossing observation was refused.' }, status);
      }
      throw new ServiceUnavailableException({ code: 'CROSSING_ACCEPTANCE_UNCONFIRMED',
        message: 'Crossing acceptance could not be confirmed. Retry the same observation.' });
    }
  }

  private async assignedAuthority(tenantId:string,registryId:string,bindingIds:string[],sourceInstanceId:string,
    user:RequestUser|undefined,workHeader:unknown){
    if (user?.principalType !== 'client' || user.authnMethod !== 'service-client-mtls' || user.tenantId !== tenantId || !user.sub?.trim())
      throw new ForbiddenException('Measurement frames require an authenticated service client');
    const claim = readMeasurementWorkHeader(workHeader);
    if (!claim) throw new BadRequestException('An assigned measurement work claim is required');
    if (!this.measurementWork) throw new ServiceUnavailableException('Current measurement assignment authority unavailable');
    const authority = await this.measurementWork.authorize(tenantId, registryId,bindingIds,user,claim,sourceInstanceId);
    if (!authority) throw new ServiceUnavailableException('Current measurement assignment authority unavailable');
    return {fence:authority.fence,publisherId:user.sub};
  }
  async issueCaptureChallenge(tenantId:string,input:unknown,user?:RequestUser,workHeader?:unknown){
    const body=CaptureClockChallengeRequestSchema.parse(input),claim=readMeasurementWorkHeader(workHeader);
    if(!claim)throw new BadRequestException('An assigned measurement work claim is required');
    const authority=await this.assignedAuthority(tenantId,body.registryId,body.measurementBindingIds,claim.sourceInstanceId,user,workHeader);
    const response=await sendNestTcpInternalRpc(this.analyticsClient,{command:CAPTURE_CLOCK_COMMANDS.issue,tenantId,
      payload:this.withInternalToken({tenantId,body,publisherId:authority.publisherId,assignmentAuthority:authority.fence})},{timeoutMs:5000});
    const challenge=CaptureClockChallengeSchema.parse(this.unwrapData(response));
    if(challenge.tenantId!==tenantId||challenge.publisherId!==authority.publisherId||challenge.eventId!==body.eventId||
      challenge.registryId!==body.registryId||measurementWorkCanonical(challenge.fence)!==measurementWorkCanonical(authority.fence)||
      measurementWorkCanonical([...challenge.measurementBindingIds].sort())!==measurementWorkCanonical([...body.measurementBindingIds].sort()))
      throw new ServiceUnavailableException('Capture challenge owner scope mismatch');
    return {data:challenge};
  }
  async ingestFreshAssignedFrame(tenantId:string,input:unknown,user?:RequestUser,workHeader?:unknown){
    const request=FreshAssignedFrameSchema.parse(input),body=CanonicalCameraMeasurementFrameV2Schema.parse(request.frame);
    const authority=await this.assignedAuthority(tenantId,body.registryId,body.observations.map(row=>row.measurementBindingId!),body.sourceInstanceId,user,workHeader);
    const response=MeasurementAssignedOutcomeBaseSchema.parse(await sendNestTcpInternalRpc(this.analyticsClient,{
      command:CAPTURE_CLOCK_COMMANDS.submit,tenantId,payload:this.withInternalToken({tenantId,body:{...request,frame:body},
        publisherId:authority.publisherId,assignmentAuthority:authority.fence})},{timeoutMs:5000}));
    return this.validateAssignedResponse(response,body,authority.fence);
  }
  async ingestAssignedFrame(tenantId: string, body: CanonicalCameraMeasurementFrameV2, user?: RequestUser, workHeader?: unknown) {
    const authority=await this.assignedAuthority(tenantId,body.registryId,body.observations.map(row=>row.measurementBindingId!),body.sourceInstanceId,user,workHeader);
    const response = MeasurementAssignedOutcomeBaseSchema.parse(await sendNestTcpInternalRpc(this.analyticsClient, {
      command: 'analytics.measurement-frame.submit-assigned.v1', tenantId,
      payload: this.withInternalToken({tenantId, body, publisherId: authority.publisherId, assignmentAuthority: authority.fence}),
    }, {timeoutMs: 5000}));
    return this.validateAssignedResponse(response,body,authority.fence);
  }
  private validateAssignedResponse(response:ReturnType<typeof MeasurementAssignedOutcomeBaseSchema.parse>,body:CanonicalCameraMeasurementFrameV2,fence:MeasurementWorkFence){
    const scope=response.data.scope;
    if(scope.tenantId!==fence.tenantId||scope.registryId!==fence.registryId||scope.assignmentId!==fence.assignmentId||
       scope.workGeneration!==fence.workGeneration||scope.publisherId!==fence.publisherId)
      throw new ServiceUnavailableException('Assigned frame owner scope mismatch');
    const receipt=MeasurementIngestOutcomeSchema.parse(response.data.receipt);
    const ids=[...new Set(body.observations.map(row=>row.measurementBindingId).filter((id):id is string=>typeof id==='string'))].sort();
    const actual=response.data.bindings.map(row=>row.measurementBindingId).sort();
    if(receipt.eventId!==body.eventId || (['accepted','duplicate'].includes(receipt.result) ? JSON.stringify(actual)!==JSON.stringify(ids) : actual.length!==0))
      throw new ServiceUnavailableException('Assigned frame owner receipt mismatch');
    return {data:{...response.data,receipt}};
  }

  private withInternalToken<T extends InternalPayload>(
    payload: T,
  ): T & { internalToken: string } {
    const token = this.resolveInternalServiceToken();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN or INTERNAL_SERVICE_TOKEN_FILE is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    };
  }

  private resolveInternalServiceToken() {
    const direct = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (direct) {
      return direct;
    }
    const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    if (!filePath) {
      return '';
    }
    return readFileSync(filePath, 'utf8').trim();
  }

  private unwrapData(value: unknown) {
    if (value && typeof value === 'object' && 'data' in value) {
      return (value as { data?: unknown }).data;
    }
    return value;
  }
}
