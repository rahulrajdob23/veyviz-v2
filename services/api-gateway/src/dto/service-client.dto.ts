import { z } from 'zod';

function isPemCsr(value: string): boolean {
  const normalized = value
    .replace(/^\uFEFF/, '')
    .replace(/\\r\\n|\\n|\\r/g, '\n')
    .replace(/\r/g, '')
    .trim();
  if (!normalized) {
    return false;
  }
  const lines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 3) {
    return false;
  }
  const begin = lines[0];
  const end = lines[lines.length - 1];
  const validBegin =
    begin === '-----BEGIN CERTIFICATE REQUEST-----' ||
    begin === '-----BEGIN NEW CERTIFICATE REQUEST-----';
  const validEnd =
    end === '-----END CERTIFICATE REQUEST-----' ||
    end === '-----END NEW CERTIFICATE REQUEST-----';
  if (!validBegin || !validEnd) {
    return false;
  }
  if (
    begin.includes('NEW CERTIFICATE REQUEST') !==
    end.includes('NEW CERTIFICATE REQUEST')
  ) {
    return false;
  }
  if (lines.some((line) => line.length > 4096)) {
    return false;
  }
  const body = lines.slice(1, -1).join('');
  if (!body || !/^[A-Za-z0-9+/=]+$/.test(body)) {
    return false;
  }
  return body.length % 4 === 0;
}

export const ServiceClientBootstrapTokenIssueSchema = z.object({
  clientId: z.string().trim().min(1),
  ttlMinutes: z.number().int().min(1).max(60).optional(),
});

export type ServiceClientBootstrapTokenIssueInput = z.infer<
  typeof ServiceClientBootstrapTokenIssueSchema
>;

export const ServiceClientBootstrapCertSchema = z.object({
  clientId: z.string().trim().min(1),
  tenantId: z.string().trim().min(1).optional(),
  bootstrapToken: z.string().trim().min(1),
  csr: z
    .string()
    .trim()
    .min(1)
    .refine(isPemCsr, 'csr must be a PEM certificate request'),
});

export type ServiceClientBootstrapCertInput = z.infer<
  typeof ServiceClientBootstrapCertSchema
>;

export const ServiceClientRotateCertSchema = z.object({
  clientId: z.string().trim().min(1),
  csr: z
    .string()
    .trim()
    .min(1)
    .refine(isPemCsr, 'csr must be a PEM certificate request'),
});

export type ServiceClientRotateCertInput = z.infer<
  typeof ServiceClientRotateCertSchema
>;

