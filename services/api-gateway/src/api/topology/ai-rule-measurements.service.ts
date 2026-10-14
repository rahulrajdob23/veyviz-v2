import { ForbiddenException, Injectable } from '@nestjs/common';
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

  constructor() {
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
  ) {
    if (
      user?.principalType !== 'client' ||
      user.authnMethod !== 'service-client-mtls' ||
      user.tenantId !== tenantId ||
      !user.sub
    ) {
      throw new ForbiddenException('Measurement frames require an authenticated service client');
    }
    const response = await sendNestTcpInternalRpc(
      this.analyticsClient,
      {
        command: 'analytics.measurement-frame.submit',
        tenantId,
        payload: this.withInternalToken({ tenantId, body, publisherId: user.sub }),
      },
      { timeoutMs: 5000 },
    );
    return { data: MeasurementIngestOutcomeSchema.parse(this.unwrapData(response)) };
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
