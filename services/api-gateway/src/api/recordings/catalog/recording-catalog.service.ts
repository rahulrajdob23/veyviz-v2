import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import {
  CatalogRequestSchema, CatalogEventsRequestSchema, RecordingCatalogPageSchema, CatalogEventsPageSchema,
  CatalogReadRequestSchema, RecordingCatalogReadResponseSchema, CatalogCoverageRequestSchema, CatalogCoverageResponseSchema, type CatalogCoverageQuery,
  type CatalogReadQuerySchema, type CatalogEventsQuerySchema,
  CatalogWindowEventsRequestSchema, type CatalogWindowEventsQuery,
  RECORDING_CATALOG_COMMANDS, type RecordingCatalogQuery,
} from '@veyviz/contracts/dist/recording-catalog';
import type { RequestUser } from '../../../auth/types';
import { PermissionsResolverService } from '../../../auth/permissions-resolver.service';
import { getPrincipalIds, requireTenant } from '../../../common/request-principal';
import { requireOwnerInternalToken } from '../../../common/owner-internal-token';
import { createInternalTcpClient } from '../../../common/internal-tcp-client';
import { extractRpcStatusCode } from '../../../common/rpc-http-error';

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
    catch (error) {
      if ((command === RECORDING_CATALOG_COMMANDS.read || command === RECORDING_CATALOG_COMMANDS.events) &&
        extractRpcStatusCode(error) === 404) {
        // Do not reveal whether this source exists outside the caller's scope.
        throw new NotFoundException('Catalog source not found');
      }
      throw error;
    }
    finally { await Promise.resolve(client.close()).catch(() => undefined); }
  }
  async list(query: RecordingCatalogQuery, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = CatalogRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp), query });
    return this.send(RECORDING_CATALOG_COMMANDS.list, payload, RecordingCatalogPageSchema);
  }
  async read(owner: 'alerts' | 'recordings', sourceId: string, tenantId: string, user?: RequestUser, sourceIp?: string,
    options?: z.infer<typeof CatalogReadQuerySchema>) {
    const payload = CatalogReadRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp), owner, sourceId,
      ...(options?.includeFidelity === true ? { includeFidelity: true } : {}),
      ...(options?.includeContinuousContext === true ? { includeContinuousContext: true } : {}),
    });
    return this.send(RECORDING_CATALOG_COMMANDS.read, payload, RecordingCatalogReadResponseSchema);
  }
  async coverage(query: CatalogCoverageQuery, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = CatalogCoverageRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp), query });
    return this.send(RECORDING_CATALOG_COMMANDS.coverage, payload, CatalogCoverageResponseSchema);
  }
  async events(owner: 'alerts' | 'recordings', sourceId: string, query: z.infer<typeof CatalogEventsQuerySchema>, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = CatalogEventsRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp), owner, sourceId, query });
    return this.send(RECORDING_CATALOG_COMMANDS.events, payload, CatalogEventsPageSchema);
  }
  async windowEvents(query: CatalogWindowEventsQuery, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const payload = CatalogWindowEventsRequestSchema.parse({ ...await this.context(tenantId, user, sourceIp, true), query });
    return this.send(RECORDING_CATALOG_COMMANDS.windowEvents, payload, CatalogEventsPageSchema);
  }
}
