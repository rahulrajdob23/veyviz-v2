import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';

type InternalMessage = {
  internalToken?: string;
};

type DeviceCommandMessage = InternalMessage & {
  tenantId?: string;
  id?: string;
  actorId?: string;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  responseConfig?: Record<string, string | undefined>;
};

export const DEVICE_IDENTITY_TCP_CLIENT_CONFIG = {
  hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST', 'DEVICE_IDENTITY_HOST'],
  portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT', 'DEVICE_IDENTITY_PORT'],
  defaultHost: 'device-identity-service',
  defaultPort: 7012,
};

@Injectable()
export class DeviceService implements OnModuleDestroy {
  private readonly identityClient: ClientProxy;

  constructor();
  constructor(_legacyTestOnly: unknown);
  constructor() {
    this.identityClient = createInternalTcpClient(
      DEVICE_IDENTITY_TCP_CLIENT_CONFIG,
    );
  }

  async onModuleDestroy() {
    await this.identityClient.close();
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const token = requireOwnerInternalToken(
      'Device Identity',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
    );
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
    // Device Identity answers 503 when its certificate authority is unusable - a
    // mismatched, expired or non-CA signing pair. That is a server fault and must
    // not reach the operator as 400. Without this branch the heuristic below
    // matches the word "certificate" in "certificate authority is unavailable"
    // and reports the caller's own request as invalid.
    if (statusCode === 503) {
      throw new ServiceUnavailableException(message ?? 'service unavailable');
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
    return firstValueFrom(this.identityClient.send({ cmd }, payload));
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
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
      responseConfig: {
        connectorApiBase: process.env.CONNECTOR_API_BASE,
        publicApiBase: process.env.NEXT_PUBLIC_API_BASE,
        appHost: process.env.APP_HOST,
        connectorApiHost: process.env.CONNECTOR_API_HOST,
        connectorBootstrapBase: process.env.CONNECTOR_BOOTSTRAP_BASE,
        connectorBootstrapHost: process.env.CONNECTOR_BOOTSTRAP_HOST,
        mqttPublicUrl: process.env.CONNECTOR_MQTT_PUBLIC_URL,
        fallbackMqttPublicUrl: process.env.MQTT_PUBLIC_URL,
        deviceBootstrapCertEndpoint: process.env.DEVICE_BOOTSTRAP_CERT_ENDPOINT,
      },
    }) as DeviceCommandMessage;
    return this.sendTopology<{
      data: Record<string, unknown> & {
        tenantId?: string;
        bootstrapEndpoint?: string;
        publishTicketEndpoint?: string;
        mqttEndpoint?: string;
        mqttUri?: string;
      };
    }>('device.bootstrap-token.issue', payload);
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
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.rotate-cert', payload);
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
      // Some owner transports collapse a missing active certificate into a
      // generic RPC error. Confirm absence through the authoritative
      // certificate list before returning a deterministic 404. A failed
      // fallback never becomes a false not-found response.
      try {
        const certificates = await this.rawSendTopology<unknown>(
          'device.certificates.list',
          {
            ...payload,
            query: { includeRevoked: true },
          },
        );
        const rows = Array.isArray(certificates)
          ? certificates
          : certificates &&
              typeof certificates === 'object' &&
              Array.isArray((certificates as { data?: unknown }).data)
            ? (certificates as { data: unknown[] }).data
            : undefined;
        if (rows?.length === 0) {
          throw new NotFoundException('active certificate not found');
        }
      } catch (fallbackError) {
        if (fallbackError instanceof NotFoundException) {
          throw fallbackError;
        }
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

  async listMappingConflicts(tenantId: string) {
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.mappings.conflicts', payload);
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
      body: { ...body, authenticatedDeviceId: normalizedDeviceId },
      actorId: normalizedDeviceId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.rtsp.publish-authorize', payload);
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
    return this.sendTopology('device.certificate.revoke-active', payload);
  }

  async deleteDevice(tenantId: string, deviceId: string, actorId?: string) {
    const normalizedDeviceId = deviceId.trim();
    if (!normalizedDeviceId) {
      throw new BadRequestException('deviceId is required');
    }
    const payload: DeviceCommandMessage = this.withInternalToken({
      tenantId,
      id: normalizedDeviceId,
      actorId,
    }) as DeviceCommandMessage;
    return this.sendTopology('device.delete', payload);
  }
}
