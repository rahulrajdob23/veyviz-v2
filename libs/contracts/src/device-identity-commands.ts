import { z } from 'zod';
import { internalRpcEnvelopeSchema } from './rpc-envelope';

export const DEVICE_IDENTITY_COMMANDS = {
  aiAssociationsRuntimeSnapshot: 'device_identity.ai-associations.runtime_snapshot',
  aiRequestResolve: 'device_identity.ai-request.resolve',
  enroll: 'device.enroll',
  list: 'device.list',
  get: 'device.get',
  delete: 'device.delete',
  csr: 'device.csr',
  issueBootstrapToken: 'device.bootstrap-token.issue',
  bootstrapCertificate: 'device.bootstrap-cert',
  rotateCertificate: 'device.rotate-cert',
  activeCertificate: 'device.certificate.active',
  listCertificates: 'device.certificates.list',
  revokeActiveCertificate: 'device.certificate.revoke-active',
  certificateAuthority: 'device.ca',
  mappingsGet: 'device.mappings.get',
  mappingsReplace: 'device.mappings.replace',
  mappingsAddAgents: 'device.mappings.add-agents',
  mappingsAddCameras: 'device.mappings.add-cameras',
  mappingsRemoveAgent: 'device.mappings.remove-agent',
  mappingsRemoveCamera: 'device.mappings.remove-camera',
  mappingsResolve: 'device.mappings.resolve',
  mappingsViolations: 'device.mappings.violations',
  mappingsConflicts: 'device.mappings.conflicts',
  authorizeRtspPublish: 'device.rtsp.publish-authorize',
  listRtspPublishPaths: 'device.rtsp.publish-paths',
} as const;

export const SERVICE_CLIENT_IDENTITY_COMMANDS = {
  registryList: 'service-client.registry.list',
  registryGet: 'service-client.registry.get',
  registryCreate: 'service-client.registry.create',
  registryUpdate: 'service-client.registry.update',
  issueBootstrapToken: 'service-client.bootstrap-token.issue',
  bootstrapCertificate: 'service-client.bootstrap-cert',
  rotateCertificate: 'service-client.rotate-cert',
  listCertificates: 'service-client.certificates.list',
  revokeActiveCertificate: 'service-client.certificate.revoke-active',
  integrationSubscriptionGet: 'service-client.integration-subscription.get',
  integrationSubscriptionUpsert: 'service-client.integration-subscription.upsert',
  webhookPolicyGet: 'service-client.webhook-policy.get',
} as const;

/**
 * The service-client capability purposes device-identity recognises (contract request l4-1 §4).
 *
 * NAMES ONLY, on purpose. The purpose -> permission mapping stays private to
 * `services/device-identity/src/domain/device-identity-authority.service.ts`
 * (`SERVICE_CLIENT_CAPABILITY_PERMISSIONS`): device-identity is the authority on what a purpose
 * GRANTS, and publishing the grant here would invite a second service to reason about
 * permissions it does not own.
 *
 * What is published is the vocabulary, because two lanes were about to keep two copies of it.
 * Tenancy validates `capabilityPack` entries by shape and lets device-identity refuse an unknown
 * purpose at service-client creation time (the same validity-not-existence split L1 made for
 * `planId`). A hand-copied second list drifts the first time device-identity adds a purpose, and
 * it drifts in the worst direction: an integration refused for naming a purpose that exists.
 *
 * `tools/contracts/tenancy-contract-set.test.mjs` pins this list equal to the keys of that
 * private map, so adding a purpose in one place and not the other is red at contract time.
 */
export const SERVICE_CLIENT_CAPABILITY_PURPOSES = [
  'alerts_ingest',
  'recordings_ingest',
  'lpr_recognitions_ingest',
  'watchlist_sync',
  'watchlist_recognitions_ingest',
  'topology_sync',
  'calibration_readiness',
  'ai_rule_measurements_ingest',
  'forensics_callbacks',
  'ai_jobs',
  'self_cert_rotation',
] as const;

export type ServiceClientCapabilityPurpose = (typeof SERVICE_CLIENT_CAPABILITY_PURPOSES)[number];

export const DEVICE_IDENTITY_ALL_COMMANDS = [
  ...Object.values(DEVICE_IDENTITY_COMMANDS),
  ...Object.values(SERVICE_CLIENT_IDENTITY_COMMANDS),
] as const;

export const DEVICE_IDENTITY_TOPOLOGY_DEPENDENCY_COMMANDS = {
  validateMappings: 'device-identity.references.validate',
  requestRuntimeConfigAclProjection: 'runtime-config.acl.device-identity-projection',
} as const;

export const deviceIdentityRpcEnvelopeSchema = internalRpcEnvelopeSchema.extend({
  id: z.string().trim().min(1).optional(),
  clientId: z.string().trim().min(1).optional(),
  actorId: z.string().trim().min(1).optional(),
  body: z.record(z.unknown()).optional(),
  query: z.record(z.unknown()).optional(),
});

export const deviceIdentityRuntimeProjectionRequestSchema = deviceIdentityRpcEnvelopeSchema.extend({
  tenantId: z.string().trim().min(1),
  body: z.object({ eventId: z.string().trim().min(1) }).strict(),
});

export const deviceIdentityRuntimeProjectionAckSchema = z
  .object({
    data: z
      .object({
        tenantId: z.string().trim().min(1),
        eventId: z.string().trim().min(1),
        generation: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export type DeviceIdentityCommand = (typeof DEVICE_IDENTITY_ALL_COMMANDS)[number];
export type DeviceIdentityRpcEnvelope = z.infer<typeof deviceIdentityRpcEnvelopeSchema>;
