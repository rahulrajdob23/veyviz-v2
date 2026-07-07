import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  sendNestTcpInternalRpc,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { createInternalTcpClient } from '../../common/internal-tcp-client';

type InternalMessage = {
  internalToken?: string;
};

type ServiceClientCommandMessage = InternalMessage & {
  tenantId?: string;
  actorId?: string;
  clientId?: string;
  domain?: 'watchlist' | 'topology' | 'forensics';
  body?: Record<string, unknown>;
};

type WebhookPolicyResponse = {
  data: {
    integrationAllowlistConfigured: boolean;
    watchlistAllowlistConfigured: boolean;
    topologyAllowlistConfigured: boolean;
    dispatcherAllowlistConfigured: boolean;
    forensicsProcessorEnabled: boolean;
    forensicsProcessorConfigured: boolean;
    forensicsProcessorAllowlistConfigured: boolean;
    forensicsProcessorCallbackConfigured: boolean;
    integrationAllowedWebhookBaseUrls: string[];
    watchlistAllowedWebhookBaseUrls: string[];
    topologyAllowedWebhookBaseUrls: string[];
    forensicsAllowedProcessorBaseUrls: string[];
    forensicsProcessorBaseUrl?: string;
    forensicsProcessorCallbackBaseUrl?: string;
    forensicsCallbackRouteRef?: string;
  };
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

type IntegrationSyncDomain = 'watchlist' | 'topology' | 'forensics';

const PLATFORM_DISPATCHER_SIGNING_SECRET_REF = 'env:DISPATCHER_SIGNING_SECRET';
const INTEGRATION_SYNC_EVENTS_BY_DOMAIN: Record<
  IntegrationSyncDomain,
  Set<string>
> = {
  watchlist: new Set(['watchlist.person.upsert', 'watchlist.person.delete']),
  topology: new Set([
    'topology.site.upsert',
    'topology.site.delete',
    'topology.zone.upsert',
    'topology.zone.delete',
    'topology.camera.upsert',
    'topology.camera.delete',
  ]),
  forensics: new Set(['forensics.search.requested', 'forensics.job.cancelled']),
};

@Injectable()
export class ServiceClientsService {
  private readonly topologyClient: ClientProxy;
  private readonly watchlistClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
    this.watchlistClient = createInternalTcpClient({
      hostEnvKeys: ['WATCHLIST_SERVICE_HOST', 'WATCHLIST_HOST'],
      portEnvKeys: ['WATCHLIST_SERVICE_PORT', 'WATCHLIST_PORT'],
      defaultHost: 'watchlist-service',
    });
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
    }) as ServiceClientCommandMessage;
    const result = await this.sendTopology<{ data?: Record<string, unknown> }>(
      'service-client.bootstrap-token.issue',
      payload,
    );
    return {
      data: {
        ...(result?.data ?? {}),
        bootstrapEndpoint: this.resolveBootstrapCertEndpoint(),
        rotateEndpoint: `${this.resolveIngestApiBase()}/api/service-clients/rotate-cert`,
        alertsIngestEndpoint: `${this.resolveIngestApiBase()}/api/media/alerts`,
        alertMediaUploadUrlEndpoint: `${this.resolveIngestApiBase()}/api/media/alerts/upload-url`,
        recordingsIngestEndpoint: `${this.resolveIngestApiBase()}/api/media/recordings`,
        recordingMediaUploadUrlEndpoint: `${this.resolveIngestApiBase()}/api/media/recordings/upload-url`,
        lprRecognitionsIngestEndpoint: `${this.resolveIngestApiBase()}/api/lpr/recognitions`,
        watchlistSnapshotEndpoint: `${this.resolveIngestApiBase()}/api/watchlist/snapshot`,
        watchlistChangesEndpoint: `${this.resolveIngestApiBase()}/api/watchlist/changes`,
        topologySnapshotEndpoint: `${this.resolveIngestApiBase()}/api/topology/snapshot`,
        topologyChangesEndpoint: `${this.resolveIngestApiBase()}/api/topology/changes`,
        aiRuleMeasurementsIngestEndpoint: `${this.resolveIngestApiBase()}/api/topology/ai-rule-measurements`,
        forensicsWebhookEndpoint: `${this.resolveIngestApiBase()}/api/forensics/webhook`,
        forensicsSearchResultsEndpoint: `${this.resolveIngestApiBase()}/api/forensics/callbacks/search-results`,
      },
    };
  }

  async listServiceClients(tenantId: string) {
    return this.sendTopology(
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
    }) as ServiceClientCommandMessage;
    return this.sendTopology('service-client.registry.create', payload);
  }

  async getServiceClient(tenantId: string, clientId: string) {
    return this.sendTopology(
      'service-client.registry.get',
      this.withInternalToken({
        tenantId,
        clientId,
      }) as ServiceClientCommandMessage,
    );
  }

  async updateServiceClient(
    tenantId: string,
    clientId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const payload: ServiceClientCommandMessage = this.withInternalToken({
      tenantId,
      clientId,
      actorId,
      body,
    }) as ServiceClientCommandMessage;
    return this.sendTopology('service-client.registry.update', payload);
  }

  async listServiceClientCertificates(tenantId: string, clientId: string) {
    return this.sendTopology(
      'service-client.certificates.list',
      this.withInternalToken({
        tenantId,
        clientId,
      }) as ServiceClientCommandMessage,
    );
  }

  async revokeServiceClientActiveCertificate(
    tenantId: string,
    clientId: string,
    actorId?: string,
  ) {
    return this.sendTopology(
      'service-client.certificate.revoke-active',
      this.withInternalToken({
        tenantId,
        clientId,
        actorId,
      }) as ServiceClientCommandMessage,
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
    }) as ServiceClientCommandMessage;
    return this.sendTopology('service-client.bootstrap-cert', payload);
  }

  async rotateCert(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    this.assertServiceClientScopedSelfRequest(body, actorId);
    const payload: ServiceClientCommandMessage = this.withInternalToken({
      tenantId,
      actorId,
      body,
    }) as ServiceClientCommandMessage;
    return this.sendTopology('service-client.rotate-cert', payload);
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
    this.assertIntegrationSyncDomain(domain);
    return this.sendTopology(
      'integration.subscription.get',
      this.withInternalToken({
        tenantId,
        clientId,
        domain,
      }) as ServiceClientCommandMessage,
    );
  }

  async updateIntegrationSyncConfig(
    tenantId: string,
    clientId: string,
    domain: IntegrationSyncDomain,
    body: Record<string, unknown>,
  ) {
    this.assertIntegrationSyncDomain(domain);
    const normalizedBody = this.normalizeIntegrationSyncBody(domain, body);
    return this.sendTopology(
      'integration.subscription.upsert',
      this.withInternalToken({
        tenantId,
        clientId,
        domain,
        body: normalizedBody,
      }) as ServiceClientCommandMessage,
    );
  }

  getWebhookPolicy(): WebhookPolicyResponse {
    const integrationAllowedWebhookBaseUrls = this.parseListEnv(
      'INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
    );
    const watchlistAllowedWebhookBaseUrls = this.parseListEnv(
      'WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
    );
    const topologyAllowedWebhookBaseUrls = this.parseListEnv(
      'TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS',
    );
    const forensicsAllowedProcessorBaseUrls = this.parseListEnv(
      'FORENSICS_ALLOWED_PROCESSOR_BASE_URLS',
    );
    const forensicsProcessorBaseUrl =
      process.env.FORENSICS_PROCESSOR_BASE_URL?.trim() || undefined;
    const forensicsProcessorCallbackBaseUrl =
      process.env.FORENSICS_PROCESSOR_CALLBACK_BASE_URL?.trim() || undefined;
    const forensicsCallbackRouteRef =
      process.env.FORENSICS_CALLBACK_ROUTE_REF?.trim() || undefined;
    const integrationAllowlistConfigured =
      integrationAllowedWebhookBaseUrls.length > 0;
    const watchlistAllowlistConfigured =
      watchlistAllowedWebhookBaseUrls.length > 0;
    const topologyAllowlistConfigured =
      topologyAllowedWebhookBaseUrls.length > 0;
    const forensicsProcessorEnabled =
      process.env.FORENSICS_PROCESSOR_ENABLED?.trim().toLowerCase() === 'true';
    const forensicsProcessorAllowlistConfigured =
      forensicsAllowedProcessorBaseUrls.length > 0;
    const forensicsProcessorCallbackConfigured =
      Boolean(forensicsProcessorCallbackBaseUrl) &&
      Boolean(forensicsCallbackRouteRef);
    const forensicsProcessorConfigured =
      forensicsProcessorEnabled &&
      Boolean(forensicsProcessorBaseUrl) &&
      forensicsProcessorAllowlistConfigured &&
      forensicsProcessorCallbackConfigured;

    return {
      data: {
        integrationAllowlistConfigured,
        watchlistAllowlistConfigured,
        topologyAllowlistConfigured,
        dispatcherAllowlistConfigured:
          integrationAllowlistConfigured &&
          (watchlistAllowlistConfigured || topologyAllowlistConfigured),
        forensicsProcessorEnabled,
        forensicsProcessorConfigured,
        forensicsProcessorAllowlistConfigured,
        forensicsProcessorCallbackConfigured,
        integrationAllowedWebhookBaseUrls,
        watchlistAllowedWebhookBaseUrls,
        topologyAllowedWebhookBaseUrls,
        forensicsAllowedProcessorBaseUrls,
        forensicsProcessorBaseUrl,
        forensicsProcessorCallbackBaseUrl,
        forensicsCallbackRouteRef,
      },
    };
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

  private parseListEnv(name: string): string[] {
    const value = process.env[name]?.trim();
    if (!value) {
      return [];
    }
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  private assertIntegrationSyncDomain(
    domain: string,
  ): asserts domain is IntegrationSyncDomain {
    if (
      !Object.prototype.hasOwnProperty.call(
        INTEGRATION_SYNC_EVENTS_BY_DOMAIN,
        domain,
      )
    ) {
      throw new BadRequestException(
        `Invalid integration sync domain "${domain}". Expected watchlist, topology, or forensics.`,
      );
    }
  }

  private normalizeIntegrationSyncBody(
    domain: IntegrationSyncDomain,
    body: Record<string, unknown>,
  ) {
    const next = { ...body };
    this.assertSubscribedEventsMatchDomain(domain, next.subscribedEvents);
    if (domain === 'watchlist' || domain === 'topology') {
      delete next.signingSecret;
      delete next.clearSigningSecret;
      next.signingSecretRef = PLATFORM_DISPATCHER_SIGNING_SECRET_REF;
    }
    return next;
  }

  private assertSubscribedEventsMatchDomain(
    domain: IntegrationSyncDomain,
    subscribedEvents: unknown,
  ) {
    if (!Array.isArray(subscribedEvents)) {
      return;
    }
    const allowedEvents = INTEGRATION_SYNC_EVENTS_BY_DOMAIN[domain];
    const invalidEvents = subscribedEvents
      .map((value) => (typeof value === 'string' ? value.trim() : ''))
      .filter((value) => value && !allowedEvents.has(value));
    if (invalidEvents.length) {
      throw new BadRequestException(
        `${domain} sync accepts only ${domain} events; invalid events: ${invalidEvents.join(', ')}`,
      );
    }
  }

  private async sendTopology<TResponse>(
    cmd: string,
    payload: ServiceClientCommandMessage,
  ): Promise<TResponse> {
    try {
      return await sendNestTcpInternalRpc<TResponse>(
        this.topologyClient,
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

  private async sendWatchlist<TResponse>(
    cmd: string,
    payload: ServiceClientCommandMessage,
  ): Promise<TResponse> {
    try {
      return await sendNestTcpInternalRpc<TResponse>(
        this.watchlistClient,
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

  private resolveIngestApiBase(): string {
    return this.resolveIngestBase({
      explicitBase:
        process.env.INGEST_API_BASE?.trim() ||
        process.env.APP_HOST?.trim() ||
        undefined,
      pathPrefix: '/ingest-api',
      fallback: 'https://app.veyviz.com/ingest-api',
    });
  }

  private resolveIngestBootstrapBase(): string {
    return this.resolveIngestBase({
      explicitBase:
        process.env.INGEST_BOOTSTRAP_BASE?.trim() ||
        process.env.APP_HOST?.trim() ||
        undefined,
      pathPrefix: '/ingest-bootstrap',
      fallback: 'https://app.veyviz.com/ingest-bootstrap',
    });
  }

  private resolveBootstrapCertEndpoint(): string {
    const explicit = process.env.SERVICE_CLIENT_BOOTSTRAP_CERT_ENDPOINT?.trim();
    if (explicit) {
      const url = /^https?:\/\//i.test(explicit)
        ? new URL(explicit)
        : new URL(`https://${explicit}`);
      url.search = '';
      url.hash = '';
      return url.toString().replace(/\/$/, '');
    }
    return `${this.resolveIngestBootstrapBase()}/api/service-clients/bootstrap-cert`;
  }

  private resolveIngestBase(input: {
    explicitBase?: string;
    pathPrefix: '/ingest-api' | '/ingest-bootstrap';
    fallback: string;
  }): string {
    const candidate = input.explicitBase;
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

  private assertServiceClientScopedSelfRequest(
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const actor = typeof actorId === 'string' ? actorId.trim() : '';
    const target =
      typeof body.clientId === 'string' ? body.clientId.trim() : '';
    if (actor && target && actor !== target) {
      throw new ForbiddenException(
        'service client certificate identity does not match requested clientId',
      );
    }
  }
}
