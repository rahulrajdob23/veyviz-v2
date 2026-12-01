import { BadRequestException, Injectable } from '@nestjs/common';
import type { JsonRecord } from '../persistence/device-identity.store';
import { DeviceIdentityAuthorityService } from './device-identity-authority.service';
import {
  IntegrationSubscriptionsService,
  type IntegrationSyncDomain,
} from './integration-subscriptions.service';

export type { IntegrationSyncDomain } from './integration-subscriptions.service';

@Injectable()
export class ServiceClientLifecycleOwnerService {
  constructor(
    private readonly authority: DeviceIdentityAuthorityService,
    private readonly integrations: IntegrationSubscriptionsService,
  ) {}

  async issueBootstrapToken(tenantId: string, body: JsonRecord, actorId: string) {
    const result = await this.authority.issueServiceClientBootstrapToken(tenantId, body, actorId);
    const ingestApiBase = this.resolveIngestBase(
      // Machine ingest is a separate strict-mTLS host (hubingest), not the browser
      // host. Deriving it from APP_HOST published the AI client an ingest URL on the
      // browser host, which the ingest LB never serves. INGEST_API_BASE or the
      // ingest-host fallback only.
      process.env.INGEST_API_BASE?.trim(),
      '/ingest-api',
      'https://hubingest.veyviz.com/ingest-api',
    );
    return {
      data: {
        ...(result?.data ?? {}),
        bootstrapEndpoint: this.resolveBootstrapCertEndpoint(),
        rotateEndpoint: `${ingestApiBase}/api/service-clients/rotate-cert`,
        alertsIngestEndpoint: `${ingestApiBase}/api/media/alerts`,
        alertMediaUploadUrlEndpoint: `${ingestApiBase}/api/media/alerts/upload-url`,
        recordingsIngestEndpoint: `${ingestApiBase}/api/media/recordings`,
        recordingMediaUploadUrlEndpoint: `${ingestApiBase}/api/media/recordings/upload-url`,
        lprRecognitionsIngestEndpoint: `${ingestApiBase}/api/lpr/recognitions`,
        watchlistSnapshotEndpoint: `${ingestApiBase}/api/watchlist/snapshot`,
        watchlistChangesEndpoint: `${ingestApiBase}/api/watchlist/changes`,
        watchlistRecognitionsIngestEndpoint: `${ingestApiBase}/api/watchlist/recognitions`,
        topologySnapshotEndpoint: `${ingestApiBase}/api/topology/snapshot`,
        topologyChangesEndpoint: `${ingestApiBase}/api/topology/changes`,
        aiRuleMeasurementsIngestEndpoint: `${ingestApiBase}/api/topology/ai-rule-measurements`,
        forensicsWebhookEndpoint: `${ingestApiBase}/api/forensics/webhook`,
        forensicsSearchResultsEndpoint: `${ingestApiBase}/api/forensics/callbacks/search-results`,
        forensicsEvidenceUploadUrlEndpoint: `${ingestApiBase}/api/forensics/evidence/upload-url`,
        forensicsEvidenceUploadCompleteEndpoint: `${ingestApiBase}/api/forensics/evidence/upload-complete`,
      },
    };
  }

  getIntegrationSubscription(tenantId: string, clientId: string, domain: IntegrationSyncDomain) {
    return this.integrations.get(tenantId, clientId, domain);
  }

  upsertIntegrationSubscription(
    tenantId: string,
    clientId: string,
    domain: IntegrationSyncDomain,
    body: JsonRecord,
  ) {
    this.assertEventDomain(domain, body.subscribedEvents);
    return this.integrations.upsert(tenantId, clientId, domain, body);
  }

  getActiveIntegrationSubscription(tenantId: string, domain: IntegrationSyncDomain) {
    return this.integrations.getActive(tenantId, domain);
  }

  listEnabledIntegrationSubscriptionsForDispatch(domains?: unknown) {
    return this.integrations.listEnabledForDispatch(domains);
  }

  reportIntegrationDeliveryState(
    tenantId: string,
    clientId: string,
    domain: IntegrationSyncDomain,
    state: JsonRecord,
  ) {
    return this.integrations.reportDeliveryState(tenantId, clientId, domain, state);
  }

  getWebhookPolicy() {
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
    const forensicsProcessorBaseUrl = process.env.FORENSICS_PROCESSOR_BASE_URL?.trim() || undefined;
    const forensicsProcessorCallbackBaseUrl =
      process.env.FORENSICS_PROCESSOR_CALLBACK_BASE_URL?.trim() || undefined;
    const forensicsCallbackRouteRef = process.env.FORENSICS_CALLBACK_ROUTE_REF?.trim() || undefined;
    const integrationAllowlistConfigured = integrationAllowedWebhookBaseUrls.length > 0;
    const watchlistAllowlistConfigured = watchlistAllowedWebhookBaseUrls.length > 0;
    const topologyAllowlistConfigured = topologyAllowedWebhookBaseUrls.length > 0;
    const forensicsProcessorEnabled =
      process.env.FORENSICS_PROCESSOR_ENABLED?.trim().toLowerCase() === 'true';
    const forensicsProcessorAllowlistConfigured = forensicsAllowedProcessorBaseUrls.length > 0;
    const forensicsProcessorCallbackConfigured =
      Boolean(forensicsProcessorCallbackBaseUrl) && Boolean(forensicsCallbackRouteRef);

    return {
      data: {
        integrationAllowlistConfigured,
        watchlistAllowlistConfigured,
        topologyAllowlistConfigured,
        dispatcherAllowlistConfigured:
          integrationAllowlistConfigured &&
          (watchlistAllowlistConfigured || topologyAllowlistConfigured),
        forensicsProcessorEnabled,
        forensicsProcessorConfigured:
          forensicsProcessorEnabled &&
          Boolean(forensicsProcessorBaseUrl) &&
          forensicsProcessorAllowlistConfigured &&
          forensicsProcessorCallbackConfigured,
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

  private assertEventDomain(domain: IntegrationSyncDomain, raw: unknown) {
    if (!Array.isArray(raw)) return;
    const invalid = raw.filter(
      (event) => typeof event === 'string' && !event.startsWith(`${domain}.`),
    );
    if (invalid.length) {
      throw new BadRequestException(
        `${domain} sync accepts only ${domain} events; invalid events: ${invalid.join(', ')}`,
      );
    }
  }

  private resolveBootstrapCertEndpoint() {
    const explicit = process.env.SERVICE_CLIENT_BOOTSTRAP_CERT_ENDPOINT?.trim();
    if (explicit) return this.normalizeEndpoint(explicit);
    const bootstrapBase = this.resolveIngestBase(
      // See issueBootstrapToken: never derive a machine ingest base from APP_HOST.
      process.env.INGEST_BOOTSTRAP_BASE?.trim(),
      '/ingest-bootstrap',
      'https://hubingest.veyviz.com/ingest-bootstrap',
    );
    return `${bootstrapBase}/api/service-clients/bootstrap-cert`;
  }

  private resolveIngestBase(candidate: string | undefined, pathPrefix: string, fallback: string) {
    if (!candidate) return fallback;
    const url = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
    const path = url.pathname.replace(/\/+$/, '');
    if (!path || path === '/' || !path.startsWith(pathPrefix)) url.pathname = pathPrefix;
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  }

  private normalizeEndpoint(value: string) {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  }

  private parseListEnv(name: string) {
    return (process.env[name] ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
}
