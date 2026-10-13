import {
  BadRequestException,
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
  AiRouteIdSchema,
} from '@veyviz/contracts';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import type { RequestUser } from '../../auth/types';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';
import { withInternalToken } from '../../common/internal-payload';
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
    reportType: 'applied' | 'readiness',
    report: AiAppliedReport | AiReadinessReport,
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
