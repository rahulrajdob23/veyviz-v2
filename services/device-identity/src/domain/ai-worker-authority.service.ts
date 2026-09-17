import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AiInboxGrantSchema,
  AiRouteIdSchema,
  AiWorkerResolveRequestSchema,
  AiSourceRequestAuthorizeSchema,
  AiNoticeAuthorizeRequestSchema,
  type AiInboxGrant,
  buildAiWakeTopic,
  validateAiWakeNotice,
} from '@veyviz/contracts';
import { DeviceIdentityStore, type JsonRecord } from '../persistence/device-identity.store';
import { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';

/** Persisted owner assignments are the only authority; these handlers never create grants. */
@Injectable()
export class AiWorkerAuthorityService {
  constructor(
    private readonly store: DeviceIdentityStore,
    private readonly topology: TopologyIdentityDependenciesClient,
  ) {}

  async resolve(input: unknown) {
    const parsed = AiWorkerResolveRequestSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('invalid AI worker identity');
    const { tenantId, identity } = parsed.data;
    const { grant } = await this.currentGrant(tenantId, identity.serviceClientId);
    if (
      grant.installationRef !== identity.installationRef ||
      grant.sessionEpoch !== identity.sessionEpoch
    )
      this.deny();
    return { data: grant };
  }

  async authorizeRequest(input: unknown) {
    const parsed = AiSourceRequestAuthorizeSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('invalid AI source request');
    const { tenantId, request } = parsed.data;
    const { grant, assignment } = await this.currentGrant(
      tenantId,
      request.binding.serviceClientId,
    );
    if (
      !this.matchesAssociation(grant, request.binding) ||
      !grant.cameraRefs.includes(request.binding.cameraRef) ||
      !grant.scopeRefs.includes(request.binding.scopeRef) ||
      (assignment.state === 'active' &&
        (!Array.isArray(assignment.scopeCameraRelations) ||
          !assignment.scopeCameraRelations.some(
            (r) =>
              record(r) &&
              r.cameraRef === request.binding.cameraRef &&
              r.scopeRef === request.binding.scopeRef,
          ))) ||
      !Object.prototype.hasOwnProperty.call(grant.capabilities, request.capability) ||
      !grant.kinds.includes(request.kind) ||
      Date.parse(request.deadlineAt) <= Date.now()
    )
      this.deny();
    // Actual source, configuration revision, result/fact meaning remain source-owner checks.
    return { data: grant };
  }

  async authorizeNotice(input: unknown) {
    const parsed = AiNoticeAuthorizeRequestSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('invalid AI wake notice');
    const { tenantId, notice } = parsed.data;
    try {
      const { grant, connector } = await this.currentGrant(tenantId, notice.serviceClientId);
      if (!(await this.mqttConnectorReady(tenantId, connector)))
        return { data: { authorized: false } };
      try {
        const { tenantId, connectorAgentId, serviceClientId } = grant.association;
        validateAiWakeNotice({
          topic: buildAiWakeTopic({ tenantId, connectorAgentId, serviceClientId }),
          payload: JSON.stringify(notice),
          currentAssociation: grant.association,
          nowMs: Date.now(),
        });
        return { data: { authorized: true } };
      } catch {
        return { data: { authorized: false } };
      }
    } catch (error) {
      if (error instanceof ForbiddenException) return { data: { authorized: false } };
      throw error;
    }
  }

  async runtimeSnapshot(input: unknown) {
    if (
      !record(input) ||
      Object.keys(input).some((key) => key !== 'tenantId') ||
      !AiRouteIdSchema.safeParse(input.tenantId).success
    )
      throw new BadRequestException('invalid AI association tenant');
    const tenantId = String(input.tenantId);
    const candidates = await this.store.listAiAssignmentCandidates(tenantId);
    if (candidates.length > 10000)
      throw new ServiceUnavailableException('AI association snapshot exceeds complete read limit');
    const aiWakeAssociations: Array<{
      tenantId: string;
      connectorDeviceId: string;
      connectorAgentId: string;
      serviceClientId: string;
      associationVersion: number;
      enabled: true;
    }> = [];
    for (const candidate of candidates) {
      if (candidate.tenantId !== tenantId || typeof candidate.clientId !== 'string')
        throw new ServiceUnavailableException('AI association snapshot owner mismatch');
      try {
        const { grant, connector } = await this.currentGrant(tenantId, candidate.clientId);
        if (!(await this.mqttConnectorReady(tenantId, connector))) continue;
        aiWakeAssociations.push({
          ...grant.association,
          enabled: true,
          connectorDeviceId: String(connector.deviceId),
        });
      } catch (error) {
        if (error instanceof ForbiddenException) continue;
        throw error;
      }
    }
    return { data: { aiWakeAssociations } };
  }

  private async mqttConnectorReady(tenantId: string, connector: JsonRecord) {
    if (connector.mqttIdentityEnabled !== true || typeof connector.deviceId !== 'string')
      return false;
    const certificate = await this.store.getActiveCertificate(
      tenantId,
      'device',
      connector.deviceId,
    );
    const now = Date.now();
    return Boolean(
      certificate &&
        certificate.tenantId === tenantId &&
        certificate.deviceId === connector.deviceId &&
        !certificate.revokedAt &&
        typeof certificate.validFrom === 'string' &&
        Date.parse(certificate.validFrom) <= now &&
        typeof certificate.validTo === 'string' &&
        Date.parse(certificate.validTo) > now,
    );
  }

  private async currentGrant(tenantId: string, clientId: string) {
    const client = await this.store.getServiceClient(tenantId, clientId);
    if (
      !client ||
      client.tenantId !== tenantId ||
      client.clientId !== clientId ||
      client.adminStatus !== 'active' ||
      !Array.isArray(client.requestedPurposes) ||
      !client.requestedPurposes.includes('ai_jobs')
    )
      this.deny();
    const certificate = await this.store.getActiveCertificate(tenantId, 'service_client', clientId);
    const now = Date.now();
    if (
      !certificate ||
      certificate.tenantId !== tenantId ||
      certificate.clientId !== clientId ||
      certificate.revokedAt ||
      typeof certificate.validFrom !== 'string' ||
      !(Date.parse(certificate.validFrom) <= now) ||
      typeof certificate.validTo !== 'string' ||
      !(Date.parse(certificate.validTo) > now)
    )
      this.deny();
    const assignment = client.aiWorkerAssignment;
    if (
      !record(assignment) ||
      typeof assignment.connectorDeviceId !== 'string' ||
      !assignment.connectorDeviceId.trim()
    )
      this.deny();
    const parsed = AiInboxGrantSchema.safeParse(assignment.grant);
    if (!parsed.success) this.deny();
    const grant = parsed.data;
    if (
      !grant.association.enabled ||
      grant.association.tenantId !== tenantId ||
      grant.association.serviceClientId !== clientId
    )
      this.deny();
    const connector = await this.store.getDevice(tenantId, assignment.connectorDeviceId);
    if (
      !connector ||
      connector.tenantId !== tenantId ||
      connector.deviceId !== assignment.connectorDeviceId ||
      connector.status !== 'active'
    )
      this.deny();
    const mappings = Array.isArray(connector.cameras) ? connector.cameras.filter(record) : [];
    const agent = grant.association.connectorAgentId;
    const assignedAgent = Array.isArray(connector.agents) && connector.agents.includes(agent);
    if (!assignedAgent && !mappings.some((mapping) => mapping.agentId === agent)) this.deny();
    const cameras = grant.cameraRefs.map((cameraRef) => {
      const mapped = mappings.find(
        (mapping) => mapping.cameraId === cameraRef && mapping.agentId === agent,
      );
      if (!mapped) this.deny();
      return {
        cameraId: cameraRef,
        agentId: agent,
        ...(typeof mapped.siteId === 'string' ? { siteId: mapped.siteId } : {}),
      };
    });
    const validation = await this.topology.validateMappings(tenantId, [agent], cameras);
    if (!record(validation) || validation.valid !== true) this.deny();
    return { grant, connector, assignment };
  }

  private matchesAssociation(
    grant: AiInboxGrant,
    routing: AiInboxGrant['association'] | Omit<AiInboxGrant['association'], 'enabled'>,
  ) {
    return (
      routing.tenantId === grant.association.tenantId &&
      routing.serviceClientId === grant.association.serviceClientId &&
      routing.connectorAgentId === grant.association.connectorAgentId &&
      routing.associationVersion === grant.association.associationVersion
    );
  }

  private deny(): never {
    throw new ForbiddenException('AI worker assignment is unavailable or unauthorized');
  }
}

function record(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
