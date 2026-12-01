import {MeasurementWorkAdminChangeSchema} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { z } from 'zod';
import { AiClientDeliveryChangeSchema, AiRouteIdSchema, TopologySyncBindingChangeSchema } from '@veyviz/contracts';
import { isPemCsr } from './pem-csr';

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
  'watchlist_recognitions_ingest',
  'topology_sync',
  'calibration_readiness',
  'ai_rule_measurements_ingest',
  'forensics_callbacks',
  'ai_jobs',
  'self_cert_rotation',
]);

export const ServiceClientAdminStatusSchema = z.enum([
  'active',
  'bootstrap_blocked',
]);

const AiAssignmentId = z
  .string()
  .min(1)
  .max(180)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const AiAssignmentRefs = z
  .array(AiAssignmentId)
  .min(1)
  .max(10000)
  .refine((refs) => new Set(refs).size === refs.length);
const AiAssignmentVersion = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER);
export const ServiceClientAiAssignmentChangeSchema = z.union([
  z
    .object({
      expectedAssociationVersion: AiAssignmentVersion,
      action: z.literal('unlink'),
    })
    .strict(),
  z
    .object({
      expectedAssociationVersion: AiAssignmentVersion,
      action: z.enum(['save_disabled', 'enable']),
      connectorDeviceId: AiAssignmentId,
      connectorAgentId: AiAssignmentId,
      cameraRefs: AiAssignmentRefs,
      scopeRefs: AiAssignmentRefs,
      requestedCapabilityVersions: z
        .record(AiAssignmentId, AiAssignmentId)
        .refine(
          (entries) =>
            Object.keys(entries).length > 0 &&
            Object.keys(entries).length <= 64,
        ),
      kinds: z
        .array(z.enum(['observation_analysis', 'read_investigation']))
        .min(1)
        .max(2)
        .refine((kinds) => new Set(kinds).size === kinds.length),
    })
    .strict(),
]);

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
  aiWorkerAssignment: ServiceClientAiAssignmentChangeSchema.optional(),
});

export type ServiceClientRegistryCreateInput = z.infer<
  typeof ServiceClientRegistryCreateSchema
>;

const ServiceClientRegistryUpdateInputGuard = z.unknown().superRefine((value, context) => {
  if (value && typeof value === 'object' && !Array.isArray(value) &&
      Object.prototype.hasOwnProperty.call(value, 'measurementWorkAssignment') &&
      Object.keys(value).some(key => key !== 'measurementWorkAssignment'))
    context.addIssue({ code: 'custom', message: 'save measurement work and credential/profile changes separately' });
});
export const ServiceClientRegistryUpdateSchema = ServiceClientRegistryUpdateInputGuard.pipe(z.object({
  measurementWorkAssignment: MeasurementWorkAdminChangeSchema.optional(),
  topologySyncBinding: TopologySyncBindingChangeSchema.optional(),
  aiDelivery: AiClientDeliveryChangeSchema.optional(),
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
  aiWorkerAssignment: ServiceClientAiAssignmentChangeSchema.optional(),
}).superRefine((value,context)=>{
  if(value.measurementWorkAssignment&&Object.entries(value).some(([key,item])=>key!=='measurementWorkAssignment'&&item!==undefined))
    context.addIssue({code:'custom',message:'save measurement work and credential/profile changes separately'});
  if (value.aiDelivery && Object.entries(value).some(([key, item]) => key !== 'aiDelivery' && item !== undefined))
    context.addIssue({ code: 'custom', message: 'Save AI delivery settings separately' });
}));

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

export const ServiceClientForensicsAiExecutionConfigSchema = z
  .object({
    state: z.enum(['active', 'disabled']),
    mode: z.enum(['live', 'mock']),
    recipeRef: AiRouteIdSchema,
    providerRef: AiRouteIdSchema,
    modelRef: AiRouteIdSchema,
    photoSubjectEnabled: z.boolean().optional(),
    photoMaxRuntimeMs: z.number().int().min(1).max(3_600_000).optional(),
  })
  .strict().refine(value => !value.photoSubjectEnabled || value.photoMaxRuntimeMs !== undefined,
    'Photo search requires an explicit runtime budget');

export type ServiceClientForensicsAiExecutionConfigInput = z.infer<
  typeof ServiceClientForensicsAiExecutionConfigSchema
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
