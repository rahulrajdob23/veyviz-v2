import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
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
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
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
    if (message && /device not enrolled/i.test(message)) {
      throw new NotFoundException(message);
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
            agents?: string[];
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
    const mappedAgents = Array.isArray(mappings?.data?.agents)
      ? mappings.data.agents.filter(
          (agentId) => typeof agentId === 'string' && agentId.trim(),
        )
      : [];
    if (!mappedCameras.length && !mappedAgents.length) {
      throw new BadRequestException(
        'device has no camera or agent mappings; add a mapped agentId or mapped cameraId+agentId before issuing bootstrap token',
      );
    }
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    }) as DeviceCommandMessage;
    let result: {
      data?: Record<string, unknown>;
    };
    try {
      result = await this.sendTopology<{
        data?: Record<string, unknown>;
      }>('device.bootstrap-token.issue', payload);
    } catch (error) {
      if (await this.deviceHasActiveCertificate(tenantId, deviceId)) {
        throw new BadRequestException(
          'active certificate already exists; use rotate-cert',
        );
      }
      throw error;
    }
    const base = this.resolveConnectorBootstrapBase();
    const publishBase = this.resolveConnectorApiBase();
    const mqttEndpoint = this.resolveConnectorMqttEndpoint();
    return {
      data: {
        ...(result?.data ?? {}),
        tenantId,
        bootstrapEndpoint: this.resolveBootstrapCertEndpoint(base),
        publishTicketEndpoint: `${publishBase}/api/device/publish-ticket`,
        ...(mqttEndpoint
          ? {
              mqttEndpoint,
              mqttUri: mqttEndpoint,
            }
          : {}),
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

  private async deviceHasActiveCertificate(
    tenantId: string,
    deviceId: string,
  ): Promise<boolean> {
    try {
      const certificate = (await this.getActiveCertificate(
        tenantId,
        deviceId,
      )) as { data?: { serial?: string } } | undefined;
      return Boolean(certificate?.data?.serial);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return false;
      }
      return false;
    }
  }

  async getMappings(tenantId: string, deviceId: string) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.get', payload);
  }

  private async getDevice(tenantId: string, deviceId: string) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: deviceId,
    }) as DeviceCommandMessage;
    const result = (await this.sendTopology<{
      data?: Record<string, unknown> | null;
    }>('device.get', payload)) as
      | { data?: Record<string, unknown> | null }
      | undefined;
    if (!result?.data) {
      throw new NotFoundException('device not enrolled');
    }
    return result;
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
    const result = await this.sendTopology<{
      data?: Array<Record<string, unknown>>;
    }>('device.mappings.violations', payload);
    return this.redactMappingViolationContext(result);
  }

  async listMappingConflicts(tenantId: string) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.conflicts', payload);
  }

  private redactMappingViolationContext<T extends { data?: unknown }>(
    result: T,
  ): T {
    if (!Array.isArray(result?.data)) return result;
    return {
      ...result,
      data: result.data.map((row) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          return row;
        }
        const entry = row as Record<string, unknown>;
        const context = entry.context;
        if (!context || typeof context !== 'object') {
          return entry;
        }
        const fieldCount = Array.isArray(context)
          ? context.length
          : Object.keys(context as Record<string, unknown>).length;
        return {
          ...entry,
          context: {
            redacted: true,
            redactionReason: 'raw_device_mapping_context_hidden',
            fieldCount,
          },
        };
      }),
    };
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
          tenantId?: string;
          agentId: string;
          cameraId: string;
          variant: 'sd' | 'hd_hevc' | 'hd_ai' | 'hd_source';
          path: string;
        }>;
      };
    }>('device.rtsp.publish-authorize', payload);
    const streams = Array.isArray(grants?.data?.streams)
      ? grants.data.streams
      : [];
    const tickets = await Promise.all(
      streams.map(async (item) => {
        if (item.tenantId && item.tenantId !== tenantId) {
          throw new ForbiddenException(
            'topology publish grant tenant mismatch',
          );
        }
        this.requirePublishGrantPath(tenantId, item);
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
          rtspTransport: issued.rtspTransport,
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

  private requirePublishGrantPath(
    tenantId: string,
    item: {
      agentId: string;
      cameraId: string;
      variant: string;
      path: string;
    },
  ) {
    const normalizedTenantId = tenantId?.trim();
    const agentId = item.agentId?.trim();
    const cameraId = item.cameraId?.trim();
    const variant = item.variant?.trim();
    const path =
      typeof item.path === 'string'
        ? item.path.trim().replace(/^\/+/, '').replace(/\/+$/, '')
        : '';
    const expected = `tenants/${normalizedTenantId}/agents/${agentId}/${cameraId}/${variant}`;
    if (
      !normalizedTenantId ||
      !agentId ||
      !cameraId ||
      !variant ||
      path !== expected
    ) {
      throw new ForbiddenException(
        'topology publish grant path tenant mismatch',
      );
    }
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
    await this.getActiveCertificate(tenantId, normalizedDeviceId);
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: normalizedDeviceId,
      actorId,
    }) as DeviceCommandMessage;
    const result = await this.sendTopology<{
      data?: { deviceId?: string; serial?: string; revokedAt?: string };
    }>('device.certificate.revoke-active', payload);
    const paths = await this.listRtspPublishPaths(tenantId, normalizedDeviceId);
    const teardown = await this.kickPublishersBestEffort(paths);
    return {
      ...result,
      teardown,
    };
  }

  async deleteDevice(tenantId: string, deviceId: string, actorId?: string) {
    const normalizedDeviceId = deviceId.trim();
    if (!normalizedDeviceId) {
      throw new BadRequestException('deviceId is required');
    }
    await this.getDevice(tenantId, normalizedDeviceId);
    const paths = await this.listRtspPublishPaths(
      tenantId,
      normalizedDeviceId,
    ).catch(() => [] as string[]);
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: normalizedDeviceId,
      actorId,
    }) as DeviceCommandMessage;
    const result = await this.sendTopology<{
      data?: {
        deviceId?: string;
        deletedDevice?: boolean;
        deletedCertificates?: number;
        deletedBootstrapTokens?: number;
        deletedAgentBindings?: number;
        deletedCameraBindings?: number;
        deletedCertificateRevocations?: number;
        deletedIamBindings?: number;
        deletedIamRolePermissions?: number;
        deletedIamRoles?: number;
      };
    }>('device.delete', payload);
    const teardown = await this.kickPublishersBestEffort(paths);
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

  private async kickPublishersBestEffort(paths: string[]) {
    try {
      return await this.rtspAuth.kickPublishersForPaths(paths);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        kickedPublishers: 0,
        requestedPaths: paths.length,
        warning: message,
      };
    }
  }

  private resolveConnectorApiBase(): string {
    return this.resolveConnectorBase({
      explicitBase:
        process.env.CONNECTOR_API_BASE?.trim() ||
        process.env.NEXT_PUBLIC_API_BASE?.trim() ||
        process.env.APP_HOST?.trim() ||
        undefined,
      explicitHost: undefined,
      fallbackHost: process.env.CONNECTOR_API_HOST?.trim() || undefined,
      pathPrefix: '/connector-api',
      fallback: 'https://app.veyviz.com/connector-api',
    });
  }

  private resolveConnectorBootstrapBase(): string {
    return this.resolveConnectorBase({
      explicitBase:
        process.env.CONNECTOR_BOOTSTRAP_BASE?.trim() ||
        process.env.NEXT_PUBLIC_API_BASE?.trim() ||
        process.env.APP_HOST?.trim() ||
        undefined,
      explicitHost: undefined,
      fallbackHost: process.env.CONNECTOR_BOOTSTRAP_HOST?.trim() || undefined,
      pathPrefix: '/connector-bootstrap',
      fallback: 'https://app.veyviz.com/connector-bootstrap',
    });
  }

  private resolveConnectorMqttEndpoint(): string {
    const explicit =
      process.env.CONNECTOR_MQTT_PUBLIC_URL?.trim() ||
      process.env.MQTT_PUBLIC_URL?.trim() ||
      '';
    if (!explicit) {
      return '';
    }
    const url = /^mqtts?:\/\//i.test(explicit)
      ? new URL(explicit)
      : new URL(`mqtts://${explicit}`);
    url.pathname = '';
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  }

  private resolveConnectorBase(input: {
    explicitBase?: string;
    explicitHost?: string;
    fallbackHost?: string;
    pathPrefix: '/connector-api' | '/connector-bootstrap';
    fallback: string;
  }): string {
    const candidate =
      input.explicitBase || input.explicitHost || input.fallbackHost;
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

  private resolveBootstrapCertEndpoint(defaultBase: string): string {
    const explicit = process.env.DEVICE_BOOTSTRAP_CERT_ENDPOINT?.trim();
    if (explicit) {
      const url = /^https?:\/\//i.test(explicit)
        ? new URL(explicit)
        : new URL(`https://${explicit}`);
      url.search = '';
      url.hash = '';
      return url.toString().replace(/\/$/, '');
    }
    return `${defaultBase}/api/device/bootstrap-cert`;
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
