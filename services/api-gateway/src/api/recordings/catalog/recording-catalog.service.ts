import { Injectable, UnauthorizedException } from '@nestjs/common';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import {
  CatalogRequestSchema, CatalogEventsRequestSchema, RecordingCatalogPageSchema, CatalogEventsPageSchema,
  CatalogReadRequestSchema, RecordingCatalogReadResponseSchema, CatalogCoverageRequestSchema, CatalogCoverageResponseSchema, type CatalogCoverageQuery,
  CatalogWindowEventsRequestSchema, type CatalogWindowEventsQuery,
  RECORDING_CATALOG_COMMANDS, type RecordingCatalogQuery,
} from '@veyviz/contracts/dist/recording-catalog';
import type { RequestUser } from '../../../auth/types';
import { PermissionsResolverService } from '../../../auth/permissions-resolver.service';
import { getPrincipalIds, requireTenant } from '../../../common/request-principal';
import { requireOwnerInternalToken } from '../../../common/owner-internal-token';
import { createInternalTcpClient } from '../../../common/internal-tcp-client';

@Injectable()
export class GatewayRecordingCatalogService {
  constructor(private readonly permissions: PermissionsResolverService) {}
  private async context(tenant: string, user?: RequestUser, sourceIp?: string, alertsOnly = false) {
    const tenantId = requireTenant(tenant);
    if (!user?.sub || user.tenantId !== tenantId || (user.principalType && user.principalType !== 'user')) throw new UnauthorizedException('Human session required');
    const principalIds = getPrincipalIds(user);
    const resolve = (permission: string) => this.permissions.resolveAllowedCameraIds(tenantId, 'user', principalIds, permission, sourceIp);
    // Resolve current IAM grants independently. A failed owner/IAM response is
    // an error, never misreported as an empty successful catalog.
    const [recordingCameraIds, alertCameraIds, exportCameraIds, deleteCameraIds] = await Promise.all([
      alertsOnly ? Promise.resolve([]) : resolve('recording.files.read'), resolve('alerts.alerts.read'),
      alertsOnly ? Promise.resolve([]) : resolve('recording.signed_urls.export'),
      alertsOnly || !user.roles?.includes('admin') ? Promise.resolve([]) : resolve('recording.files.delete'),
    ]);
    return { tenantId, authority: { principalId: user.sub, recordingCameraIds, alertCameraIds, exportCameraIds, deleteCameraIds },
      internalToken: requireOwnerInternalToken('Recordings', 'RECORDINGS_INTERNAL_SERVICE_TOKEN', 'RECORDINGS_INTERNAL_SERVICE_TOKEN_FILE') };
  }
  private async send<T>(command: string, payload: unknown, response: z.ZodType<T>): Promise<T> {
    const client = createInternalTcpClient({ hostEnvKeys: ['RECORDINGS_SERVICE_HOST', 'RECORDINGS_HOST'], portEnvKeys: ['RECORDINGS_SERVICE_PORT', 'RECORDINGS_PORT'] });
    try { return response.parse(await firstValueFrom(client.send({ cmd: command }, payload).pipe(timeout(15_000)))); }
    finally { await Promise.resolve(client.close()).catch(() => undefined); }
  }
  async list(query: RecordingCatalogQuery, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = CatalogRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp), query });
    return this.send(RECORDING_CATALOG_COMMANDS.list, payload, RecordingCatalogPageSchema);
  }
  async read(owner: 'alerts' | 'recordings', sourceId: string, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = CatalogReadRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp), owner, sourceId });
    return this.send(RECORDING_CATALOG_COMMANDS.read, payload, RecordingCatalogReadResponseSchema);
  }
  async coverage(query: CatalogCoverageQuery, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = CatalogCoverageRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp), query });
    return this.send(RECORDING_CATALOG_COMMANDS.coverage, payload, CatalogCoverageResponseSchema);
  }
  async events(owner: 'alerts' | 'recordings', sourceId: string, query: { limit: number; cursor?: string }, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = CatalogEventsRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp), owner, sourceId, query });
    return this.send(RECORDING_CATALOG_COMMANDS.events, payload, CatalogEventsPageSchema);
  }
  async windowEvents(query: CatalogWindowEventsQuery, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = CatalogWindowEventsRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp, true), query });
    return this.send(RECORDING_CATALOG_COMMANDS.windowEvents, payload, CatalogEventsPageSchema);
  }
}
