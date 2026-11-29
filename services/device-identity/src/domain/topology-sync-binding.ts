import { ForbiddenException } from '@nestjs/common';
import { AiClientDeliverySettingsSchema, TopologySyncBindingSchema } from '@veyviz/contracts';
import type { DeviceIdentityStore, JsonRecord } from '../persistence/device-identity.store';
import type { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';

export function topologySyncVersion(client: JsonRecord): number {
  const version = client.topologySyncAssociationVersion;
  return Number.isSafeInteger(version) && Number(version) > 0 ? Number(version) : 1;
}

export function topologySyncTransport(client: JsonRecord): 'mqtt' | 'webhook' {
  const settings = AiClientDeliverySettingsSchema.safeParse(client.aiDelivery);
  if (settings.success) return settings.data.mode;
  return client.topologySyncTransport === 'webhook' ? 'webhook'
    : client.topologySyncTransport === 'mqtt' || client.topologySyncBinding ? 'mqtt' : 'webhook';
}

/** Always re-read current certificates and topology; a persisted route is not a grant. */
export async function validateTopologySyncBinding(
  tenantId: string,
  clientId: string,
  client: JsonRecord,
  binding: unknown,
  store: DeviceIdentityStore,
  topology: TopologyIdentityDependenciesClient,
  requireActiveTransport = true,
) {
  const deny: () => never = () => { throw new ForbiddenException('Topology sync binding is unavailable or unauthorized'); };
  const parsed = TopologySyncBindingSchema.safeParse(binding);
  if (requireActiveTransport && topologySyncTransport(client) !== 'mqtt') deny();
  if (!parsed.success || client.tenantId !== tenantId || client.clientId !== clientId ||
      client.adminStatus !== 'active' || !Array.isArray(client.requestedPurposes) ||
      !client.requestedPurposes.includes('topology_sync')) deny();
  const selected = parsed.data;
  const connector = await store.getDevice(tenantId, selected.connectorDeviceId);
  if (!connector || connector.tenantId !== tenantId || connector.deviceId !== selected.connectorDeviceId ||
      connector.status !== 'active' || connector.mqttIdentityEnabled !== true) deny();
  const mappings = Array.isArray(connector.cameras) ? connector.cameras.filter(record) : [];
  const cameras = selected.cameraRefs.map((cameraRef) => {
    const mapping = mappings.find((row) => row.cameraId === cameraRef && row.agentId === selected.connectorAgentId);
    if (!mapping) deny();
    return { cameraId: cameraRef, agentId: selected.connectorAgentId,
      ...(typeof mapping.siteId === 'string' ? { siteId: mapping.siteId } : {}) };
  });
  for (const [kind, subjectId] of [['service_client', clientId], ['device', selected.connectorDeviceId]] as const) {
    const certificate = await store.getActiveCertificate(tenantId, kind, subjectId);
    const now = Date.now();
    if (!certificate || certificate.tenantId !== tenantId || certificate[kind === 'device' ? 'deviceId' : 'clientId'] !== subjectId ||
        certificate.revokedAt || typeof certificate.validFrom !== 'string' || !(Date.parse(certificate.validFrom) <= now) ||
        typeof certificate.validTo !== 'string' || !(Date.parse(certificate.validTo) > now)) deny();
  }
  const validation = await topology.validateMappings(tenantId, [selected.connectorAgentId], cameras);
  if (!record(validation) || validation.valid !== true) deny();
  return {
    association: { tenantId, serviceClientId: clientId, connectorAgentId: selected.connectorAgentId,
      associationVersion: topologySyncVersion(client), enabled: true as const },
    connector,
  };
}

function record(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
