import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  AiAssignmentReadinessSchema,
  AiConfigurationAppliedRequestSchema,
  AI_CLIENT_MQTT_GRANT,
  AI_CLIENT_PROJECTION_APPLIED_RECORD,
  AiClientProjectionReadinessContextSchema,
  AiClientMqttGrantSchema,
  type AiClientProjectionApplied,
  AiRouteIdSchema,
} from '@veyviz/contracts';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import type { RequestUser } from '../../auth/types';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';
import { withInternalToken } from '../../common/internal-payload';
import { MeasurementConfigProjectionV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';
import {
  extractRpcStatusCode,
  throwRpcHttpException,
} from '../../common/rpc-http-error';

type AiAppliedReport = z.infer<typeof AiConfigurationAppliedRequestSchema>;
type AiReadinessReport = z.infer<typeof AiAssignmentReadinessSchema>;
type AiSyncReportBinding = Pick<
  AiAppliedReport,
  'tenantId' | 'serviceClientId' | 'associationVersion'
> & { enabled?: boolean; connectorAgentId?: string };
const TopologySyncAssociationSchema = z
  .object({
    tenantId: AiRouteIdSchema,
    serviceClientId: AiRouteIdSchema,
    connectorAgentId: AiRouteIdSchema.optional(),
    associationVersion: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER),
    enabled: z.boolean(),
  })
  .strict();
type TopologySyncAssociation = z.infer<typeof TopologySyncAssociationSchema>;

@Injectable()
export class AiSyncService implements OnModuleDestroy {
  private readonly identity: ClientProxy;
  private readonly topology: ClientProxy;

