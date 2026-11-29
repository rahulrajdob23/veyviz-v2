import { MeasurementAIPlanCurrentProofSchema, type MeasurementAIPlanCurrentProof } from '@veyviz/contracts/dist/measurement-ai-plan-v1';
import { withInternalToken as withSharedInternalToken } from '../../common/internal-payload';
import type {RequestUser} from '../../auth/types';
import {PermissionsResolverService} from '../../auth/permissions-resolver.service';
import {getPrincipalIds} from '../../common/request-principal';
import {MeasurementWorkAdminChangeSchema} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  UnauthorizedException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  sendNestTcpInternalRpc,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';
import { AI_CLIENT_MQTT_GRANT, AI_CLIENT_MQTT_NOTICE_RECORD, AiClientMqttGrantSchema, aiClientDeliveryTopic,
  AiClientDeliverySettingsSchema,
  type AiClientMqttPeer, type AiClientNoticeRecord, type AiClientWake } from '@veyviz/contracts';
import { ForensicsService } from '../forensics/forensics.service';
import type { InternalMessage } from '../../common/internal-payload';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules. This one is `import type`, so it is erased at build time,
// but the path form is kept so a later value import off the same line cannot smuggle the barrel in.
import type { IntegrationSyncDomain } from '@veyviz/shared/dist/types';

type ServiceClientCommandMessage = InternalMessage & {
  tenantId?: string;
  actorId?: string;
  clientId?: string;
  domain?: IntegrationSyncDomain;
  body?: Record<string, unknown>;
};

type ServiceClientPrincipalOption = {
  clientId: string;
  displayName: string;
  vendor?: string;
  owner?: string;
  environment?: string;
  adminStatus?: string;
  onboardingState?: string;
};

@Injectable()
export class ServiceClientsService implements OnModuleDestroy {
  private readonly identityClient: ClientProxy;
  private tenancyClient?: ClientProxy;

  constructor(@Optional() private readonly permissionsResolver?:PermissionsResolverService,
    @Optional() private readonly forensics?: ForensicsService) {
    this.identityClient = createInternalTcpClient({
      hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST', 'DEVICE_IDENTITY_HOST'],
      portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT', 'DEVICE_IDENTITY_PORT'],
      defaultHost: 'device-identity-service',
      defaultPort: 7012,
    });
  }

  async onModuleDestroy() {
    await this.identityClient.close();
    if (this.tenancyClient) await this.tenancyClient.close();
  }

  async readAiMqttGrant(peer: AiClientMqttPeer) {
    const result = await this.sendIdentity<{ data: unknown }>(AI_CLIENT_MQTT_GRANT, this.withInternalToken(peer));
    return { data: AiClientMqttGrantSchema.parse(result?.data) };
  }

  async discoverAiMqtt(peer: AiClientMqttPeer) {
    const endpoint = process.env.AI_CLIENT_MQTT_URL?.trim();
    if (!endpoint) throw new ServiceUnavailableException('AI MQTT entry point is unavailable');
    const { data } = await this.readAiMqttGrant(peer);
    return { data: { ...data, endpoint } };
  }

  async recordAiMqttNotice(record: AiClientNoticeRecord) {
    return this.sendIdentity<{ data: { noticeId: string; stage: string } }>(
      AI_CLIENT_MQTT_NOTICE_RECORD, this.withInternalToken({ ...record, tenantId: record.notice.tenantId }),
    );
  }

  async recordAiMqttReceipt(peer: AiClientMqttPeer, notice: AiClientWake) {
    const { data } = await this.readAiMqttGrant(peer);
    if (Date.parse(notice.expiresAt) <= Date.now() ||
        !data.routes.some((route) => aiClientDeliveryTopic(route) === aiClientDeliveryTopic(notice)))
      throw new ForbiddenException('MQTT receipt route is no longer current');
    return this.recordAiMqttNotice({ notice, stage: 'mqtt_received' });
  }

