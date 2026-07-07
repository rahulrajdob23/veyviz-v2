import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ClientProxy,
  ClientProxyFactory,
  Transport,
} from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { RtspAuthService } from '../../services/rtsp-auth.service';

type InternalMessage = {
  internalToken?: string;
};

type DeviceCommandMessage = InternalMessage & {
  tenantId?: string;
  id?: string;
  actorId?: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
};

@Injectable()
export class DeviceService {
  private readonly topologyClient: ClientProxy;

  constructor(private readonly rtspAuth: RtspAuthService) {
    this.topologyClient = ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host:
          process.env.TOPOLOGY_SERVICE_HOST?.trim() ||
          process.env.TOPOLOGY_HOST?.trim() ||
          'topology-service',
        port: Number(
          process.env.TOPOLOGY_SERVICE_PORT?.trim() ||
            process.env.TOPOLOGY_PORT?.trim() ||
            7001,
        ),
      },
    });
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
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

  private extractRpcErrorMessage(error: unknown): string | undefined {
    for (const node of this.collectRpcErrorNodes(error)) {
      const message = (node as { message?: unknown }).message;
      if (typeof message === 'string' && message.trim()) {
        return message.trim();
      }
      if (Array.isArray(message) && message.length) {
        const joined = message
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
          .join('; ');
        if (joined) return joined;
      }
      const detail = (node as { detail?: unknown }).detail;
      if (typeof detail === 'string' && detail.trim()) {
        return detail.trim();
      }
      const errorDescription = (node as { error_description?: unknown })
        .error_description;
      if (typeof errorDescription === 'string' && errorDescription.trim()) {
        return errorDescription.trim();
      }
    }
    return undefined;
  }

  private extractRpcStatusCode(error: unknown): number | undefined {
    for (const node of this.collectRpcErrorNodes(error)) {
      const status = (node as { status?: unknown }).status;
      if (typeof status === 'number') return status;
      const statusCode = (node as { statusCode?: unknown }).statusCode;
      if (typeof statusCode === 'number') return statusCode;
      if (typeof status === 'string') {
        const parsed = Number(status);
        if (Number.isFinite(parsed)) return parsed;
      }
      if (typeof statusCode === 'string') {
        const parsed = Number(statusCode);
        if (Number.isFinite(parsed)) return parsed;
      }
      const code = (node as { code?: unknown }).code;
      if (typeof code === 'number') return code;
      if (typeof code === 'string') {
        const parsed = Number(code);
        if (Number.isFinite(parsed)) return parsed;
      }
    }
    return undefined;
  }

  private collectRpcErrorNodes(error: unknown): Record<string, unknown>[] {
    if (!error || typeof error !== 'object') return [];
    const seen = new Set<unknown>();
    const queue: unknown[] = [error];
    const nodes: Record<string, unknown>[] = [];
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || typeof current !== 'object' || seen.has(current)) {
        continue;
      }
      seen.add(current);
      nodes.push(current as Record<string, unknown>);
      const nextValues = [
        (current as { response?: unknown }).response,
        (current as { error?: unknown }).error,
        (current as { cause?: unknown }).cause,
        (current as { message?: unknown }).message,
      ];
      for (const next of nextValues) {
        if (next && typeof next === 'object' && !seen.has(next)) {
          queue.push(next);
        }
      }
    }
    return nodes;
  }

  private mapRpcError(error: unknown): never {
    const statusCode = this.extractRpcStatusCode(error);
    const message = this.extractRpcErrorMessage(error);
    if (statusCode === 400) {
      throw new BadRequestException(message ?? 'invalid request');
    }
    if (statusCode === 401) {
      throw new UnauthorizedException(message ?? 'unauthorized');
    }
    if (statusCode === 403) {
      throw new ForbiddenException(message ?? 'forbidden');
    }
    if (statusCode === 404) {
      throw new NotFoundException(message ?? 'not found');
    }
    if (
      message &&
      /(csr|invalid|required|must be|certificate|not found|mapping|bootstrap token)/i.test(
        message,
      )
    ) {
      throw new BadRequestException(message);
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(message ?? 'internal service call failed');
  }

  private async sendTopology<TResponse>(
    cmd: string,
    payload: DeviceCommandMessage,
  ): Promise<TResponse> {
    try {
      return await this.rawSendTopology<TResponse>(cmd, payload);
    } catch (error) {
      this.mapRpcError(error);
    }
  }

  private async rawSendTopology<TResponse>(
    cmd: string,
    payload: DeviceCommandMessage,
  ): Promise<TResponse> {
    return firstValueFrom(this.topologyClient.send({ cmd }, payload));
  }

  async enroll(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.enroll', payload);
  }

  async csr(tenantId: string, body: Record<string, unknown>, actorId?: string) {
    this.assertDeviceScopedSelfRequest(body, actorId);
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.csr', payload);
  }

  async issueBootstrapToken(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const deviceId =
      typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
    if (!deviceId) {
      throw new BadRequestException('deviceId is required');
    }
    const mappings = (await this.getMappings(tenantId, deviceId)) as
      | {
          data?: {
            cameras?: Array<{
              cameraId?: string;
              agentId?: string;
              siteId?: string;
            }>;
          };
        }
      | undefined;
    const mappedCameras = Array.isArray(mappings?.data?.cameras)
      ? mappings.data.cameras
      : [];
    if (!mappedCameras.length) {
      throw new BadRequestException(
        'device has no camera mappings; add mapped cameraId+agentId before issuing bootstrap token',
      );
    }
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    }) as DeviceCommandMessage;
    const result = await this.sendTopology<{
      data?: Record<string, unknown>;
    }>('device.bootstrap-token.issue', payload);
    const base = this.resolveConnectorBootstrapBase();
    const publishBase = this.resolveConnectorApiBase();
    return {
      data: {
        ...(result?.data ?? {}),
        bootstrapEndpoint: `${base}/api/device/bootstrap-cert`,
        publishTicketEndpoint: `${publishBase}/api/device/publish-ticket`,
      },
    };
  }

  async bootstrapCert(body: Record<string, unknown>, actorId?: string) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      actorId,
      body,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.bootstrap-cert', payload);
  }

  async rotateCert(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    this.assertDeviceScopedSelfRequest(body, actorId);
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    }) as DeviceCommandMessage;
    const result = await this.sendTopology<{
      data?: { deviceId?: string };
    }>('device.rotate-cert', payload);
    const deviceId =
      typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
    if (deviceId) {
      const paths = await this.listRtspPublishPaths(tenantId, deviceId);
      await this.rtspAuth.kickPublishersForPaths(paths);
    }
    return result;
  }

  async list(tenantId: string, limit?: number) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      query: {
        limit,
      },
    }) as DeviceCommandMessage;
    return this.sendTopology('device.list', payload);
  }

  async getActiveCertificate(tenantId: string, deviceId: string) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
    }) as DeviceCommandMessage;
    try {
      return await this.rawSendTopology('device.certificate.active', payload);
    } catch (error) {
      const certificates = (await this.listCertificates(
        tenantId,
        deviceId,
        true,
      )) as
        | {
            data?: Array<{
              revokedAt?: string | null;
            }>;
          }
        | undefined;
      const hasActiveCertificate = Array.isArray(certificates?.data)
        ? certificates.data.some((row) => !row?.revokedAt)
        : false;
      if (!hasActiveCertificate) {
        throw new NotFoundException('active certificate not found');
      }
      this.mapRpcError(error);
    }
  }

  async listCertificates(
    tenantId: string,
    deviceId: string,
    includeRevoked?: boolean,
  ) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
      query: {
        includeRevoked,
      },
    }) as DeviceCommandMessage;
    return this.sendTopology('device.certificates.list', payload);
  }

  async getMappings(tenantId: string, deviceId: string) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.get', payload);
  }

  async replaceMappings(
    tenantId: string,
    deviceId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
      body,
      actorId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.replace', payload);
  }

  async addAgentMappings(
    tenantId: string,
    deviceId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
      body,
      actorId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.add-agents', payload);
  }

  async addCameraMappings(
    tenantId: string,
    deviceId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
      body,
      actorId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.add-cameras', payload);
  }

  async removeAgentMapping(
    tenantId: string,
    deviceId: string,
    agentId: string,
    actorId?: string,
  ) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
      actorId,
      body: { agentId },
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.remove-agent', payload);
  }

  async removeCameraMapping(
    tenantId: string,
    deviceId: string,
    cameraId: string,
    actorId?: string,
  ) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
      actorId,
      body: { cameraId },
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.remove-camera', payload);
  }

  async resolveMappings(
    tenantId: string,
    query: { agentId?: string; cameraId?: string },
  ) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      query,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.resolve', payload);
  }

  async listMappingViolations(tenantId: string, limit?: number) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      query: {
        limit,
      },
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.violations', payload);
  }

  async getCertificateAuthorityBundle(tenantId: string) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.ca', payload);
  }

  async publishTicket(
    tenantId: string,
    body: Record<string, unknown>,
    deviceId?: string,
  ) {
    const normalizedDeviceId =
      typeof deviceId === 'string' ? deviceId.trim() : '';
    if (!normalizedDeviceId) {
      throw new UnauthorizedException('device identity is required');
    }
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: normalizedDeviceId,
      body,
      actorId: normalizedDeviceId,
    }) as DeviceCommandMessage;
    const grants = await this.sendTopology<{
      data?: {
        deviceId?: string;
        streams?: Array<{
          agentId: string;
          cameraId: string;
          variant: 'sd' | 'hd_hevc';
          path: string;
        }>;
      };
    }>('device.rtsp.publish-authorize', payload);
    const streams = Array.isArray(grants?.data?.streams)
      ? grants.data.streams
      : [];
    const tickets = await Promise.all(
      streams.map(async (item) => {
        const issued = await this.rtspAuth.issuePublishTicket({
          tenantId,
          deviceId: normalizedDeviceId,
          agentId: item.agentId,
          cameraId: item.cameraId,
          variant: item.variant,
          path: item.path,
        });
        return {
          agentId: item.agentId,
          cameraId: item.cameraId,
          variant: item.variant,
          path: item.path,
          publishUrl: issued.publishUrl,
          token: issued.token,
          expiresAt: issued.expiresAt,
          refreshAt: issued.refreshAt,
        };
      }),
    );
    return {
      data: {
        deviceId: normalizedDeviceId,
        streams: tickets,
      },
    };
  }

  async revokeActiveCertificate(
    tenantId: string,
    deviceId: string,
    actorId?: string,
  ) {
    const normalizedDeviceId = deviceId.trim();
    if (!normalizedDeviceId) {
      throw new BadRequestException('deviceId is required');
    }
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: normalizedDeviceId,
      actorId,
    }) as DeviceCommandMessage;
    const result = await this.sendTopology<{
      data?: { deviceId?: string; serial?: string; revokedAt?: string };
    }>('device.certificate.revoke-active', payload);
    const paths = await this.listRtspPublishPaths(tenantId, normalizedDeviceId);
    const teardown = await this.rtspAuth.kickPublishersForPaths(paths);
    return {
      ...result,
      teardown,
    };
  }

  private async listRtspPublishPaths(tenantId: string, deviceId: string) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
    }) as DeviceCommandMessage;
    const result = await this.sendTopology<{
      data?: { paths?: string[] };
    }>('device.rtsp.publish-paths', payload);
    return Array.isArray(result?.data?.paths) ? result.data.paths : [];
  }

  private resolveConnectorApiBase(): string {
    return this.resolveConnectorBase({
      explicitBase:
      process.env.CONNECTOR_API_BASE?.trim() ||
        undefined,
      explicitHost:
        process.env.CONNECTOR_API_HOST?.trim() ||
        process.env.NEXT_PUBLIC_API_BASE?.trim() ||
        process.env.APP_HOST?.trim() ||
        undefined,
      pathPrefix: '/connector-api',
      fallback: 'https://app.veyviz.com/connector-api',
    });
  }

  private resolveConnectorBootstrapBase(): string {
    return this.resolveConnectorBase({
      explicitBase:
      process.env.CONNECTOR_BOOTSTRAP_BASE?.trim() ||
        undefined,
      explicitHost:
        process.env.CONNECTOR_BOOTSTRAP_HOST?.trim() ||
        process.env.NEXT_PUBLIC_API_BASE?.trim() ||
        process.env.APP_HOST?.trim() ||
        undefined,
      pathPrefix: '/connector-bootstrap',
      fallback: 'https://app.veyviz.com/connector-bootstrap',
    });
  }

  private resolveConnectorBase(input: {
    explicitBase?: string;
    explicitHost?: string;
    pathPrefix: '/connector-api' | '/connector-bootstrap';
    fallback: string;
  }): string {
    const candidate = input.explicitBase || input.explicitHost;
    if (!candidate) {
      return input.fallback;
    }
    const baseUrl = /^https?:\/\//i.test(candidate)
      ? new URL(candidate)
      : new URL(`https://${candidate}`);
    const normalizedPath = baseUrl.pathname.replace(/\/+$/, '');
    if (
      normalizedPath === '' ||
      normalizedPath === '/' ||
      !normalizedPath.startsWith(input.pathPrefix)
    ) {
      baseUrl.pathname = input.pathPrefix;
    }
    baseUrl.search = '';
    baseUrl.hash = '';
    return baseUrl.toString().replace(/\/$/, '');
  }

  private assertDeviceScopedSelfRequest(
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const actor = typeof actorId === 'string' ? actorId.trim() : '';
    const target =
      typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
    if (actor && target && actor !== target) {
      throw new ForbiddenException(
        'device certificate identity does not match requested deviceId',
      );
    }
  }
}
