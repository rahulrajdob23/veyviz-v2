import { ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  AiClientDeliverySettingsSchema,
  AiClientMqttGrantSchema,
  AiClientMqttPeerSchema,
  AiRouteIdSchema,
  TopologySyncBindingSchema,
  type AiClientDeliveryRoute,
} from '@veyviz/contracts/dist';
import type { DeviceIdentityStore, JsonRecord } from '../persistence/device-identity.store';
import type { TopologyIdentityDependenciesClient } from './topology-identity-dependencies.client';

export async function readAiTopologyScopes(tenantId: string, rawBinding: unknown,
  store: Pick<DeviceIdentityStore, 'getDevice'>, topology: Pick<TopologyIdentityDependenciesClient, 'validateMappings'>) {
  const binding = TopologySyncBindingSchema.safeParse(rawBinding);
  if (!binding.success) return [];
  const { connectorDeviceId, connectorAgentId, cameraRefs } = binding.data;
  const device = await store.getDevice(tenantId, connectorDeviceId);
  const mapped = device?.tenantId === tenantId && device.status === 'active' && Array.isArray(device.cameras)
    ? device.cameras as JsonRecord[] : [];
  const cameras = mapped.filter((row) => row && row.agentId === connectorAgentId && cameraRefs.includes(String(row.cameraId)))
    .map((row) => ({ cameraId: String(row.cameraId), agentId: connectorAgentId,
      ...(typeof row.siteId === 'string' ? { siteId: row.siteId } : {}) }));
  if (new Set(cameras.map((row) => row.cameraId)).size !== cameraRefs.length) return [];
  const result = await topology.validateMappings(tenantId, [connectorAgentId], cameras, undefined, true);
  if (!result || typeof result !== 'object' || !('valid' in result) || result.valid !== true ||
      !('canonicalCameraIds' in result) || !Array.isArray(result.canonicalCameraIds) ||
      result.canonicalCameraIds.length !== cameraRefs.length) return [];
  const ids = result.canonicalCameraIds.map((value: unknown) => AiRouteIdSchema.safeParse(value));
  if (ids.some((value) => !value.success)) return [];
  const canonical = ids.flatMap((value) => value.success ? [value.data] : []);
  return new Set(canonical).size === canonical.length ? canonical : [];
}

export async function readAiClientMqttGrant(
  input: unknown,
  store: Pick<DeviceIdentityStore, 'getServiceClient' | 'getActiveCertificate' | 'getDevice'>,
  topology: Pick<TopologyIdentityDependenciesClient, 'validateMappings'>,
  readForensicsScopes: (tenantId: string, serviceClientId: string) => Promise<readonly string[]>,
  now = Date.now(),
) {
  const deny = () => new ForbiddenException('Current AI MQTT grant required');
  const peer = AiClientMqttPeerSchema.parse(input);
  const { tenantId, serviceClientId, certificateFingerprint } = peer;
  const [client, certificate] = await Promise.all([
    store.getServiceClient(tenantId, serviceClientId),
    store.getActiveCertificate(tenantId, 'service_client', serviceClientId),
  ]);
  if (!client || client.tenantId !== tenantId || client.clientId !== serviceClientId || client.adminStatus !== 'active' ||
      !certificate || certificate.tenantId !== tenantId || certificate.clientId !== serviceClientId || certificate.revokedAt ||
      typeof certificate.fingerprint !== 'string' || certificate.fingerprint.toLowerCase().replace(/:/g, '') !== certificateFingerprint ||
      typeof certificate.validFrom !== 'string' || !(Date.parse(certificate.validFrom) <= now) ||
      typeof certificate.validTo !== 'string' || !(now < Date.parse(certificate.validTo))) throw deny();

  const settings = AiClientDeliverySettingsSchema.safeParse(client.aiDelivery);
  const routeVersion = Number(client.aiDeliveryVersion);
  if (!settings.success || settings.data.mode !== 'mqtt' || !Number.isSafeInteger(routeVersion) || routeVersion < 1) throw deny();

  const purposes: unknown[] = Array.isArray(client.requestedPurposes) ? client.requestedPurposes : [];
  const addRoute = (family: AiClientDeliveryRoute['family'], scopeRef: string): AiClientDeliveryRoute =>
    ({ tenantId, serviceClientId, family, scopeRef, routeVersion });
  const routes: AiClientDeliveryRoute[] = [];
  if (settings.data.enabled.watchlist && purposes.includes('watchlist_sync')) {
    routes.push(addRoute('watchlist', 'directory'));
  }
  if (settings.data.enabled.topology && purposes.includes('topology_sync')) {
    const cameraRefs = await readAiTopologyScopes(tenantId, client.topologySyncBinding, store, topology);
    routes.push(...cameraRefs.map((ref) => addRoute('topology', ref)));
  }
  if (settings.data.enabled.forensics && purposes.includes('ai_jobs')) {
    const scopes = await readForensicsScopes(tenantId, serviceClientId);
    routes.push(...Array.from(new Set(scopes), (ref) => addRoute('forensics', ref)));
  }
  if (!routes.length) throw deny();
  return AiClientMqttGrantSchema.parse({
    peer,
    routes,
    mqttClientId: createHash('sha256').update(`${tenantId}/${serviceClientId}/${certificateFingerprint}`).digest('hex').slice(0, 23),
    expiresAt: certificate.validTo,
  });
}
