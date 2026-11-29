import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { MeasurementRuntimeSessionBodySchema as bodySchema,
  type MeasurementRuntimeWorkBody } from '@veyviz/contracts/dist/measurement-runtime-session-v1';
import { DeviceIdentityStore, type JsonRecord } from '../persistence/device-identity.store';
import { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';

const record = (value: unknown): value is JsonRecord => Boolean(value && typeof value === 'object' && !Array.isArray(value));

@Injectable()
export class MeasurementRuntimeSession {
  constructor(private readonly store: DeviceIdentityStore, private readonly topology: TopologyIdentityDependenciesClient) {}

  async create(tenantId: string, clientId: string, certificateFingerprint: string, raw: unknown) {
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Invalid measurement runtime session');
    return this.save(tenantId, clientId, certificateFingerprint, parsed.data);
  }

  async resumeForWork(tenantId: string, clientId: string, certificateFingerprint: string,
    request: MeasurementRuntimeWorkBody, camera: { cameraRef: string; connectorAgentId: string }) {
    return this.save(tenantId, clientId, certificateFingerprint, request, camera);
  }

  private async save(tenantId: string, clientId: string, certificateFingerprint: string,
    request: { requestId: string; sourceInstanceId: string; expectedSessionEpoch?: number; registryId?: string },
    camera?: { cameraRef: string; connectorAgentId: string }) {
    const deny: () => never = () => { throw new ForbiddenException('Measurement runtime identity unavailable'); };
    if (!tenantId || !clientId || !certificateFingerprint) deny();
    const client = await this.store.getServiceClient(tenantId, clientId);
    if (!client || client.tenantId !== tenantId || client.clientId !== clientId || client.adminStatus !== 'active' ||
        !Array.isArray(client.requestedPurposes) || !client.requestedPurposes.includes('ai_rule_measurements_ingest')) deny();
    const binding = client.topologySyncBinding;
    if (!record(binding) || typeof binding.connectorDeviceId !== 'string' || !binding.connectorDeviceId ||
        typeof binding.connectorAgentId !== 'string' || !binding.connectorAgentId || !Array.isArray(binding.cameraRefs) ||
        !binding.cameraRefs.length || !binding.cameraRefs.every(id => typeof id === 'string' && id.length > 0)) deny();
    if (camera && (camera.connectorAgentId !== binding.connectorAgentId || !binding.cameraRefs.includes(camera.cameraRef))) deny();
    const connector = await this.store.getDevice(tenantId, binding.connectorDeviceId as string);
    if (!connector || connector.tenantId !== tenantId || connector.deviceId !== binding.connectorDeviceId || connector.status !== 'active') deny();
    const mappings = Array.isArray(connector.cameras) ? connector.cameras.filter(record) : [];
    const cameras = (binding.cameraRefs as string[]).map(cameraId => {
      const mapping = mappings.find(row => row.cameraId === cameraId && row.agentId === binding.connectorAgentId);
      if (!mapping) return deny();
      return { cameraId, agentId: binding.connectorAgentId as string, ...(typeof mapping.siteId === 'string' ? { siteId: mapping.siteId } : {}) };
    });
    const validation = await this.topology.validateMappings(tenantId, [binding.connectorAgentId as string], cameras);
    if (!record(validation) || validation.valid !== true) deny();
    const certificate = await this.store.getActiveCertificate(tenantId, 'service_client', clientId);
    if (!certificate || certificate.tenantId !== tenantId || certificate.clientId !== clientId || certificate.fingerprint !== certificateFingerprint ||
        certificate.revokedAt || !(Date.parse(String(certificate.validFrom)) <= Date.now()) || !(Date.parse(String(certificate.validTo)) > Date.now())) deny();
    return { data: await this.store.saveMeasurementRuntimeSession({ tenantId, clientId, certificateFingerprint,
      ...request, client, connector, certificate }) };
  }
}
