import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes, randomUUID } from 'crypto';
import type { Model } from 'mongoose';
import { CertificateRevocationEntity } from '../models/certificate-revocation.model';
import { IamPermissionEntity } from '../models/iam-permission.model';
import { IamPrincipalBindingEntity } from '../models/iam-principal-binding.model';
import { IamRoleEntity } from '../models/iam-role.model';
import { IamRolePermissionEntity } from '../models/iam-role-permission.model';
import { IntegrationSubscriptionEntity } from '../models/integration-subscription.model';
import { ServiceClientBootstrapTokenEntity } from '../models/service-client-bootstrap-token.model';
import { ServiceClientCertificateEntity } from '../models/service-client-certificate.model';
import {
  ServiceClientAdminStatus,
  ServiceClientRegistryEntity,
  ServiceClientPermissionModel,
  ServiceClientRequestedPurpose,
} from '../models/service-client-registry.model';
import { PolicyAuditService } from './policy-audit.service';
import { ServiceClientCaService } from './service-client-ca.service';

const SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP = {
  alerts_ingest: 'alerts.ingest.write',
  recordings_ingest: 'recordings.ingest.write',
  lpr_recognitions_ingest: 'lpr.recognitions.ingest',
  watchlist_sync: 'watchlist.sync.read',
  topology_sync: 'topology.sync.read',
  calibration_readiness: 'topology.calibration_readiness.write',
  ai_rule_measurements_ingest: 'topology.ai_rule_measurements.ingest',
  forensics_callbacks: 'forensics.callbacks.write',
  self_cert_rotation: 'service_identity.cert_rotation.execute',
} as const;

const SERVICE_CLIENT_RUNTIME_PERMISSION_KEYS = [
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.self_cert_rotation,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.alerts_ingest,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.recordings_ingest,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.lpr_recognitions_ingest,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.watchlist_sync,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.topology_sync,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.calibration_readiness,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.ai_rule_measurements_ingest,
  SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP.forensics_callbacks,
] as const;

const SERVICE_CLIENT_PERMISSION_MODELS = {
  legacy_full_runtime_bundle_v1: {
    code: 'legacy_full_runtime_bundle_v1',
    label: 'Legacy full runtime bundle (v1)',
    requestedPurposesAreEnforced: false,
    state: 'legacy' as const,
  },
  scoped_runtime_bundle_v2: {
    code: 'scoped_runtime_bundle_v2',
    label: 'Scoped runtime bundle (v2)',
    requestedPurposesAreEnforced: true,
    state: 'scoped' as const,
  },
} as const;

type ServiceClientPermissionModelDescriptor =
  (typeof SERVICE_CLIENT_PERMISSION_MODELS)[keyof typeof SERVICE_CLIENT_PERMISSION_MODELS];

type Timestamped = {
  createdAt?: Date;
  updatedAt?: Date;
};

type ServiceClientRecord = ServiceClientRegistryEntity & Timestamped;
type ServiceClientCertificateRecord = ServiceClientCertificateEntity & Timestamped;
type ServiceClientBootstrapTokenRecord = ServiceClientBootstrapTokenEntity &
  Timestamped & { _id?: unknown };
type ServiceClientOnboardingState =
  | 'not_onboarded'
  | 'bootstrap_issued'
  | 'certificate_active'
  | 'certificate_revoked'
  | 'certificate_expired';
type CertificateSummaryStatus = 'none' | 'active' | 'revoked' | 'expired';

@Injectable()
export class ServiceClientsService {
  private readonly logger = new Logger(ServiceClientsService.name);

  constructor(
    @InjectModel(ServiceClientRegistryEntity.name)
    private readonly serviceClientModel: Model<ServiceClientRegistryEntity>,
    @InjectModel(ServiceClientCertificateEntity.name)
    private readonly certModel: Model<ServiceClientCertificateEntity>,
    @InjectModel(CertificateRevocationEntity.name)
    private readonly certRevocationModel: Model<CertificateRevocationEntity>,
    @InjectModel(ServiceClientBootstrapTokenEntity.name)
    private readonly bootstrapTokenModel: Model<ServiceClientBootstrapTokenEntity>,
    @InjectModel(IntegrationSubscriptionEntity.name)
    private readonly integrationSubscriptionModel: Model<IntegrationSubscriptionEntity>,
    @InjectModel(IamPermissionEntity.name)
    private readonly iamPermissionModel: Model<IamPermissionEntity>,
    @InjectModel(IamRoleEntity.name)
    private readonly iamRoleModel: Model<IamRoleEntity>,
    @InjectModel(IamRolePermissionEntity.name)
    private readonly iamRolePermissionModel: Model<IamRolePermissionEntity>,
    @InjectModel(IamPrincipalBindingEntity.name)
    private readonly iamPrincipalBindingModel: Model<IamPrincipalBindingEntity>,
    private readonly serviceClientCa: ServiceClientCaService,
    private readonly audit: PolicyAuditService,
  ) {}