  constructor() {
    this.identity = createInternalTcpClient({
      hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST', 'DEVICE_IDENTITY_HOST'],
      portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT', 'DEVICE_IDENTITY_PORT'],
      defaultHost: 'device-identity-service',
      defaultPort: 7012,
    });
    this.topology = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  async onModuleDestroy() {
    await Promise.all([this.identity.close(), this.topology.close()]);
  }

  async getAssociation(tenantId: string, user: RequestUser | undefined) {
    this.assertAnySyncPrincipal(tenantId, user);
    return this.currentAssociation(tenantId, user!);
  }

  async getCurrentProjection(tenantId: string, cameraRef: string, user: RequestUser | undefined, includeReadinessContext = false) {
    this.assertPrincipal(tenantId, user, 'topology.sync.read');
    const fingerprint = user?.verifiedClientCertificateFingerprint;
    if (!fingerprint) throw new ForbiddenException('Verified AI service certificate required');
    const internalToken = requireOwnerInternalToken('device-identity', 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE');
    const assertCurrent = async () => {
      try {
        const result = await firstValueFrom(this.identity.send<{ data: unknown }>({ cmd: AI_CLIENT_MQTT_GRANT }, {
          tenantId, serviceClientId: user!.sub, certificateFingerprint: fingerprint.toLowerCase().replace(/:/g, ''), internalToken,
        }).pipe(timeout(5000)));
        const grant = AiClientMqttGrantSchema.parse(result.data);
        const route = grant.routes.find((candidate) => candidate.tenantId === tenantId && candidate.serviceClientId === user!.sub &&
          candidate.family === 'topology' && candidate.scopeRef === cameraRef);
        if (!route) throw new ForbiddenException('Camera is outside AI topology scope');
        return route;
      } catch (error) {
        if (error instanceof ForbiddenException) throw error;
        return this.throwIdentityError(error);
      }
    };
    const route = await assertCurrent();
    const result = await firstValueFrom(this.topology.send<{ data: unknown; readinessContext?: unknown }>({ cmd: 'measurement-config-projection.read' },
      withInternalToken({ tenantId, registryId: cameraRef, expectedCameraRef: cameraRef,
        ...(includeReadinessContext ? { includeReadinessContext: true } : {}) })).pipe(timeout(5000)));
    const projection = MeasurementConfigProjectionV2Schema.nullable().parse(result.data);
    if (projection && (projection.tenantId !== tenantId || projection.registryId !== cameraRef))
      throw new ForbiddenException('Camera projection scope changed');
    if ((await assertCurrent()).routeVersion !== route.routeVersion)
      throw new ForbiddenException('AI topology delivery route changed');
    if (includeReadinessContext && projection) {
      const context = AiClientProjectionReadinessContextSchema.safeParse(result.readinessContext);
      if (!context.success) throw new ServiceUnavailableException('Managed readiness context is unavailable');
      return { data: projection, route, readinessContext: context.data };
    }
    return { data: projection, route };
  }

  async recordProjectionApplied(tenantId: string, cameraRef: string, report: AiClientProjectionApplied,
    user: RequestUser | undefined) {
    const { data, route } = await this.getCurrentProjection(tenantId, cameraRef, user);
    if (!data || route.routeVersion !== report.routeVersion || data.registryId !== report.registryId ||
        data.calibrationVersion !== report.calibrationVersion || data.projectionSeq !== report.projectionSeq)
      throw new ConflictException('AI processor reported an obsolete camera projection');
    const applied = await this.sendReport(tenantId, user!.sub, 'projection-applied', report);
    const internalToken = requireOwnerInternalToken('device-identity', 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE');
    await firstValueFrom(this.identity.send({ cmd: AI_CLIENT_PROJECTION_APPLIED_RECORD }, {
      tenantId, serviceClientId: user!.sub, scopeRef: cameraRef, report, internalToken,
    }).pipe(timeout(5000)));
    return applied;
  }

  async acknowledgeApplied(
    tenantId: string,
    user: RequestUser | undefined,
    report: AiAppliedReport,
  ) {
    this.assertPrincipal(tenantId, user, 'topology.sync.read');
    if (report.family !== 'topology') {
      throw new BadRequestException(
        'only topology configuration acknowledgements are supported',
      );
    }
    this.assertReportBinding(
      await this.currentAssociation(tenantId, user!),
      report,
    );
    return this.sendReport(tenantId, user!.sub, 'applied', report);
  }

  async reportReadiness(
    tenantId: string,
    user: RequestUser | undefined,
    report: AiReadinessReport,
  ) {
    this.assertPrincipal(
      tenantId,
      user,
      'topology.calibration_readiness.write',
    );
    this.assertReportBinding(
      await this.currentAssociation(tenantId, user!),
      report.association,
    );
    return this.sendReport(tenantId, user!.sub, 'readiness', report);
  }

  private assertServiceClient(tenantId: string, user: RequestUser | undefined) {
    if (
      user?.principalType !== 'client' ||
      user.authnMethod !== 'service-client-mtls' ||
      user.tenantId !== tenantId ||
      !user.sub
    ) {
      throw new ForbiddenException(
        'AI synchronization requires its authorized service certificate',
      );
    }
  }

  private assertPrincipal(
    tenantId: string,
    user: RequestUser | undefined,
    permission: string,
  ) {
    this.assertServiceClient(tenantId, user);
    if (!user!.permissions.includes(permission)) {
      throw new ForbiddenException(
        'AI synchronization requires its authorized capability',
      );
    }
  }

  private assertAnySyncPrincipal(
    tenantId: string,
    user: RequestUser | undefined,
  ) {
    this.assertServiceClient(tenantId, user);
    if (
      !user!.permissions.includes('topology.sync.read') &&
      !user!.permissions.includes('topology.calibration_readiness.write')
    ) {
      throw new ForbiddenException(
        'AI synchronization requires a sync capability',
      );
    }
  }

  private async currentAssociation(
    tenantId: string,
    user: RequestUser,
  ): Promise<TopologySyncAssociation> {
    const internalToken = requireOwnerInternalToken(
      'device-identity',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
    );
    let result: unknown;
    try {
      result = await firstValueFrom(
        this.identity
          .send(
            { cmd: 'service-client.registry.get' },
            { tenantId, clientId: user.sub, internalToken },
          )
          .pipe(timeout(5000)),
      );
    } catch (error) {
      this.throwIdentityError(error);
    }
    const data = (result as { data?: Record<string, unknown> } | null)?.data;
    const association = TopologySyncAssociationSchema.safeParse(
      data?.topologySyncAssociation,
    );
    if (
      data?.tenantId !== tenantId ||
      data?.clientId !== user.sub ||
      !association.success ||
      !association.data.enabled ||
      association.data.tenantId !== tenantId ||
      association.data.serviceClientId !== user.sub
    ) {
      throw new ForbiddenException(
        'AI topology-sync association is unavailable',
      );
    }
    return association.data;
  }

  private assertReportBinding(
    association: TopologySyncAssociation,
    report: AiSyncReportBinding,
  ) {
    if (
      report.tenantId !== association.tenantId ||
      report.serviceClientId !== association.serviceClientId ||
      report.associationVersion !== association.associationVersion ||
      (association.connectorAgentId !== undefined && report.connectorAgentId !== association.connectorAgentId) ||
      !association.enabled ||
      ('enabled' in report && report.enabled !== true)
    ) {
      throw new ForbiddenException(
        'AI synchronization report does not match the current service-client association',
      );
    }
  }

  private throwIdentityError(error: unknown): never {
    if ([400, 403].includes(extractRpcStatusCode(error) ?? 0)) {
      throwRpcHttpException(error, {
        fallbackMessage: 'AI topology-sync association is unavailable',
      });
    }
    throw new ServiceUnavailableException(
      'AI topology-sync association is unavailable',
    );
  }

  private async sendReport(
    tenantId: string,
    serviceClientId: string,
    reportType: 'applied' | 'readiness' | 'projection-applied',
    report: AiAppliedReport | AiReadinessReport | AiClientProjectionApplied,
  ) {
    try {
      return await firstValueFrom(
        this.topology
          .send(
            { cmd: 'topology.ai-sync.report' },
            withInternalToken({
              tenantId,
              serviceClientId,
              reportType,
              report,
            }),
          )
          .pipe(timeout(10000)),
      );
    } catch (error) {
      if (extractRpcStatusCode(error) === 410) {
        throw new GoneException({
          code: 'topology_cursor_expired',
          message: 'Fetch GET /api/topology/snapshot before resuming changes',
          snapshotPath: '/api/topology/snapshot',
        });
      }
      if (extractRpcStatusCode(error) === 503 || !extractRpcStatusCode(error)) {
        throw new ServiceUnavailableException(
          'AI synchronization owner is unavailable',
        );
      }
      throwRpcHttpException(error, {
        fallbackMessage: 'AI synchronization report was refused',
      });
    }
  }
}
