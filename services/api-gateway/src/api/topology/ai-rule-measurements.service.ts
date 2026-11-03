import { MeasurementAssignedOutcomeBaseSchema } from '@veyviz/contracts/dist/measurement-assigned-outcome-v1';
import { readMeasurementWorkHeader } from '../../common/measurement-work-header';
import { MeasurementWorkGatewayClient } from './measurement-work-gateway.client';
import { BadRequestException, ForbiddenException, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { defaultIfEmpty, firstValueFrom } from 'rxjs';
import {
  MeasurementIngestOutcomeSchema,
  type CanonicalCameraMeasurementFrameV2,
} from '@veyviz/shared/dist/domain/measurement-v2';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { sendNestTcpInternalRpc } from '../../common/internal-rpc-client';
import type { RequestUser } from '../../auth/types';
import { recordQueueBreachIngestion } from '../../common/production-observability';
import { throwRpcHttpException } from '../../common/rpc-http-error';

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

  constructor(@Optional() private readonly measurementWork?: MeasurementWorkGatewayClient) {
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
    if (!this.measurementWork) throw new ServiceUnavailableException('Current measurement assignment authority unavailable');
    const authority = await this.measurementWork.authorize(tenantId, body.registryId,
      body.observations.map(row => row.measurementBindingId!), user, readMeasurementWorkHeader(workHeader), body.sourceInstanceId);
    const response = await sendNestTcpInternalRpc(
      this.analyticsClient,
      {
        command: 'analytics.measurement-frame.submit',
        tenantId,
        payload: this.withInternalToken({ tenantId, body, publisherId: user.sub, ...(authority ? { assignmentAuthority: authority.fence } : {}) }),
      },
      { timeoutMs: 5000 },
    );
    return { data: MeasurementIngestOutcomeSchema.parse(this.unwrapData(response)) };
  }

  async ingestAssignedFrame(tenantId: string, body: CanonicalCameraMeasurementFrameV2, user?: RequestUser, workHeader?: unknown) {
    if (user?.principalType !== 'client' || user.authnMethod !== 'service-client-mtls' || user.tenantId !== tenantId || !user.sub?.trim())
      throw new ForbiddenException('Measurement frames require an authenticated service client');
    const claim = readMeasurementWorkHeader(workHeader);
    if (!claim) throw new BadRequestException('An assigned measurement work claim is required');
    if (!this.measurementWork) throw new ServiceUnavailableException('Current measurement assignment authority unavailable');
    const authority = await this.measurementWork.authorize(tenantId, body.registryId,
      body.observations.map(row => row.measurementBindingId!), user, claim, body.sourceInstanceId);
    if (!authority) throw new ServiceUnavailableException('Current measurement assignment authority unavailable');
    const response = MeasurementAssignedOutcomeBaseSchema.parse(await sendNestTcpInternalRpc(this.analyticsClient, {
      command: 'analytics.measurement-frame.submit-assigned.v1', tenantId,
      payload: this.withInternalToken({tenantId, body, publisherId: user.sub, assignmentAuthority: authority.fence}),
    }, {timeoutMs: 5000}));
    const fence=authority.fence,scope=response.data.scope;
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