  async list(tenantId: string) {
    await this.backfillRegistryForTenant(tenantId);
    const rows = (await this.serviceClientModel
      .find({ tenantId })
      .sort({ displayName: 1, clientId: 1 })
      .lean()
      .exec()) as ServiceClientRecord[];
    return {
      data: await Promise.all(rows.map((row) => this.toServiceClientResponse(tenantId, row))),
    };
  }

  async create(tenantId: string, body: Record<string, unknown>, actorId = 'system') {
    const clientId = this.requireClientId(body.clientId);
    await this.backfillRegistryForClient(tenantId, clientId);
    const existing = await this.findRegistryRecord(tenantId, clientId);
    if (existing) {
      throw new ConflictException('service client already exists');
    }

    try {
      await this.serviceClientModel.create({
        tenantId,
        clientId,
        displayName: this.requireNonEmptyString(body.displayName, 'displayName'),
        description: this.optionalString(body.description),
        vendor: this.optionalString(body.vendor),
        owner: this.optionalString(body.owner),
        contactEmail: this.optionalString(body.contactEmail),
        environment: this.optionalString(body.environment),
        requestedPurposes: this.normalizeRequestedPurposes(body),
        permissionModel: this.normalizePermissionModel(
          body.permissionModel,
          'scoped_runtime_bundle_v2',
        ),
        adminStatus: this.normalizeAdminStatus(body.adminStatus),
        createdBy: actorId,
        updatedBy: actorId,
      });
    } catch (error) {
      if (this.isDuplicateKeyError(error)) {
        throw new ConflictException('service client already exists');
      }
      throw error;
    }

    await this.audit.record({
      tenantId,
      actorId,
      action: 'service-client.registry.create',
      decision: 'allow',
      context: { clientId },
    });
    await this.ensureServiceClientRuntimePermissions(tenantId, clientId);
    return this.get(tenantId, clientId);
  }

  async get(tenantId: string, clientId: string) {
    const normalizedClientId = this.requireClientId(clientId);
    await this.backfillRegistryForClient(tenantId, normalizedClientId);
    const row = await this.findRegistryRecord(tenantId, normalizedClientId);
    if (!row) {
      throw new NotFoundException('service client not found');
    }
    return {
      data: await this.toServiceClientResponse(tenantId, row),
    };
  }

