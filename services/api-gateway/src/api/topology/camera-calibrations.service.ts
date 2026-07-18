import { Injectable, Logger } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import {
  sendNestTcpInternalRpc,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';

type InternalPayload = {
  tenantId: string;
  internalToken?: string;
  [key: string]: unknown;
};

@Injectable()
export class CameraCalibrationsService {
  private readonly logger = new Logger(CameraCalibrationsService.name);
  private readonly topologyClient: ClientProxy;
  private readonly operationsLedgerClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
    this.operationsLedgerClient = createInternalTcpClient({
      hostEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_HOST',
        'OPERATIONS_LEDGER_HOST',
        'ANALYTICS_SERVICE_HOST',
        'ANALYTICS_HOST',
      ],
      portEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_PORT',
        'OPERATIONS_LEDGER_PORT',
        'ANALYTICS_SERVICE_PORT',
        'ANALYTICS_PORT',
      ],
      defaultHost: 'operations-ledger-service',
      defaultPort: 7001,
    });
  }

  get(tenantId: string, registryId: string) {
    const payload = this.withInternalToken({ tenantId, registryId });
    return sendNestTcpInternalRpc(
      this.topologyClient,
      {
        tenantId,
        command: 'camera-calibration.get',
        payload,
      },
      SINGLE_TRANSIENT_TCP_RETRY,
    );
  }

  saveDraft(
    tenantId: string,
    registryId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload = this.withInternalToken({
      tenantId,
      registryId,
      body,
      actorId,
    });
    return sendNestTcpInternalRpc(
      this.topologyClient,
      {
        tenantId,
        command: 'camera-calibration.draft.save',
        payload,
      },
      SINGLE_TRANSIENT_TCP_RETRY,
    );
  }

  async publish(tenantId: string, registryId: string, actorId?: string) {
    const payload = this.withInternalToken({ tenantId, registryId, actorId });
    const result = await sendNestTcpInternalRpc(
      this.topologyClient,
      {
        tenantId,
        command: 'camera-calibration.publish',
        payload,
      },
      SINGLE_TRANSIENT_TCP_RETRY,
    );
    await this.forwardPublishedCalibrationToLedger(tenantId, result, actorId);
    return result;
  }

  remove(tenantId: string, registryId: string, actorId?: string) {
    const payload = this.withInternalToken({ tenantId, registryId, actorId });
    return sendNestTcpInternalRpc(
      this.topologyClient,
      {
        tenantId,
        command: 'camera-calibration.delete',
        payload,
      },
      SINGLE_TRANSIENT_TCP_RETRY,
    );
  }

  private withInternalToken<T extends InternalPayload>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  private async forwardPublishedCalibrationToLedger(
    tenantId: string,
    result: unknown,
    actorId?: string,
  ) {
    const data = this.objectField(result, 'data');
    if (!data) return;
    const registryId = this.stringField(data, 'registryId');
    const cameraId = this.stringField(data, 'cameraId');
    const siteId = this.stringField(data, 'siteId');
    const calibrationVersion = this.numberField(data, 'calibrationVersion');
    if (!registryId || !cameraId || !siteId || !calibrationVersion) return;
    try {
      const command =
        API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.calibrationPublished;
      await firstValueFrom(
        this.operationsLedgerClient.send(
          { cmd: command },
          parseApiGatewayCommandPayload(
            command,
            this.withInternalToken({
              tenantId,
              registryId,
              cameraId,
              siteId,
              zoneId: this.stringField(data, 'zoneId'),
              calibrationVersion,
              lineIds: this.idsFromArrayField(data, 'entranceLines'),
              polygonIds: this.idsFromArrayField(data, 'perimeterPolygons'),
              ignoreRegionIds: this.idsFromArrayField(data, 'ignoreRegions'),
              actorId,
            }),
          ),
        ),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `published calibration ${registryId} v${calibrationVersion} could not be synced to Operations Ledger: ${message}`,
      );
    }
  }

  private objectField(
    value: unknown,
    key: string,
  ): Record<string, unknown> | null {
    if (!value || typeof value !== 'object') return null;
    const field = (value as Record<string, unknown>)[key];
    return field && typeof field === 'object' && !Array.isArray(field)
      ? (field as Record<string, unknown>)
      : null;
  }

  private stringField(value: Record<string, unknown>, key: string) {
    const field = value[key];
    return typeof field === 'string' && field.trim() ? field.trim() : undefined;
  }

  private numberField(value: Record<string, unknown>, key: string) {
    const field = value[key];
    return typeof field === 'number' && Number.isFinite(field) && field > 0
      ? field
      : undefined;
  }

  private idsFromArrayField(value: Record<string, unknown>, key: string) {
    const field = value[key];
    if (!Array.isArray(field)) return [];
    return field
      .map((item) => {
        if (!item || typeof item !== 'object') return undefined;
        const id = (item as Record<string, unknown>).id;
        return typeof id === 'string' && id.trim() ? id.trim() : undefined;
      })
      .filter((id): id is string => Boolean(id));
  }
}
