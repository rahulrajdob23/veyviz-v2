import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { CameraCalibrationPublishInputSchema } from '@veyviz/shared/dist/domain/camera-calibration';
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
import { withInternalToken } from '../../common/internal-payload';
import { AlertTypesService } from '../../services/alert-types.service';

type ResolvedAlertType = {
  key: string;
  enabled: boolean;
  scope?: {
    siteIds?: string[];
    agentIds?: string[];
    floorIds?: string[];
    zoneIds?: string[];
    cameraIds?: string[];
  } | null;
};

@Injectable()
export class CameraCalibrationsService {
  private readonly logger = new Logger(CameraCalibrationsService.name);
  private readonly topologyClient: ClientProxy;
  private readonly operationsLedgerClient: ClientProxy;

  constructor(private readonly alertTypes: AlertTypesService) {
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

  get(tenantId: string, registryId: string, publishRequestId?: string, calibrationVersion?: number) {
    const payload = withInternalToken({
      tenantId,
      registryId,
      ...(publishRequestId ? { publishRequestId } : {}),
      ...(calibrationVersion !== undefined ? { calibrationVersion } : {}),
    });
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
    return this.assertAlertTypesEnabled(tenantId, body).then(() => {
      const payload = withInternalToken({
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
    });
  }

  async publish(
    tenantId: string,
    registryId: string,
    actorId?: string,
    input?: unknown,
  ) {
    const parsed = CameraCalibrationPublishInputSchema.safeParse(input);
    if (!parsed.success)
      throw new BadRequestException(
        'Reviewed draft timestamp and publication request ID are required',
      );
    const body = parsed.data;
    const current = this.objectField(
      await this.get(tenantId, registryId, body.publishRequestId),
      'data',
    );
    const publication = this.objectField(current, 'publication');
    if (publication) {
      const reviewed = this.objectField(publication, 'reviewedPublication');
      if (
        reviewed?.expectedDraftUpdatedAt !== body.expectedDraftUpdatedAt ||
        (reviewed?.changeReason ?? '') !== (body.changeReason ?? '')
      ) {
        throw new ConflictException(
          'Publication request ID was used for a different reviewed draft',
        );
      }
      const result = { data: this.objectField(publication, 'result') };
      return result;
    }
    const draft = this.objectField(current, 'draft');
    const audit = this.objectField(draft, 'audit');
    if (audit?.updatedAt !== body.expectedDraftUpdatedAt) {
      throw new ConflictException(
        'Drawing draft changed; reload before publishing',
      );
    }
    const resolvedAlertTypes = await this.resolveAlertTypes(
      tenantId,
      draft ?? {},
    );
    const payload = withInternalToken({
      tenantId,
      registryId,
      actorId,
      resolvedAlertTypes,
      body,
    });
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

  private async assertAlertTypesEnabled(
    tenantId: string,
    calibration: Record<string, unknown>,
  ) {
    await this.resolveAlertTypes(tenantId, calibration);
  }

  private async resolveAlertTypes(
    tenantId: string,
    calibration: Record<string, unknown>,
  ): Promise<Record<string, ResolvedAlertType>> {
    const keys = new Set<string>();
    for (const field of ['entranceLines', 'perimeterPolygons']) {
      const geometries = calibration[field];
      if (!Array.isArray(geometries)) continue;
      for (const geometry of geometries) {
        if (
          !geometry ||
          typeof geometry !== 'object' ||
          Array.isArray(geometry)
        )
          continue;
        const rule = (geometry as Record<string, unknown>).rule;
        if (!rule || typeof rule !== 'object' || Array.isArray(rule)) continue;
        const key = (rule as Record<string, unknown>).alertTypeKey;
        if (typeof key === 'string' && key.trim()) keys.add(key.trim());
      }
    }
    const definitions = await this.alertTypes.list(tenantId);
    for (const key of keys) {
      const definition = definitions.find((item) => item.key === key);
      if (!definition || definition.enabled === false) {
        throw new BadRequestException(
          `Alert Type "${key}" is missing or disabled`,
        );
      }
    }
    return Object.fromEntries(
      definitions.map(({ key, enabled, scope }) => [
        key,
        { key, enabled, scope },
      ]),
    );
  }

  remove(tenantId: string, registryId: string, actorId?: string) {
    const payload = withInternalToken({ tenantId, registryId, actorId });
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
        this.operationsLedgerClient.send<unknown>(
          { cmd: command },
          parseApiGatewayCommandPayload(
            command,
            withInternalToken({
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