export const ServiceClientRequestedPurposeSchema = z.enum([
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

export type ServiceClientRequestedPurpose = z.infer<
  typeof ServiceClientRequestedPurposeSchema
>;

export const ServiceClientAdminStatusSchema = z.enum([
  'active',
  'bootstrap_blocked',
]);

export type ServiceClientAdminStatus = z.infer<
  typeof ServiceClientAdminStatusSchema
>;

export const ServiceClientRegistryCreateSchema = z.object({
  clientId: z.string().trim().min(1),
  displayName: z.string().trim().min(1),
  description: z.string().trim().max(2000).optional(),
  vendor: z.string().trim().max(255).optional(),
  owner: z.string().trim().max(255).optional(),
  contactEmail: z.string().trim().email().optional(),
  environment: z.string().trim().max(64).optional(),
  // Carried, not judged: device-identity owns the CGNAT check. Declared here only so Zod
  // does not strip the registration's tailnet address before it reaches the owner.
  tailnetAddress: z.string().trim().max(64).optional(),
  requestedPurposes: z.array(ServiceClientRequestedPurposeSchema).default([]),
  adminStatus: ServiceClientAdminStatusSchema.default('active'),
});

export type ServiceClientRegistryCreateInput = z.infer<
  typeof ServiceClientRegistryCreateSchema
>;

export const ServiceClientRegistryUpdateSchema = z.object({
  displayName: z.string().trim().min(1).optional(),
  description: z.string().trim().max(2000).optional(),
  vendor: z.string().trim().max(255).optional(),
  owner: z.string().trim().max(255).optional(),
  contactEmail: z.string().trim().email().optional(),
  environment: z.string().trim().max(64).optional(),
  /** An empty string clears the address, which un-authorizes the client for direct HD feeds. */
  tailnetAddress: z.string().trim().max(64).optional(),
  requestedPurposes: z.array(ServiceClientRequestedPurposeSchema).optional(),
  adminStatus: ServiceClientAdminStatusSchema.optional(),
});

export type ServiceClientRegistryUpdateInput = z.infer<
  typeof ServiceClientRegistryUpdateSchema
>;

export const WatchlistSyncEventSchema = z.enum([
  'watchlist.person.upsert',
  'watchlist.person.delete',
]);

export const TopologySyncEventSchema = z.enum([
  'topology.site.upsert',
  'topology.site.delete',
  'topology.zone.upsert',
  'topology.zone.delete',
  'topology.camera.upsert',
  'topology.camera.delete',
]);

export const ForensicsProcessorEventSchema = z.enum([
  'forensics.search.requested',
  'forensics.job.cancelled',
]);

export const IntegrationSyncDomainSchema = z.enum([
  'watchlist',
  'topology',
  'forensics',
]);
export const IntegrationSyncDomainParamSchema = z
  .string()
  .trim()
  .pipe(IntegrationSyncDomainSchema);

export const ServiceClientWatchlistSyncConfigSchema = z.object({
  enabled: z.boolean().optional(),
  webhookUrl: z.string().url().optional(),
  signingSecret: z.string().trim().min(1).optional(),
  signingSecretRef: z.string().trim().min(1).optional(),
  clearSigningSecret: z.boolean().optional(),
  subscribedEvents: z.array(WatchlistSyncEventSchema).min(1).optional(),
  replayWindowSeconds: z.number().int().min(30).max(3600).optional(),
});

export type ServiceClientWatchlistSyncConfigInput = z.infer<
  typeof ServiceClientWatchlistSyncConfigSchema
>;

export const ServiceClientTopologySyncConfigSchema = z.object({
  enabled: z.boolean().optional(),
  webhookUrl: z.string().url().optional(),
  signingSecret: z.string().trim().min(1).optional(),
  signingSecretRef: z.string().trim().min(1).optional(),
  clearSigningSecret: z.boolean().optional(),
  subscribedEvents: z.array(TopologySyncEventSchema).min(1).optional(),
  replayWindowSeconds: z.number().int().min(30).max(3600).optional(),
});

export type ServiceClientTopologySyncConfigInput = z.infer<
  typeof ServiceClientTopologySyncConfigSchema
>;

export const ServiceClientForensicsProcessorConfigSchema = z.object({
  enabled: z.boolean().optional(),
  processorEndpointUrl: z.string().url().optional(),
  webhookUrl: z.string().url().optional(),
  signingSecret: z.string().trim().min(1).optional(),
  signingSecretRef: z.string().trim().min(1).optional(),
  clearSigningSecret: z.boolean().optional(),
  subscribedEvents: z.array(ForensicsProcessorEventSchema).min(1).optional(),
  replayWindowSeconds: z.number().int().min(30).max(3600).optional(),
});

export type ServiceClientForensicsProcessorConfigInput = z.infer<
  typeof ServiceClientForensicsProcessorConfigSchema
>;

export const ServiceClientIntegrationSyncConfigSchema = z.object({
  enabled: z.boolean().optional(),
  webhookUrl: z.string().url().optional(),
  signingSecret: z.string().trim().min(1).optional(),
  signingSecretRef: z.string().trim().min(1).optional(),
  clearSigningSecret: z.boolean().optional(),
  subscribedEvents: z
    .array(
      z.union([
        WatchlistSyncEventSchema,
        TopologySyncEventSchema,
        ForensicsProcessorEventSchema,
      ]),
    )
    .min(1)
    .optional(),
  replayWindowSeconds: z.number().int().min(30).max(3600).optional(),
});

export type ServiceClientIntegrationSyncConfigInput = z.infer<
  typeof ServiceClientIntegrationSyncConfigSchema
>;

export const ServiceClientCreateSchema = z.object({
  clientId: z.string().trim().min(1),
  displayName: z.string().trim().min(1),
  description: z.string().trim().max(2000).optional(),
  vendor: z.string().trim().max(255).optional(),
  owner: z.string().trim().max(255).optional(),
  contactEmail: z.string().trim().email().optional(),
  environment: z.string().trim().max(64).optional(),
  requestedPurposes: z.array(ServiceClientRequestedPurposeSchema).default([]),
  adminStatus: ServiceClientAdminStatusSchema.default('active'),
});

export type ServiceClientCreateInput = z.infer<
  typeof ServiceClientCreateSchema
>;

export const ServiceClientUpdateSchema = z.object({
  displayName: z.string().trim().min(1).optional(),
  description: z.string().trim().max(2000).optional(),
  vendor: z.string().trim().max(255).optional(),
  owner: z.string().trim().max(255).optional(),
  contactEmail: z.string().trim().email().optional(),
  environment: z.string().trim().max(64).optional(),
  requestedPurposes: z.array(ServiceClientRequestedPurposeSchema).optional(),
  adminStatus: ServiceClientAdminStatusSchema.optional(),
});

export type ServiceClientUpdateInput = z.infer<
  typeof ServiceClientUpdateSchema
>;