  async issueBootstrapToken(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload: ServiceClientCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    });
    return this.sendIdentity<{ data: Record<string, unknown> }>(
      'service-client.bootstrap-token.issue',
      payload,
    );
  }

  async listServiceClients(tenantId: string) {
    return this.sendIdentity(
      'service-client.registry.list',
      this.withInternalToken({ tenantId }) as ServiceClientCommandMessage,
    );
  }

  async listServiceClientPrincipalOptions(tenantId: string) {
    const result = await this.listServiceClients(tenantId);
    return {
      data: this.toPrincipalOptions(result),
    };
  }

  async createServiceClient(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload: ServiceClientCommandMessage = this.withInternalToken({
      tenantId,
      clientId:
        typeof body.clientId === 'string' ? body.clientId.trim() : undefined,
      actorId,
      body,
    });
    return this.sendIdentity('service-client.registry.create', payload);
  }

  async createMeasurementRuntimeSession(tenantId: string, clientId: string, certificateFingerprint: string, body: Record<string, unknown>) {
    return this.sendIdentity('device_identity.measurement-runtime.session.v1', this.withInternalToken({ tenantId, clientId, certificateFingerprint, body }));
  }

  async getServiceClient(tenantId: string, clientId: string, user?: RequestUser) {
    const reply = await this.sendIdentity<{ data?: Record<string, unknown> }>(
      'service-client.registry.get',
      this.withInternalToken({
        tenantId,
        clientId,
      }),
    );
    const row = reply?.data;
    const settings = AiClientDeliverySettingsSchema.safeParse(row?.aiDelivery);
    const version = Number(row?.aiDeliveryVersion);
    if (!row || !settings.success || !settings.data.enabled.forensics || settings.data.mode !== 'mqtt' ||
        !user || user.principalType !== 'user' || user.tenantId !== tenantId || !Number.isSafeInteger(version) || !this.forensics) return reply;
    const statuses = row.aiDeliveryStatus as Record<string, { state?: string; at?: string }> | undefined;
    if (statuses?.forensics?.state === 'blocked') return reply;
    try {
      const completed = await this.forensics.lastAiDeliveryResult(tenantId, clientId, version, user);
      if (completed && Date.parse(completed.at) >= (Date.parse(statuses?.forensics?.at ?? '') || 0))
        return { ...reply, data: { ...row, aiDeliveryStatus: { ...statuses, forensics: completed } } };
    } catch {
      // Unavailable result readback leaves the last verified transport stage intact.
    }
    return reply;
  }

  async updateServiceClient(
    tenantId: string,
    clientId: string,
    body: Record<string, unknown>,
    actorId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    if(Object.prototype.hasOwnProperty.call(body,'measurementWorkAssignment')){
      if(Object.keys(body).some(key=>key!=='measurementWorkAssignment'))throw new BadRequestException('Save work and credential/profile changes separately');
      const change=MeasurementWorkAdminChangeSchema.parse(body.measurementWorkAssignment);
      if(!user?.sub?.trim()||user.sub==='unknown'||actorId!==user.sub||user.tenantId!==tenantId||
        user.principalType!=='user'||user.authnMethod!=='bearer'||!user.roles.includes('admin'))
        throw new ForbiddenException('Measurement work control requires the current authorized human');
      if(!this.permissionsResolver)throw new ServiceUnavailableException('Current measurement work authorization unavailable');
      const allowedRegistryIds=await this.permissionsResolver.resolveAllowedCameraIds(tenantId,'user',getPrincipalIds(user),
        'topology.service_identity.configure',sourceIp,user.jti,{operation:'admin'});
      if(!allowedRegistryIds.includes(change.registryId))throw new ForbiddenException('Measurement work camera access denied');
      // The owner proof establishes current plan eligibility only. Device Identity independently
      // compares the exact completed plan ACK under its PG lock before accepting any holder.
      let planDecision: Extract<MeasurementAIPlanCurrentProof, {status: 'eligible'}> | undefined;
      if (change.action !== 'revoke' && change.action !== 'expire') {
      let proof: unknown;
      try {
        if (!this.tenancyClient) this.tenancyClient = createInternalTcpClient({
          hostEnvKeys: ['TENANCY_SERVICE_HOST', 'TENANCY_HOST'], portEnvKeys: ['TENANCY_SERVICE_PORT', 'TENANCY_PORT'],
          defaultHost: 'tenancy-service', defaultPort: 7015,
        });
        proof = await sendNestTcpInternalRpc(this.tenancyClient, { tenantId,
          command: 'tenancy.measurement-ai-plan.read-current.v1', payload: withSharedInternalToken({ tenantId }) }, SINGLE_TRANSIENT_TCP_RETRY);
      } catch { throw new ServiceUnavailableException({code:'MEASUREMENT_ENTITLEMENT_UNAVAILABLE',message:'Current measurement entitlement is unavailable'}); }
      const parsed = MeasurementAIPlanCurrentProofSchema.safeParse(proof);
      if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.status !== 'eligible')
        throw new ServiceUnavailableException({code:'MEASUREMENT_ENTITLEMENT_UNAVAILABLE',message:'Current measurement entitlement is unavailable'});
      planDecision = parsed.data;
      }
      const payload = this.withInternalToken({ tenantId, clientId, actorId: user.sub, body,
        measurementWorkAuthority: { actorId: user.sub, principalType: 'user' as const,
          permissionId: 'topology.service_identity.configure' as const, reason: change.reason,
          allowedRegistryIds, version: 2 as const, action: change.action,
          ...(change.action !== 'revoke' && change.action !== 'expire' ? { measurementEntitled: true as const, planDecision } : {}) } });
      return this.sendIdentity('service-client.registry.update', payload);
    }
    const payload: ServiceClientCommandMessage = this.withInternalToken({
      tenantId,
      clientId,
      actorId,
      body,
    });
    return this.sendIdentity('service-client.registry.update', payload);
  }

  async listServiceClientCertificates(tenantId: string, clientId: string) {
    return this.sendIdentity(
      'service-client.certificates.list',
      this.withInternalToken({
        tenantId,
        clientId,
      }),
    );
  }

  async revokeServiceClientActiveCertificate(
    tenantId: string,
    clientId: string,
    actorId?: string,
  ) {
    return this.sendIdentity(
      'service-client.certificate.revoke-active',
      this.withInternalToken({
        tenantId,
        clientId,
        actorId,
      }),
    );
  }

  async bootstrapCert(body: Record<string, unknown>, actorId?: string) {
    const tenantId =
      typeof body.tenantId === 'string' && body.tenantId.trim()
        ? body.tenantId.trim()
        : undefined;
    const payload: ServiceClientCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    });
    return this.sendIdentity('service-client.bootstrap-cert', payload);
  }

  async rotateCert(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload: ServiceClientCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    });
    return this.sendIdentity('service-client.rotate-cert', payload);
  }

  async getWatchlistSyncConfig(tenantId: string, clientId: string) {
    return this.getIntegrationSyncConfig(tenantId, clientId, 'watchlist');
  }

  async updateWatchlistSyncConfig(
    tenantId: string,
    clientId: string,
    body: Record<string, unknown>,
  ) {
    return this.updateIntegrationSyncConfig(
      tenantId,
      clientId,
      'watchlist',
      body,
    );
  }

  async getTopologySyncConfig(tenantId: string, clientId: string) {
    return this.getIntegrationSyncConfig(tenantId, clientId, 'topology');
  }

  async updateTopologySyncConfig(
    tenantId: string,
    clientId: string,
    body: Record<string, unknown>,
  ) {
    return this.updateIntegrationSyncConfig(
      tenantId,
      clientId,
      'topology',
      body,
    );
  }

  async getForensicsProcessorConfig(tenantId: string, clientId: string) {
    return this.getIntegrationSyncConfig(tenantId, clientId, 'forensics');
  }

  async updateForensicsProcessorConfig(
    tenantId: string,
    clientId: string,
    body: Record<string, unknown>,
  ) {
    return this.updateIntegrationSyncConfig(
      tenantId,
      clientId,
      'forensics',
      body,
    );
  }

  async getIntegrationSyncConfig(
    tenantId: string,
    clientId: string,
    domain: IntegrationSyncDomain,
  ) {
    return this.sendIdentity(
      'service-client.integration-subscription.get',
      this.withInternalToken({
        tenantId,
        clientId,
        domain,
      }),
    );
  }

  async updateIntegrationSyncConfig(
    tenantId: string,
    clientId: string,
    domain: IntegrationSyncDomain,
    body: Record<string, unknown>,
  ) {
    return this.sendIdentity(
      'service-client.integration-subscription.upsert',
      this.withInternalToken({
        tenantId,
        clientId,
        domain,
        body,
      }) satisfies ServiceClientCommandMessage,
    );
  }

  getWebhookPolicy(tenantId = 'platform') {
    return this.sendIdentity(
      'service-client.webhook-policy.get',
      this.withInternalToken({ tenantId }) as ServiceClientCommandMessage,
    );
  }

  private withInternalToken<T extends Record<string, unknown>>(
    payload: T,
  ): T & { internalToken: string } {
    const token = requireOwnerInternalToken(
      'Device Identity',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
    );
    return {
      ...payload,
      internalToken: token,
    };
  }

  private async sendIdentity<TResponse>(
    cmd: string,
    payload: ServiceClientCommandMessage,
  ): Promise<TResponse> {
    try {
      return await sendNestTcpInternalRpc<TResponse>(
        this.identityClient,
        {
          tenantId: payload.tenantId ?? '',
          command: cmd,
          payload,
        },
        SINGLE_TRANSIENT_TCP_RETRY,
      );
    } catch (error) {
      this.mapRpcError(error);
    }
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
    if (statusCode === 409) {
      throw new ConflictException(message ?? 'conflict');
    }
    if (
      message &&
      /invalid|required|must be|certificate|bootstrap token/i.test(message)
    ) {
      throw new BadRequestException(message);
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(message ?? 'internal service call failed');
  }

  private toPrincipalOptions(value: unknown): ServiceClientPrincipalOption[] {
    const options: ServiceClientPrincipalOption[] = [];
    for (const row of this.extractServiceClientRows(value)) {
      const clientId = this.stringField(row, 'clientId');
      if (!clientId) continue;
      const displayName =
        this.stringField(row, 'displayName') ||
        this.stringField(row, 'name') ||
        clientId;
      options.push({
        clientId,
        displayName,
        vendor:
          this.stringField(row, 'vendor') ||
          this.stringField(row, 'vendorName') ||
          undefined,
        owner: this.stringField(row, 'owner') || undefined,
        environment: this.stringField(row, 'environment') || undefined,
        adminStatus:
          this.stringField(row, 'adminStatus') ||
          this.stringField(row, 'status') ||
          undefined,
        onboardingState:
          this.stringField(row, 'onboardingState') ||
          this.stringField(row, 'state') ||
          undefined,
      });
    }
    return options.sort((left, right) =>
      left.displayName.localeCompare(right.displayName),
    );
  }

  private extractServiceClientRows(value: unknown): Record<string, unknown>[] {
    const root = this.asRecord(value);
    const data = this.asRecord(root?.data);
    const candidates = [
      value,
      root?.data,
      data?.items,
      data?.clients,
      data?.serviceClients,
      root?.items,
      root?.clients,
      root?.serviceClients,
    ];
    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        return candidate.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === 'object' && !Array.isArray(item),
        );
      }
    }
    return [];
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  private stringField(row: Record<string, unknown>, key: string): string {
    const value = row[key];
    return typeof value === 'string' ? value.trim() : '';
  }
}