  async update(
    tenantId: string,
    clientId: string,
    body: Record<string, unknown>,
    actorId = 'system',
  ) {
    const normalizedClientId = this.requireClientId(clientId);
    const providedClientId = this.optionalString(body.clientId);
    if (providedClientId && providedClientId !== normalizedClientId) {
      throw new BadRequestException('clientId is immutable');
    }

    await this.backfillRegistryForClient(tenantId, normalizedClientId);
    const existing = await this.findRegistryRecord(tenantId, normalizedClientId);
    if (!existing) {
      throw new NotFoundException('service client not found');
    }

    const update: Record<string, unknown> = {
      updatedBy: actorId,
      updatedAt: new Date(),
    };
    if (Object.prototype.hasOwnProperty.call(body, 'displayName')) {
      update.displayName = this.requireNonEmptyString(body.displayName, 'displayName');
    }
    if (Object.prototype.hasOwnProperty.call(body, 'description')) {
      update.description = this.optionalString(body.description);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'vendor')) {
      update.vendor = this.optionalString(body.vendor);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'owner')) {
      update.owner = this.optionalString(body.owner);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'contactEmail')) {
      update.contactEmail = this.optionalString(body.contactEmail);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'environment')) {
      update.environment = this.optionalString(body.environment);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'requestedPurposes')) {
      update.requestedPurposes = this.normalizeRequestedPurposes(body);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'permissionModel')) {
      update.permissionModel = this.normalizePermissionModel(
        body.permissionModel,
        existing.permissionModel ?? 'legacy_full_runtime_bundle_v1',
      );
    }
    if (Object.prototype.hasOwnProperty.call(body, 'adminStatus')) {
      update.adminStatus = this.normalizeAdminStatus(body.adminStatus);
    }

    await this.serviceClientModel
      .updateOne({ tenantId, clientId: normalizedClientId }, { $set: update })
      .exec();
    await this.audit.record({
      tenantId,
      actorId,
      action: 'service-client.registry.update',
      decision: 'allow',
      context: { clientId: normalizedClientId },
    });
    await this.ensureServiceClientRuntimePermissions(tenantId, normalizedClientId);
    return this.get(tenantId, normalizedClientId);
  }

  async issueBootstrapToken(tenantId: string, body: Record<string, unknown>, actorId = 'system') {
    const clientId = this.requireClientId(body.clientId);
    await this.backfillRegistryForClient(tenantId, clientId);
    const registryRow = await this.requireRegistryRecord(
      tenantId,
      clientId,
      'register the client first in /setup/service-clients',
    );
    if (registryRow.adminStatus === 'bootstrap_blocked') {
      throw new BadRequestException('bootstrap issuance is blocked for this service client');
    }

    await this.ensureServiceClientRuntimePermissions(tenantId, clientId, registryRow, {
      requireScopedCapabilities: true,
    });
    const active = await this.findActiveCertificate(tenantId, clientId);
    if (active) {
      throw new BadRequestException('active certificate already exists; use rotate-cert');
    }

    const ttlMinutes = this.normalizeBootstrapTtlMinutes(body.ttlMinutes);
    const rawToken = this.generateBootstrapToken();
    const tokenHash = this.hashBootstrapToken(rawToken);
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + ttlMinutes * 60_000);

    await this.bootstrapTokenModel
      .updateMany(
        {
          tenantId,
          clientId,
          consumedAt: { $exists: false },
          invalidatedAt: { $exists: false },
        },
        { $set: { invalidatedAt: issuedAt } },
      )
      .exec();

    await this.bootstrapTokenModel.create({
      tenantId,
      clientId,
      tokenHash,
      purpose: 'first-cert',
      issuedBy: actorId,
      expiresAt,
    });

    await this.serviceClientModel
      .updateOne(
        { tenantId, clientId },
        {
          $set: {
            lastBootstrapIssuedAt: issuedAt,
            updatedBy: actorId,
            updatedAt: issuedAt,
          },
        },
      )
      .exec();

    const authorityBundle = await this.serviceClientCa.getAuthorityBundle(tenantId);
    await this.audit.record({
      tenantId,
      actorId,
      action: 'service-client.bootstrap-token.issue',
      decision: 'allow',
      context: {
        clientId,
        expiresAt: expiresAt.toISOString(),
        purpose: 'first-cert',
      },
    });

    return {
      data: {
        clientId,
        tenantId,
        bootstrapToken: rawToken,
        expiresAt: expiresAt.toISOString(),
        ttlMinutes,
        purpose: 'first-cert',
        caCertificatePem: authorityBundle.caCertificatePem,
        caCertificateFingerprint: authorityBundle.caCertificateFingerprint,
        caIssuer: authorityBundle.issuer,
      },
    };
  }

  async bootstrapCertificate(body: Record<string, unknown>, actorId = 'bootstrap') {
    const clientId = this.requireClientId(body.clientId);
    const csr = this.requireNonEmptyString(body.csr, 'csr');
    const bootstrapToken = this.requireNonEmptyString(body.bootstrapToken, 'bootstrapToken');
    const sourceIp = this.optionalString(body.sourceIp);
    const userAgent = this.optionalString(body.userAgent);

    const tokenRow = await this.consumeBootstrapToken({
      clientId,
      bootstrapToken,
      actorId,
      sourceIp,
      userAgent,
    });
    const tenantId = tokenRow.tenantId;
    await this.backfillRegistryForClient(tenantId, clientId);
    await this.requireRegistryRecord(
      tenantId,
      clientId,
      'register the client first in /setup/service-clients',
    );
    try {
      const active = await this.findActiveCertificate(tenantId, clientId);
      if (active) {
        throw new BadRequestException('active certificate already exists; use rotate-cert');
      }

      const issued = await this.issueCertificate(
        tenantId,
        clientId,
        csr,
        actorId,
        undefined,
        'service-client.bootstrap-cert',
      );
      const issuedData =
        issued && typeof issued === 'object' && 'data' in issued
          ? (issued.data as Record<string, unknown>)
          : undefined;

      await this.bootstrapTokenModel
        .updateOne(
          { _id: tokenRow._id },
          {
            $set: {
              issuedSerial: typeof issuedData?.serial === 'string' ? issuedData.serial : undefined,
              csrFingerprint:
                typeof issuedData?.csrFingerprint === 'string'
                  ? issuedData.csrFingerprint
                  : undefined,
            },
          },
        )
        .exec();

      const authorityBundle = await this.serviceClientCa.getAuthorityBundle(tenantId);
      return {
        data: {
          ...(issuedData ?? {}),
          clientId,
          tenantId,
          caCertificatePem: authorityBundle.caCertificatePem,
          caCertificateFingerprint: authorityBundle.caCertificateFingerprint,
          caIssuer: authorityBundle.issuer,
        },
      };
    } catch (error) {
      this.logger.error(
        `bootstrap certificate issuance failed for tenant=${tenantId} client=${clientId}`,
        error instanceof Error ? error.stack : String(error),
      );
      await this.restoreBootstrapTokenIfCertificateMissing(tokenRow._id, tenantId, clientId);
      throw error;
    }
  }

  async rotateCertificate(tenantId: string, body: Record<string, unknown>, actorId = 'system') {
    const clientId = this.requireClientId(body.clientId);
    const csr = this.requireNonEmptyString(body.csr, 'csr');
    if (actorId.trim() !== clientId) {
      throw new ForbiddenException(
        'service client certificate identity does not match requested clientId',
      );
    }

    await this.backfillRegistryForClient(tenantId, clientId);
    await this.requireRegistryRecord(
      tenantId,
      clientId,
      'register the client first in /setup/service-clients',
    );
    const active = await this.findActiveCertificate(tenantId, clientId);
    if (active?.serial) {
      await this.revokeCertificate(tenantId, active.serial, actorId, 'rotated');
    }

    const created = await this.issueCertificate(
      tenantId,
      clientId,
      csr,
      actorId,
      active?.serial,
      'service-client.rotate-cert',
    );
    await this.audit.record({
      tenantId,
      actorId,
      action: 'service-client.rotate-cert',
      decision: 'allow',
      context: { clientId, replacedSerial: active?.serial },
    });
    return created;
  }

  async getCertificateAuthorityBundle(tenantId: string) {
    const data = await this.serviceClientCa.getAuthorityBundle(tenantId);
    return { data };
  }

  async listCertificates(tenantId: string, clientId: string, includeRevoked = true) {
    const normalizedClientId = this.requireClientId(clientId);
    await this.backfillRegistryForClient(tenantId, normalizedClientId);
    const registryRow = await this.findRegistryRecord(tenantId, normalizedClientId);
    if (!registryRow) {
      throw new NotFoundException('service client not found');
    }

    const filter: Record<string, unknown> = {
      tenantId,
      clientId: normalizedClientId,
    };
    if (!includeRevoked) {
      filter.revokedAt = { $exists: false };
    }

    const rows = (await this.certModel
      .find(filter)
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as ServiceClientCertificateRecord[];
    return {
      data: rows.map((row) => this.toCertificateResponse(row, false)),
    };
  }

  async revokeActiveCertificate(tenantId: string, clientId: string, actorId = 'system') {
    const normalizedClientId = this.requireClientId(clientId);
    await this.backfillRegistryForClient(tenantId, normalizedClientId);
    const registryRow = await this.findRegistryRecord(tenantId, normalizedClientId);
    if (!registryRow) {
      throw new NotFoundException('service client not found');
    }

    const active = await this.findActiveCertificate(tenantId, normalizedClientId);
    if (!active?.serial) {
      throw new NotFoundException('active certificate not found');
    }

    const revokedAt = new Date();
    await this.revokeCertificate(tenantId, active.serial, actorId, 'revoked', revokedAt);
    await this.audit.record({
      tenantId,
      actorId,
      action: 'service-client.certificate.revoke-active',
      decision: 'allow',
      context: { clientId: normalizedClientId, serial: active.serial },
    });

    return {
      data: {
        clientId: normalizedClientId,
        serial: active.serial,
        revokedAt: revokedAt.toISOString(),
      },
    };
  }

  async ensureRuntimePermissionsForClient(tenantId: string, clientId: string) {
    const normalizedTenantId = tenantId.trim();
    const normalizedClientId = clientId.trim();
    if (!normalizedTenantId || !normalizedClientId) {
      throw new BadRequestException('tenantId and clientId are required');
    }
    await this.backfillRegistryForClient(normalizedTenantId, normalizedClientId);
    const registryRow = await this.requireRegistryRecord(
      normalizedTenantId,
      normalizedClientId,
      'register the client first in /setup/service-clients',
    );
    await this.ensureServiceClientRuntimePermissions(
      normalizedTenantId,
      normalizedClientId,
      registryRow,
    );
  }

  private async toServiceClientResponse(tenantId: string, row: ServiceClientRecord) {
    await this.ensureServiceClientRuntimePermissions(tenantId, row.clientId, row);
    const permissionModel = this.resolvePermissionModelDescriptor(row);
    const requestedPurposes = this.normalizeRequestedPurposes(row.requestedPurposes);
    const requestedCapabilities = requestedPurposes.map(
      (purpose) => SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP[purpose],
    );
    const effectiveRuntimePermissions =
      permissionModel.code === 'legacy_full_runtime_bundle_v1'
        ? [...SERVICE_CLIENT_RUNTIME_PERMISSION_KEYS]
        : [...requestedCapabilities];
    const [lifecycle, watchlistSyncEnabled, grantedRuntimePermissions] = await Promise.all([
      this.resolveLifecycleState(tenantId, row.clientId),
      this.resolveWatchlistSyncEnabled(tenantId, row.clientId),
      this.resolveGrantedRuntimePermissions(tenantId, row.clientId),
    ]);

    return {
      clientId: row.clientId,
      displayName: row.displayName,
      description: row.description,
      vendor: row.vendor,
      owner: row.owner,
      contactEmail: row.contactEmail,
      environment: row.environment,
      requestedPurposes,
      requestedCapabilities,
      adminStatus: this.normalizeAdminStatus(row.adminStatus),
      permissionModel: permissionModel.code,
      permissionModelLabel: permissionModel.label,
      permissionModelState: permissionModel.state,
      capabilitiesEnforced: permissionModel.requestedPurposesAreEnforced,
      onboardingState: lifecycle.onboardingState,
      certificateSummary: lifecycle.certificateSummary,
      watchlistSyncEnabled,
      grantedRuntimePermissions,
      effectiveRuntimePermissions,
      createdAt: this.toIsoString(row.createdAt),
      createdBy: row.createdBy,
      updatedAt: this.toIsoString(row.updatedAt),
      updatedBy: row.updatedBy,
      lastBootstrapIssuedAt: this.toIsoString(row.lastBootstrapIssuedAt),
    };
  }

  private async resolveLifecycleState(tenantId: string, clientId: string) {
    const active = await this.findActiveCertificate(tenantId, clientId);
    if (active) {
      return {
        onboardingState: 'certificate_active' as ServiceClientOnboardingState,
        certificateSummary: this.toCertificateSummary(active, 'active'),
      };
    }

    const pendingBootstrap = await this.findPendingBootstrapToken(tenantId, clientId);
    if (pendingBootstrap) {
      return {
        onboardingState: 'bootstrap_issued' as ServiceClientOnboardingState,
        certificateSummary: { status: 'none' as CertificateSummaryStatus },
      };
    }

    const latestCertificate = await this.findLatestCertificateRecord(tenantId, clientId);
    if (latestCertificate) {
      if (latestCertificate.revokedAt) {
        return {
          onboardingState: 'certificate_revoked' as ServiceClientOnboardingState,
          certificateSummary: this.toCertificateSummary(latestCertificate, 'revoked'),
        };
      }
      if (latestCertificate.validTo && latestCertificate.validTo <= new Date()) {
        return {
          onboardingState: 'certificate_expired' as ServiceClientOnboardingState,
          certificateSummary: this.toCertificateSummary(latestCertificate, 'expired'),
        };
      }
    }

    return {
      onboardingState: 'not_onboarded' as ServiceClientOnboardingState,
      certificateSummary: { status: 'none' as CertificateSummaryStatus },
    };
  }

  private async resolveWatchlistSyncEnabled(tenantId: string, clientId: string) {
    const row = await this.integrationSubscriptionModel
      .findOne({ tenantId, clientId, domain: 'watchlist' })
      .lean()
      .exec();
    return Boolean(row?.enabled);
  }

  private async resolveGrantedRuntimePermissions(tenantId: string, clientId: string) {
    const roleId = this.toServiceClientRuntimeRoleId(clientId);
    const bindingExists = await this.iamPrincipalBindingModel
      .exists({
        tenantId,
        principalType: 'client',
        principalId: clientId,
        roleId,
        scope: 'global',
      })
      .exec();
    if (!bindingExists) {
      return [];
    }

    const rows = (await this.iamRolePermissionModel
      .find({ tenantId, roleId })
      .lean()
      .exec()) as Array<{ permissionId?: string }>;
    const granted = new Set(
      rows
        .map((row) => this.optionalString(row.permissionId))
        .filter((permission): permission is string => Boolean(permission)),
    );
    return SERVICE_CLIENT_RUNTIME_PERMISSION_KEYS.filter((permissionId) =>
      granted.has(permissionId),
    );
  }

  private async backfillRegistryForTenant(tenantId: string) {
    const [certClientIds, tokenClientIds, watchlistClientIds] = await Promise.all([
      this.certModel.distinct('clientId', { tenantId }),
      this.bootstrapTokenModel.distinct('clientId', { tenantId }),
      this.integrationSubscriptionModel.distinct('clientId', {
        tenantId,
        domain: 'watchlist',
      }),
    ]);
    const clientIds = Array.from(
      new Set(
        [...certClientIds, ...tokenClientIds, ...watchlistClientIds]
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .filter(Boolean),
      ),
    );
    await Promise.all(
      clientIds.map((clientId) => this.ensureRegistryRowFromLegacySources(tenantId, clientId)),
    );
  }

  private async backfillRegistryForClient(tenantId: string, clientId: string) {
    return this.ensureRegistryRowFromLegacySources(tenantId, clientId.trim());
  }

  private async ensureRegistryRowFromLegacySources(tenantId: string, clientId: string) {
    if (!clientId) {
      return null;
    }

    const existing = await this.findRegistryRecord(tenantId, clientId);
    const [latestBootstrapToken, watchlistSubscription, latestCertificate] = await Promise.all([
      this.findLatestBootstrapTokenRecord(tenantId, clientId),
      this.findWatchlistSubscription(tenantId, clientId),
      this.findLatestCertificateRecord(tenantId, clientId),
    ]);

    if (!existing) {
      if (!latestBootstrapToken && !watchlistSubscription && !latestCertificate) {
        return null;
      }

      return (await this.serviceClientModel
        .findOneAndUpdate(
          { tenantId, clientId },
          {
            $setOnInsert: {
              tenantId,
              clientId,
              displayName: clientId,
              requestedPurposes: watchlistSubscription
                ? (['watchlist_sync'] as ServiceClientRequestedPurpose[])
                : [],
              permissionModel: 'legacy_full_runtime_bundle_v1',
              adminStatus: 'active',
              createdBy: 'system.backfill',
              updatedBy: 'system.backfill',
              lastBootstrapIssuedAt: latestBootstrapToken?.createdAt,
            },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        )
        .lean()
        .exec()) as ServiceClientRecord | null;
    }

    const patch: Record<string, unknown> = {};
    if (!existing.lastBootstrapIssuedAt && latestBootstrapToken?.createdAt) {
      patch.lastBootstrapIssuedAt = latestBootstrapToken.createdAt;
    }
    if (!existing.permissionModel) {
      patch.permissionModel = 'legacy_full_runtime_bundle_v1';
    }
    if (
      (!Array.isArray(existing.requestedPurposes) || existing.requestedPurposes.length === 0) &&
      watchlistSubscription
    ) {
      patch.requestedPurposes = ['watchlist_sync'];
    }
    if (Object.keys(patch).length === 0) {
      return existing;
    }

    await this.serviceClientModel
      .updateOne(
        { tenantId, clientId },
        {
          $set: {
            ...patch,
            updatedBy: existing.updatedBy || 'system.backfill',
            updatedAt: new Date(),
          },
        },
      )
      .exec();
    return this.findRegistryRecord(tenantId, clientId);
  }

  private async findRegistryRecord(tenantId: string, clientId: string) {
    return (await this.serviceClientModel
      .findOne({ tenantId, clientId })
      .lean()
      .exec()) as ServiceClientRecord | null;
  }

  private async requireRegistryRecord(tenantId: string, clientId: string, message: string) {
    const row = await this.findRegistryRecord(tenantId, clientId);
    if (!row) {
      throw new NotFoundException(message);
    }
    return row;
  }

  private async findWatchlistSubscription(tenantId: string, clientId: string) {
    return (await this.integrationSubscriptionModel
      .findOne({ tenantId, clientId, domain: 'watchlist' })
      .lean()
      .exec()) as IntegrationSubscriptionEntity | null;
  }

  private async issueCertificate(
    tenantId: string,
    clientId: string,
    csr: string,
    actorId: string,
    replacedSerial?: string,
    auditAction = 'service-client.csr',
  ) {
    const issued = await this.serviceClientCa.issueCertificateFromCsr(tenantId, clientId, csr);
    const cert = (await this.certModel.create({
      tenantId,
      clientId,
      serial: issued.serial,
      issuer: issued.issuer,
      validFrom: issued.validFrom,
      validTo: issued.validTo,
      fingerprint: issued.fingerprint,
      csrFingerprint: issued.csrFingerprint,
      publicKeyFingerprint: issued.publicKeyFingerprint,
      certificatePem: issued.certificatePem,
      certificateChainPem: issued.certificateChainPem,
    })) as ServiceClientCertificateEntity;
    await this.audit.record({
      tenantId,
      actorId,
      action: auditAction,
      decision: 'allow',
      context: {
        clientId,
        serial: issued.serial,
        replacedSerial,
      },
    });
    return {
      data: this.toCertificateResponse(cert, true),
    };
  }

  private async revokeCertificate(
    tenantId: string,
    serial: string,
    actorId: string,
    reason: string,
    revokedAt = new Date(),
  ) {
    await this.certModel.updateOne({ tenantId, serial }, { $set: { revokedAt } }).exec();
    await this.certRevocationModel
      .findOneAndUpdate(
        { tenantId, serial },
        {
          tenantId,
          serial,
          reason,
          revokedBy: actorId,
          revokedAt,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .exec();
  }

  private async findActiveCertificate(tenantId: string, clientId: string) {
    return (await this.certModel
      .findOne({
        tenantId,
        clientId,
        revokedAt: { $exists: false },
        validTo: { $gt: new Date() },
      })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as ServiceClientCertificateRecord | null;
  }

  private async findLatestCertificateRecord(tenantId: string, clientId: string) {
    return (await this.certModel
      .findOne({ tenantId, clientId })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as ServiceClientCertificateRecord | null;
  }

  private async findPendingBootstrapToken(tenantId: string, clientId: string) {
    return (await this.bootstrapTokenModel
      .findOne({
        tenantId,
        clientId,
        consumedAt: { $exists: false },
        invalidatedAt: { $exists: false },
        expiresAt: { $gt: new Date() },
      })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as ServiceClientBootstrapTokenRecord | null;
  }

  private async findLatestBootstrapTokenRecord(tenantId: string, clientId: string) {
    return (await this.bootstrapTokenModel
      .findOne({ tenantId, clientId })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as ServiceClientBootstrapTokenRecord | null;
  }

  private toCertificateResponse(
    row: ServiceClientCertificateEntity | ServiceClientCertificateRecord,
    includePem: boolean,
  ) {
    return {
      clientId: row.clientId,
      serial: row.serial,
      issuer: row.issuer,
      validFrom: this.toIsoString(row.validFrom),
      validTo: this.toIsoString(row.validTo),
      fingerprint: row.fingerprint,
      csrFingerprint: row.csrFingerprint,
      publicKeyFingerprint: row.publicKeyFingerprint,
      revokedAt: this.toIsoString(row.revokedAt),
      ...(includePem
        ? {
            certificatePem: row.certificatePem,
            certificateChainPem: row.certificateChainPem ?? [],
          }
        : {}),
    };
  }

  private toCertificateSummary(
    row: ServiceClientCertificateRecord,
    status: CertificateSummaryStatus,
  ) {
    return {
      status,
      serial: row.serial,
      issuer: row.issuer,
      fingerprint: row.fingerprint,
      validFrom: this.toIsoString(row.validFrom),
      validTo: this.toIsoString(row.validTo),
      revokedAt: this.toIsoString(row.revokedAt),
    };
  }

  private normalizeBootstrapTtlMinutes(value: unknown): number {
    const parsed =
      typeof value === 'number'
        ? value
        : typeof value === 'string'
          ? Number(value)
          : Number(process.env.SERVICE_CLIENT_BOOTSTRAP_TOKEN_TTL_MINUTES ?? '10');
    if (!Number.isFinite(parsed)) return 10;
    return Math.max(1, Math.min(Math.trunc(parsed), 60));
  }

  private generateBootstrapToken(): string {
    return randomBytes(32).toString('base64url');
  }

  private hashBootstrapToken(raw: string): string {
    return createHash('sha256').update(raw, 'utf8').digest('hex');
  }

  private async consumeBootstrapToken(input: {
    clientId: string;
    bootstrapToken: string;
    actorId: string;
    sourceIp?: string;
    userAgent?: string;
  }) {
    const now = new Date();
    const tokenHash = this.hashBootstrapToken(input.bootstrapToken);
    const row = await this.bootstrapTokenModel
      .findOneAndUpdate(
        {
          clientId: input.clientId,
          tokenHash,
          purpose: 'first-cert',
          consumedAt: { $exists: false },
          invalidatedAt: { $exists: false },
          expiresAt: { $gt: now },
        },
        {
          $set: {
            consumedAt: now,
            consumedBy: input.actorId,
            consumedSourceIp: input.sourceIp,
            consumedUserAgent: input.userAgent,
          },
        },
        { new: true },
      )
      .lean()
      .exec();
    if (!row) {
      throw new BadRequestException('bootstrap token is invalid, expired, or already used');
    }
    return row as ServiceClientBootstrapTokenRecord;
  }

  private async restoreBootstrapTokenIfCertificateMissing(
    tokenId: unknown,
    tenantId: string,
    clientId: string,
  ) {
    try {
      const active = await this.findActiveCertificate(tenantId, clientId);
      if (active?.serial) {
        return;
      }
      await this.bootstrapTokenModel
        .updateOne(
          { _id: tokenId, issuedSerial: { $exists: false } },
          {
            $unset: {
              consumedAt: '',
              consumedBy: '',
              consumedSourceIp: '',
              consumedUserAgent: '',
            },
          },
        )
        .exec();
    } catch {
      return;
    }
  }

  private async ensureServiceClientRuntimePermissions(
    tenantId: string,
    clientId: string,
    registryRow?: ServiceClientRecord | null,
    options?: { requireScopedCapabilities?: boolean },
  ) {
    const row = registryRow ?? (await this.findRegistryRecord(tenantId, clientId));
    if (!row) {
      throw new NotFoundException('register the client first in /setup/service-clients');
    }

    const permissionModel = this.resolvePermissionModelDescriptor(row);
    const targetPermissionIds = this.resolveTargetRuntimePermissions(row);
    if (
      permissionModel.code === 'scoped_runtime_bundle_v2' &&
      targetPermissionIds.length === 0 &&
      options?.requireScopedCapabilities
    ) {
      throw new BadRequestException(
        'scoped service clients must select at least one capability before bootstrap-token issuance',
      );
    }

    const roleId = this.toServiceClientRuntimeRoleId(clientId);
    const roleName = `Service Client Runtime ${clientId}`;

    await Promise.all(
      targetPermissionIds.map((permissionKey) => this.ensurePermissionCatalogEntry(permissionKey)),
    );

    await this.iamRoleModel
      .updateOne(
        { tenantId, id: roleId },
        {
          $setOnInsert: {
            tenantId,
            id: roleId,
            builtIn: true,
          },
          $set: {
            name: roleName,
            description:
              permissionModel.code === 'legacy_full_runtime_bundle_v1'
                ? 'Auto-managed role for legacy service-client runtime access.'
                : 'Auto-managed role for scoped service-client runtime access.',
            status: 'active',
          },
        },
        { upsert: true },
      )
      .exec();

    await Promise.all(
      targetPermissionIds.map((permissionKey) =>
        this.iamRolePermissionModel
          .updateOne(
            { tenantId, roleId, permissionId: permissionKey },
            {
              $setOnInsert: {
                tenantId,
                roleId,
                permissionId: permissionKey,
              },
            },
            { upsert: true },
          )
          .exec(),
      ),
    );

    await this.iamRolePermissionModel
      .deleteMany({
        tenantId,
        roleId,
        permissionId: { $nin: targetPermissionIds },
      })
      .exec();

    const bindingExists = await this.iamPrincipalBindingModel
      .exists({
        tenantId,
        principalType: 'client',
        principalId: clientId,
        roleId,
        scope: 'global',
      })
      .exec();

    if (!bindingExists) {
      await this.iamPrincipalBindingModel
        .create({
          id: randomUUID(),
          tenantId,
          principalType: 'client',
          principalId: clientId,
          scope: 'global',
          roleId,
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          if (!/duplicate key/i.test(message)) {
            throw error;
          }
        });
    }
  }

  private async ensurePermissionCatalogEntry(permissionKey: string) {
    const [service, resource, action] = permissionKey
      .split('.')
      .map((part) => part.trim())
      .filter(Boolean);
    if (!service || !resource || !action) {
      return;
    }
    await this.iamPermissionModel
      .updateOne(
        { key: permissionKey },
        {
          $setOnInsert: {
            key: permissionKey,
            service,
            resource,
            action,
            description: `Auto-managed permission for ${permissionKey}`,
          },
        },
        { upsert: true },
      )
      .exec();
  }

  private requireClientId(value: unknown) {
    return this.requireNonEmptyString(value, 'clientId');
  }

  private requireNonEmptyString(value: unknown, fieldName: string) {
    const normalized = this.optionalString(value);
    if (!normalized) {
      throw new BadRequestException(`${fieldName} is required`);
    }
    return normalized;
  }

  private optionalString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private normalizeRequestedPurposes(value: unknown): ServiceClientRequestedPurpose[] {
    const allowed = new Set<string>([
      'alerts_ingest',
      'recordings_ingest',
      'lpr_recognitions_ingest',
      'watchlist_sync',
      'topology_sync',
      'calibration_readiness',
      'ai_rule_measurements_ingest',
      'forensics_callbacks',
      'self_cert_rotation',
    ]);
    const rawValues = Array.isArray(value)
      ? value
      : value && typeof value === 'object'
        ? [
            ...(((value as { requestedPurposes?: unknown[] }).requestedPurposes ??
              []) as unknown[]),
            ...(((value as { requestedCapabilities?: unknown[] }).requestedCapabilities ??
              []) as unknown[]),
          ]
        : [];
    return Array.from(
      new Set(
        rawValues
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter((item) => allowed.has(item)),
      ),
    ) as ServiceClientRequestedPurpose[];
  }

  private normalizePermissionModel(
    value: unknown,
    fallback: ServiceClientPermissionModel,
  ): ServiceClientPermissionModel {
    if (
      value === 'legacy_full_runtime_bundle_v1' ||
      value === 'standard_runtime_permission_bundle_v1'
    ) {
      return 'legacy_full_runtime_bundle_v1';
    }
    if (value === 'scoped_runtime_bundle_v2') {
      return 'scoped_runtime_bundle_v2';
    }
    return fallback;
  }

  private resolvePermissionModel(
    row: Pick<ServiceClientRecord, 'permissionModel'>,
  ): ServiceClientPermissionModel {
    return this.normalizePermissionModel(row.permissionModel, 'legacy_full_runtime_bundle_v1');
  }

  private resolvePermissionModelDescriptor(
    row: Pick<ServiceClientRecord, 'permissionModel'>,
  ): ServiceClientPermissionModelDescriptor {
    const code = this.resolvePermissionModel(row);
    return SERVICE_CLIENT_PERMISSION_MODELS[code];
  }

  private resolveTargetRuntimePermissions(row: ServiceClientRecord) {
    const permissionModel = this.resolvePermissionModelDescriptor(row);
    if (permissionModel.code === 'legacy_full_runtime_bundle_v1') {
      return [...SERVICE_CLIENT_RUNTIME_PERMISSION_KEYS];
    }

    const selectedCapabilities = this.normalizeRequestedPurposes(row.requestedPurposes);
    return Array.from(
      new Set(
        selectedCapabilities.map(
          (capability) => SERVICE_CLIENT_CAPABILITY_PERMISSION_MAP[capability],
        ),
      ),
    );
  }

  private normalizeAdminStatus(value: unknown): ServiceClientAdminStatus {
    return value === 'bootstrap_blocked' ? 'bootstrap_blocked' : 'active';
  }

  private isDuplicateKeyError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return /duplicate key/i.test(message);
  }

  private toIsoString(value: Date | string | undefined | null) {
    if (!value) return undefined;
    if (typeof value === 'string') return value;
    return value.toISOString();
  }

  private toServiceClientRuntimeRoleId(clientId: string) {
    const normalized = clientId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+/, '')
      .replace(/-+$/, '');
    const suffix = normalized || createHash('sha256').update(clientId).digest('hex').slice(0, 12);
    return `service-client.runtime.${suffix}`;
  }
}
