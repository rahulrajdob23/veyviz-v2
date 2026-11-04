import { ForbiddenException, HttpException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, type Observable } from 'rxjs';
import { z } from 'zod';
import {
  PublicSupervisionListV1Schema, PublicSupervisionReadV1Schema, PublicSupervisionSaveV1Schema,
  SupervisionListRequestSchema, SupervisionReadRequestSchema,
  SupervisionSaveRequestSchema, SupervisionViewV1Schema, SupervisionListResponseV1Schema,
} from '@veyviz/contracts/dist/supervision-configuration-v1';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds, requireTenant } from '../../common/request-principal';
import { extractRpcStatusCode } from '../../common/rpc-http-error';

type View = z.infer<typeof SupervisionViewV1Schema>;

type Permission = 'topology.supervision.read' | 'topology.supervision.configure';

@Injectable()
export class SupervisionConfigurationService {
  private readonly topology: ClientProxy;
  constructor(private readonly permissions: PermissionsResolverService) {
    this.topology = createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'], defaultHost: 'topology-service' });
  }

  private async context(tenantId: string, permissionId: Permission, user?: RequestUser, sourceIp?: string) {
    const tenant = requireTenant(tenantId);
    if (!user?.sub?.trim() || user.tenantId !== tenant || (user.principalType && user.principalType !== 'user'))
      throw new UnauthorizedException('An authenticated tenant user is required');
    const allowedCameraIds = await this.permissions.resolveAllowedCameraIds(tenant, 'user', getPrincipalIds(user), permissionId, sourceIp);
    if (!Array.isArray(allowedCameraIds)) throw new ServiceUnavailableException('Supervision unavailable');
    return { tenantId: tenant, actorId: user.sub.trim(), actorType: 'user' as const, permissionId, allowedCameraIds };
  }

  private async rpc(value: Observable<unknown>) {
    try { return await firstValueFrom(value.pipe(timeout(5000))); }
    catch (error) {
      const status = extractRpcStatusCode(error);
      throw new HttpException('Supervision unavailable', status && [400, 401, 403, 404, 409].includes(status) ? status : 503);
    }
  }

  private assertViews(views: View[], allowedCameraIds: string[]) {
    const allowed = new Set(allowedCameraIds);
    for (const view of views) {
      const ids = view.configuration.cameras.map(camera => camera.registryId);
      if (ids.some(id => !allowed.has(id)) || view.cameras.length !== ids.length ||
          new Set(view.cameras.map(camera => camera.registryId)).size !== ids.length ||
          view.cameras.some(camera => !ids.includes(camera.registryId)))
        throw new ForbiddenException('Supervision unavailable');
    }
  }

  async list(input: unknown, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const body = PublicSupervisionListV1Schema.parse(input);
    const context = await this.context(tenantId, 'topology.supervision.read', user, sourceIp);
    const value = await this.rpc(this.topology.send({ cmd: 'topology.supervision.list.v1' },
      SupervisionListRequestSchema.parse(withInternalToken({ ...context, ...body }))));
    const result = SupervisionListResponseV1Schema.safeParse(value);
    if (!result.success || new Set(result.data.items.map(item => item.configuration.configId)).size !== result.data.items.length)
      throw new ServiceUnavailableException('Supervision unavailable');
    const fresh = await this.context(tenantId, 'topology.supervision.read', user, sourceIp);
    if (JSON.stringify([...context.allowedCameraIds].sort()) !== JSON.stringify([...fresh.allowedCameraIds].sort()))
      throw new ForbiddenException('Supervision unavailable');
    this.assertViews(result.data.items, fresh.allowedCameraIds);
    return result.data;
  }

  async read(input: unknown, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const body = PublicSupervisionReadV1Schema.parse(input);
    const context = await this.context(tenantId, 'topology.supervision.read', user, sourceIp);
    const value = await this.rpc(this.topology.send({ cmd: 'topology.supervision.read.v1' },
      SupervisionReadRequestSchema.parse(withInternalToken({ ...context, configId: body.configId }))));
    const result = SupervisionViewV1Schema.safeParse(value);
    if (!result.success || result.data.configuration.configId !== body.configId)
      throw new ServiceUnavailableException('Supervision unavailable');
    const fresh = await this.context(tenantId, 'topology.supervision.read', user, sourceIp);
    this.assertViews([result.data], fresh.allowedCameraIds);
    return result.data;
  }

  async save(input: unknown, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const body = PublicSupervisionSaveV1Schema.parse(input);
    const context = await this.context(tenantId, 'topology.supervision.configure', user, sourceIp);
    if (body.configuration.cameras.some(camera => !context.allowedCameraIds.includes(camera.registryId)))
      throw new ForbiddenException('Supervision unavailable');
    const value = await this.rpc(this.topology.send({ cmd: 'topology.supervision.save.v1' },
      SupervisionSaveRequestSchema.parse(withInternalToken({ ...context, body }))));
    const result = SupervisionViewV1Schema.safeParse(value);
    if (!result.success || result.data.revision !== body.expectedRevision + 1 ||
        JSON.stringify(result.data.configuration) !== JSON.stringify(body.configuration))
      throw new ServiceUnavailableException('Supervision unavailable');
    const fresh = await this.context(tenantId, 'topology.supervision.configure', user, sourceIp);
    this.assertViews([result.data], fresh.allowedCameraIds);
    return result.data;
  }
}
