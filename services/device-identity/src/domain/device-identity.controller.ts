import { BadRequestException, Controller, HttpException, Logger } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { DEVICE_IDENTITY_COMMANDS, SERVICE_CLIENT_IDENTITY_COMMANDS } from '@veyviz/contracts';
import { requireDeviceIdentityInternalToken } from '../auth/internal-auth';
import { DeviceIdentityAuthorityService } from './device-identity-authority.service';
import { DeviceIdentityTenantPurgeService } from './device-identity-tenant-purge.service';
import type { JsonRecord } from '../persistence/device-identity.store';
import {
  ServiceClientLifecycleOwnerService,
  type IntegrationSyncDomain,
} from './service-client-lifecycle-owner.service';

type IdentityMessage = {
  internalToken?: string;
  tenantId?: string;
  id?: string;
  clientId?: string;
  actorId?: string;
  measurementWorkAuthority?:unknown;
  body?: JsonRecord;
  query?: JsonRecord;
  domain?: IntegrationSyncDomain;
  domains?: unknown;
};

@Controller()
export class DeviceIdentityController {
  private readonly logger = new Logger(DeviceIdentityController.name);

  constructor(
    private readonly authority: DeviceIdentityAuthorityService,
    private readonly serviceClients: ServiceClientLifecycleOwnerService,
    private readonly tenantPurge?: DeviceIdentityTenantPurgeService,
  ) {}

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.enroll })
  enroll(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.deviceEnroll(tenantId, this.body(payload), this.actor(payload)),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.list })
  list(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.deviceList(tenantId, payload.query?.limit, payload.query?.offset),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.get })
  get(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.deviceGet(tenantId, this.id(payload, 'deviceId')),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.delete })
  delete(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.deviceDelete(tenantId, this.id(payload, 'deviceId'), this.actor(payload)),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.csr })
  csr(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.deviceCsr(tenantId, this.body(payload), this.actor(payload)),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.issueBootstrapToken })
  issueDeviceBootstrapToken(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.issueDeviceBootstrapToken(tenantId, this.body(payload), this.actor(payload)),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.bootstrapCertificate })
  bootstrapDeviceCertificate(@Payload() payload: IdentityMessage) {
    return this.checkedCall(payload, () =>
      this.authority.bootstrapDeviceCertificate(
        this.body(payload),
        this.actor(payload, 'bootstrap'),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.rotateCertificate })
  rotateDeviceCertificate(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.rotateDeviceCertificate(tenantId, this.body(payload), this.actor(payload)),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.activeCertificate })
  activeDeviceCertificate(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.deviceActiveCertificate(tenantId, this.id(payload, 'deviceId')),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.listCertificates })
  listDeviceCertificates(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.deviceCertificates(
        tenantId,
        this.id(payload, 'deviceId'),
        this.includeRevoked(payload),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.revokeActiveCertificate })
  revokeDeviceCertificate(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.deviceRevokeActive(
        tenantId,
        this.id(payload, 'deviceId'),
        this.actor(payload),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.certificateAuthority })
  deviceCa(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) => this.authority.deviceCa(tenantId));
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.mappingsGet })
  mappingsGet(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.mappingsGet(tenantId, this.id(payload, 'deviceId')),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.mappingsReplace })
  mappingsReplace(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.mappingsReplace(
        tenantId,
        this.id(payload, 'deviceId'),
        this.body(payload),
        this.actor(payload),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.mappingsAddAgents })
  mappingsAddAgents(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.mappingsAddAgents(
        tenantId,
        this.id(payload, 'deviceId'),
        this.body(payload),
        this.actor(payload),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.mappingsAddCameras })
  mappingsAddCameras(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.mappingsAddCameras(
        tenantId,
        this.id(payload, 'deviceId'),
        this.body(payload),
        this.actor(payload),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.mappingsRemoveAgent })
  mappingsRemoveAgent(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.mappingsRemoveAgent(
        tenantId,
        this.id(payload, 'deviceId'),
        this.bodyValue(payload, 'agentId'),
        this.actor(payload),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.mappingsRemoveCamera })
  mappingsRemoveCamera(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.mappingsRemoveCamera(
        tenantId,
        this.id(payload, 'deviceId'),
        this.bodyValue(payload, 'cameraId'),
        this.actor(payload),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.mappingsResolve })
  mappingsResolve(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.mappingsResolve(
        tenantId,
        this.optional(payload.query?.agentId),
        this.optional(payload.query?.cameraId),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.mappingsViolations })
  mappingsViolations(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) => this.authority.mappingViolations(tenantId));
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.mappingsConflicts })
  mappingsConflicts(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) => this.authority.mappingConflicts(tenantId));
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.authorizeRtspPublish })
  authorizeRtspPublish(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.authorizeRtspPublish(
        tenantId,
        this.id(payload, 'deviceId'),
        this.body(payload),
      ),
    );
  }

  @MessagePattern({ cmd: DEVICE_IDENTITY_COMMANDS.listRtspPublishPaths })
  listRtspPublishPaths(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.listRtspPublishPaths(tenantId, this.id(payload, 'deviceId')),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.registryList })
  serviceClientList(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) => this.authority.serviceClientList(tenantId));
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.registryGet })
  serviceClientGet(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.serviceClientGet(tenantId, this.clientId(payload)),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.registryCreate })
  serviceClientCreate(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.serviceClientCreate(tenantId, this.body(payload), this.actor(payload)),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.registryUpdate })
  serviceClientUpdate(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.serviceClientUpdate(
        tenantId,
        this.clientId(payload),
        this.body(payload),
        this.actor(payload),
        payload.measurementWorkAuthority,
      ),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.issueBootstrapToken })
  issueServiceClientBootstrapToken(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.serviceClients.issueBootstrapToken(tenantId, this.body(payload), this.actor(payload)),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.bootstrapCertificate })
  bootstrapServiceClientCertificate(@Payload() payload: IdentityMessage) {
    return this.checkedCall(payload, () =>
      this.authority.bootstrapServiceClientCertificate(
        this.body(payload),
        this.actor(payload, 'bootstrap'),
      ),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.rotateCertificate })
  rotateServiceClientCertificate(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.rotateServiceClientCertificate(
        tenantId,
        this.body(payload),
        this.actor(payload),
      ),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.listCertificates })
  listServiceClientCertificates(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.serviceClientCertificates(
        tenantId,
        this.clientId(payload),
        this.includeRevoked(payload),
      ),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.revokeActiveCertificate })
  revokeServiceClientCertificate(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.serviceClientRevokeActive(
        tenantId,
        this.clientId(payload),
        this.actor(payload),
      ),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.integrationSubscriptionGet })
  integrationSubscriptionGet(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.serviceClients.getIntegrationSubscription(
        tenantId,
        this.clientId(payload),
        this.domain(payload),
      ),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.integrationSubscriptionUpsert })
  integrationSubscriptionUpsert(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.serviceClients.upsertIntegrationSubscription(
        tenantId,
        this.clientId(payload),
        this.domain(payload),
        this.body(payload),
      ),
    );
  }

  @MessagePattern({ cmd: 'integration.subscription.active' })
  integrationSubscriptionActive(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.serviceClients.getActiveIntegrationSubscription(tenantId, this.domain(payload)),
    );
  }

  /**
   * Cross-tenant config feed for the integration dispatcher. Deliberately NOT tenant-scoped —
   * the dispatcher cannot know the tenant list first — so it is guarded by the internal-token
   * check alone via `checkedCall`, and must never become gateway-reachable
   * (`tools/contracts/integration-dispatch-command-isolation.test.mjs` enforces that).
   *
   * Each row's `updatedAt` is the dead-letter reset signal: the dispatcher clears
   * failure/dead-letter state whenever config `updatedAt` is newer than its stored
   * `deadLetteredAt`. The two halves of that contract must not drift.
   */
  @MessagePattern({ cmd: 'integration.subscriptions.list-enabled' })
  integrationSubscriptionsListEnabled(@Payload() payload: IdentityMessage) {
    return this.checkedCall(payload, () =>
      this.serviceClients.listEnabledIntegrationSubscriptionsForDispatch(payload.domains),
    );
  }

  /** Dispatcher write-back of delivery state; config fields are never mutated by this path. */
  @MessagePattern({ cmd: 'integration.subscriptions.topology-delivery.acquire' })
  acquireTopologyWebhookDelivery(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.acquireTopologyWebhookDelivery(tenantId, this.clientId(payload), this.body(payload)));
  }

  @MessagePattern({ cmd: 'integration.subscriptions.topology-delivery.release' })
  releaseTopologyWebhookDelivery(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.releaseTopologyWebhookDelivery(tenantId, this.clientId(payload), this.body(payload)));
  }

  @MessagePattern({ cmd: 'integration.subscriptions.forensics-delivery.acquire' })
  acquireForensicsWebhookDelivery(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.acquireForensicsWebhookDelivery(tenantId, this.clientId(payload), this.body(payload)));
  }

  @MessagePattern({ cmd: 'integration.subscriptions.forensics-delivery.release' })
  releaseForensicsWebhookDelivery(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.authority.releaseForensicsWebhookDelivery(tenantId, this.clientId(payload), this.body(payload)));
  }

  @MessagePattern({ cmd: 'integration.subscriptions.report-delivery-state' })
  integrationSubscriptionsReportDeliveryState(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) =>
      this.serviceClients.reportIntegrationDeliveryState(
        tenantId,
        this.clientId(payload),
        this.domain(payload),
        this.body(payload),
      ),
    );
  }

  @MessagePattern({ cmd: SERVICE_CLIENT_IDENTITY_COMMANDS.webhookPolicyGet })
  webhookPolicyGet(@Payload() payload: IdentityMessage) {
    return this.checked(payload, () => this.serviceClients.getWebhookPolicy());
  }

  /**
   * Cross-service tenancy contract (`TenantPurgeRequest`/`TenantPurgeResult` in `@veyviz/contracts`),
   * not a Device Identity command — `payload` is the flat `{tenantId, purgeId}` every purge owner
   * reads, not this controller's `{tenantId, body}` envelope, so `purgeId` is not consumed. Refuses
   * rather than throws when the provider is unregistered, matching `iam.tenant.purge`'s own guard.
   */
  @MessagePattern({ cmd: 'device-identity.tenant.purge' })
  purgeTenant(@Payload() payload: IdentityMessage) {
    return this.checked(payload, (tenantId) => {
      if (!this.tenantPurge) {
        return { ok: false as const, reason: 'device_identity_purge_service_not_wired' };
      }
      return this.tenantPurge.purgeTenant(tenantId);
    });
  }

  private checked<T>(payload: IdentityMessage, action: (tenantId: string) => T) {
    return this.checkedCall(payload, () => action(this.tenant(payload)));
  }

  private async checkedCall<T>(payload: IdentityMessage, action: () => T) {
    try {
      requireDeviceIdentityInternalToken(payload);
      return await action();
    } catch (error) {
      if (error instanceof RpcException) throw error;
      if (error instanceof HttpException) {
        const response = error.getResponse();
        const message =
          typeof response === 'string' ? response : (this.rpcMessage(response) ?? error.message);
        throw new RpcException({
          statusCode: error.getStatus(),
          message,
        });
      }
      this.logger.error(
        JSON.stringify({
          event: 'device_identity_unexpected_error',
          ...this.safeUnknownError(error),
        }),
      );
      throw new RpcException({
        statusCode: 500,
        message: 'device identity internal error',
      });
    }
  }

  private safeUnknownError(error: unknown) {
    const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
    const rawMessage = error instanceof Error ? error.message : String(error ?? 'unknown error');
    return {
      errorName: error instanceof Error ? error.name : typeof error,
      errorCode: typeof record.code === 'string' ? record.code.slice(0, 64) : undefined,
      errorMessage: rawMessage
        .replace(
          /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|redis|rediss|https?):\/\/\S+/gi,
          '[redacted-url]',
        )
        .replace(/\b(token|password|secret|authorization)\s*[=:]\s*\S+/gi, '$1=[redacted]')
        .slice(0, 500),
    };
  }

  private rpcMessage(response: object) {
    const message = (response as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message.trim();
    if (Array.isArray(message)) {
      const joined = message.filter((item) => typeof item === 'string').join('; ');
      return joined || undefined;
    }
    return undefined;
  }

  private tenant(payload: IdentityMessage) {
    const tenantId = this.optional(payload.tenantId);
    if (!tenantId) throw new BadRequestException('tenantId is required');
    return tenantId;
  }

  private body(payload: IdentityMessage) {
    if (!payload.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return payload.body;
  }

  private bodyValue(payload: IdentityMessage, key: string) {
    const value = this.optional(this.body(payload)[key]);
    if (!value) throw new BadRequestException(`${key} is required`);
    return value;
  }

  private id(payload: IdentityMessage, label: string) {
    const id = this.optional(payload.id);
    if (!id) throw new BadRequestException(`${label} is required`);
    return id;
  }

  private clientId(payload: IdentityMessage) {
    const clientId = this.optional(payload.clientId);
    if (!clientId) throw new BadRequestException('clientId is required');
    return clientId;
  }

  private domain(payload: IdentityMessage): IntegrationSyncDomain {
    if (
      payload.domain !== 'watchlist' &&
      payload.domain !== 'topology' &&
      payload.domain !== 'forensics'
    ) {
      throw new BadRequestException('domain must be watchlist, topology, or forensics');
    }
    return payload.domain;
  }

  private actor(payload: IdentityMessage, fallback = 'system') {
    return this.optional(payload.actorId) ?? fallback;
  }

  private includeRevoked(payload: IdentityMessage) {
    const value = payload.query?.includeRevoked;
    return value === undefined ? true : String(value).toLowerCase() !== 'false';
  }

  private optional(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }
}
